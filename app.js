/* QR Điểm danh thi - PWA offline. Dữ liệu lưu IndexedDB trên thiết bị. */
'use strict';
const APP_VERSION = '1.0.0';

/* ---------------- Fields ---------------- */
const FIELDS = [
  // key, label hiển thị, các tên cột chấp nhận (đã chuẩn hóa: bỏ dấu, chữ thường, bỏ ký tự đặc biệt)
  ['mssv', 'MSSV', ['mssv', 'masv', 'masinhvien', 'masosinhvien', 'mahocsinh', 'mahs', 'studentid', 'id', 'ma', 'mahocvien']],
  ['hoTen', 'Họ và tên', ['hoten', 'hovaten', 'fullname', 'name', 'hotensinhvien', 'tensinhvien']],
  ['ngaySinh', 'Ngày sinh', ['ngaysinh', 'dob', 'birthday', 'ngaythangnamsinh']],
  ['gioiTinh', 'Giới tính', ['gioitinh', 'gender', 'phai']],
  ['lop', 'Lớp', ['lop', 'class', 'lophoc', 'lopsinhhoat', 'lophanhchinh']],
  ['nganh', 'Ngành', ['nganh', 'nganhhoc', 'chuyennganh', 'major']],
  ['khoa', 'Khoa', ['khoa', 'khoavien', 'faculty', 'vien']],
  ['khoaHoc', 'Khóa học', ['khoahoc', 'nienkhoa', 'course', 'cohort', 'khoasv']],
  ['phong', 'Phòng thi', ['phong', 'phongthi', 'room']],
  ['sbd', 'SBD', ['sbd', 'sobaodanh']],
  ['mon', 'Môn thi', ['mon', 'monthi', 'hocphan', 'subject', 'tenmonthi']],
  ['ngayThi', 'Ngày thi', ['ngaythi', 'examdate']],
  ['ca', 'Ca thi', ['ca', 'cathi', 'giothi', 'thoigian']],
  ['cccd', 'CCCD', ['cccd', 'cmnd', 'socccd', 'socmnd']],
  ['anh', 'Ảnh (URL)', ['anh', 'hinh', 'hinhanh', 'photo', 'anhthe', 'image', 'linkanh', 'urlanh']],
  ['ghiChu', 'Ghi chú', ['ghichu', 'note']],
];
const LABEL = Object.fromEntries(FIELDS.map(f => [f[0], f[1]]));
const stripVN = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
const norm = s => stripVN(s).toLowerCase().replace(/[^a-z0-9]/g, '');
function headerToKey(h) {
  const raw = String(h ?? '').normalize('NFC').trim().toLowerCase();
  if (raw === 'khóa' || raw === 'khoá') return 'khoaHoc'; // "Khóa" (K65) khác "Khoa"
  const n = norm(h);
  for (const [k, , alias] of FIELDS) if (alias.includes(n)) return k;
  return null;
}
const normId = s => String(s ?? '').trim().toUpperCase();

/* ---------------- IndexedDB ---------------- */
let db;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('qr-diem-danh', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('exams', { keyPath: 'id' });
      d.createObjectStore('students', { keyPath: 'key' }).createIndex('examId', 'examId');
      d.createObjectStore('photos', { keyPath: 'mssv' });
      d.createObjectStore('kv', { keyPath: 'k' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode);
    const out = fn(t.objectStore(store));
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const idbGet = (s, k) => tx(s, 'readonly', st => st.get(k));
const idbAll = (s) => tx(s, 'readonly', st => st.getAll());
const idbPut = (s, v) => tx(s, 'readwrite', st => st.put(v));
const idbDel = (s, k) => tx(s, 'readwrite', st => st.delete(k));
const putMany = (s, arr) => tx(s, 'readwrite', st => { arr.forEach(v => st.put(v)); });
const byExam = (examId) => tx('students', 'readonly', st => st.index('examId').getAll(examId));
async function kvGet(k, d) { const r = await idbGet('kv', k); return r ? r.v : d; }
const kvSet = (k, v) => idbPut('kv', { k, v });

/* ---------------- State ---------------- */
const S = {
  exams: [], examId: null, students: new Map(), room: '',
  settings: { org: '', examiner: '', auto: true, sound: true, vibrate: true, barcode: true, camera: '' },
  photoKeys: new Set(),
};
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtTime = iso => iso ? new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
const fmtDT = iso => iso ? new Date(iso).toLocaleString('vi-VN') : '';
function toast(msg, ms = 2500) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms); }
function showModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
$('#modalClose').onclick = () => { $('#modal').hidden = true; };
$('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };

/* ---------------- Photos ---------------- */
const urlCache = new Map();
async function photoURL(st) {
  if (S.photoKeys.has(st.mssv)) {
    if (urlCache.has(st.mssv)) return urlCache.get(st.mssv);
    const p = await idbGet('photos', st.mssv);
    if (p) { const u = URL.createObjectURL(p.blob); urlCache.set(st.mssv, u); return u; }
  }
  if (st.anh && /^(https?:|data:)/i.test(st.anh)) return st.anh;
  return '';
}
function resizeImage(blob, maxW = 360) {
  return new Promise((res) => {
    const img = new Image(); const u = URL.createObjectURL(blob);
    img.onload = () => {
      const r = Math.min(1, maxW / img.width); const c = document.createElement('canvas');
      c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(u);
      c.toBlob(b => res(b || blob), 'image/jpeg', 0.82);
    };
    img.onerror = () => { URL.revokeObjectURL(u); res(null); };
    img.src = u;
  });
}
function withType(blob, name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const t = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' }[ext];
  return t && blob.type !== t ? new Blob([blob], { type: t }) : blob;
}
async function savePhoto(mssv, blob) {
  const small = blob.size < 80000 && /jpe?g|png|webp/i.test(blob.type || 'jpeg') ? blob : await resizeImage(blob); if (!small) return false;
  await idbPut('photos', { mssv, blob: small });
  S.photoKeys.add(mssv);
  if (urlCache.has(mssv)) { URL.revokeObjectURL(urlCache.get(mssv)); urlCache.delete(mssv); }
  return true;
}

/* ---------------- Load / select exam ---------------- */
async function loadExams() {
  S.exams = (await idbAll('exams')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const sel = $('#examSelect');
  sel.innerHTML = S.exams.length ? S.exams.map(e => `<option value="${esc(e.id)}">${esc(e.name)}</option>`).join('') : '<option value="">(Chưa có đợt thi)</option>';
  if (!S.exams.find(e => e.id === S.examId)) S.examId = S.exams[0]?.id || null;
  sel.value = S.examId || '';
  await loadStudents();
}
async function loadStudents() {
  S.students = new Map();
  if (S.examId) (await byExam(S.examId)).forEach(s => S.students.set(s.mssv, s));
  await kvSet('examId', S.examId);
  // Nhóm theo Phòng thi; nếu danh sách chưa có cột Phòng thi thì nhóm theo Lớp
  S.group = [...S.students.values()].some(s => s.phong) ? 'phong' : 'lop';
  const gl = S.group === 'phong' ? 'Phòng ' : 'Lớp ';
  const rooms = [...new Set([...S.students.values()].map(s => s[S.group]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  const opts = `<option value="">Tất cả ${S.group === 'phong' ? 'phòng' : 'lớp'}</option>` + rooms.map(r => `<option value="${esc(r)}">${gl}${esc(r)}</option>`).join('');
  $('#roomSelect').innerHTML = opts; $('#printRoom').innerHTML = opts;
  if (!rooms.includes(S.room)) S.room = '';
  $('#roomSelect').value = S.room;
  refreshAll();
}
$('#examSelect').onchange = async e => { S.examId = e.target.value; S.room = ''; await loadStudents(); };
$('#roomSelect').onchange = e => { S.room = e.target.value; kvSet('room', S.room); refreshAll(); };

/* ---------------- Scan ---------------- */
let scanner = null, scanning = false, facing = 'environment', lastCode = '', lastAt = 0, wakeLock = null;
function formats() {
  const F = Html5QrcodeSupportedFormats;
  return S.settings.barcode ? [F.QR_CODE, F.CODE_128, F.CODE_39, F.EAN_13, F.DATA_MATRIX] : [F.QR_CODE];
}
async function startScan() {
  if (scanning) return;
  if (!window.isSecureContext) { showModal('<h3>Không mở được camera</h3><p>Trình duyệt chỉ cho phép camera khi app chạy qua <b>HTTPS</b> (hoặc localhost). Hãy mở app từ địa chỉ https://... đã triển khai.</p>'); return; }
  scanner = scanner || new Html5Qrcode('reader', { formatsToSupport: formats(), verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
  const cam = S.settings.camera ? { deviceId: { exact: S.settings.camera } } : { facingMode: facing };
  try {
    await scanner.start(cam, { fps: 12, qrbox: (w, h) => { const m = Math.floor(Math.min(w, h) * 0.75); return { width: m, height: S.settings.barcode ? Math.floor(m * 0.75) : m }; } }, onScan, () => {});
    scanning = true; $('#btnCam').textContent = '⏸ Tắt camera';
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
  } catch (err) {
    showModal(`<h3>Không mở được camera</h3><p>${esc(err?.message || err)}</p><p class="hint">Kiểm tra: đã cho phép quyền Camera cho trang/app; không có app khác đang dùng camera. Trên iPhone: Cài đặt → Safari → Camera → Cho phép.</p>`);
  }
}
async function stopScan() {
  if (!scanning) return;
  try { await scanner.stop(); } catch (_) {}
  scanning = false; $('#btnCam').textContent = '▶ Bật camera';
  try { await wakeLock?.release(); } catch (_) {} wakeLock = null;
}
$('#btnCam').onclick = () => scanning ? stopScan() : startScan();
$('#btnFlip').onclick = async () => { facing = facing === 'environment' ? 'user' : 'environment'; S.settings.camera = ''; await stopScan(); startScan(); };
$('#scanFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  await stopScan();
  try { const h = new Html5Qrcode('reader', { formatsToSupport: formats(), verbose: false }); const txt = await h.scanFile(f, false); h.clear(); handleCode(txt, 'ảnh'); }
  catch (_) { toast('Không tìm thấy mã QR trong ảnh'); }
};
document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

function onScan(text) {
  const now = Date.now();
  if (text === lastCode && now - lastAt < 3000) return; // chống quét lặp
  lastCode = text; lastAt = now;
  handleCode(text, 'qr');
}
/** QR có thể chứa: MSSV thuần, JSON {"mssv":..}, URL ?mssv=..., hoặc "MSSV|Họ tên" */
function parseCode(text) {
  const t = String(text).trim();
  if (S.students.has(normId(t))) return normId(t);
  try { const j = JSON.parse(t); const v = j.mssv || j.MSSV || j.id || j.studentId || j.ma; if (v) return normId(v); } catch (_) {}
  try { const u = new URL(t); for (const k of ['mssv', 'id', 'ma', 'code', 'sid', 'studentId']) { const v = u.searchParams.get(k); if (v) return normId(v); } const last = u.pathname.split('/').filter(Boolean).pop(); if (last) return normId(last); } catch (_) {}
  const first = t.split(/[|;,\t\n]/)[0];
  return normId(first);
}
function handleCode(text, method) {
  const id = parseCode(text);
  let st = S.students.get(id);
  if (!st) st = [...S.students.values()].find(s => normId(s.sbd) === id || normId(s.cccd) === id);
  showResult(st, id, method);
}

/* ---------------- Result card ---------------- */
let beepCtx;
function beep(kind) {
  if (S.settings.vibrate && navigator.vibrate) navigator.vibrate(kind === 'ok' ? 80 : [120, 80, 120]);
  if (!S.settings.sound) return;
  try {
    beepCtx = beepCtx || new (window.AudioContext || window.webkitAudioContext)();
    const seq = kind === 'ok' ? [[1046, .12]] : kind === 'dup' ? [[700, .1], [700, .1]] : kind === 'warn' ? [[520, .15], [780, .15]] : [[300, .18], [220, .25]];
    let t = beepCtx.currentTime;
    for (const [f, d] of seq) { const o = beepCtx.createOscillator(), g = beepCtx.createGain(); o.frequency.value = f; o.type = 'square'; g.gain.value = .08; o.connect(g); g.connect(beepCtx.destination); o.start(t); o.stop(t + d); t += d + .05; }
  } catch (_) {}
}
function studentInfoHTML(st, photo) {
  const rows = [['MSSV', st.mssv], ['Ngày sinh', st.ngaySinh], ['Giới tính', st.gioiTinh], ['Lớp', st.lop], ['Ngành', st.nganh], ['Khoa', st.khoa], ['Khóa học', st.khoaHoc], ['SBD', st.sbd], ['Môn thi', st.mon], ['Ngày thi', st.ngayThi], ['Ca thi', st.ca], ['Ghi chú', st.ghiChu]]
    .filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td><b>${esc(r[1])}</b></td></tr>`).join('');
  return `<div class="stu">${photo ? `<img class="photo" src="${esc(photo)}" alt="Ảnh">` : '<div class="photo">Chưa có ảnh</div>'}
    <div><h2>${esc(st.hoTen)}</h2>${st.phong ? `<div class="room">Phòng ${esc(st.phong)}</div>` : ''}<table>${rows}</table></div></div>`;
}
let currentId = null;
async function showResult(st, id, method = 'qr', silent = false) {
  const card = $('#resultCard');
  $('#searchResults').innerHTML = '';
  if (!S.examId) { card.className = 'result err'; card.innerHTML = '<div class="banner">CHƯA CÓ DANH SÁCH</div><p>Vào tab <b>Dữ liệu</b> để nhập danh sách sinh viên từ Excel.</p>'; if (!silent) beep('err'); return; }
  if (!st) {
    currentId = null; card.className = 'result err';
    card.innerHTML = `<div class="banner">KHÔNG CÓ TRONG DANH SÁCH</div><p>Mã đọc được: <b>${esc(id)}</b></p><p class="hint">Sinh viên không thuộc đợt thi này. Kiểm tra lại giấy tờ hoặc liên hệ phòng Đào tạo.</p>`;
    if (!silent) beep('err'); return;
  }
  currentId = st.mssv;
  let cls, banner, kind;
  if (st.status === 'present') { cls = 'dup'; kind = 'dup'; banner = `ĐÃ ĐIỂM DANH LÚC ${fmtTime(st.checkinAt)}`; }
  else if (S.room && st[S.group] && st[S.group] !== S.room) { cls = 'warn'; kind = 'warn'; banner = S.group === 'phong' ? `SAI PHÒNG – SV THI PHÒNG ${esc(st.phong)}` : `KHÁC LỚP – SV LỚP ${esc(st.lop)}`; }
  else {
    cls = 'ok'; kind = 'ok'; banner = 'HỢP LỆ';
    if (S.settings.auto && method === 'qr' && !silent) { await setStatus(st, 'present', method); banner = `HỢP LỆ – ĐÃ ĐIỂM DANH ${fmtTime(st.checkinAt)}`; }
  }
  if (!silent) beep(kind);
  const photo = await photoURL(st);
  if (currentId !== st.mssv) return;
  card.className = 'result ' + cls;
  const isPresent = st.status === 'present';
  card.innerHTML = `<div class="banner">${banner}</div>${studentInfoHTML(st, photo)}
    <div class="actions">
      ${isPresent ? `<button class="btn ghost" data-act="undo">↺ Hủy điểm danh</button>` : `<button class="btn big" data-act="present">✔ Xác nhận có mặt</button>`}
      ${st.status !== 'absent' && !isPresent ? `<button class="btn ghost" data-act="absent">✖ Vắng</button>` : ''}
      <label class="btn ghost">📷 Cập nhật ảnh<input type="file" accept="image/*" capture="user" data-act="photo" hidden></label>
    </div>
    ${st.checkinAt ? `<p class="hint">Điểm danh: ${fmtDT(st.checkinAt)}${st.checkinBy ? ' – ' + esc(st.checkinBy) : ''} (${esc(st.method || '')})</p>` : ''}`;
  card.querySelectorAll('[data-act]').forEach(b => {
    if (b.dataset.act === 'photo') b.onchange = async e => { const f = e.target.files[0]; if (f && await savePhoto(st.mssv, f)) { toast('Đã lưu ảnh'); showResult(st, st.mssv, 'manual', true); } };
    else b.onclick = async () => {
      const a = b.dataset.act;
      await setStatus(st, a === 'undo' ? null : a, method === 'qr' ? 'qr' : 'thủ công');
      showResult(st, st.mssv, 'manual', true);
    };
  });
}
async function setStatus(st, status, method) {
  st.status = status;
  st.checkinAt = status ? new Date().toISOString() : null;
  st.checkinBy = status ? S.settings.examiner : '';
  st.method = status ? method : '';
  await idbPut('students', st);
  refreshStats(); if ($('#tab-list').classList.contains('active')) renderList();
}

/* Manual search / USB scanner (gõ + Enter) */
$('#manualForm').onsubmit = e => {
  e.preventDefault();
  const q = $('#manualInput').value.trim(); if (!q) return;
  const id = normId(q);
  const exact = S.students.get(id) || [...S.students.values()].find(s => normId(s.sbd) === id || normId(s.cccd) === id);
  if (exact) { $('#manualInput').value = ''; showResult(exact, id, 'thủ công'); return; }
  const nq = norm(q);
  const hits = [...S.students.values()].filter(s => norm(s.hoTen).includes(nq) || norm(s.mssv).includes(nq)).slice(0, 15);
  if (!hits.length) { showResult(null, id, 'thủ công'); return; }
  if (hits.length === 1) { $('#manualInput').value = ''; showResult(hits[0], id, 'thủ công'); return; }
  $('#searchResults').innerHTML = hits.map(s => `<div class="item" data-id="${esc(s.mssv)}"><b>${esc(s.hoTen)}</b> – ${esc(s.mssv)} – ${esc(s.lop || '')} ${s.phong ? '– P.' + esc(s.phong) : ''}</div>`).join('');
  $('#searchResults').querySelectorAll('.item').forEach(el => el.onclick = () => showResult(S.students.get(el.dataset.id), el.dataset.id, 'thủ công'));
};

/* ---------------- Stats & list ---------------- */
function roomStats() {
  const m = new Map();
  for (const s of S.students.values()) {
    const r = s[S.group] || ''; const o = m.get(r) || { total: 0, present: 0, absent: 0 };
    o.total++; if (s.status === 'present') o.present++; if (s.status === 'absent') o.absent++; m.set(r, o);
  }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi', { numeric: true }));
}
function refreshStats() {
  const all = [...S.students.values()];
  const inRoom = S.room ? all.filter(s => (s[S.group] || '') === S.room) : all;
  const p = inRoom.filter(s => s.status === 'present').length;
  $('#miniStats').innerHTML = S.examId ? `<span class="pill">${S.room ? (S.group === 'phong' ? 'Phòng ' : 'Lớp ') + esc(S.room) : 'Tất cả'}: có mặt <b>${p}</b> / ${inRoom.length}</span><span class="pill">Chưa đến: ${inRoom.length - p}</span>` : '';
  $('#roomStats').innerHTML = roomStats().map(([r, o]) => `<span class="pill ${S.room === r ? 'sel' : ''}" data-room="${esc(r)}">${esc(r || '(chưa xếp)')}: <b>${o.present}</b>/${o.total}</span>`).join('');
  $('#roomStats').querySelectorAll('.pill').forEach(el => el.onclick = () => { S.room = S.room === el.dataset.room ? '' : el.dataset.room; $('#roomSelect').value = S.room; refreshAll(); });
}
async function renderList() {
  const q = norm($('#listSearch').value), f = $('#listFilter').value;
  let arr = [...S.students.values()];
  if (S.room) arr = arr.filter(s => (s[S.group] || '') === S.room);
  if (f !== 'all') arr = arr.filter(s => (s.status || 'none') === f);
  if (q) arr = arr.filter(s => norm(`${s.hoTen} ${s.mssv} ${s.sbd} ${s.lop}`).includes(q));
  arr.sort((a, b) => String(a.phong).localeCompare(String(b.phong), 'vi', { numeric: true }) || String(a.sbd).localeCompare(String(b.sbd), 'vi', { numeric: true }) || String(a.mssv).localeCompare(String(b.mssv)));
  const box = $('#studentList');
  if (!S.examId) { box.innerHTML = '<p class="hint">Chưa có danh sách. Vào tab Dữ liệu để nhập file Excel.</p>'; return; }
  const shown = arr.slice(0, 500);
  box.innerHTML = shown.map(s => `<div class="srow ${s.status || ''}" data-id="${esc(s.mssv)}"><div class="ph" data-ph="${esc(s.mssv)}"></div>
    <div class="main"><div class="name">${s.sbd ? esc(s.sbd) + '. ' : ''}${esc(s.hoTen)}</div><div class="sub">${esc(s.mssv)} · ${esc(s.lop || '')} ${s.phong ? '· P.' + esc(s.phong) : ''}</div></div>
    <div class="st">${s.status === 'present' ? '✔ ' + fmtTime(s.checkinAt).slice(0, 5) : s.status === 'absent' ? '✖ Vắng' : ''}</div></div>`).join('')
    + (arr.length > 500 ? `<p class="hint">Hiển thị 500/${arr.length}. Dùng ô tìm kiếm hoặc chọn phòng để lọc.</p>` : '')
    + (!arr.length ? '<p class="hint">Không có sinh viên phù hợp.</p>' : '');
  box.querySelectorAll('.srow').forEach(el => el.onclick = () => { switchTab('scan'); showResult(S.students.get(el.dataset.id), el.dataset.id, 'thủ công', true); });
  for (const el of box.querySelectorAll('[data-ph]')) {
    const u = await photoURL(S.students.get(el.dataset.ph));
    if (u) { const img = new Image(); img.src = u; img.alt = ''; el.replaceWith(img); }
  }
}
$('#listSearch').oninput = () => renderList();
$('#listFilter').onchange = () => renderList();
function refreshAll() { refreshStats(); if ($('#tab-list').classList.contains('active')) renderList(); }

/* ---------------- Tabs ---------------- */
function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + name));
  document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  if (name !== 'scan') stopScan();
  if (name === 'list') renderList();
  if (name === 'settings') storageInfo();
  window.scrollTo(0, 0);
}
document.querySelectorAll('.tabbar button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

/* ---------------- Import Excel ---------------- */
function readWorkbook(file) {
  return file.arrayBuffer().then(buf => XLSX.read(buf, { type: 'array', cellDates: false }));
}
function sheetRows(wb) {
  // Lấy sheet đầu tiên có dữ liệu; tự dò dòng tiêu đề trong 10 dòng đầu (dòng có cột MSSV)
  for (const name of wb.SheetNames) {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', dateNF: 'dd/mm/yyyy' });
    for (let i = 0; i < Math.min(10, aoa.length); i++) {
      const keys = aoa[i].map(headerToKey);
      if (keys.includes('mssv')) {
        const ref = wb.Sheets[name]['!ref']; const origin = ref ? XLSX.utils.decode_range(ref).s.r : 0;
        return { sheet: name, sheetIndex: wb.SheetNames.indexOf(name), headerRow: i, firstDataRow: origin + i + 1, keys, headers: aoa[i], rows: aoa.slice(i + 1) };
      }
    }
  }
  return null;
}
$('#importFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const log = $('#importLog'); log.textContent = 'Đang đọc file...';
  try {
    const wb = await readWorkbook(f);
    const sh = sheetRows(wb);
    if (!sh) { log.textContent = '❌ Không tìm thấy cột "MSSV" trong 10 dòng đầu của file. Hãy dùng file mẫu.'; return; }
    const recognized = sh.keys.map((k, i) => k ? `${sh.headers[i]} → ${LABEL[k]}` : null).filter(Boolean);
    const ignored = sh.headers.filter((h, i) => h && !sh.keys[i]);
    const replace = $('#importReplace').checked && S.examId;
    const examId = replace ? S.examId : 'e' + Date.now();
    const list = []; const seen = new Set(); let dup = 0, empty = 0;
    const rowOf = new Map(); // MSSV -> số dòng (0-based) trong sheet, để ghép ảnh nhúng
    for (let ri = 0; ri < sh.rows.length; ri++) {
      const r = sh.rows[ri]; const o = {}; sh.keys.forEach((k, i) => { if (k && r[i] !== '' && r[i] != null) o[k] = String(r[i]).trim(); });
      if (!o.mssv) { if (Object.keys(o).length) empty++; continue; }
      o.mssv = normId(o.mssv);
      if (seen.has(o.mssv)) { dup++; continue; } seen.add(o.mssv); rowOf.set(sh.firstDataRow + ri, o.mssv);
      list.push({ ...o, key: examId + '|' + o.mssv, examId, status: null, checkinAt: null });
    }
    if (!list.length) { log.textContent = '❌ File không có dòng dữ liệu hợp lệ.'; return; }
    if (replace) {
      const old = await byExam(examId);
      const keep = new Map(old.map(s => [s.mssv, s]));
      list.forEach(s => { const o = keep.get(s.mssv); if (o) { s.status = o.status; s.checkinAt = o.checkinAt; s.checkinBy = o.checkinBy; s.method = o.method; } });
      await tx('students', 'readwrite', st => old.forEach(s => st.delete(s.key)));
    } else {
      const name = $('#examName').value.trim() || f.name.replace(/\.[^.]+$/, '');
      await idbPut('exams', { id: examId, name, createdAt: new Date().toISOString(), source: f.name });
    }
    // Bổ sung trường còn trống từ dữ liệu đợt khác (vd: danh sách phòng thi chỉ có MSSV + phòng, lấy Lớp/Ngành từ danh sách gốc)
    const master = new Map();
    for (const ex of S.exams) if (ex.id !== examId) (await byExam(ex.id)).forEach(s => master.set(s.mssv, Object.assign(master.get(s.mssv) || {}, s)));
    let filled = 0;
    for (const s of list) { const m = master.get(s.mssv); if (!m) continue; let f = false;
      for (const [k] of FIELDS) if (!s[k] && m[k] && k !== 'phong' && k !== 'sbd' && k !== 'ca' && k !== 'mon' && k !== 'ngayThi') { s[k] = m[k]; f = true; } if (f) filled++; }
    await putMany('students', list);
    S.examId = examId; await loadExams();
    let photoMsg = '';
    if (/\.xlsx$/i.test(f.name)) {
      log.textContent = `Đã nhập ${list.length} sinh viên. Đang tìm ảnh nhúng trong file Excel...`;
      try { photoMsg = await importEmbeddedPhotos(f, sh, rowOf, msg => log.textContent = msg); } catch (err) { photoMsg = '⚠ Không đọc được ảnh nhúng: ' + (err.message || err); }
    }
    log.textContent = `✅ Đã nhập ${list.length} sinh viên (sheet "${sh.sheet}").` + (dup ? `\n⚠ Bỏ qua ${dup} dòng trùng MSSV.` : '') + (empty ? `\n⚠ Bỏ qua ${empty} dòng thiếu MSSV.` : '')
      + (filled ? `\nℹ ${filled} SV được bổ sung thông tin từ đợt/danh sách đã nhập trước.` : '')
      + (photoMsg ? '\n' + photoMsg : '')
      + `\nCột nhận diện: ${recognized.join('; ')}` + (ignored.length ? `\nCột không dùng: ${ignored.join(', ')}` : '');
    refreshAll();
    $('#examName').value = '';
    toast('Nhập danh sách thành công');
  } catch (err) { log.textContent = '❌ Lỗi đọc file: ' + (err.message || err); }
};

/** Đọc ảnh chèn (Insert > Picture) trong file .xlsx và ghép với SV theo dòng.
 *  Cột ảnh = cột có tiêu đề "Ảnh"; nếu không có thì lấy mọi ảnh không nằm ở cột có tiêu đề chứa "QR". */
async function importEmbeddedPhotos(file, sh, rowOf, progress) {
  const zip = await JSZip.loadAsync(file);
  const P = new DOMParser();
  const xml = async path => { const f = zip.file(path); return f ? P.parseFromString(await f.async('string'), 'application/xml') : null; };
  const byTag = (doc, tag) => [...doc.getElementsByTagNameNS('*', tag)];
  const resolve = (base, target) => { if (target.startsWith('/')) return target.slice(1); const parts = base.split('/'); parts.pop(); for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } return parts.join('/'); };
  const rels = async path => { const dir = path.split('/'); const fn = dir.pop(); const doc = await xml(`${dir.join('/')}/_rels/${fn}.rels`); const m = {}; if (doc) byTag(doc, 'Relationship').forEach(r => m[r.getAttribute('Id')] = resolve(path, r.getAttribute('Target'))); return m; };
  const wbDoc = await xml('xl/workbook.xml'); const wbRels = await rels('xl/workbook.xml');
  const sheetEl = byTag(wbDoc, 'sheet')[sh.sheetIndex]; if (!sheetEl) return '';
  const rid = [...sheetEl.attributes].find(a => a.localName === 'id' && a.name.includes(':'))?.value;
  const sheetPath = wbRels[rid]; if (!sheetPath) return '';
  const sRels = await rels(sheetPath); const sDoc = await xml(sheetPath);
  const drawIds = sDoc ? byTag(sDoc, 'drawing').map(d => [...d.attributes].find(a => a.localName === 'id')?.value) : [];
  const photoCol = sh.keys.indexOf('anh');
  const qrCols = sh.headers.map((h, i) => /qr/i.test(norm(h)) ? i : -1).filter(i => i >= 0);
  const found = new Map(); // mssv -> media path
  for (const did of drawIds) {
    const dPath = sRels[did]; if (!dPath) continue;
    const dDoc = await xml(dPath); const dRels = await rels(dPath); if (!dDoc) continue;
    for (const a of [...byTag(dDoc, 'oneCellAnchor'), ...byTag(dDoc, 'twoCellAnchor')]) {
      const from = byTag(a, 'from')[0]; if (!from) continue;
      const col = +byTag(from, 'col')[0]?.textContent, row = +byTag(from, 'row')[0]?.textContent;
      if (photoCol >= 0 ? col !== photoCol : qrCols.includes(col)) continue;
      const blip = byTag(a, 'blip')[0]; if (!blip) continue;
      const emb = [...blip.attributes].find(x => x.localName === 'embed')?.value;
      const mssv = rowOf.get(row); if (mssv && emb && dRels[emb] && !found.has(mssv)) found.set(mssv, dRels[emb]);
    }
  }
  if (!found.size) return 'ℹ Không có ảnh nhúng trong file (có thể nhập ảnh ở mục 2).';
  let ok = 0, i = 0;
  for (const [mssv, path] of found) {
    i++; const zf = zip.file(path); if (!zf) continue;
    const blob = withType(await zf.async('blob'), path);
    if (await savePhoto(mssv, blob)) ok++;
    if (i % 25 === 0) progress(`Đang lưu ảnh ${i}/${found.size}...`);
  }
  return `🖼 Đã lấy ${ok} ảnh nhúng trong file Excel` + (rowOf.size - ok > 0 ? ` (${rowOf.size - ok} SV chưa có ảnh).` : '.');
}

$('#btnTemplate').onclick = () => {
  const head = ['STT', 'Mã SV', 'Họ và tên', 'Ngày sinh', 'Lớp', 'Ngành', 'Khoa', 'Khóa học', 'Phòng thi', 'SBD', 'Môn thi', 'Ngày thi', 'Ca thi', 'Ảnh'];
  const rows = [
    [1, '2026600279', 'Nguyễn Văn An', '25/12/2008', 'DHCK1-K11', 'Công nghệ kỹ thuật cơ khí', 'Cơ khí', '2026 - 2030', 'A101', '001', 'Toán cao cấp', '20/12/2026', 'Ca 1 (07:30)', ''],
    [2, '2026600192', 'Trần Thị Bình', '04/03/2008', 'DHCK1-K11', 'Công nghệ kỹ thuật cơ khí', 'Cơ khí', '2026 - 2030', 'A101', '002', 'Toán cao cấp', '20/12/2026', 'Ca 1 (07:30)', ''],
  ];
  const ws = XLSX.utils.aoa_to_sheet([['DANH SÁCH SINH VIÊN DỰ THI'], head, ...rows]);
  ws['!cols'] = head.map(h => ({ wch: Math.max(10, h.length + 4) }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'DanhSach');
  XLSX.writeFile(wb, 'Mau_danh_sach_sinh_vien.xlsx');
};

/* ---------------- Photos import ---------------- */
async function importPhotos(entries, log) {
  // entries: [{name, getBlob()}]
  const known = new Set(); for (const e of S.exams) (await byExam(e.id)).forEach(s => known.add(s.mssv));
  let ok = 0, skip = [], i = 0;
  for (const en of entries) {
    i++; const base = en.name.split('/').pop().replace(/\.[^.]+$/, ''); const id = normId(base);
    if (!/\.(jpe?g|png|webp|gif|bmp|heic)$/i.test(en.name) || en.name.includes('__MACOSX')) continue;
    if (!known.has(id)) { skip.push(base); continue; }
    if (await savePhoto(id, await en.getBlob())) ok++; else skip.push(base + ' (lỗi ảnh)');
    if (i % 20 === 0) log.textContent = `Đang xử lý ${i}/${entries.length}...`;
  }
  log.textContent = `✅ Đã lưu ${ok} ảnh.` + (skip.length ? `\n⚠ ${skip.length} ảnh không khớp MSSV nào: ${skip.slice(0, 30).join(', ')}${skip.length > 30 ? '...' : ''}` : '');
  refreshAll();
}
$('#photoZip').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const log = $('#photoLog'); log.textContent = 'Đang giải nén...';
  try {
    const zip = await JSZip.loadAsync(f);
    const entries = Object.values(zip.files).filter(z => !z.dir).map(z => ({ name: z.name, getBlob: async () => withType(await z.async('blob'), z.name) }));
    await importPhotos(entries, log);
  } catch (err) { log.textContent = '❌ Không đọc được file ZIP: ' + (err.message || err); }
};
$('#photoFiles').onchange = async e => {
  const files = [...e.target.files]; e.target.value = '';
  await importPhotos(files.map(f => ({ name: f.name, getBlob: async () => f })), $('#photoLog'));
};

/* ---------------- Export / merge ---------------- */
const STATUS_TXT = { present: 'Có mặt', absent: 'Vắng' };
$('#btnExport').onclick = () => {
  if (!S.examId) return toast('Chưa có đợt thi');
  const exam = S.exams.find(e => e.id === S.examId);
  const keys = FIELDS.map(f => f[0]).filter(k => k !== 'anh' && [...S.students.values()].some(s => s[k]));
  const head = ['STT', ...keys.map(k => LABEL[k]), 'Trạng thái', 'Giờ điểm danh', 'Giám thị/Máy', 'Cách điểm danh'];
  const arr = [...S.students.values()].sort((a, b) => String(a.phong).localeCompare(String(b.phong), 'vi', { numeric: true }) || String(a.sbd).localeCompare(String(b.sbd), 'vi', { numeric: true }));
  const rows = arr.map((s, i) => [i + 1, ...keys.map(k => s[k] || ''), STATUS_TXT[s.status] || 'Vắng (chưa điểm danh)', s.checkinAt ? fmtDT(s.checkinAt) : '', s.checkinBy || '', s.method || '']);
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
  ws['!cols'] = head.map(h => ({ wch: Math.max(8, h.length + 3) })); ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: head.length - 1 } }) };
  const sumHead = [S.group === 'phong' ? 'Phòng thi' : 'Lớp', 'Tổng số', 'Có mặt', 'Vắng', 'Tỷ lệ có mặt'];
  const st = roomStats(); const sumRows = st.map(([r, o]) => [r || '(chưa xếp)', o.total, o.present, o.total - o.present, o.total ? Math.round(o.present / o.total * 1000) / 10 + '%' : '']);
  const T = st.reduce((a, [, o]) => (a.t += o.total, a.p += o.present, a), { t: 0, p: 0 });
  sumRows.push(['TỔNG', T.t, T.p, T.t - T.p, T.t ? Math.round(T.p / T.t * 1000) / 10 + '%' : '']);
  const ws2 = XLSX.utils.aoa_to_sheet([[`Đợt thi: ${exam?.name || ''}`], [`Xuất lúc: ${fmtDT(new Date().toISOString())} – ${S.settings.examiner || ''}`], [], sumHead, ...sumRows]);
  ws2['!cols'] = [{ wch: 16 }, { wch: 10 }, { wch: 10 }, { wch: 10 }, { wch: 14 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'DiemDanh'); XLSX.utils.book_append_sheet(wb, ws2, 'ThongKe');
  const safe = stripVN(exam?.name || 'dot_thi').replace(/[^A-Za-z0-9_-]+/g, '_');
  XLSX.writeFile(wb, `KetQua_DiemDanh_${safe}_${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.xlsx`);
};
function parseVNDate(s) {
  const m = String(s).match(/(\d{1,2})\/(\d{1,2})\/(\d{4})[ ,]*(\d{1,2}):(\d{2})(?::(\d{2}))?/) || String(s).match(/(\d{1,2}):(\d{2})(?::(\d{2}))?[ ,]*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return new Date().toISOString();
  let d, mo, y, h, mi, se;
  if (m[0].indexOf('/') < m[0].indexOf(':')) [, d, mo, y, h, mi, se] = m; else [, h, mi, se, d, mo, y] = m;
  return new Date(+y, +mo - 1, +d, +h, +mi, +(se || 0)).toISOString();
}
$('#mergeFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const log = $('#mergeLog'); if (!S.examId) { log.textContent = 'Chưa có đợt thi.'; return; }
  try {
    const wb = await readWorkbook(f);
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
    const h = aoa[0].map(String); const iM = h.indexOf('MSSV'), iS = h.indexOf('Trạng thái'), iT = h.indexOf('Giờ điểm danh'), iB = h.indexOf('Giám thị/Máy'), iC = h.indexOf('Cách điểm danh');
    if (iM < 0 || iS < 0) { log.textContent = '❌ File không phải file kết quả xuất từ app này.'; return; }
    let add = 0, notFound = 0; const changed = [];
    for (const r of aoa.slice(1)) {
      const s = S.students.get(normId(r[iM])); if (!s) { if (r[iM]) notFound++; continue; }
      const stt = r[iS] === 'Có mặt' ? 'present' : r[iS] === 'Vắng' ? 'absent' : null;
      if (stt === 'present') {
        const t = parseVNDate(r[iT]);
        if (s.status !== 'present' || (s.checkinAt && t < s.checkinAt)) { s.status = 'present'; s.checkinAt = t; s.checkinBy = r[iB] || ''; s.method = r[iC] || ''; changed.push(s); add++; }
      } else if (stt === 'absent' && !s.status) { s.status = 'absent'; s.checkinAt = parseVNDate(r[iT]); s.checkinBy = r[iB] || ''; changed.push(s); }
    }
    await putMany('students', changed); refreshAll();
    log.textContent = `✅ Gộp xong: cập nhật ${changed.length} sinh viên (${add} có mặt mới).` + (notFound ? `\n⚠ ${notFound} MSSV không có trong đợt thi này.` : '');
  } catch (err) { log.textContent = '❌ Lỗi: ' + (err.message || err); }
};

/* ---------------- Print QR cards ---------------- */
function qrSVG(text) { const q = qrcode(0, 'M'); q.addData(String(text)); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
$('#btnPrint').onclick = async () => {
  if (!S.examId) return toast('Chưa có đợt thi');
  const room = $('#printRoom').value;
  const arr = [...S.students.values()].filter(s => !room || s[S.group] === room)
    .sort((a, b) => String(a.phong).localeCompare(String(b.phong), 'vi', { numeric: true }) || String(a.sbd).localeCompare(String(b.sbd), 'vi', { numeric: true }));
  const exam = S.exams.find(e => e.id === S.examId);
  const parts = [];
  for (const s of arr) {
    const ph = await photoURL(s);
    parts.push(`<div class="pcard"><div class="org">${esc(S.settings.org || '')}</div><div class="t">THẺ DỰ THI – ${esc(exam?.name || '')}</div>
      <div class="bd">${ph ? `<img class="ph" src="${esc(ph)}">` : ''}<div class="inf"><div class="nm">${esc(s.hoTen)}</div>MSSV: <b>${esc(s.mssv)}</b><br>${s.ngaySinh ? 'Ngày sinh: ' + esc(s.ngaySinh) + '<br>' : ''}${s.lop ? 'Lớp: ' + esc(s.lop) + '<br>' : ''}${s.phong ? 'Phòng: <b>' + esc(s.phong) + '</b>' : ''}${s.sbd ? ' – SBD: <b>' + esc(s.sbd) + '</b>' : ''}</div></div>
      <div class="bd" style="justify-content:space-between"><div class="inf">${s.mon ? esc(s.mon) + '<br>' : ''}${esc(s.ngayThi || '')} ${esc(s.ca || '')}</div><div class="q">${qrSVG(s.mssv)}</div></div></div>`);
  }
  $('#printArea').innerHTML = `<div class="pcards">${parts.join('')}</div>`;
  const imgs = [...$('#printArea').querySelectorAll('img')];
  await Promise.all(imgs.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; })));
  window.print();
};

/* ---------------- Manage data ---------------- */
$('#btnResetAttendance').onclick = async () => {
  if (!S.examId || !confirm('Xóa toàn bộ kết quả điểm danh của đợt thi này?')) return;
  const arr = [...S.students.values()]; arr.forEach(s => { s.status = null; s.checkinAt = null; s.checkinBy = ''; s.method = ''; });
  await putMany('students', arr); refreshAll(); toast('Đã xóa kết quả điểm danh');
};
$('#btnDeleteExam').onclick = async () => {
  const ex = S.exams.find(e => e.id === S.examId);
  if (!ex || !confirm(`Xóa đợt thi "${ex.name}" và danh sách sinh viên của đợt? (Ảnh vẫn được giữ)`)) return;
  const old = await byExam(ex.id);
  await tx('students', 'readwrite', st => old.forEach(s => st.delete(s.key)));
  await idbDel('exams', ex.id); S.examId = null; await loadExams(); toast('Đã xóa đợt thi');
};

/* ---------------- Settings ---------------- */
const SET_MAP = { setOrg: 'org', setExaminer: 'examiner', setAuto: 'auto', setSound: 'sound', setVibrate: 'vibrate', setBarcode: 'barcode', setCamera: 'camera' };
function bindSettings() {
  for (const [id, k] of Object.entries(SET_MAP)) {
    const el = document.getElementById(id);
    if (el.type === 'checkbox') el.checked = !!S.settings[k]; else el.value = S.settings[k] || '';
    el.onchange = async () => {
      S.settings[k] = el.type === 'checkbox' ? el.checked : el.value.trim();
      await kvSet('settings', S.settings);
      if (k === 'barcode' || k === 'camera') { await stopScan(); scanner = null; $('#reader').innerHTML = ''; }
    };
  }
}
$('#btnLoadCams').onclick = async () => {
  try {
    const cams = await Html5Qrcode.getCameras();
    const sel = $('#setCamera');
    sel.innerHTML = '<option value="">Camera sau (mặc định)</option>' + cams.map(c => `<option value="${esc(c.id)}">${esc(c.label || c.id)}</option>`).join('');
    sel.value = S.settings.camera || '';
    toast(`Tìm thấy ${cams.length} camera`);
  } catch (err) { toast('Không truy cập được camera: ' + (err.message || err)); }
};
async function storageInfo() {
  const n = (await idbAll('photos')).length;
  let t = `Đang lưu: ${S.exams.length} đợt thi, ${n} ảnh.`;
  try { const e = await navigator.storage?.estimate(); if (e) t += ` Dung lượng dùng ~${(e.usage / 1048576).toFixed(1)} MB.`; } catch (_) {}
  $('#storageInfo').textContent = t;
}

/* ---------------- Install / SW ---------------- */
let deferredPrompt;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; $('#btnInstall').hidden = false; });
$('#btnInstall').onclick = async () => { if (!deferredPrompt) return; deferredPrompt.prompt(); await deferredPrompt.userChoice; deferredPrompt = null; $('#btnInstall').hidden = true; };
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

/* ---------------- Init ---------------- */
(async function init() {
  $('#appVersion').textContent = APP_VERSION;
  db = await openDB();
  try { await navigator.storage?.persist?.(); } catch (_) {}
  Object.assign(S.settings, await kvGet('settings', {}));
  S.examId = await kvGet('examId', null); S.room = await kvGet('room', '');
  (await tx('photos', 'readonly', st => st.getAllKeys())).forEach(k => S.photoKeys.add(k));
  bindSettings();
  await loadExams();
  if (!S.exams.length) switchTab('data');
})();
