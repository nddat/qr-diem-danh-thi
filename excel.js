/* Đọc file Excel danh sách sinh viên: tự nhận cột + lấy ảnh chèn trong file */
'use strict';
const FIELDS = [
  ['mssv', 'MSSV', ['mssv', 'masv', 'masinhvien', 'masosinhvien', 'mahocsinh', 'mahs', 'studentid', 'ma', 'mahocvien']],
  ['hoTen', 'Họ và tên', ['hoten', 'hovaten', 'fullname', 'name', 'hotensinhvien', 'tensinhvien']],
  ['ngaySinh', 'Ngày sinh', ['ngaysinh', 'dob', 'birthday', 'ngaythangnamsinh']],
  ['lop', 'Lớp', ['lop', 'class', 'lophoc', 'lopsinhhoat', 'lophanhchinh']],
  ['nganh', 'Ngành', ['nganh', 'nganhhoc', 'chuyennganh', 'major']],
  ['khoa', 'Khoa', ['khoa', 'khoavien', 'faculty']],
  ['khoaHoc', 'Khóa học', ['khoahoc', 'nienkhoa', 'course', 'cohort']],
  ['phong', 'Phòng thi', ['phong', 'phongthi', 'room']],
  ['sbd', 'SBD', ['sbd', 'sobaodanh']],
  ['mon', 'Môn thi', ['mon', 'monthi', 'hocphan', 'subject', 'tenmonthi', 'tenhocphan']],
  ['ngayThi', 'Ngày thi', ['ngaythi', 'examdate']],
  ['ca', 'Ca thi', ['ca', 'cathi', 'giothi']],
  ['anh', 'Ảnh', ['anh', 'hinh', 'hinhanh', 'photo', 'anhthe', 'image']],
];
const LABEL = Object.fromEntries(FIELDS.map(f => [f[0], f[1]]));
function headerToKey(h) {
  const raw = String(h ?? '').normalize('NFC').trim().toLowerCase();
  if (raw === 'khóa' || raw === 'khoá') return 'khoaHoc';
  const n = norm(h);
  for (const [k, , alias] of FIELDS) if (alias.includes(n)) return k;
  return null;
}

/** Đọc file → { sheet, keys, headers, students:[{...}], rowOf: Map(sheetRow→mssv), dup:[], recognized } */
async function readStudentExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  for (let si = 0; si < wb.SheetNames.length; si++) {
    const name = wb.SheetNames[si]; const ws = wb.Sheets[name];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', dateNF: 'dd/mm/yyyy' });
    for (let i = 0; i < Math.min(10, aoa.length); i++) {
      const keys = aoa[i].map(headerToKey);
      if (!keys.includes('mssv')) continue;
      const origin = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).s.r : 0;
      const first = origin + i + 1;
      const students = [], rowOf = new Map(), seen = new Map(), dup = [];
      aoa.slice(i + 1).forEach((r, ri) => {
        const o = {}; keys.forEach((k, c) => { if (k && k !== 'anh' && String(r[c]).trim() !== '') o[k] = String(r[c]).trim(); });
        if (!o.mssv) return;
        o.mssv = normId(o.mssv);
        if (seen.has(o.mssv)) { dup.push(`${o.mssv} (${seen.get(o.mssv)} / ${o.hoTen || ''})`); return; }
        seen.set(o.mssv, o.hoTen || ''); rowOf.set(first + ri, o.mssv); students.push(o);
      });
      const recognized = keys.map((k, c) => k ? `${aoa[i][c]}→${LABEL[k]}` : null).filter(Boolean);
      return { file, sheetIndex: si, sheet: name, keys, headers: aoa[i], students, rowOf, dup, recognized };
    }
  }
  throw new Error('Không tìm thấy cột "Mã SV"/"MSSV" trong 10 dòng đầu của file.');
}

/** Lấy ảnh chèn trong .xlsx theo dòng: Map(mssv → Blob). Cột ảnh = cột "Ảnh"; không có thì bỏ ảnh ở cột tên chứa "QR". */
async function readEmbeddedPhotos(info, progress = () => {}) {
  const out = new Map();
  if (!/\.xlsx$/i.test(info.file.name)) return out;
  const zip = await JSZip.loadAsync(info.file);
  const P = new DOMParser();
  const xml = async path => { const f = zip.file(path); return f ? P.parseFromString(await f.async('string'), 'application/xml') : null; };
  const byTag = (doc, tag) => [...doc.getElementsByTagNameNS('*', tag)];
  const resolve = (base, target) => { if (target.startsWith('/')) return target.slice(1); const parts = base.split('/'); parts.pop(); for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); } return parts.join('/'); };
  const rels = async path => { const dir = path.split('/'); const fn = dir.pop(); const doc = await xml(`${dir.join('/')}/_rels/${fn}.rels`); const m = {}; if (doc) byTag(doc, 'Relationship').forEach(r => m[r.getAttribute('Id')] = resolve(path, r.getAttribute('Target'))); return m; };
  const attr = (el, local) => [...el.attributes].find(a => a.localName === local)?.value;
  const wbDoc = await xml('xl/workbook.xml'); const wbRels = await rels('xl/workbook.xml');
  const sheetEl = byTag(wbDoc, 'sheet')[info.sheetIndex]; if (!sheetEl) return out;
  const sheetPath = wbRels[[...sheetEl.attributes].find(a => a.localName === 'id' && a.name.includes(':'))?.value]; if (!sheetPath) return out;
  const sRels = await rels(sheetPath); const sDoc = await xml(sheetPath);
  const photoCol = info.keys.indexOf('anh');
  const qrCols = info.headers.map((h, i) => /qr/i.test(norm(h)) ? i : -1).filter(i => i >= 0);
  const found = new Map();
  for (const d of sDoc ? byTag(sDoc, 'drawing') : []) {
    const dPath = sRels[attr(d, 'id')]; if (!dPath) continue;
    const dDoc = await xml(dPath); const dRels = await rels(dPath); if (!dDoc) continue;
    for (const a of [...byTag(dDoc, 'oneCellAnchor'), ...byTag(dDoc, 'twoCellAnchor')]) {
      const from = byTag(a, 'from')[0]; if (!from) continue;
      const col = +byTag(from, 'col')[0]?.textContent, row = +byTag(from, 'row')[0]?.textContent;
      if (photoCol >= 0 ? col !== photoCol : qrCols.includes(col)) continue;
      const blip = byTag(a, 'blip')[0]; const emb = blip && attr(blip, 'embed');
      const id = info.rowOf.get(row);
      if (id && emb && dRels[emb] && !found.has(id)) found.set(id, dRels[emb]);
    }
  }
  let i = 0;
  for (const [id, path] of found) {
    const f = zip.file(path); if (!f) continue;
    out.set(id, typed(await f.async('blob'), path));
    if (++i % 100 === 0) progress(`Đang đọc ảnh ${i}/${found.size}...`);
  }
  return out;
}

function typed(b, name) { const e = name.split('.').pop().toLowerCase(); const t = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' }[e]; return t ? new Blob([b], { type: t }) : b; }
/** ZIP ảnh, tên file = MSSV */
async function readZipPhotos(file) {
  const zip = await JSZip.loadAsync(file); const out = new Map();
  for (const z of Object.values(zip.files)) {
    if (z.dir || z.name.includes('__MACOSX') || !/\.(jpe?g|png|webp)$/i.test(z.name)) continue;
    out.set(normId(z.name.split('/').pop().replace(/\.[^.]+$/, '')), typed(await z.async('blob'), z.name));
  }
  return out;
}

/** Thu nhỏ ảnh về JPEG ≤ 360px, trả về base64 (không có tiền tố data:) */
function photoToBase64(blob, maxW = 360) {
  return new Promise(res => {
    const u = URL.createObjectURL(blob); const img = new Image();
    img.onload = () => {
      const r = Math.min(1, maxW / img.width); const c = document.createElement('canvas');
      c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(u); res(null); };
    img.src = u;
  });
}
