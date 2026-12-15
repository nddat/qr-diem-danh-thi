/* App giám thị: chọn phòng được phân công → danh sách thí sinh có ảnh → bấm ✔ để xác nhận có mặt (thẻ ẩn đi) */
'use strict';
const S = {
  me: null, rooms: [], pick: JSON.parse(localStorage.getItem('gt_pick') || 'null'),
  roster: new Map(), checkins: {}, photos: new Map(), view: 'left', q: '',
};
const queue = JSON.parse(localStorage.getItem('qr_queue') || '[]');
const pad = n => String(n).padStart(2, '0');
const fmtTime = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const hhmm = t => String(t || '').slice(-8, -3);

/* ---------------- Lưu trên máy (IndexedDB) ---------------- */
const Store = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise(res => { try { const r = indexedDB.open('diem-danh-thi', 1); r.onupgradeneeded = () => { r.result.createObjectStore('photos'); r.result.createObjectStore('kv'); }; r.onsuccess = () => { this.db = r.result; res(this.db); }; r.onerror = () => res(null); } catch (_) { res(null); } });
  },
  async get(store, key) { const db = await this.open(); if (!db) return undefined; return new Promise(res => { const q = db.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); },
  async getMany(store, keys) { const db = await this.open(); const out = {}; if (!db || !keys.length) return out; return new Promise(res => { const st = db.transaction(store).objectStore(store); let n = keys.length; keys.forEach(k => { const q = st.get(k); q.onsuccess = () => { if (q.result !== undefined) out[k] = q.result; if (--n === 0) res(out); }; q.onerror = () => { if (--n === 0) res(out); }; }); }); },
  async put(store, key, val) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = res; t.onerror = res; }); },
  async putMany(store, obj) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); const st = t.objectStore(store); for (const [k, v] of Object.entries(obj)) st.put(v, k); t.oncomplete = res; t.onerror = res; }); },
  async del(store, keys) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); keys.forEach(k => t.objectStore(store).delete(k)); t.oncomplete = res; t.onerror = res; }); },
};
try { navigator.storage?.persist?.(); } catch (_) {}

/* ---------------- Khởi động ---------------- */
(async function init() {
  if (!Auth.load()) return showLogin();
  $('#app').hidden = false;
  try { S.me = JSON.parse(localStorage.getItem('qr_me') || 'null'); if (S.me) $('#who').textContent = S.me.email; } catch (_) {}
  const cached = await Store.get('kv', 'myRooms');
  if (cached) { S.rooms = cached; renderRoomPick(); openRoom(true); }
  try {
    S.me = await api('me'); localStorage.setItem('qr_me', JSON.stringify(S.me)); $('#who').textContent = S.me.email;
    await loadRooms();
  } catch (e) {
    if (e.net && cached) toast('Chưa kết nối được máy chủ – đang dùng dữ liệu đã lưu trên máy.', 5000); else handleErr(e);
  }
  setInterval(flushQueue, 8000);
  setInterval(() => { if (S.pick && !document.hidden) refreshCheckins(); }, 20000);
  updateQueueInfo(); flushQueue();
})();
function handleErr(e) { if (e.auth) { $('#app').hidden = true; showLogin(e.message); } else toast(e.message, 4500); }

/* ---------------- Phòng được phân công ---------------- */
const key = p => p ? p.exam + '|' + p.room : '';
async function loadRooms() {
  const r = await api('myRooms');
  const changed = JSON.stringify(r.rooms) !== JSON.stringify(S.rooms);
  S.rooms = r.rooms; Store.put('kv', 'myRooms', r.rooms);
  if (changed) renderRoomPick();
  if (!S.rooms.length) {
    $('#board').hidden = true;
    $('#roleInfo').innerHTML = '⚠ Tài khoản này chưa được phân công coi thi phòng nào. Liên hệ Phòng Đào tạo.';
    return;
  }
  await openRoom(false);
}
function renderRoomPick() {
  const sel = $('#roomPick');
  const roleTxt = { GT1: 'Giám thị 1 – phát đề', GT2: 'Giám thị 2 – gọi tên', QT: 'Quản trị' };
  sel.innerHTML = '<option value="">— Chọn đợt thi và phòng thi được phân công —</option>' +
    S.rooms.map(r => `<option value="${esc(key(r))}">${esc(r.exam)} – Phòng ${esc(r.room)} (${roleTxt[r.role] || r.role})</option>`).join('');
  if (!S.rooms.find(r => key(r) === key(S.pick))) S.pick = S.rooms.length === 1 ? S.rooms[0] : null;
  sel.value = key(S.pick);
}
$('#roomPick').onchange = e => { S.pick = S.rooms.find(r => key(r) === e.target.value) || null; localStorage.setItem('gt_pick', JSON.stringify(S.pick)); S.view = 'left'; S.q = ''; $('#search').value = ''; setTab('left'); openRoom(false); };

async function openRoom(cacheOnly) {
  S.roster = new Map(); S.checkins = {};
  const p = S.pick;
  if (!p) { $('#board').hidden = true; $('#prefetch').hidden = true; $('#roleInfo').textContent = 'Chọn đợt thi và phòng thi bạn được phân công.'; return; }
  const r = S.rooms.find(x => key(x) === key(p)) || p;
  $('#roleInfo').innerHTML = `Giám thị 2 (gọi tên): <b>${esc(r.gt2Name || '—')}</b> · Giám thị 1 (phát đề): <b>${esc(r.gt1Name || '—')}</b>`;
  const cached = await Store.get('kv', 'roster:' + key(p));
  if (cached && key(S.pick) === key(p)) { applyRoster(cached); render(); prefetchPhotos(); }
  else { $('#board').hidden = true; $('#prefetch').hidden = false; $('#prefetch').className = 'prefetch'; $('#prefetch').innerHTML = '<span class="spin"></span> Đang tải danh sách thí sinh...'; }
  if (cacheOnly) return;
  try {
    const res = await api('roster', { exam: p.exam, room: p.room });
    Store.put('kv', 'roster:' + key(p), { students: res.students, checkins: res.checkins });
    if (key(S.pick) !== key(p)) return;
    applyRoster(res); render(); prefetchPhotos();
  } catch (e) { handleErr(e); }
}
function applyRoster(r) {
  S.roster = new Map(); r.students.forEach(s => S.roster.set(normId(s.mssv), s));
  S.checkins = r.checkins || {}; mergeQueued();
}
async function refreshCheckins() {
  const p = S.pick; if (!p) return;
  try {
    const r = await api('checkins', { exam: p.exam, room: p.room });
    if (key(S.pick) !== key(p)) return;
    S.checkins = r.checkins || {}; mergeQueued(); render(true);
    const c = await Store.get('kv', 'roster:' + key(p)); if (c) { c.checkins = r.checkins; Store.put('kv', 'roster:' + key(p), c); }
  } catch (_) {}
}
function pendingFor(id) { return queue.filter(x => S.pick && x.exam === S.pick.exam && x.mssv === id).map(x => ({ time: fmtTime(new Date(x.at)), room: x.room, result: x.result, by: S.me?.email, pending: true })); }
function mergeQueued() { for (const q of queue) if (S.pick && q.exam === S.pick.exam && S.roster.has(q.mssv)) (S.checkins[q.mssv] = S.checkins[q.mssv] || []).push({ time: fmtTime(new Date(q.at)), room: q.room, result: q.result, by: S.me?.email, pending: true }); }

/** Trạng thái hiện tại (lượt ghi cuối cùng): present | absent | bad | null */
function status(id) {
  let st = null, at = null;
  for (const c of S.checkins[id] || []) {
    if (c.result === 'Có mặt') st = 'present'; else if (c.result === 'Vắng') st = 'absent'; else if (c.result === 'Không đúng người') st = 'bad'; else if (c.result === 'Hủy') st = null;
    if (st) at = c; else at = null;
  }
  return { st, at };
}

/* ---------------- Ảnh: bộ nhớ → máy → máy chủ ---------------- */
async function fetchPhotoBatch(ids) {
  const r = await api('photos', { ids }, { timeout: 60000 });
  const got = {};
  for (const [k, v] of Object.entries(r.photos || {})) { const id = normId(k); S.photos.set(id, v); got[id] = v; }
  ids.forEach(k => { if (!S.photos.has(k)) S.photos.set(k, ''); });
  if (Object.keys(got).length) await Store.putMany('photos', got);
}
let prefetchRun = 0;
async function prefetchPhotos() {
  const box = $('#prefetch'); const run = ++prefetchRun;
  const all = [...S.roster.values()].filter(s => s.photo).map(s => normId(s.mssv));
  const local = await Store.getMany('photos', all.filter(i => !S.photos.get(i)));
  for (const [k, v] of Object.entries(local)) S.photos.set(k, v);
  paintPhotos();
  let need = all.filter(i => !S.photos.get(i));
  const show = () => {
    const done = all.length - need.length; box.hidden = false;
    box.className = 'prefetch' + (need.length ? '' : ' ok');
    box.innerHTML = need.length ? `<span class="spin"></span> Đang tải ảnh thí sinh: <b>${done}/${all.length}</b>` : `✅ Đã tải đủ ${all.length} ảnh – dùng được cả khi mạng yếu`;
  };
  show();
  const batches = []; for (let i = 0; i < need.length; i += 10) batches.push(need.slice(i, i + 10));
  let failed = false;
  const worker = async () => {
    while (batches.length && run === prefetchRun) {
      const b = batches.shift();
      try { await fetchPhotoBatch(b); } catch (e) { failed = true; if (e.auth) return handleErr(e); }
      need = all.filter(i => !S.photos.has(i)); if (run === prefetchRun) { show(); paintPhotos(); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (run !== prefetchRun) return;
  need = all.filter(i => !S.photos.has(i)); show(); paintPhotos();
  if (failed && need.length) box.innerHTML += ' <button class="btn ghost sm" id="btnRetryPhotos">Tải lại ảnh còn thiếu</button>';
}
function paintPhotos() {
  document.querySelectorAll('#cards [data-ph]').forEach(el => {
    const p = S.photos.get(el.dataset.ph);
    if (p) { const img = new Image(); img.className = 'sph'; img.src = p; img.alt = ''; img.dataset.view = el.dataset.ph; el.replaceWith(img); }
    else if (p === '') el.textContent = 'Không có ảnh';
  });
}

/* ---------------- Hiển thị danh sách thẻ ---------------- */
function setTab(v) { S.view = v; document.querySelectorAll('.tabb').forEach(b => b.classList.toggle('on', b.dataset.v === v)); }
document.querySelectorAll('.tabb').forEach(b => b.onclick = () => { setTab(b.dataset.v); render(); });
$('#search').oninput = e => { S.q = norm(e.target.value); render(); };

function render(soft) {
  if (!S.pick || !S.roster.size) { $('#board').hidden = !S.roster.size; return; }
  $('#board').hidden = false;
  const list = [...S.roster.values()].sort((a, b) => cmpNum(a.sbd, b.sbd) || cmpNum(a.mssv, b.mssv));
  let present = 0, other = 0;
  list.forEach(s => { const st = status(normId(s.mssv)).st; if (st === 'present') present++; else if (st) other++; });
  $('#cPresent').textContent = present; $('#cLeft').textContent = list.length - present - other; $('#cTotal').textContent = list.length;
  $('.tabb[data-v="bad"]').textContent = `Vắng / Sai người${other ? ' (' + other + ')' : ''}`;
  const want = { left: st => !st, done: st => st === 'present', bad: st => st === 'absent' || st === 'bad' }[S.view];
  const shown = list.filter(s => want(status(normId(s.mssv)).st) && (!S.q || norm(`${s.hoTen} ${s.mssv} ${s.sbd}`).includes(S.q)));
  if (soft && shown.map(s => s.mssv).join() === S._lastShown) return;
  S._lastShown = shown.map(s => s.mssv).join();
  $('#cards').innerHTML = shown.map(cardHTML).join('') || `<p class="hint center" style="padding:30px">${S.view === 'left' ? (S.q ? 'Không tìm thấy.' : '🎉 Đã xác nhận hết thí sinh trong phòng.') : 'Chưa có thí sinh nào.'}</p>`;
  $('#btnAbsent').hidden = S.view !== 'left' || !(list.length - present - other);
  paintPhotos();
}
function cardHTML(s) {
  const id = normId(s.mssv); const { st, at } = status(id); const p = S.photos.get(id);
  const ph = p ? `<img class="sph" src="${p}" alt="" data-view="${esc(id)}">` : `<div class="sph ph" data-ph="${esc(id)}">${s.photo ? '<span class="spin"></span>' : 'Không có ảnh'}</div>`;
  const line = (a, b) => b ? `<div><span>${a}</span> ${esc(b)}</div>` : '';
  const act = !st ? `<button class="btn ok big" data-act="present">✔ Có mặt</button><button class="btn ghost sm" data-act="bad">✖ Sai người</button>`
    : st === 'present' ? `<div class="stamp okc">✔ Có mặt ${esc(hhmm(at?.time))}${at?.pending ? ' ⏳' : ''}</div><button class="btn ghost sm" data-act="undo">↺ Hoàn tác</button>`
    : `<div class="stamp badc">${st === 'absent' ? 'Vắng' : '✖ Sai người'}${at?.pending ? ' ⏳' : ''}</div><button class="btn ok sm" data-act="present">✔ Có mặt</button><button class="btn ghost sm" data-act="undo">↺ Bỏ đánh dấu</button>`;
  return `<div class="scard ${st || ''}" data-id="${esc(id)}">${ph}
    <div class="sinfo" data-act="${st ? '' : 'present'}">${s.sbd ? `<div class="sbd">SBD ${esc(s.sbd)}</div>` : ''}<div class="nm">${esc(s.hoTen)}</div><div class="ms">${esc(id)}</div>
      ${line('Ngày sinh:', s.ngaySinh)}${line('Lớp:', s.lop)}${line('Ngành:', s.nganh)}${line('Khoa:', s.khoa)}${line('Khóa:', s.khoaHoc)}</div>
    <div class="sact">${act}</div></div>`;
}

$('#cards').addEventListener('click', e => {
  const v = e.target.closest('[data-view]');
  if (v) { const s = S.roster.get(v.dataset.view); $('#viewerImg').src = S.photos.get(v.dataset.view); $('#viewerCap').textContent = `${s.hoTen} – ${s.mssv}`; $('#viewer').hidden = false; return; }
  const a = e.target.closest('[data-act]'); if (!a || !a.dataset.act) return;
  const card = e.target.closest('.scard'); const s = S.roster.get(card.dataset.id);
  const act = a.dataset.act;
  if (act === 'present') { hideCard(card, () => mark(s, 'Có mặt')); }
  else if (act === 'bad') { if (confirm(`Ghi "${s.hoTen}" là KHÔNG ĐÚNG NGƯỜI (nghi thi hộ)?`)) hideCard(card, () => mark(s, 'Không đúng người')); }
  else if (act === 'undo') { hideCard(card, () => mark(s, 'Hủy')); }
});
$('#viewer').onclick = () => { $('#viewer').hidden = true; };
function hideCard(card, fn) { card.classList.add('gone'); setTimeout(fn, 180); }

/* ---------------- Ghi điểm danh: lưu trên máy trước, gửi nền ---------------- */
let undoTimer, lastMark = null;
function mark(s, result, silent) {
  const id = normId(s.mssv); const p = S.pick;
  const req = { exam: p.exam, room: p.room, mssv: id, hoTen: s.hoTen, result, at: new Date().toISOString() };
  (S.checkins[id] = S.checkins[id] || []).push({ time: fmtTime(new Date()), room: p.room, result, by: S.me?.email, pending: true });
  queue.push(req); saveQueue(); flushQueue();
  if (!silent) {
    render();
    if (navigator.vibrate) navigator.vibrate(40);
    lastMark = { s, result };
    const txt = { 'Có mặt': '✔ Có mặt: ', 'Không đúng người': '✖ Sai người: ', 'Hủy': '↺ Đã hoàn tác: ', 'Vắng': 'Vắng: ' }[result] + s.hoTen;
    $('#undoText').textContent = txt; $('#undoBtn').hidden = result === 'Hủy'; $('#undoBar').hidden = false;
    clearTimeout(undoTimer); undoTimer = setTimeout(() => { $('#undoBar').hidden = true; }, 6000);
  }
}
$('#undoBtn').onclick = () => { if (lastMark) { const s = lastMark.s; lastMark = null; $('#undoBar').hidden = true; mark(s, 'Hủy'); } };

$('#btnAbsent').onclick = () => {
  const left = [...S.roster.values()].filter(s => !status(normId(s.mssv)).st);
  if (!left.length) return;
  if (!confirm(`Ghi VẮNG cho ${left.length} thí sinh chưa xác nhận?\n(Chỉ làm khi đã hết giờ cho vào phòng)`)) return;
  left.forEach(s => mark(s, 'Vắng', true)); render(); toast(`Đã ghi vắng ${left.length} thí sinh`);
};

function saveQueue() { localStorage.setItem('qr_queue', JSON.stringify(queue)); updateQueueInfo(); }
function updateQueueInfo() { const q = $('#queueInfo'); q.hidden = !queue.length; q.textContent = `⏳ ${queue.length} lượt chờ gửi lên máy chủ (tự gửi khi có mạng)`; }
let flushing = false;
async function flushQueue() {
  if (flushing || !queue.length || !Auth.token) return; flushing = true;
  try {
    while (queue.length) {
      const q = queue[0];
      const r = await api1('checkin', { ...q, force: false }, { timeout: 25000 });
      queue.shift(); saveQueue();
      if (S.pick && q.exam === S.pick.exam && r.prior) { S.checkins[q.mssv] = r.prior.concat(pendingFor(q.mssv)); }
      if (r.duplicate) toast(`⚠ ${q.hoTen} (${q.mssv}) đã được xác nhận trước đó ở máy khác`, 6000);
      if (!queue.length) render(true);
    }
  } catch (e) {
    if (e.auth) handleErr(e);
    else if (!e.net) { const bad = queue.shift(); saveQueue(); toast('Không ghi được: ' + e.message + ' (' + (bad?.hoTen || '') + ')', 6000); }
  }
  flushing = false;
}

/* ---------------- Menu ---------------- */
$('#btnMenu').onclick = () => showModal(`<h3>Tài khoản</h3><p>${esc(S.me?.email || '')}${S.me?.role === 'admin' ? ' (quản trị)' : ''}</p>
  <p><button class="btn ghost wide" id="btnReload">↻ Tải lại danh sách và ảnh</button></p>
  <p><button class="btn ghost wide" id="btnLogout">Đăng xuất</button></p><p class="hint">Phiên bản 3.1.0</p>`);
document.addEventListener('click', e => {
  if (e.target.id === 'btnLogout') { Auth.logout(); location.reload(); }
  if (e.target.id === 'btnReload') { $('#modal').hidden = true; const ids = [...S.roster.keys()]; ids.forEach(i => S.photos.delete(i)); Store.del('photos', ids).then(() => loadRooms().catch(handleErr)); }
  if (e.target.id === 'btnRetryPhotos') { [...S.photos.entries()].forEach(([k, v]) => { if (!v) S.photos.delete(k); }); prefetchPhotos(); }
});
function showModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
$('#modalClose').onclick = () => $('#modal').hidden = true;
$('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };
