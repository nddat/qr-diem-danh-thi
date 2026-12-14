/* App giám thị: quét QR trên danh sách dự thi → hiện ảnh + thông tin → xác nhận đúng người */
'use strict';
const LOOKUP = '__lookup__';
const S = {
  me: null, exams: [], exam: localStorage.getItem('qr_exam') || '', room: localStorage.getItem('qr_room') || '',
  roster: new Map(), checkins: {}, photos: new Map(), current: null,
};
const queue = JSON.parse(localStorage.getItem('qr_queue') || '[]');
const pad = n => String(n).padStart(2, '0');
const fmtTime = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/* ---------------- Bộ nhớ trên máy (IndexedDB): ảnh + danh sách, mở lại không phải tải lại ---------------- */
const Store = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise(res => {
      try {
        const r = indexedDB.open('diem-danh-thi', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('photos'); r.result.createObjectStore('kv'); };
        r.onsuccess = () => { this.db = r.result; res(this.db); };
        r.onerror = () => res(null);
      } catch (_) { res(null); }
    });
  },
  async get(store, key) { const db = await this.open(); if (!db) return undefined; return new Promise(res => { const q = db.transaction(store).objectStore(store).get(key); q.onsuccess = () => res(q.result); q.onerror = () => res(undefined); }); },
  async getMany(store, keys) { const db = await this.open(); const out = {}; if (!db) return out; return new Promise(res => { const st = db.transaction(store).objectStore(store); let n = keys.length; if (!n) res(out); keys.forEach(k => { const q = st.get(k); q.onsuccess = () => { if (q.result !== undefined) out[k] = q.result; if (--n === 0) res(out); }; q.onerror = () => { if (--n === 0) res(out); }; }); }); },
  async put(store, key, val) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); t.objectStore(store).put(val, key); t.oncomplete = res; t.onerror = res; }); },
  async putMany(store, obj) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); const st = t.objectStore(store); for (const [k, v] of Object.entries(obj)) st.put(v, k); t.oncomplete = res; t.onerror = res; }); },
  async del(store, keys) { const db = await this.open(); if (!db) return; return new Promise(res => { const t = db.transaction(store, 'readwrite'); keys.forEach(k => t.objectStore(store).delete(k)); t.oncomplete = res; t.onerror = res; }); },
};
try { navigator.storage?.persist?.(); } catch (_) {}

/* ---------------- Khởi động ---------------- */
(async function init() {
  if (!Auth.load()) return showLogin();
  $('#app').hidden = false;
  // Hiện ngay dữ liệu đã lưu trên máy (nếu có), rồi cập nhật từ máy chủ ở chế độ nền
  const cachedExams = await Store.get('kv', 'exams');
  if (cachedExams) { S.exams = cachedExams; renderExams(); selectExam(S.exam, true, true); }
  try { S.me = JSON.parse(localStorage.getItem('qr_me') || 'null'); if (S.me) $('#who').textContent = S.me.email; } catch (_) {}
  try {
    S.me = await api('me'); localStorage.setItem('qr_me', JSON.stringify(S.me));
    $('#who').textContent = S.me.email;
    await loadExams(!!cachedExams);
  } catch (e) {
    if (e.net && cachedExams) toast('Chưa kết nối được máy chủ – đang dùng dữ liệu đã lưu trên máy. Kết quả sẽ tự gửi khi có mạng.', 5000);
    else handleErr(e);
  }
  setInterval(flushQueue, 8000);
  setInterval(() => { if (S.exam && S.exam !== LOOKUP && !document.hidden) refreshCheckins(); }, 20000);
  updateQueueInfo(); flushQueue();
})();

function handleErr(e) {
  if (e.auth) { $('#app').hidden = true; stopScan(); showLogin(e.message); }
  else toast(e.message, 4000);
}

/* ---------------- Đợt thi / phòng ---------------- */
function renderExams() {
  const sel = $('#examSel');
  sel.innerHTML = '<option value="">— Chọn đợt thi —</option>' + S.exams.map(e => `<option value="${esc(e.name)}">${esc(e.name)}</option>`).join('') + `<option value="${LOOKUP}">🔎 Chỉ tra cứu sinh viên (không điểm danh)</option>`;
  if (S.exam && S.exam !== LOOKUP && !S.exams.find(e => e.name === S.exam)) S.exam = '';
  sel.value = S.exam;
}
async function loadExams(quiet) {
  const r = await api('exams');
  const changed = JSON.stringify(r.exams) !== JSON.stringify(S.exams);
  S.exams = r.exams; Store.put('kv', 'exams', r.exams);
  if (!S.exams.length) toast('Chưa có đợt thi nào. Có thể dùng chế độ "Chỉ tra cứu".', 4000);
  if (changed || !quiet) { renderExams(); await selectExam(S.exam, true); }
  else await loadRoster(S.exam); // cập nhật danh sách + kết quả điểm danh mới nhất ở chế độ nền
}
function renderRooms(ex) {
  const rs = $('#roomSel');
  rs.hidden = !ex;
  rs.innerHTML = ex ? '<option value="">— Chọn phòng thi —</option>' + ex.rooms.map(r => `<option value="${esc(r.room)}">Phòng ${esc(r.room)} (${r.total} SV)</option>`).join('') : '';
  if (ex && !ex.rooms.find(r => r.room === S.room)) S.room = '';
  rs.value = S.room;
}
async function selectExam(name, keepRoom, cacheOnly) {
  S.exam = name; localStorage.setItem('qr_exam', name);
  if (!keepRoom) S.room = '';
  S.roster = new Map(); S.checkins = {};
  const ex = S.exams.find(e => e.name === name);
  renderRooms(ex);
  setResult('empty', '', name === LOOKUP ? 'Chế độ tra cứu: quét mã để xem ảnh và thông tin sinh viên.' : 'Chọn phòng thi rồi bật camera / máy quét để quét.');
  if (ex) {
    const cached = await Store.get('kv', 'roster:' + name);
    if (cached && S.exam === name) applyRoster(cached);
    if (!cached) $('#stat').innerHTML = '<span class="spin"></span> Đang tải danh sách...';
    if (!cacheOnly) await loadRoster(name);
  }
  updateStat(); prefetchPhotos();
}
function applyRoster(r) {
  S.roster = new Map(); r.students.forEach(s => S.roster.set(normId(s.mssv), s));
  S.checkins = r.checkins || {}; mergeQueued();
}
async function loadRoster(name) {
  if (!name || name === LOOKUP) return;
  try {
    const r = await api('roster', { exam: name });
    Store.put('kv', 'roster:' + name, { students: r.students, checkins: r.checkins });
    if (S.exam !== name) return;
    applyRoster(r); updateStat(); prefetchPhotos();
  } catch (e) { if (e.auth) handleErr(e); else if (!S.roster.size) toast(e.message, 4000); }
}
$('#examSel').onchange = e => selectExam(e.target.value);
$('#roomSel').onchange = e => { S.room = e.target.value; localStorage.setItem('qr_room', S.room); updateStat(); prefetchPhotos(); };

async function refreshCheckins() {
  try {
    const r = await api('checkins', { exam: S.exam }); S.checkins = r.checkins || {}; mergeQueued(); updateStat();
    const c = await Store.get('kv', 'roster:' + S.exam); if (c) { c.checkins = r.checkins; Store.put('kv', 'roster:' + S.exam, c); }
  } catch (_) {}
}
function mergeQueued() { for (const q of queue) if (q.exam === S.exam) (S.checkins[q.mssv] = S.checkins[q.mssv] || []).push({ time: fmtTime(new Date(q.at)), room: q.room, result: q.result, by: S.me?.email, pending: true }); }

/** Trạng thái hiện tại của SV: lần "Có mặt" còn hiệu lực (chưa bị Hủy) */
function activeCheckin(id) {
  const l = S.checkins[id] || []; let n = 0, last = null;
  for (const c of l) { if (c.result === 'Có mặt') { n++; last = c; } else if (c.result === 'Hủy') n--; }
  return n > 0 ? last : null;
}
function badMark(id) { return (S.checkins[id] || []).filter(c => c.result === 'Không đúng người').pop(); }
function roomList() { return [...S.roster.values()].filter(s => !S.room || s.phong === S.room).sort((a, b) => cmpNum(a.sbd, b.sbd) || cmpNum(a.mssv, b.mssv)); }
function updateStat() {
  if (S.exam === LOOKUP || !S.exam) { $('#stat').textContent = S.exam === LOOKUP ? 'Chế độ tra cứu' : ''; $('#btnList').hidden = true; return; }
  $('#btnList').hidden = false;
  const l = roomList(); const p = l.filter(s => activeCheckin(normId(s.mssv))).length;
  $('#stat').innerHTML = `${S.room ? 'Phòng ' + esc(S.room) : 'Tất cả phòng'}: có mặt <b>${p}</b> / ${l.length}`;
}

/* ---------------- Ảnh: bộ nhớ → máy → máy chủ (song song) ---------------- */
async function fetchPhotoBatch(ids) {
  const r = await api('photos', { ids }, { timeout: 60000 });
  const got = {};
  for (const [k, v] of Object.entries(r.photos || {})) { const id = normId(k); S.photos.set(id, v); got[id] = v; }
  ids.forEach(k => { if (!S.photos.has(k)) S.photos.set(k, ''); });
  if (Object.keys(got).length) await Store.putMany('photos', got);
}
async function getPhotos(ids) {
  let need = ids.filter(i => !S.photos.get(i));
  if (!need.length) return;
  const local = await Store.getMany('photos', need);
  for (const [k, v] of Object.entries(local)) S.photos.set(k, v);
  need = need.filter(i => !local[i]);
  for (let i = 0; i < need.length; i += 10) await fetchPhotoBatch(need.slice(i, i + 10));
}
let prefetchRun = 0;
async function prefetchPhotos() {
  const box = $('#prefetch');
  if (!S.room || S.exam === LOOKUP || !S.roster.size) { box.hidden = true; return; }
  const run = ++prefetchRun;
  const all = roomList().filter(s => s.photo).map(s => normId(s.mssv));
  const local = await Store.getMany('photos', all.filter(i => !S.photos.get(i)));
  for (const [k, v] of Object.entries(local)) S.photos.set(k, v);
  let need = all.filter(i => !S.photos.get(i));
  const show = () => {
    const done = all.length - need.length;
    box.hidden = false;
    box.className = 'prefetch' + (need.length ? '' : ' ok');
    box.innerHTML = need.length
      ? `<span class="spin"></span> Đang tải trước ảnh phòng ${esc(S.room)}: <b>${done}/${all.length}</b> – có thể quét ngay, ảnh nào chưa tải sẽ tải khi quét`
      : `✅ Đã tải sẵn ${all.length} ảnh phòng ${esc(S.room)} – quét hiện ngay, không cần chờ mạng`;
  };
  show();
  // 3 luồng song song, mỗi luồng 10 ảnh/lần
  const batches = []; for (let i = 0; i < need.length; i += 10) batches.push(need.slice(i, i + 10));
  let failed = false;
  const worker = async () => {
    while (batches.length && run === prefetchRun) {
      const b = batches.shift();
      try { await fetchPhotoBatch(b); } catch (e) { failed = true; if (e.auth) return handleErr(e); }
      need = all.filter(i => !S.photos.has(i)); if (run === prefetchRun) show();
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (run !== prefetchRun) return;
  need = all.filter(i => !S.photos.get(i) && !S.photos.has(i));
  show();
  if (failed) box.innerHTML += ' <button class="btn ghost sm" id="btnRetryPhotos">Tải lại ảnh còn thiếu</button>';
}
document.addEventListener('click', e => { if (e.target.id === 'btnRetryPhotos') { [...S.photos.entries()].forEach(([k, v]) => { if (!v) S.photos.delete(k); }); prefetchPhotos(); } });

/* ---------------- Camera ---------------- */
let scanner = null, scanning = false, facing = 'environment', lastCode = '', lastAt = 0, wakeLock = null;
async function startScan() {
  if (scanning) return;
  if (!S.exam) return toast('Hãy chọn đợt thi trước');
  if (S.exam !== LOOKUP && !S.room) return toast('Hãy chọn phòng thi trước');
  scanner = scanner || new Html5Qrcode('reader', { formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE, Html5QrcodeSupportedFormats.CODE_128], verbose: false, experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
  try {
    await scanner.start({ facingMode: facing }, { fps: 12, qrbox: (w, h) => { const m = Math.floor(Math.min(w, h) * 0.7); return { width: m, height: m }; } }, onScan, () => {});
    scanning = true; $('#btnCam').textContent = '⏸ Tắt camera';
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch (_) {}
  } catch (err) {
    showModal(`<h3>Không mở được camera</h3><p>${esc(err?.message || err)}</p><p class="hint">Hãy cho phép quyền Camera. iPhone: Cài đặt → Safari → Camera → Cho phép. Android: bấm biểu tượng ổ khóa cạnh địa chỉ web → Quyền → Camera.</p>`);
  }
}
async function stopScan() {
  if (!scanning) return;
  try { await scanner.stop(); } catch (_) {}
  scanning = false; $('#btnCam').textContent = '▶ Bật camera';
  try { await wakeLock?.release(); } catch (_) {} wakeLock = null;
}
$('#btnCam').onclick = () => scanning ? stopScan() : startScan();
$('#btnFlip').onclick = async () => { facing = facing === 'environment' ? 'user' : 'environment'; await stopScan(); startScan(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) stopScan(); });

function onScan(text) {
  const now = Date.now();
  if (text === lastCode && now - lastAt < 4000) return;
  lastCode = text; lastAt = now;
  handleCode(text);
}
function parseCode(text) {
  const t = String(text).trim();
  try { const j = JSON.parse(t); const v = j.mssv || j.MSSV || j.id; if (v) return normId(v); } catch (_) {}
  try { const u = new URL(t); for (const k of ['mssv', 'id', 'ma']) { const v = u.searchParams.get(k); if (v) return normId(v); } } catch (_) {}
  return normId(t.split(/[|;,\s]/)[0]);
}
$('#manualForm').onsubmit = e => {
  e.preventDefault(); const v = $('#manualInput').value.trim(); if (!v) return;
  $('#manualInput').value = ''; if (!gunMode) $('#manualInput').blur();
  if (!S.exam) return toast('Hãy chọn đợt thi trước');
  if (S.exam !== LOOKUP && !S.room) return toast('Hãy chọn phòng thi trước');
  const id = normId(v);
  const bySbd = [...S.roster.values()].find(s => normId(s.sbd) === id && (!S.room || s.phong === S.room));
  handleCode(bySbd && !S.roster.has(id) ? bySbd.mssv : id, 'gõ tay');
  gunFocus();
};

/* ---------------- Chế độ máy quét (USB/Bluetooth – hoạt động như bàn phím) ---------------- */
let gunMode = localStorage.getItem('qr_mode') ? localStorage.getItem('qr_mode') === 'gun' : matchMedia('(pointer:fine)').matches && innerWidth >= 900;
function setMode(gun) {
  gunMode = gun; localStorage.setItem('qr_mode', gun ? 'gun' : 'cam');
  document.body.classList.toggle('gun', gun);
  $('#modeCam').classList.toggle('on', !gun); $('#modeGun').classList.toggle('on', gun);
  $('#camBox').hidden = gun; $('#gunBox').hidden = !gun;
  $('#manualInput').placeholder = gun ? 'Mã từ máy quét hiện ở đây (hoặc gõ MSSV/SBD + Enter)' : 'Gõ MSSV / SBD nếu không quét được';
  if (gun) { stopScan(); gunFocus(); }
}
function gunFocus() { if (gunMode && $('#modal').hidden) setTimeout(() => { const i = $('#manualInput'); if (document.activeElement !== i) i.focus({ preventScroll: true }); }, 0); }
$('#modeCam').onclick = () => setMode(false);
$('#modeGun').onclick = () => setMode(true);
$('#gunStatus').onclick = gunFocus;
// Máy quét gõ rất nhanh rồi Enter/Tab. Nếu đang ở ô khác (ví dụ ô chọn phòng) thì chuyển ký tự vào ô nhập mã để không làm đổi lựa chọn.
const kb = { t: [] };
document.addEventListener('keydown', e => {
  if (!gunMode || !$('#app') || $('#app').hidden) return;
  const inp = $('#manualInput'), a = document.activeElement;
  if (e.key === 'F2' || e.key === 'F4') {
    const btns = [...document.querySelectorAll('#result .actions .btn')];
    const want = e.key === 'F2' ? /ĐÚNG NGƯỜI|Vẫn cho vào/ : /KHÔNG ĐÚNG|Không đúng/i;
    const b = btns.find(x => want.test(x.textContent)); if (b) { e.preventDefault(); b.click(); }
    return;
  }
  if (a === inp) {
    if (e.key === 'Tab' && inp.value.trim()) { e.preventDefault(); $('#manualForm').requestSubmit(); }
    return;
  }
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes(a.type)))) return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  if (e.key.length === 1) { e.preventDefault(); if (!$('#modal').hidden) $('#modal').hidden = true; inp.focus({ preventScroll: true }); inp.value += e.key; }
  else if ((e.key === 'Enter' || e.key === 'Tab') && inp.value.trim()) { e.preventDefault(); $('#manualForm').requestSubmit(); }
}, true);
// Máy quét không gửi Enter: tự tra khi chuỗi được gõ rất nhanh (< 50 ms/ký tự) rồi dừng
$('#manualInput').addEventListener('input', () => {
  if (!gunMode) return;
  const now = performance.now(); kb.t.push(now); kb.t = kb.t.slice(-8);
  clearTimeout(kb.timer);
  const fast = kb.t.length >= 6 && kb.t.slice(1).every((t, i) => t - kb.t[i] < 50);
  if (fast) kb.timer = setTimeout(() => { if ($('#manualInput').value.trim().length >= 4) { kb.t = []; $('#manualForm').requestSubmit(); } }, 250);
});
setInterval(() => {
  if (!gunMode) return;
  const ok = document.hasFocus();
  const g = $('#gunStatus'); g.classList.toggle('off', !ok);
  g.textContent = ok ? '🟢 Sẵn sàng – hãy quét mã QR trên danh sách bằng máy quét' : '🔴 Cửa sổ app chưa được chọn – bấm vào đây rồi quét lại';
}, 700);
$('#examSel').addEventListener('change', gunFocus);
$('#roomSel').addEventListener('change', gunFocus);
$('#modalClose').addEventListener('click', gunFocus);
setMode(gunMode);

/* ---------------- Âm thanh ---------------- */
let actx;
function beep(kind) {
  if (navigator.vibrate) navigator.vibrate(kind === 'ok' ? 80 : [150, 80, 150]);
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const seq = kind === 'ok' ? [[1046, .12]] : kind === 'warn' ? [[520, .15], [780, .15]] : [[300, .2], [220, .3]];
    let t = actx.currentTime;
    for (const [f, d] of seq) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = f; o.type = 'square'; g.gain.value = .08; o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + d); t += d + .05; }
  } catch (_) {}
}

/* ---------------- Xử lý mã quét ---------------- */
async function handleCode(text, method = 'QR') {
  const id = parseCode(text);
  if (S.exam === LOOKUP) return lookupOnly(id);
  S.current = id;
  let st = S.roster.get(id);
  if (!st) {
    beep('err');
    setResult('err', 'KHÔNG CÓ TRONG DANH SÁCH DỰ THI', `<p class="center">Mã: <b>${esc(id)}</b></p><p class="center"><span class="spin"></span> Đang tra cứu...</p>`);
    try {
      const r = await api('lookup', { mssv: id, exam: S.exam });
      if (S.current !== id) return;
      if (!r.student) return setResult('err', 'MÃ KHÔNG HỢP LỆ', `<p class="center">Không tìm thấy sinh viên có mã <b>${esc(id)}</b>.</p>`);
      await renderStudent(r.student, 'err', 'KHÔNG CÓ TÊN TRONG ĐỢT THI NÀY', '<p class="hint center">Sinh viên không thuộc danh sách dự thi của đợt này. Không cho vào phòng, báo cán bộ phụ trách.</p>');
    } catch (e) { handleErr(e); }
    return;
  }
  S.current = id;
  const act = activeCheckin(id);
  if (act) {
    beep('err');
    return renderStudent(st, 'dup', `⚠ ĐÃ ĐƯỢC ĐIỂM DANH LÚC ${esc(String(act.time).slice(-8, -3) || act.time)}`,
      `<div class="prior">Đã điểm danh: <b>${esc(act.time)}</b> – phòng <b>${esc(act.room)}</b> – ${esc(act.by || '')}.<br>Nếu người trước mặt không phải người đã vào phòng: <b>nghi thi hộ</b>, kiểm tra lại.</div>`,
      [['↺ Hủy điểm danh', 'ghost', () => record(st, 'Hủy')], ['✖ Không đúng người', 'err', () => record(st, 'Không đúng người')]]);
  }
  if (st.phong && S.room && st.phong !== S.room) {
    beep('warn');
    return renderStudent(st, 'warn', `SAI PHÒNG – SV THI PHÒNG ${esc(st.phong)}`, '<p class="hint center">Hướng dẫn sinh viên đến đúng phòng thi.</p>',
      [['✖ Không đúng người', 'err', () => record(st, 'Không đúng người')], ['Vẫn cho vào phòng này', 'ghost', () => record(st, 'Có mặt')]]);
  }
  beep('ok');
  const bad = badMark(id);
  renderStudent(st, 'ok', 'CÓ TRONG DANH SÁCH – SO KHUÔN MẶT', bad ? `<div class="prior">Lưu ý: đã từng ghi "Không đúng người" lúc ${esc(bad.time)} (${esc(bad.by || '')}).</div>` : '',
    [['✔ ĐÚNG NGƯỜI', 'ok big', () => record(st, 'Có mặt')], ['✖ KHÔNG ĐÚNG', 'err big', () => record(st, 'Không đúng người')]]);
}

async function lookupOnly(id) {
  S.current = id;
  setResult('info', 'ĐANG TRA CỨU...', '<p class="center"><span class="spin"></span></p>');
  try {
    const r = await api('lookup', { mssv: id, exam: '' });
    if (S.current !== id) return;
    if (!r.student) { beep('err'); return setResult('err', 'KHÔNG TÌM THẤY', `<p class="center">Không có sinh viên mã <b>${esc(id)}</b>.</p>`); }
    beep('ok'); renderStudent(r.student, 'info', 'THÔNG TIN SINH VIÊN', '');
  } catch (e) { handleErr(e); }
}

function setResult(cls, banner, html) {
  const box = $('#result'); box.className = 'result ' + cls;
  box.innerHTML = cls === 'empty' ? `<div class="placeholder">${html}</div>` : `<div class="banner">${banner}</div>${html}`;
}
async function renderStudent(st, cls, banner, extra = '', actions = []) {
  const id = normId(st.mssv); S.current = id;
  const rows = [['Ngày sinh', st.ngaySinh], ['Lớp', st.lop], ['Ngành', st.nganh], ['Khoa', st.khoa], ['Khóa học', st.khoaHoc], ['Phòng thi', st.phong], ['SBD', st.sbd]]
    .filter(r => r[1]).map(r => `<tr><td>${r[0]}</td><td><b>${esc(r[1])}</b></td></tr>`).join('');
  const photoHTML = () => {
    const p = S.photos.get(id);
    return p ? `<img class="photo" src="${p}" alt="Ảnh sinh viên">` : `<div class="photo">${st.photo && p === undefined ? '<span class="spin"></span>' : 'Chưa có ảnh'}</div>`;
  };
  const draw = () => {
    setResult(cls, banner, `<div class="stu">${photoHTML()}<div class="inf"><h2>${esc(st.hoTen)}</h2><div class="id">${esc(id)}</div><table>${rows}</table></div></div>${extra}<div class="actions"></div>`);
    const a = $('#result .actions');
    actions.forEach(([label, k, fn]) => { const b = document.createElement('button'); b.className = 'btn ' + k; b.textContent = label; b.onclick = () => { fn(); gunFocus(); }; a.appendChild(b); });
  };
  draw();
  if (st.photo && !S.photos.has(id)) {
    try { await getPhotos([id]); } catch (e) { S.photos.set(id, ''); }
    if (S.current === id) $('#result .photo').outerHTML = photoHTML();
  }
}

/* ---------------- Ghi điểm danh ---------------- */
async function record(st, result) {
  const id = normId(st.mssv);
  const req = { exam: S.exam, room: S.room, mssv: id, hoTen: st.hoTen, result, at: new Date().toISOString() };
  const local = { time: fmtTime(new Date()), room: S.room, result, by: S.me?.email };
  (S.checkins[id] = S.checkins[id] || []).push(local);
  updateStat();
  const msg = { 'Có mặt': 'ĐÃ CHO VÀO PHÒNG', 'Không đúng người': 'ĐÃ GHI: KHÔNG ĐÚNG NGƯỜI – LẬP BIÊN BẢN', 'Hủy': 'ĐÃ HỦY ĐIỂM DANH' }[result];
  const cls = result === 'Có mặt' ? 'done' : result === 'Hủy' ? 'info' : 'err';
  if (S.current === id) { const box = $('#result'); box.className = 'result ' + cls; box.querySelector('.banner').textContent = '✔ ' + msg; box.querySelector('.actions').innerHTML = ''; }
  // Lưu vào hàng đợi trên máy TRƯỚC, rồi gửi nền → không mất kết quả kể cả khi tắt app / mất mạng ngay sau khi bấm
  queue.push(req); saveQueue(); flushQueue();
}
function saveQueue() { localStorage.setItem('qr_queue', JSON.stringify(queue)); updateQueueInfo(); }
function updateQueueInfo() { const q = $('#queueInfo'); q.hidden = !queue.length; q.textContent = `⏳ ${queue.length} lượt điểm danh chờ gửi lên máy chủ`; }
let flushing = false;
async function flushQueue() {
  if (flushing || !queue.length || !Auth.token) return; flushing = true;
  try {
    while (queue.length) {
      const q = queue[0];
      const r = await api1('checkin', { ...q, force: false }, { timeout: 25000 });
      queue.shift(); saveQueue();
      if (q.exam === S.exam && r.prior) { S.checkins[q.mssv] = r.prior.concat(queue.filter(x => x.exam === q.exam && x.mssv === q.mssv).map(x => ({ time: fmtTime(new Date(x.at)), room: x.room, result: x.result, by: S.me?.email, pending: true }))); updateStat(); }
      if (r.duplicate) {
        beep('err'); toast(`⚠ MSSV ${q.mssv} đã được điểm danh trước đó (máy khác) – kiểm tra thi hộ!`, 6000);
        if (S.current === q.mssv) handleCode(q.mssv);
      }
    }
  } catch (e) { if (e.auth) handleErr(e); }
  flushing = false;
}

/* ---------------- Danh sách phòng ---------------- */
$('#btnList').onclick = () => {
  const l = roomList();
  const html = l.map((s, i) => {
    const id = normId(s.mssv); const a = activeCheckin(id); const b = !a && badMark(id);
    return `<div class="srow ${a ? 'present' : b ? 'bad' : ''}"><div class="n">${esc(s.sbd || i + 1)}</div><div class="m"><b>${esc(s.hoTen)}</b><br><span class="hint">${esc(id)} · ${esc(s.lop || '')}</span></div><div class="s">${a ? '✔ ' + esc(String(a.time).slice(-8, -3)) : b ? '✖ Sai người' : ''}</div></div>`;
  }).join('');
  const p = l.filter(s => activeCheckin(normId(s.mssv))).length;
  showModal(`<h3>Phòng ${esc(S.room || 'tất cả')} – có mặt ${p}/${l.length}</h3>${html || '<p class="hint">Không có sinh viên.</p>'}`);
};

/* ---------------- Menu ---------------- */
$('#btnMenu').onclick = () => showModal(`<h3>Tài khoản</h3><p>${esc(S.me?.email || '')}${S.me?.role === 'admin' ? ' (quản trị)' : ''}</p>
  ${S.me?.role === 'admin' ? '<p><a class="btn wide" href="admin.html">⚙️ Trang quản trị</a></p>' : ''}
  <p><button class="btn ghost wide" id="btnReload">↻ Tải lại danh sách và ảnh phòng này</button></p>
  <p><button class="btn ghost wide" id="btnLogout">Đăng xuất</button></p><p class="hint">Phiên bản 2.2.0</p>`);
document.addEventListener('click', e => {
  if (e.target.id === 'btnLogout') { Auth.logout(); location.reload(); }
  if (e.target.id === 'btnReload') {
    $('#modal').hidden = true;
    const ids = roomList().map(x => normId(x.mssv)); ids.forEach(i => S.photos.delete(i));
    Store.del('photos', ids).then(() => loadExams().catch(handleErr));
  }
});
function showModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
$('#modalClose').onclick = () => $('#modal').hidden = true;
$('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };
