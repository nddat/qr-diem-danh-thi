/* Dùng chung cho trang quét và trang quản trị: phiên đăng nhập + gọi API Apps Script */
'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stripVN = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const norm = s => stripVN(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const normId = s => String(s ?? '').trim().toUpperCase();
const cmpNum = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'vi', { numeric: true });

const Auth = {
  load() {
    // Nhận token từ trang đăng nhập (#t=...&api=...&login=...), lưu lại rồi xóa khỏi thanh địa chỉ
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('t')) {
      localStorage.setItem('qr_token', h.get('t'));
      if (h.get('api')) localStorage.setItem('qr_api', h.get('api'));
      if (h.get('login')) localStorage.setItem('qr_login', h.get('login'));
      history.replaceState(null, '', location.pathname);
    }
    this.token = localStorage.getItem('qr_token');
    this.api = localStorage.getItem('qr_api');
    this.login = localStorage.getItem('qr_login');
    return !!(this.token && this.api);
  },
  logout() { localStorage.removeItem('qr_token'); this.token = null; },
};

class ApiError extends Error { constructor(msg, auth) { super(msg); this.auth = auth; } }

/** Gọi API: POST text/plain (tránh CORS preflight với Apps Script) */
async function api(action, data = {}, { timeout = 60000 } = {}) {
  if (!Auth.api) throw new ApiError('Chưa đăng nhập', false);
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(Auth.api, { method: 'POST', body: JSON.stringify({ action, t: Auth.token, ...data }), headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow', signal: ctl.signal });
  } catch (e) {
    throw new ApiError(e.name === 'AbortError' ? 'Máy chủ phản hồi quá lâu' : 'Không kết nối được máy chủ (kiểm tra Wifi/4G)');
  } finally { clearTimeout(tm); }
  let j;
  try { j = await res.json(); } catch (e) { throw new ApiError('Máy chủ trả về dữ liệu không hợp lệ (kiểm tra URL_API và quyền truy cập "Anyone")'); }
  if (!j.ok) { if (j.auth === false) Auth.logout(); throw new ApiError(j.error || 'Lỗi không xác định', j.auth === false); }
  return j;
}

function toast(msg, ms = 2500) {
  let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms);
}

/** Màn hình yêu cầu đăng nhập */
function showLogin(msg) {
  const box = $('#login'); box.hidden = false;
  $('#loginMsg').textContent = msg || 'Bạn cần đăng nhập bằng tài khoản email của trường.';
  const a = $('#loginBtn');
  if (Auth.login) { a.href = Auth.login; a.hidden = false; $('#loginHint').hidden = true; }
  else { a.hidden = true; $('#loginHint').hidden = false; }
}

function qrSVG(text, cell = 3) { const q = qrcode(0, 'M'); q.addData(String(text)); q.make(); return q.createSvgTag({ cellSize: cell, margin: 1, scalable: true }); }

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
