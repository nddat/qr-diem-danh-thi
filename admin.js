/* Trang quản trị: tải dữ liệu SV + ảnh, tạo đợt thi, in danh sách dự thi có QR */
'use strict';
let ME = null, EXAMS = [], GTS = [], PC = null; const PCMAP = {};

(async function init() {
  if (!Auth.load()) return showLogin();
  try {
    ME = await api('me');
    if (ME.role !== 'admin') { showLogin('Tài khoản ' + ME.email + ' không có quyền quản trị. Thêm email vào dòng QUAN_TRI trong sheet CauHinh.'); return; }
    $('#app').hidden = false; $('#who').textContent = ME.email;
    $('#sheetLink').href = ME.sheetUrl; $('#prOrg').value = ME.org || '';
    renderShare();
    await refresh();
  } catch (e) { if (e.auth) showLogin(e.message); else { showLogin('❌ ' + e.message); $('#checkLog2').textContent = await checkServer(); } }
})();
$('#btnCheck2').onclick = async () => { $('#checkLog2').textContent = 'Đang kiểm tra...'; $('#checkLog2').textContent = await checkServer(); };
$('#btnCheck').onclick = async () => { $('#checkLog').textContent = 'Đang kiểm tra...'; $('#checkLog').textContent = await checkServer(); };

async function refresh() {
  let r;
  try { r = await api('exams'); } catch (e) { $('#overview').textContent = '❌ ' + e.message; throw e; }
  EXAMS = r.exams;
  $('#overview').innerHTML = `Sinh viên trên hệ thống: <b>${r.students}</b> · Số đợt thi: <b>${EXAMS.length}</b>`;
  const opts = EXAMS.map(e => `<option value="${esc(e.name)}">${esc(e.name)} (${e.total} SV)</option>`).join('');
  const cur = $('#prExam').value;
  $('#prExam').innerHTML = opts || '<option value="">(Chưa có đợt thi)</option>';
  if (EXAMS.find(e => e.name === cur)) $('#prExam').value = cur;
  fillRooms();
  const curPc = $('#pcExam').value;
  $('#pcExam').innerHTML = opts || '<option value="">(Chưa có đợt thi)</option>';
  if (EXAMS.find(e => e.name === curPc)) $('#pcExam').value = curPc;
  loadPc();
  $('#examMgr').innerHTML = EXAMS.length ? EXAMS.map(e => `<div class="srow"><div class="m"><b>${esc(e.name)}</b><br><span class="hint">${e.total} SV · ${e.rooms.length} phòng: ${e.rooms.map(r => esc(r.room) + ' (' + r.total + ')').join(', ')}</span></div><button class="btn err sm" data-del="${esc(e.name)}">Xóa</button></div>`).join('') : '<p class="hint">Chưa có đợt thi.</p>';
  $('#examMgr').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm(`Xóa danh sách dự thi của đợt "${b.dataset.del}"? (Kết quả điểm danh trong sheet DiemDanh vẫn giữ)`)) return;
    try { await api('deleteExam', { exam: b.dataset.del }); toast('Đã xóa'); refresh(); } catch (e) { toast(e.message, 5000); }
  });
}
function fillRooms() {
  const ex = EXAMS.find(e => e.name === $('#prExam').value);
  $('#prRoom').innerHTML = '<option value="">Tất cả phòng (mỗi phòng 1 danh sách)</option>' + (ex ? ex.rooms.map(r => `<option value="${esc(r.room)}">Phòng ${esc(r.room)} (${r.total} SV)</option>`).join('') : '');
}
$('#prExam').onchange = fillRooms;

function renderShare() {
  const u = ME.loginUrl;
  if (!u) { $('#shareBox').innerHTML = '<p class="hint">Chưa có URL_DANG_NHAP trong sheet CauHinh.</p>'; return; }
  $('#shareBox').innerHTML = `<div style="width:220px;margin:auto">${qrSVG(u, 4)}</div><p style="word-break:break-all;font-size:13px">${esc(u)}</p><button class="btn ghost" id="btnCopy">📋 Sao chép đường dẫn</button>`;
  $('#btnCopy').onclick = async () => { try { await navigator.clipboard.writeText(u); toast('Đã sao chép'); } catch (_) { prompt('Sao chép đường dẫn:', u); } };
}

/* ---------------- 1. Dữ liệu sinh viên ---------------- */
function logTo(el) { return msg => { el.textContent += (el.textContent ? '\n' : '') + msg; el.scrollTop = 1e9; }; }
async function uploadStudents(list, log) {
  const rows = list.map(s => ({ mssv: s.mssv, hoTen: s.hoTen, ngaySinh: s.ngaySinh, lop: s.lop, nganh: s.nganh, khoa: s.khoa, khoaHoc: s.khoaHoc }));
  let added = 0, updated = 0;
  for (let i = 0; i < rows.length; i += 400) {
    const r = await api('uploadStudents', { rows: rows.slice(i, i + 400) }, { timeout: 300000 });
    added += r.added; updated += r.updated;
    log(`  … đã gửi ${Math.min(i + 400, rows.length)}/${rows.length}`);
  }
  return { added, updated };
}
async function uploadPhotoMap(photos, log, prog) {
  const ids = [...photos.keys()]; let saved = 0; const missing = [], failed = [];
  prog.hidden = false; prog.max = ids.length; prog.value = 0;
  const BATCH = 20;
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = {};
    for (const id of ids.slice(i, i + BATCH)) { const b64 = await photoToBase64(photos.get(id)); if (b64) part[id] = b64; else failed.push(id); }
    let r, tries = 0;
    while (true) {
      try { r = await api('uploadPhotos', { photos: part }, { timeout: 300000 }); break; }
      catch (e) { if (e.auth || ++tries >= 3) throw e; log(`  ⚠ ${e.message} – thử lại...`); await new Promise(z => setTimeout(z, 3000)); }
    }
    saved += r.saved; missing.push(...r.missing);
    prog.value = Math.min(i + BATCH, ids.length);
    if ((i / BATCH) % 5 === 0) log(`  … ảnh ${Math.min(i + BATCH, ids.length)}/${ids.length}`);
  }
  return { saved, missing, failed };
}

$('#svFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const box = $('#svLog'); box.textContent = ''; const log = logTo(box);
  try {
    log(`Đang đọc "${f.name}"...`);
    const info = await readStudentExcel(f);
    log(`✓ ${info.students.length} sinh viên (sheet "${info.sheet}"). Cột: ${info.recognized.join(', ')}`);
    if (info.dup.length) log(`⚠ MSSV bị trùng, chỉ lấy dòng đầu: ${info.dup.join('; ')}`);
    let photos = new Map();
    if ($('#svPhotos').checked) { photos = await readEmbeddedPhotos(info, log); log(`✓ Tìm thấy ${photos.size} ảnh trong file. ${info.students.length - photos.size} SV không có ảnh.`); }
    if (!confirm(`Tải lên ${info.students.length} sinh viên${photos.size ? ' và ' + photos.size + ' ảnh' : ''}?`)) return log('Đã hủy.');
    log('Đang tải thông tin sinh viên lên...');
    const r = await uploadStudents(info.students, log);
    log(`✅ Thông tin: thêm mới ${r.added}, cập nhật ${r.updated}.`);
    if (photos.size) {
      log('Đang tải ảnh lên Google Drive (có thể mất vài phút, đừng đóng trang)...');
      const p = await uploadPhotoMap(photos, log, $('#svProg'));
      log(`✅ Ảnh: đã lưu ${p.saved}.` + (p.failed.length ? ` Lỗi ảnh: ${p.failed.join(', ')}` : ''));
    }
    await refresh();
  } catch (err) { log('❌ ' + err.message); }
};
$('#zipFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const box = $('#svLog'); box.textContent = ''; const log = logTo(box);
  try {
    const photos = await readZipPhotos(f); log(`✓ ${photos.size} ảnh trong file ZIP.`);
    if (!photos.size || !confirm(`Tải lên ${photos.size} ảnh?`)) return;
    const p = await uploadPhotoMap(photos, log, $('#svProg'));
    log(`✅ Đã lưu ${p.saved} ảnh.` + (p.missing.length ? `\n⚠ ${p.missing.length} ảnh không khớp MSSV nào (cần tải thông tin SV trước): ${p.missing.slice(0, 40).join(', ')}` : ''));
  } catch (err) { log('❌ ' + err.message); }
};

/* ---------------- 2. Đợt thi ---------------- */
$('#examFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const box = $('#examLog'); box.textContent = ''; const log = logTo(box);
  const name = $('#examName').value.trim();
  if (!name) { log('❌ Hãy nhập tên đợt thi trước.'); return; }
  try {
    const info = await readStudentExcel(f);
    log(`✓ ${info.students.length} dòng. Cột: ${info.recognized.join(', ')}`);
    if (info.dup.length) log(`⚠ MSSV trùng (lấy dòng đầu): ${info.dup.join('; ')}`);
    let list = info.students;
    if (!info.keys.includes('phong')) {
      if (!$('#useClass').checked) { log('❌ File không có cột "Phòng thi". Thêm cột này, hoặc tick "dùng Lớp làm phòng thi".'); return; }
      list.forEach(s => s.phong = s.lop || '(Chưa xếp)');
    }
    if (!info.keys.includes('sbd') && $('#autoSbd').checked) {
      const by = {}; list.forEach(s => (by[s.phong] = by[s.phong] || []).push(s));
      const lastName = s => norm(String(s.hoTen || '').trim().split(/\s+/).pop());
      Object.values(by).forEach(arr => arr.sort((a, b) => lastName(a).localeCompare(lastName(b)) || norm(a.hoTen).localeCompare(norm(b.hoTen))).forEach((s, i) => s.sbd = String(i + 1).padStart(3, '0')));
    }
    const rooms = {}; list.forEach(s => rooms[s.phong] = (rooms[s.phong] || 0) + 1);
    log(`Phòng thi: ${Object.entries(rooms).sort((a, b) => cmpNum(a[0], b[0])).map(([r, n]) => `${r} (${n})`).join(', ')}`);
    if (!confirm(`Tạo đợt "${name}" với ${list.length} SV, ${Object.keys(rooms).length} phòng?`)) return log('Đã hủy.');
    if ($('#examAlsoSv').checked && info.keys.includes('hoTen')) { const r = await uploadStudents(list, log); log(`✓ Thông tin SV: thêm ${r.added}, cập nhật ${r.updated}.`); }
    const r = await api('uploadExam', { exam: name, rows: list.map(s => ({ mssv: s.mssv, phong: s.phong, sbd: s.sbd, mon: s.mon, ngayThi: s.ngayThi, ca: s.ca })) }, { timeout: 300000 });
    log(`✅ Đã tạo đợt "${r.exam}" – ${r.count} sinh viên.`);
    await refresh(); $('#prExam').value = name; fillRooms();
  } catch (err) { log('❌ ' + err.message); }
};

/* ---------------- 3. In danh sách dự thi ---------------- */
$('#btnPrint').onclick = async () => {
  const exam = $('#prExam').value; if (!exam) return toast('Chưa có đợt thi');
  const room = $('#prRoom').value; const b = $('#btnPrint'); b.disabled = true; b.textContent = 'Đang tạo...';
  try {
    const r = await api('roster', { exam });
    try { const a = await api('assignments', { exam }); PCMAP[exam] = Object.fromEntries(a.rooms.map(x => [x.room, x])); } catch (_) {}
    const by = {};
    r.students.filter(s => !room || s.phong === room).forEach(s => (by[s.phong] = by[s.phong] || []).push(s));
    const org = esc($('#prOrg').value), title = esc($('#prTitle').value || 'DANH SÁCH SINH VIÊN DỰ THI');
    const pages = Object.keys(by).sort(cmpNum).map(ph => {
      const list = by[ph].sort((a, b) => cmpNum(a.sbd, b.sbd) || cmpNum(a.mssv, b.mssv));
      const f = list[0] || {};
      const withQr = $('#prQr').checked; const g = (PCMAP[exam] || {})[ph] || {};
      const rows = list.map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.sbd)}</td><td>${esc(s.mssv)}</td><td class="l">${esc(s.hoTen)}</td><td>${esc(s.ngaySinh)}</td><td>${esc(s.lop)}</td>${withQr ? `<td class="q">${qrSVG(s.mssv, 2)}</td>` : ''}<td style="width:24mm;height:9mm"></td><td style="width:16mm"></td></tr>`).join('');
      return `<div class="ds"><div class="hd"><div>${org}<br><b>PHÒNG ĐÀO TẠO</b></div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
        <h1>${title}</h1><div class="sub">${esc(exam)}${f.mon ? ' – Môn: <b>' + esc(f.mon) + '</b>' : ''}${f.ngayThi ? ' – Ngày: ' + esc(f.ngayThi) : ''}${f.ca ? ' – ' + esc(f.ca) : ''}<br>Phòng thi: <b>${esc(ph)}</b> – Số SV: <b>${list.length}</b></div>
        <table><thead><tr><th>STT</th><th>SBD</th><th>MSSV</th><th>Họ và tên</th><th>Ngày sinh</th><th>Lớp</th>${withQr ? '<th>Mã QR</th>' : ''}<th>Ký nộp bài</th><th>Ghi chú</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="ft"><div>Số SV dự thi: ......<br>Số SV vắng: ......</div><div><b>Giám thị 1</b><br><i>(Ký, ghi rõ họ tên)</i><br><br><br>${esc(g.gt1Name || '')}</div><div><b>Giám thị 2</b><br><i>(Ký, ghi rõ họ tên)</i><br><br><br>${esc(g.gt2Name || '')}</div></div></div>`;
    });
    if (!pages.length) return toast('Không có sinh viên');
    $('#printArea').innerHTML = pages.join('');
    window.print();
  } catch (e) { toast(e.message, 5000); }
  finally { b.disabled = false; b.textContent = '🖨 Tạo & in danh sách'; }
};

/* ---------------- 3. Giám thị ---------------- */
$('#btnGtTemplate').onclick = () => {
  const ws = XLSX.utils.aoa_to_sheet([['DANH SÁCH GIÁM THỊ'], ['STT', 'Họ và tên', 'Email', 'Đơn vị', 'Nhóm', 'Ghi chú'],
    [1, 'Nguyễn Văn An', 'annv@hict.edu.vn', 'Khoa Cơ khí', 'GT1', 'Cầm, bóc, phát đề thi'], [2, 'Trần Thị Bình', 'binhtt@hict.edu.vn', 'Khoa CNTT', 'GT2', 'Gọi tên thí sinh trên app']]);
  ws['!cols'] = [{ wch: 5 }, { wch: 26 }, { wch: 28 }, { wch: 20 }, { wch: 8 }, { wch: 26 }];
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'GiamThi'); XLSX.writeFile(wb, 'Mau_danh_sach_giam_thi.xlsx');
};
async function loadGts() { const r = await api('invigilators'); GTS = r.list; return GTS; }
$('#btnGtList').onclick = async () => {
  const box = $('#gtLog'); box.textContent = 'Đang tải...';
  try { const l = await loadGts(); const c = k => l.filter(g => g.group === k).length;
    box.textContent = `${l.length} giám thị: nhóm GT1 ${c('GT1')} người · nhóm GT2 ${c('GT2')} người${c('') ? ` · ⚠ ${c('')} người chưa có Nhóm` : ''}\n` + l.map((g, i) => `${i + 1}. [${g.group || 'chưa có nhóm'}] ${g.name} – ${g.email}${g.unit ? ' – ' + g.unit : ''}`).join('\n'); } catch (e) { box.textContent = '❌ ' + e.message; }
};
$('#gtFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const box = $('#gtLog'); box.textContent = ''; const log = logTo(box);
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
    let hi = -1, ci = {};
    for (let i = 0; i < Math.min(10, aoa.length); i++) {
      const h = aoa[i].map(norm); const em = h.findIndex(x => x === 'email' || x === 'mail' || x === 'thudientu' || x === 'emailtruong');
      if (em >= 0) { hi = i; ci = { email: em, name: h.findIndex(x => ['hoten', 'hovaten', 'tengiamthi', 'giamthi'].includes(x)), unit: h.findIndex(x => ['donvi', 'khoa', 'bomon', 'phongban'].includes(x)), note: h.findIndex(x => x === 'ghichu'), group: h.findIndex(x => ['nhom', 'nhomgiamthi', 'vaitro', 'gt', 'loai'].includes(x)) }; break; }
    }
    if (hi < 0) return log('❌ Không tìm thấy cột "Email" trong 10 dòng đầu.');
    const rows = aoa.slice(hi + 1).map(r => ({ email: String(r[ci.email] || '').trim(), name: ci.name >= 0 ? r[ci.name] : '', unit: ci.unit >= 0 ? r[ci.unit] : '', note: ci.note >= 0 ? r[ci.note] : '', group: ci.group >= 0 ? r[ci.group] : '' })).filter(r => /@/.test(r.email));
    if (!rows.length) return log('❌ Không có dòng nào có email hợp lệ.');
    if (ci.group < 0) log('⚠ File không có cột "Nhóm" (GT1/GT2). Khi gán ngẫu nhiên, mọi người sẽ được bốc chung.');
    if (!confirm(`Thay danh sách giám thị bằng ${rows.length} người trong file?`)) return;
    const r = await api('uploadInvigilators', { rows });
    log(`✅ Đã lưu ${r.count} giám thị. Hãy gán lại phân công cho các đợt thi (mục 4).`);
  } catch (err) { log('❌ ' + err.message); }
};

/* ---------------- 4. Phân công ---------------- */
$('#pcExam').onchange = loadPc;
async function loadPc() {
  const exam = $('#pcExam').value; const box = $('#pcTable');
  if (!exam) { box.innerHTML = ''; return; }
  box.innerHTML = '<p class="hint"><span class="spin"></span> Đang tải...</p>';
  try { const [a] = await Promise.all([api('assignments', { exam }), GTS.length ? GTS : loadGts()]); PC = a; renderPc(); }
  catch (e) { box.innerHTML = '<p class="log">❌ ' + esc(e.message) + '</p>'; }
}
function renderPc() {
  const opt = (sel, k) => '<option value="">— chưa gán —</option>' + GTS.filter(g => g.email === sel || !g.group || g.group === k.toUpperCase()).map(g => `<option value="${esc(g.email)}" ${g.email === sel ? 'selected' : ''}>${esc(g.name)} (${esc(g.email)})</option>`).join('');
  const missing = PC.rooms.filter(r => !r.gt1 || !r.gt2).length;
  $('#pcTable').innerHTML = `<p class="hint">${PC.rooms.length} phòng · ${GTS.length} giám thị${missing ? ` · <b style="color:var(--err)">${missing} phòng chưa đủ 2 giám thị</b>` : ' · ✅ đã phân công đủ'}</p>
    <div style="overflow:auto"><table class="pc"><thead><tr><th>Phòng</th><th>SV</th><th>Giám thị 1 (cầm, bóc, phát đề)</th><th>Giám thị 2 (gọi tên trên app)</th></tr></thead><tbody>
    ${PC.rooms.map((r, i) => `<tr><td><b>${esc(r.room)}</b></td><td>${r.total}</td><td><select data-i="${i}" data-k="gt1">${opt(r.gt1, 'gt1')}</select></td><td><select data-i="${i}" data-k="gt2">${opt(r.gt2, 'gt2')}</select></td></tr>`).join('')}
    </tbody></table></div>`;
  $('#pcTable').querySelectorAll('select').forEach(s => s.onchange = () => { PC.rooms[s.dataset.i][s.dataset.k] = s.value; PC.dirty = true; checkDup(); });
  checkDup();
}
function checkDup() {
  const cnt = {}; PC.rooms.forEach(r => [r.gt1, r.gt2].forEach(e => { if (e) cnt[e] = (cnt[e] || 0) + 1; }));
  $('#pcTable').querySelectorAll('select').forEach(s => s.classList.toggle('dup', !!s.value && cnt[s.value] > 1));
}
$('#btnRandom').onclick = async () => {
  const exam = $('#pcExam').value; if (!exam) return toast('Chưa có đợt thi');
  if (PC && PC.rooms.some(r => r.gt1 || r.gt2) && !confirm('Đợt này đã có phân công. Gán ngẫu nhiên lại từ đầu?')) return;
  try { if (!GTS.length) await loadGts(); PC = await api('assignRandom', { exam }); renderPc(); toast('Đã gán ngẫu nhiên và lưu'); }
  catch (e) { toast(e.message, 6000); }
};
$('#btnSavePc').onclick = async () => {
  const exam = $('#pcExam').value; if (!exam || !PC) return;
  try { PC = await api('saveAssignments', { exam, rows: PC.rooms.map(r => ({ room: r.room, gt1: r.gt1, gt2: r.gt2 })) }); renderPc(); toast('Đã lưu phân công'); }
  catch (e) { toast(e.message, 6000); }
};
$('#btnPrintPc').onclick = () => {
  const exam = $('#pcExam').value; if (!exam || !PC) return;
  const name = e => (GTS.find(g => g.email === e) || {}).name || e || '';
  const unit = e => (GTS.find(g => g.email === e) || {}).unit || '';
  $('#printArea').innerHTML = `<div class="ds"><div class="hd"><div>${esc($('#prOrg').value)}<br><b>PHÒNG ĐÀO TẠO</b></div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
    <h1>BẢNG PHÂN CÔNG GIÁM THỊ COI THI</h1><div class="sub">${esc(exam)}</div>
    <table><thead><tr><th>STT</th><th>Phòng thi</th><th>Số SV</th><th>Giám thị 1<br>(cầm, bóc, phát đề)</th><th>Đơn vị</th><th>Giám thị 2<br>(gọi tên, xác nhận)</th><th>Đơn vị</th><th>Ký nhận</th></tr></thead><tbody>
    ${PC.rooms.map((r, i) => `<tr><td>${i + 1}</td><td><b>${esc(r.room)}</b></td><td>${r.total}</td><td class="l">${esc(name(r.gt1))}</td><td>${esc(unit(r.gt1))}</td><td class="l">${esc(name(r.gt2))}</td><td>${esc(unit(r.gt2))}</td><td style="width:22mm;height:10mm"></td></tr>`).join('')}
    </tbody></table><div class="ft"><div></div><div><b>TRƯỞNG PHÒNG ĐÀO TẠO</b><br><i>(Ký, ghi rõ họ tên)</i></div></div></div>`;
  window.print();
};
