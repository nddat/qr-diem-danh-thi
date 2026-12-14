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

/* ---------------- Khởi động ---------------- */
(async function init() {
  if (!Auth.load()) return showLogin();
  $('#app').hidden = false;
  try {
    S.me = await api('me');
    $('#who').textContent = S.me.email;
    await loadExams();
  } catch (e) { handleErr(e); }
  setInterval(flushQueue, 10000);
  setInterval(() => { if (S.exam && S.exam !== LOOKUP && !document.hidden) refreshCheckins(); }, 30000);
  updateQueueInfo();
})();

function handleErr(e) {
  if (e.auth) { $('#app').hidden = true; stopScan(); showLogin(e.message); }
  else toast(e.message, 4000);
}

/* ---------------- Đợt thi / phòng ---------------- */
async function loadExams() {
  const r = await api('exams');
  S.exams = r.exams;
  const sel = $('#examSel');
  sel.innerHTML = '<option value="">— Chọn đợt thi —</option>' + S.exams.map(e => `<option value="${esc(e.name)}">${esc(e.name)}</option>`).join('') + `<option value="${LOOKUP}">🔎 Chỉ tra cứu sinh viên (không điểm danh)</option>`;
  if (S.exam && S.exam !== LOOKUP && !S.exams.find(e => e.name === S.exam)) S.exam = '';
  sel.value = S.exam;
  if (!S.exams.length) toast('Chưa có đợt thi nào. Có thể dùng chế độ "Chỉ tra cứu".', 4000);
  await selectExam(S.exam, true);
}
async function selectExam(name, keepRoom) {
  S.exam = name; localStorage.setItem('qr_exam', name);
  if (!keepRoom) S.room = '';
  S.roster = new Map(); S.checkins = {};
  const ex = S.exams.find(e => e.name === name);
  const rs = $('#roomSel');
  rs.hidden = !ex;
  rs.innerHTML = ex ? '<option value="">— Chọn phòng thi —</option>' + ex.rooms.map(r => `<option value="${esc(r.room)}">Phòng ${esc(r.room)} (${r.total} SV)</option>`).join('') : '';
  if (ex && !ex.rooms.find(r => r.room === S.room)) S.room = '';
  rs.value = S.room;
  setResult('empty', '', name === LOOKUP ? 'Chế độ tra cứu: quét mã để xem ảnh và thông tin sinh viên.' : 'Chọn phòng thi rồi bật camera để quét.');
  if (ex) {
    $('#stat').innerHTML = '<span class="spin"></span> Đang tải danh sách...';
    try {
      const r = await api('roster', { exam: name });
      if (S.exam !== name) return;
      r.students.forEach(s => S.roster.set(normId(s.mssv), s));
      S.checkins = r.checkins || {};
    } catch (e) { handleErr(e); }
  }
  updateStat(); prefetchPhotos();
}
$('#examSel').onchange = e => selectExam(e.target.value);
$('#roomSel').onchange = e => { S.room = e.target.value; localStorage.setItem('qr_room', S.room); updateStat(); prefetchPhotos(); };

async function refreshCheckins() {
  try { const r = await api('checkins', { exam: S.exam }); S.checkins = r.checkins || {}; mergeQueued(); updateStat(); } catch (_) {}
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

/* ---------------- Ảnh ---------------- */
async function getPhotos(ids) {
  const need = ids.filter(i => !S.photos.has(i));
  for (let i = 0; i < need.length; i += 15) {
    const r = await api('photos', { ids: need.slice(i, i + 15) });
    for (const [k, v] of Object.entries(r.photos || {})) S.photos.set(normId(k), v);
    need.slice(i, i + 15).forEach(k => { if (!S.photos.has(k)) S.photos.set(k, ''); });
  }
}
let prefetchRun = 0;
async function prefetchPhotos() {
  if (!S.room) return; const run = ++prefetchRun;
  const ids = roomList().filter(s => s.photo).map(s => normId(s.mssv)).filter(i => !S.photos.has(i));
  for (let i = 0; i < ids.length && run === prefetchRun; i += 15) { try { await getPhotos(ids.slice(i, i + 15)); } catch (_) { return; } }
}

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
  try {
    const r = await api('checkin', req, { timeout: 20000 });
    S.checkins[id] = r.prior || S.checkins[id];
    if (r.duplicate) {
      beep('err'); updateStat();
      if (S.current === id) handleCode(id);
      toast('Sinh viên này vừa được điểm danh ở máy khác!', 5000);
    }
  } catch (e) {
    if (e.auth) return handleErr(e);
    queue.push(req); saveQueue(); toast('Mất kết nối – đã lưu tạm, sẽ tự gửi lại', 3500);
  }
  updateStat();
}
function saveQueue() { localStorage.setItem('qr_queue', JSON.stringify(queue)); updateQueueInfo(); }
function updateQueueInfo() { const q = $('#queueInfo'); q.hidden = !queue.length; q.textContent = `⏳ ${queue.length} lượt điểm danh chờ gửi lên máy chủ`; }
let flushing = false;
async function flushQueue() {
  if (flushing || !queue.length || !Auth.token) return; flushing = true;
  try {
    while (queue.length) { const r = await api('checkin', { ...queue[0], force: false }, { timeout: 20000 }); const q = queue.shift(); saveQueue(); if (r.duplicate) toast(`MSSV ${q.mssv} đã được điểm danh trước đó ở máy khác`, 4000); }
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
  <p><button class="btn ghost wide" id="btnReload">↻ Tải lại danh sách</button></p>
  <p><button class="btn ghost wide" id="btnLogout">Đăng xuất</button></p><p class="hint">Phiên bản 2.1.0</p>`);
document.addEventListener('click', e => {
  if (e.target.id === 'btnLogout') { Auth.logout(); location.reload(); }
  if (e.target.id === 'btnReload') { $('#modal').hidden = true; loadExams().catch(handleErr); }
});
function showModal(html) { $('#modalBody').innerHTML = html; $('#modal').hidden = false; }
$('#modalClose').onclick = () => $('#modal').hidden = true;
$('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').hidden = true; };
