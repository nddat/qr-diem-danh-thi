/* Trang quản trị: tải dữ liệu SV + ảnh, tạo đợt thi, in danh sách dự thi có QR */
'use strict';
let ME = null, EXAMS = [];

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
    const by = {};
    r.students.filter(s => !room || s.phong === room).forEach(s => (by[s.phong] = by[s.phong] || []).push(s));
    const org = esc($('#prOrg').value), title = esc($('#prTitle').value || 'DANH SÁCH SINH VIÊN DỰ THI');
    const pages = Object.keys(by).sort(cmpNum).map(ph => {
      const list = by[ph].sort((a, b) => cmpNum(a.sbd, b.sbd) || cmpNum(a.mssv, b.mssv));
      const f = list[0] || {};
      const rows = list.map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.sbd)}</td><td>${esc(s.mssv)}</td><td class="l">${esc(s.hoTen)}</td><td>${esc(s.ngaySinh)}</td><td>${esc(s.lop)}</td><td class="q">${qrSVG(s.mssv, 2)}</td><td style="width:22mm"></td><td style="width:16mm"></td></tr>`).join('');
      return `<div class="ds"><div class="hd"><div>${org}<br><b>PHÒNG ĐÀO TẠO</b></div><div><b>CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</b><br><b>Độc lập – Tự do – Hạnh phúc</b></div></div>
        <h1>${title}</h1><div class="sub">${esc(exam)}${f.mon ? ' – Môn: <b>' + esc(f.mon) + '</b>' : ''}${f.ngayThi ? ' – Ngày: ' + esc(f.ngayThi) : ''}${f.ca ? ' – ' + esc(f.ca) : ''}<br>Phòng thi: <b>${esc(ph)}</b> – Số SV: <b>${list.length}</b></div>
        <table><thead><tr><th>STT</th><th>SBD</th><th>MSSV</th><th>Họ và tên</th><th>Ngày sinh</th><th>Lớp</th><th>Mã QR</th><th>Ký nộp bài</th><th>Ghi chú</th></tr></thead><tbody>${rows}</tbody></table>
        <div class="ft"><div>Số SV dự thi: ......<br>Số SV vắng: ......</div><div><b>Giám thị 1</b><br><i>(Ký, ghi rõ họ tên)</i></div><div><b>Giám thị 2</b><br><i>(Ký, ghi rõ họ tên)</i></div></div></div>`;
    });
    if (!pages.length) return toast('Không có sinh viên');
    $('#printArea').innerHTML = pages.join('');
    window.print();
  } catch (e) { toast(e.message, 5000); }
  finally { b.disabled = false; b.textContent = '🖨 Tạo & in danh sách'; }
};
