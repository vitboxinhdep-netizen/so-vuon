/* Sổ vườn – ứng dụng ghi nhật ký vườn, chạy không cần mạng, đồng bộ lên Google Sheets của chủ vườn.
   Cấu trúc: tiện ích → cơ sở dữ liệu trên máy → cài đặt → giao diện từng phần → đồng bộ → khởi động. */
'use strict';
const PHIEN_BAN = '1.0.0';

/* ====================== Tiện ích ====================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n, w = 2) => String(n).padStart(w, '0');
const taoMa = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const homNay = () => isoCua(new Date());
const isoCua = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ngayTuIso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const congNgay = (iso, n) => { const d = ngayTuIso(iso); d.setDate(d.getDate() + n); return isoCua(d); };
const cachNgay = (a, b) => Math.round((ngayTuIso(b) - ngayTuIso(a)) / 86400000);
const THU = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const vnNgay = (iso) => { if (!iso) return ''; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };
const vnNgayNgan = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${d}/${m}`; };
const vnThu = (iso) => THU[ngayTuIso(iso).getDay()];
const tien = (n) => (Number(n) || 0).toLocaleString('vi-VN');
const tienNgan = (n) => { n = Number(n) || 0; if (n >= 1e9) return (n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' tỷ'; if (n >= 1e6) return (n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' tr'; if (n >= 1e3) return Math.round(n / 1e3) + ' nghìn'; return String(n); };
const soVN = (n) => (n === null || n === undefined || n === '') ? '' : String(n).replace('.', ',');

/* Đọc số tiền kiểu nói: "1tr5" = 1.500.000; "600k", "600 nghìn" = 600.000; "1.050.000" = 1.050.000 */
function docTien(s) {
  s = String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!s) return null;
  let m = /^(\d+)(?:[.,](\d+))?\s*(tr|triệu|trieu|m)\s*(\d+)?$/.exec(s);
  if (m) {
    const phan = m[2] || m[4] || '';
    return Math.round(parseFloat(m[1] + '.' + (phan || '0')) * 1e6);
  }
  m = /^(\d+)(?:[.,](\d+))?\s*(k|nghìn|ngàn|nghin|ngan)$/.exec(s);
  if (m) return Math.round(parseFloat(m[1] + '.' + (m[2] || '0')) * 1e3);
  const so = s.replace(/[^\d]/g, '');
  return so ? parseInt(so, 10) : null;
}
const docSo = (s) => { s = String(s ?? '').trim().replace(',', '.'); if (!s) return null; const n = parseFloat(s); return isFinite(n) ? n : null; };

/* Dải cây: "1-20, 25" <-> [[1,20],[25,25]] */
function docDaiCay(s, toiDa) {
  const out = [];
  const txt = String(s || '').toLowerCase().replace(/(đến|tới|toi|den)/g, '-').replace(/(cây|cay|trụ|tru|[a-z]{1,3})\s*(?=\d)/g, '');
  for (const phan of txt.split(/[,;]+/)) {
    if (!phan.trim()) continue;
    const m = /^\s*0*(\d{1,4})\s*(?:[-–]\s*0*(\d{1,4}))?\s*$/.exec(phan);
    if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || (toiDa && b > toiDa)) return null;
    out.push([a, b]);
  }
  if (!out.length) return [];
  out.sort((x, y) => x[0] - y[0]);
  const gop = [];
  for (const r of out) { const l = gop[gop.length - 1]; if (l && r[0] <= l[1] + 1) l[1] = Math.max(l[1], r[1]); else gop.push([...r]); }
  return gop;
}
const daiCayChu = (rs) => (rs || []).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
const demCay = (rs) => (rs || []).reduce((s, [a, b]) => s + b - a + 1, 0);
const trongDai = (rs, n) => (rs || []).some(([a, b]) => n >= a && n <= b);

let hetToast;
function bao(msg, lau) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(hetToast); hetToast = setTimeout(() => (t.hidden = true), lau || 3200); }

/* ====================== Cơ sở dữ liệu trên máy (IndexedDB) ====================== */
const DB = (() => {
  let dbp;
  const mo = () => (dbp ||= new Promise((ok, loi) => {
    const r = indexedDB.open('so-vuon', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      const bg = d.createObjectStore('banghi', { keyPath: 'id' });
      bg.createIndex('loai', 'loai');
      const a = d.createObjectStore('anh', { keyPath: 'id' });
      a.createIndex('banGhi', 'banGhi');
      d.createObjectStore('kv');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => loi(r.error);
  }));
  const tx = async (kho, che, fn) => {
    const d = await mo();
    return new Promise((ok, loi) => {
      const t = d.transaction(kho, che);
      const res = fn(t.objectStore(kho));
      t.oncomplete = () => ok(res && 'result' in res ? res.result : res);
      t.onerror = () => loi(t.error);
      t.onabort = () => loi(t.error);
    });
  };
  return {
    tatCa: (kho) => tx(kho, 'readonly', (s) => s.getAll()),
    lay: (kho, k) => tx(kho, 'readonly', (s) => s.get(k)),
    ghi: (kho, v, k) => tx(kho, 'readwrite', (s) => (k === undefined ? s.put(v) : s.put(v, k))),
    xoa: (kho, k) => tx(kho, 'readwrite', (s) => s.delete(k)),
    ghiNhieu: (kho, ds) => tx(kho, 'readwrite', (s) => { ds.forEach((v) => s.put(v)); }),
  };
})();

/* Bộ nhớ đệm trong phiên để vẽ nhanh */
let BG = [];          // tất cả bản ghi chưa bị xóa hẳn
let ANH = [];         // tất cả ảnh
let CD = null;        // cài đặt
const hienCo = () => BG.filter((b) => !b.xoa);
const theoLoai = (l) => hienCo().filter((b) => b.loai === l);

async function napDuLieu() {
  BG = await DB.tatCa('banghi');
  ANH = await DB.tatCa('anh');
}

async function luuBanGhi(b, giuNguyenGio) {
  if (!giuNguyenGio) b.capNhat = new Date().toISOString();
  b.canGui = 1; delete b.tuSoCu;
  await DB.ghi('banghi', b);
  const i = BG.findIndex((x) => x.id === b.id);
  if (i >= 0) BG[i] = b; else BG.push(b);
  hienTrangThaiDongBo();
  dongBoSau();
}

async function xoaBanGhi(b) {
  const anhCua = ANH.filter((a) => a.banGhi === b.id);
  for (const a of anhCua) await DB.xoa('anh', a.id);
  ANH = ANH.filter((a) => a.banGhi !== b.id);
  if (!b.daGui) {
    await DB.xoa('banghi', b.id);
    BG = BG.filter((x) => x.id !== b.id);
    hienTrangThaiDongBo();
    return;
  }
  b.xoa = 1;
  await luuBanGhi(b);
}

/* ====================== Cài đặt ====================== */
const VUON_MAC_DINH = [
  { id: 'macca', ten: 'Mắc ca', bieuTuong: '🌰', theoDoiCay: true, soCay: 200, tienTo: 'MC', soChuSo: 3, namTrong: 2018 },
  { id: 'saurieng', ten: 'Sầu riêng', bieuTuong: '🍈', theoDoiCay: true, soCay: 17, tienTo: 'SR', soChuSo: 3, namTrong: null },
  { id: 'tieu', ten: 'Tiêu', bieuTuong: '🌶️', theoDoiCay: true, soCay: 80, tienTo: 'T', soChuSo: 2, namTrong: null },
  { id: 'caphe', ten: 'Cà phê', bieuTuong: '☕', theoDoiCay: false, soCay: 0, tienTo: 'CP', soChuSo: 2, namTrong: null },
];
const VUON_CHUNG = { id: 'chung', ten: 'Chung', bieuTuong: '🏡', theoDoiCay: false };

const DOI_TUONG_MAC_DINH = {
  macca: ['Bọ xít muỗi', 'Bọ trĩ', 'Rệp', 'Sâu đục quả', 'Sâu ăn chùm hoa', 'Thối chùm hoa', 'Xì mủ thân', 'Sóc', 'Chuột', 'Khác'],
  saurieng: ['Rầy xanh', 'Rệp sáp', 'Sâu đục trái', 'Xì mủ (nứt thân)', 'Thán thư', 'Cháy lá', 'Khô ngọn', 'Khác'],
  tieu: ['Chết nhanh', 'Chết chậm (tuyến trùng)', 'Rệp sáp', 'Thán thư', 'Bọ xít lưới', 'Vàng lá', 'Khác'],
  caphe: ['Rệp sáp', 'Rệp vảy xanh', 'Mọt đục cành', 'Mọt đục quả', 'Gỉ sắt', 'Khô cành khô quả', 'Khác'],
};

const CONG_VIEC = ['Phun phân bón lá', 'Bón phân gốc', 'Tưới nước', 'Tỉa cành, tạo tán', 'Phun thuốc trừ sâu', 'Phun thuốc trừ nấm', 'Làm cỏ', 'Mua vật tư', 'Chiết, ươm giống', 'Phòng sóc, chuột', 'Ghép cải tạo', 'Thu hoạch', 'Tách vỏ, sấy', 'Lấy mẫu đất', 'Khác'];
const THOI_TIET = ['Nắng', 'Nhiều mây', 'Mưa nhỏ', 'Mưa to', 'Sương mù', 'Gió lớn'];
const SUC_KHOE = ['Tốt', 'Trung bình', 'Yếu'];
const GIAI_DOAN = ['Ra đọt non', 'Lá già', 'Nhú hoa', 'Hoa nở rộ', 'Đậu quả', 'Quả lớn', 'Thu hoạch'];
const KE_HOACH = ['Duy trì', 'Theo dõi thêm', 'Phun thuốc', 'Bón bổ sung', 'Ghép cải tạo', 'Thay cây'];
const NGUON_GOC = ['Cây ghép', 'Cây thực sinh', 'Không rõ'];
const LAP_LAI = [[0, 'Không lặp'], [3, '3 ngày'], [7, '7 ngày'], [14, '14 ngày'], [30, '30 ngày']];

function caiDatMacDinh() {
  const nguong = {};
  for (const [v, ds] of Object.entries(DOI_TUONG_MAC_DINH)) nguong[v] = ds.map((ten) => ({ ten, nguong: 10 }));
  return {
    vuon: VUON_MAC_DINH.map((v) => ({ ...v })),
    doiTuong: nguong,
    ketNoi: { url: '', khoa: '' },
    so: '',
    mau: [
      { id: 'mau1', ten: 'Phun kích hoa mắc ca', vuon: 'macca', cong_viec: 'Phun phân bón lá', pham_vi: 'Cả vườn', vat_tu: 'Mỗi phuy 200 lít: MKP 800 g + Bo-Kẽm 200 ml + rong biển + bám dính', nhac_sau: 0 },
      { id: 'mau2', ten: 'Phun bón lá sầu riêng', vuon: 'saurieng', cong_viec: 'Phun phân bón lá', pham_vi: 'Cả vườn', vat_tu: '', nhac_sau: 7 },
    ],
    lanDongBo: null,
  };
}
async function napCaiDat() {
  CD = await DB.lay('kv', 'caiDat');
  if (!CD) { CD = caiDatMacDinh(); await DB.ghi('kv', CD, 'caiDat'); }
  // bổ sung khóa mới khi nâng cấp phiên bản
  const md = caiDatMacDinh();
  for (const k of Object.keys(md)) if (CD[k] === undefined) CD[k] = md[k];
}
const luuCaiDat = () => DB.ghi('kv', CD, 'caiDat');
const vuon = (id) => CD.vuon.find((v) => v.id === id) || (id === 'chung' ? VUON_CHUNG : { id, ten: id, bieuTuong: '🌿' });
const vuonCoCay = () => CD.vuon.filter((v) => v.theoDoiCay);
const maCay = (v, n) => { v = typeof v === 'string' ? vuon(v) : v; return (v.tienTo || '') + pad(n, v.soChuSo || ((v.soCay || 0) >= 100 ? 3 : 2)); };
const doiTuongCua = (vid) => (CD.doiTuong[vid] || [{ ten: 'Khác', nguong: 10 }]);
const nguongCua = (vid, ten) => (doiTuongCua(vid).find((d) => d.ten === ten)?.nguong ?? 10);

/* ====================== Nạp sổ cũ (một lần) ====================== */
async function napSoCu() {
  if (await DB.lay('kv', 'daNapSoCu')) return 0;
  const S = window.SO_CU; if (!S) return 0;
  const mapVuon = { 'Mắc ca': 'macca', 'Sầu riêng': 'saurieng', 'Tiêu': 'tieu', 'Cà phê': 'caphe' };
  const ds = [];
  const gio = '2026-12-07T00:00:00.000Z';
  S.nhatky.forEach((h, i) => {
    const [d, m, y] = h[0].split('/');
    ds.push({ id: 'cu-nk-' + pad(i + 1), loai: 'nhatky', capNhat: gio, canGui: 1, duLieu: {
      ngay: `${y}-${m}-${d}`, vuon: mapVuon[h[1]] || 'chung', cong_viec: h[2], pham_vi: h[3], vat_tu: h[4], thoi_tiet: h[5],
      so_cong: docSo(h[6]), cp_vat_tu: docTien(h[7]) || null, cp_nhan_cong: docTien(h[8]) || null, ghi_chu: h[10] } });
  });
  S.cay.forEach((c) => ds.push({ id: `cay-${c.vuon}-${c.so}`, loai: 'cay', capNhat: gio, canGui: 1, duLieu: { vuon: c.vuon, so: c.so, ke_hoach: c.ke_hoach, ghi_chu: c.ghi_chu } }));
  S.quansat.forEach((q, i) => ds.push({ id: 'cu-qs-' + pad(i + 1), loai: 'quansat', capNhat: gio, canGui: 1, duLieu: { ngay: q.ngay, vuon: q.vuon, cay: q.cay, chieu_cao: q.chieu_cao, tan: q.tan, ke_hoach: q.ke_hoach, ghi_chu: q.ghi_chu, sau_benh: [] } }));
  S.nhac.forEach((n, i) => ds.push({ id: 'cu-nh-' + pad(i + 1), loai: 'nhac', capNhat: gio, canGui: 1, duLieu: { ngay: n.ngay, vuon: n.vuon, viec: n.viec, ghi_chu: n.ghi_chu, lap_lai: n.lap_lai || 0, xong: n.xong || null } }));
  for (const b of ds) if (!BG.some((x) => x.id === b.id)) { b.tuSoCu = 1; await DB.ghi('banghi', b); BG.push(b); }
  await DB.ghi('kv', true, 'daNapSoCu');
  return ds.length;
}

/* ====================== Ảnh ====================== */
async function nenAnh(tep) {
  const url = URL.createObjectURL(tep);
  try {
    const img = await new Promise((ok, loi) => { const i = new Image(); i.onload = () => ok(i); i.onerror = loi; i.src = url; });
    const max = 1600;
    const tl = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * tl); c.height = Math.round(img.naturalHeight * tl);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.8));
  } finally { URL.revokeObjectURL(url); }
}
const urlAnh = new Map();
function nguonAnh(a) {
  if (!a.blob) return null;
  if (!urlAnh.has(a.id)) urlAnh.set(a.id, URL.createObjectURL(a.blob));
  return urlAnh.get(a.id);
}
function oAnhHTML(a, coXoa) {
  const src = nguonAnh(a);
  const ben = src ? `<img src="${src}" alt="Ảnh đính kèm">` : (a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">Xem ảnh trên Drive</a>` : 'Ảnh');
  return `<div class="ph" data-anh="${a.id}">${ben}${coXoa ? `<button type="button" class="x" data-xoa-anh="${a.id}" aria-label="Bỏ ảnh">✕</button>` : ''}</div>`;
}

/* ====================== Giọng nói ====================== */
const NhanDang = window.SpeechRecognition || window.webkitSpeechRecognition;
let dangNghe = null;
function batMic(nut, o) {
  if (dangNghe) { dangNghe.stop(); return; }
  if (!NhanDang || !navigator.onLine) {
    o.focus();
    bao('Bấm vào micro trên bàn phím để nói (Gboard nghe được cả khi không có sóng nếu đã tải tiếng Việt).', 5000);
    return;
  }
  const r = new NhanDang();
  r.lang = 'vi-VN'; r.interimResults = true; r.continuous = false;
  const dau = o.value ? o.value.replace(/\s*$/, ' ') : '';
  r.onresult = (e) => {
    let t = '';
    for (const kq of e.results) t += kq[0].transcript;
    o.value = dau + t;
    o.dispatchEvent(new Event('input'));
  };
  r.onend = () => { nut.classList.remove('on'); dangNghe = null; };
  r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') { o.focus(); bao('Micro không nghe được. Anh dùng micro trên bàn phím nhé.', 4000); } };
  dangNghe = r; nut.classList.add('on');
  try { r.start(); } catch { nut.classList.remove('on'); dangNghe = null; o.focus(); }
}
const oMic = (id, nhan, giaTri, goiY) => `<div class="field"><label for="${id}">${nhan}</label><div class="with-mic"><textarea id="${id}" placeholder="${esc(goiY || '')}">${esc(giaTri || '')}</textarea><button type="button" class="mic" data-mic="${id}" aria-label="Nói để ghi ${esc(nhan)}">🎤</button></div></div>`;

/* ====================== Khung nhập liệu (tấm phủ) ====================== */
let dongTamPhu = null, boQuaPop = false;
function moTamPhu(tieuDe, than, chan, khiDong) {
  const dangMo = !$('#sheet').hidden;
  $('#sheetTitle').textContent = tieuDe;
  $('#sheetBody').innerHTML = than;
  $('#sheetFoot').innerHTML = chan || '';
  $('#sheet').hidden = false;
  $('#sheetBody').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  dongTamPhu = khiDong || null;
  if (!dangMo) history.pushState({ tamPhu: 1 }, '');
}
function dongLai(tuNutQuayLai) {
  if ($('#sheet').hidden) return;
  if (dangNghe) dangNghe.stop();
  $('#sheet').hidden = true;
  document.body.style.overflow = '';
  const f = dongTamPhu; dongTamPhu = null;
  if (f) f();
  if (!tuNutQuayLai && history.state?.tamPhu) { boQuaPop = true; history.back(); }
}
window.addEventListener('popstate', () => { if (boQuaPop) { boQuaPop = false; return; } dongLai(true); });
$('#sheetClose').addEventListener('click', () => dongLai());

/* Chọn nhanh: nút bấm dạng viên. Một nhóm chỉ chọn một (hoặc nhiều nếu data-nhieu) */
const vienChon = (nhom, ds, chon, nhieu) => `<div class="chips" data-nhom="${nhom}"${nhieu ? ' data-nhieu="1"' : ''}>${ds.map((x) => {
  const [gt, nhan] = Array.isArray(x) ? x : [x, x];
  const co = nhieu ? (chon || []).includes(gt) : String(chon) === String(gt);
  return `<button type="button" class="pick" data-gt="${esc(gt)}" aria-pressed="${co}">${esc(nhan)}</button>`;
}).join('')}</div>`;
document.addEventListener('click', (e) => {
  const p = e.target.closest('.chips[data-nhom] .pick');
  if (p) {
    const nhom = p.parentElement;
    if (nhom.dataset.nhieu) p.setAttribute('aria-pressed', String(p.getAttribute('aria-pressed') !== 'true'));
    else {
      const dangChon = p.getAttribute('aria-pressed') === 'true';
      $$('.pick', nhom).forEach((b) => b.setAttribute('aria-pressed', 'false'));
      if (!dangChon || nhom.dataset.batBuoc) p.setAttribute('aria-pressed', 'true');
    }
    nhom.dispatchEvent(new CustomEvent('doi', { bubbles: true }));
  }
  const m = e.target.closest('[data-mic]');
  if (m) batMic(m, document.getElementById(m.dataset.mic));
});
const layChon = (nhom, goc = document) => { const p = $(`.chips[data-nhom="${nhom}"] .pick[aria-pressed="true"]`, goc); return p ? p.dataset.gt : null; };
const layChonNhieu = (nhom, goc = document) => $$(`.chips[data-nhom="${nhom}"] .pick[aria-pressed="true"]`, goc).map((p) => p.dataset.gt);
const gtO = (id) => ($('#' + id)?.value ?? '').trim();

/* Ảnh trong khung nhập: giữ danh sách ảnh mới và ảnh bỏ đi đến khi bấm Lưu */
function khungAnh(banGhiId) {
  const cu = banGhiId ? ANH.filter((a) => a.banGhi === banGhiId) : [];
  return `<div class="field"><span class="lbl">Ảnh</span>
    <div class="photos" id="dsAnh">${cu.map((a) => oAnhHTML(a, true)).join('')}</div>
    <div class="row">
      <label class="btn sm">📷 Chụp ảnh<input type="file" accept="image/*" capture="environment" id="chupAnh" hidden></label>
      <label class="btn sm">🖼️ Chọn ảnh có sẵn<input type="file" accept="image/*" multiple id="chonAnh" hidden></label>
    </div></div>`;
}
function ganKhungAnh(trangThai) {
  const them = async (e) => {
    for (const tep of e.target.files) {
      try {
        const blob = await nenAnh(tep);
        const a = { id: 'a' + taoMa(), blob, kieu: 'image/jpeg', taoLuc: new Date().toISOString() };
        trangThai.moi.push(a);
        $('#dsAnh').insertAdjacentHTML('beforeend', oAnhHTML(a, true));
      } catch { bao('Không đọc được ảnh này.'); }
    }
    e.target.value = '';
  };
  $('#chupAnh').addEventListener('change', them);
  $('#chonAnh').addEventListener('change', them);
  $('#dsAnh').addEventListener('click', (e) => {
    const x = e.target.closest('[data-xoa-anh]'); if (!x) return;
    const id = x.dataset.xoaAnh;
    const i = trangThai.moi.findIndex((a) => a.id === id);
    if (i >= 0) trangThai.moi.splice(i, 1); else trangThai.bo.push(id);
    x.closest('.ph').remove();
  });
}
async function luuAnhKem(trangThai, b) {
  for (const id of trangThai.bo) { await DB.xoa('anh', id); ANH = ANH.filter((a) => a.id !== id); }
  for (const a of trangThai.moi) { a.banGhi = b.id; await DB.ghi('anh', a); ANH.push(a); }
}

/* ====================== Phần NHẬT KÝ ====================== */
let locVuonNK = 'tat';
function veNhatKy() {
  const ds = theoLoai('nhatky').filter((b) => locVuonNK === 'tat' || b.duLieu.vuon === locVuonNK)
    .sort((a, b) => (b.duLieu.ngay + b.capNhat).localeCompare(a.duLieu.ngay + a.capNhat));
  const theoNgay = {};
  for (const b of ds.slice(0, 80)) (theoNgay[b.duLieu.ngay] ||= []).push(b);
  const mau = CD.mau || [];
  $('#main').innerHTML = `
    <section class="card">
      <button class="btn soil big" id="ghiMoi" type="button">＋ Ghi việc hôm nay</button>
      ${mau.length ? `<span class="lbl">Mẫu hay dùng (bấm là điền sẵn):</span>
      <div class="chips scroll">${mau.map((m) => `<button type="button" class="pick preset" data-mau="${m.id}">${esc(vuon(m.vuon).bieuTuong)} ${esc(m.ten)}</button>`).join('')}</div>` : ''}
    </section>
    <section class="card">
      <div class="row between"><h2>Đã ghi</h2><span class="hint">${ds.length} lần</span></div>
      ${vienChon('locNK', [['tat', 'Tất cả'], ...CD.vuon.map((v) => [v.id, `${v.bieuTuong} ${v.ten}`]), ['chung', '🏡 Chung']], locVuonNK)}
      ${ds.length ? Object.entries(theoNgay).map(([ngay, xs]) => `
        <p class="day-head">${vnThu(ngay)}, ${vnNgay(ngay)}</p>
        <ul class="list">${xs.map(dongNhatKy).join('')}</ul>`).join('') : '<p class="empty">Chưa có lần ghi nào.</p>'}
    </section>`;
  $('#ghiMoi').onclick = () => moNhatKy(null);
  $$('[data-mau]').forEach((b) => (b.onclick = () => moNhatKy(null, mau.find((m) => m.id === b.dataset.mau))));
  $('.chips[data-nhom="locNK"]').dataset.batBuoc = '1';
  $('.chips[data-nhom="locNK"]').addEventListener('doi', () => { locVuonNK = layChon('locNK') || 'tat'; veNhatKy(); });
  $$('#main [data-id]').forEach((li) => (li.onclick = () => moNhatKy(BG.find((b) => b.id === li.dataset.id))));
}
function dongNhatKy(b) {
  const d = b.duLieu, v = vuon(d.vuon);
  const tong = (d.cp_vat_tu || 0) + (d.cp_nhan_cong || 0);
  const soAnh = ANH.filter((a) => a.banGhi === b.id).length;
  const phu = [d.pham_vi, d.vat_tu, d.ghi_chu].filter(Boolean).join(' · ');
  return `<li class="item" data-id="${b.id}">
    <div class="top-line"><span>${esc(v.bieuTuong)} ${esc(v.ten)}</span>${b.canGui ? '<span class="tag pend">Chờ gửi</span>' : ''}</div>
    <div class="main-line">${esc(d.cong_viec)}</div>
    ${phu ? `<div class="sub-line">${esc(phu.length > 160 ? phu.slice(0, 160) + '…' : phu)}</div>` : ''}
    ${tong || soAnh ? `<div class="meta">${tong ? `<span class="tag ok">${tien(tong)} đ</span>` : ''}${soAnh ? `<span class="tag">📷 ${soAnh}</span>` : ''}</div>` : ''}
  </li>`;
}

function moNhatKy(b, mau) {
  const sua = !!b;
  const d = b ? { ...b.duLieu } : {
    ngay: homNay(), vuon: mau?.vuon || CD.vuonGan || 'macca', cong_viec: mau?.cong_viec || null, pham_vi: mau?.pham_vi || '',
    vat_tu: mau?.vat_tu || '', cp_vat_tu: mau?.cp_vat_tu || null, cp_nhan_cong: mau?.cp_nhan_cong || null, so_cong: mau?.so_cong || null,
  };
  const nhacSau = mau?.nhac_sau || 0;
  const ttChip = THOI_TIET.find((t) => (d.thoi_tiet || '').startsWith(t)) || null;
  const ttKhac = ttChip ? (d.thoi_tiet || '').slice(ttChip.length).replace(/^,\s*/, '') : (d.thoi_tiet || '');
  const anhTT = { moi: [], bo: [] };
  const than = `
    <div class="field"><label for="nk_ngay">Ngày</label><input type="date" id="nk_ngay" value="${d.ngay}"></div>
    <div class="field"><span class="lbl">Vườn</span>${vienChon('nk_vuon', [...CD.vuon.map((v) => [v.id, `${v.bieuTuong} ${v.ten}`]), ['chung', '🏡 Chung']], d.vuon)}</div>
    <div class="field"><span class="lbl">Công việc</span>${vienChon('nk_cv', CONG_VIEC, d.cong_viec)}</div>
    <div class="field"><label for="nk_pv">Phạm vi</label>
      <div class="row"><input id="nk_pv" class="grow" style="flex:1" value="${esc(d.pham_vi || '')}" placeholder="Cả vườn, hoặc số cây: 1-20, 25">
      <button type="button" class="btn sm" id="nk_cavuon">Cả vườn</button></div>
      <span class="hint" id="nk_pv_goiy"></span></div>
    ${oMic('nk_vt', 'Vật tư và liều lượng', d.vat_tu, 'Ví dụ: 6 phuy, mỗi phuy MKP 800 g, Bo-Kẽm 200 ml')}
    <div class="field"><span class="lbl">Thời tiết</span>${vienChon('nk_tt', THOI_TIET, ttChip)}
      <input id="nk_tt_khac" placeholder="Hoặc ghi thêm" value="${esc(ttKhac)}"></div>
    <div class="grid3">
      <div class="field"><label for="nk_cong">Số công</label><input id="nk_cong" inputmode="decimal" value="${soVN(d.so_cong)}"></div>
      <div class="field"><label for="nk_cpvt">Tiền vật tư</label><input id="nk_cpvt" inputmode="text" value="${d.cp_vat_tu ? tien(d.cp_vat_tu) : ''}" placeholder="1tr5, 600k"><span class="money-out" id="nk_cpvt_o"></span></div>
      <div class="field"><label for="nk_cpnc">Tiền công</label><input id="nk_cpnc" inputmode="text" value="${d.cp_nhan_cong ? tien(d.cp_nhan_cong) : ''}" placeholder="600k"><span class="money-out" id="nk_cpnc_o"></span></div>
    </div>
    ${oMic('nk_gc', 'Kết quả, ghi chú', d.ghi_chu, 'Nói hoặc gõ: thấy gì, làm gì, cần làm gì tiếp')}
    ${khungAnh(b?.id)}
    ${sua ? '' : `<div class="section"><span class="lbl">⏰ Nhắc việc tiếp theo</span>
      <div class="field"><span class="lbl">Nhắc làm lại việc này sau</span>${vienChon('nk_nhac', [[0, 'Không'], [7, '7 ngày'], [10, '10 ngày'], [14, '14 ngày'], [21, '21 ngày'], [30, '30 ngày']], nhacSau)}</div>
      <div class="field" id="nk_cl_box"><label for="nk_cl">Thời gian cách ly thuốc (ngày) – nhắc khi hết cách ly</label><input id="nk_cl" inputmode="numeric" placeholder="Xem trên nhãn thuốc, ví dụ 7"></div>
    </div>`}
    <p class="note warn" id="nk_loi" hidden></p>`;
  const chan = `${sua ? '<button type="button" class="btn danger" id="nk_xoa">Xóa</button>' : '<button type="button" class="btn" id="nk_mau">Lưu thành mẫu</button>'}
    <button type="button" class="btn primary" id="nk_luu">${sua ? 'Lưu thay đổi' : 'Lưu'}</button>`;
  moTamPhu(sua ? 'Sửa lần ghi' : 'Ghi việc vườn', than, chan);
  $('.chips[data-nhom="nk_vuon"]').dataset.batBuoc = '1';
  ganKhungAnh(anhTT);

  const capNhatPV = () => {
    const v = vuon(layChon('nk_vuon'));
    const s = gtO('nk_pv');
    let g = '';
    if (v.theoDoiCay && s && !/vườn/i.test(s)) {
      const rs = docDaiCay(s, v.soCay || 9999);
      g = rs && rs.length ? `${rs.map(([a, c]) => (a === c ? maCay(v, a) : `${maCay(v, a)}–${maCay(v, c)}`)).join(', ')} · ${demCay(rs)} cây` : '';
    }
    $('#nk_pv_goiy').textContent = g;
  };
  const capNhatTien = (id) => { const n = docTien(gtO(id)); $('#' + id + '_o').textContent = n ? `= ${tien(n)} đồng` : ''; };
  const capNhatCL = () => { const box = $('#nk_cl_box'); if (box) box.hidden = !/thuốc/i.test(layChon('nk_cv') || ''); };
  $('#nk_pv').addEventListener('input', capNhatPV);
  $('.chips[data-nhom="nk_vuon"]').addEventListener('doi', capNhatPV);
  $('.chips[data-nhom="nk_cv"]').addEventListener('doi', capNhatCL);
  $('#nk_cavuon').onclick = () => { $('#nk_pv').value = 'Cả vườn'; capNhatPV(); };
  ['nk_cpvt', 'nk_cpnc'].forEach((id) => { $('#' + id).addEventListener('input', () => capNhatTien(id)); capNhatTien(id); });
  capNhatPV(); capNhatCL();

  const docForm = () => {
    const loi = [];
    const vu = layChon('nk_vuon'), cv = layChon('nk_cv');
    if (!vu) loi.push('chọn vườn');
    if (!cv) loi.push('chọn công việc');
    const ngay = gtO('nk_ngay') || homNay();
    if (loi.length) { $('#nk_loi').hidden = false; $('#nk_loi').textContent = 'Anh cần ' + loi.join(' và ') + '.'; $('#nk_loi').scrollIntoView({ block: 'center' }); return null; }
    return {
      ngay, vuon: vu, cong_viec: cv, pham_vi: gtO('nk_pv'), vat_tu: gtO('nk_vt'),
      thoi_tiet: [layChon('nk_tt'), gtO('nk_tt_khac')].filter(Boolean).join(', '),
      so_cong: docSo(gtO('nk_cong')), cp_vat_tu: docTien(gtO('nk_cpvt')), cp_nhan_cong: docTien(gtO('nk_cpnc')), ghi_chu: gtO('nk_gc'),
    };
  };
  $('#nk_luu').onclick = async () => {
    const du = docForm(); if (!du) return;
    const bg = b || { id: 'nk-' + taoMa(), loai: 'nhatky' };
    bg.duLieu = du;
    await luuAnhKem(anhTT, bg);
    await luuBanGhi(bg);
    CD.vuonGan = du.vuon; luuCaiDat();
    let them = '';
    if (!sua) {
      const n = +(layChon('nk_nhac') || 0);
      if (n) { await taoNhac(congNgay(du.ngay, n), du.vuon, `Làm lại: ${du.cong_viec}`, du.vat_tu ? `Lần trước (${vnNgay(du.ngay)}): ${du.vat_tu}` : ''); them += ` Đã đặt nhắc sau ${n} ngày.`; }
      const cl = parseInt(gtO('nk_cl'), 10);
      if (cl > 0 && !$('#nk_cl_box').hidden) { await taoNhac(congNgay(du.ngay, cl), du.vuon, 'Hết thời gian cách ly thuốc', `Phun ${du.cong_viec.toLowerCase()} ngày ${vnNgay(du.ngay)}: ${du.vat_tu || ''}. Từ ngày này mới được thu hoạch.`); them += ' Đã đặt nhắc hết cách ly.'; }
    }
    dongLai(); veLai();
    bao((sua ? 'Đã lưu thay đổi.' : 'Đã ghi vào sổ.') + them);
  };
  if (sua) $('#nk_xoa').onclick = () => xacNhanXoa($('#nk_xoa'), async () => { await xoaBanGhi(b); dongLai(); veLai(); bao('Đã xóa lần ghi.'); });
  else $('#nk_mau').onclick = async () => {
    const du = docForm(); if (!du) return;
    const ten = prompt('Đặt tên cho mẫu (ví dụ: Phun bón lá sầu riêng):', `${du.cong_viec} ${vuon(du.vuon).ten.toLowerCase()}`);
    if (!ten) return;
    CD.mau = [...(CD.mau || []), { id: 'mau' + taoMa(), ten: ten.trim(), vuon: du.vuon, cong_viec: du.cong_viec, pham_vi: du.pham_vi, vat_tu: du.vat_tu, cp_vat_tu: du.cp_vat_tu, cp_nhan_cong: du.cp_nhan_cong, so_cong: du.so_cong, nhac_sau: +(layChon('nk_nhac') || 0) }];
    await luuCaiDat();
    bao(`Đã lưu mẫu "${ten.trim()}". Lần sau bấm mẫu ở trang Nhật ký là điền sẵn.`);
  };
}

function xacNhanXoa(nut, viec) {
  if (nut.dataset.sanSang) { viec(); return; }
  nut.dataset.sanSang = '1'; const cu = nut.textContent; nut.textContent = 'Bấm lần nữa để xóa';
  setTimeout(() => { delete nut.dataset.sanSang; if (nut.isConnected) nut.textContent = cu; }, 3500);
}

/* ====================== Phần CÂY ====================== */
let vuonCay = null;
function trangThaiCay(vid) {
  // Tính trạng thái mới nhất của từng cây từ các lần quan sát
  const tt = {};
  const qs = theoLoai('quansat').filter((b) => b.duLieu.vuon === vid).sort((a, b) => a.duLieu.ngay.localeCompare(b.duLieu.ngay));
  const v = vuon(vid);
  const han = congNgay(homNay(), -30);
  for (const b of qs) {
    const d = b.duLieu;
    const rs = docDaiCay(d.cay, v.soCay || 9999);
    if (!rs || !rs.length) continue;
    const vuotNguong = d.ngay >= han && (d.sau_benh || []).some((s) => s.so_kiem_tra > 0 && (s.so_bi_hai / s.so_kiem_tra) * 100 >= nguongCua(vid, s.doi_tuong));
    for (const [a, c] of rs) for (let n = a; n <= c; n++) {
      const t = (tt[n] ||= {});
      if (d.suc_khoe) t.sk = d.suc_khoe;
      if (vuotNguong) t.sau = true;
      t.lan = d.ngay;
    }
  }
  for (const b of theoLoai('cay')) if (b.duLieu.vuon === vid && b.duLieu.cay_mau) (tt[b.duLieu.so] ||= {}).mau = true;
  return tt;
}
function veCay() {
  const ds = vuonCoCay();
  const tatCa = [...ds, ...CD.vuon.filter((v) => !v.theoDoiCay)];
  if (!vuonCay || !tatCa.some((v) => v.id === vuonCay)) vuonCay = ds[0]?.id || tatCa[0].id;
  const v = vuon(vuonCay);
  let noiDung;
  if (v.theoDoiCay && !v.soCay) {
    noiDung = `<p class="note pend">Chưa có số cây của vườn ${esc(v.ten.toLowerCase())}. Anh nhập số cây (hoặc số trụ) để ứng dụng đánh mã ${esc(v.tienTo)}01, ${esc(v.tienTo)}02…</p>
      <div class="row"><input id="soCayMoi" inputmode="numeric" placeholder="Ví dụ: 300" style="flex:1"><button class="btn primary" id="luuSoCay" type="button">Lưu</button></div>`;
  } else if (v.theoDoiCay) {
    const tt = trangThaiCay(v.id);
    let o = '';
    for (let n = 1; n <= v.soCay; n++) {
      const t = tt[n] || {};
      const lop = ['tree', t.sk === 'Tốt' ? 's-tot' : t.sk === 'Trung bình' ? 's-tb' : t.sk === 'Yếu' ? 's-yeu' : '', t.sau ? 'pest' : '', t.mau ? 'mau' : ''].join(' ');
      o += `<button type="button" class="${lop}" data-cay="${n}" aria-label="Cây ${maCay(v, n)}">${n}</button>`;
    }
    noiDung = `
      <div class="row"><input id="timCay" inputmode="numeric" placeholder="Tìm số cây" style="flex:1"><button class="btn" id="moCay" type="button">Mở</button></div>
      <div class="legend"><span><i style="background:#c9f0d5"></i>Tốt</span><span><i style="background:#fff0bf"></i>Trung bình</span><span><i style="background:#ffd5c9"></i>Yếu</span><span><i style="background:#dc2626;border-radius:50%"></i>Sâu bệnh vượt ngưỡng (30 ngày)</span><span><i style="outline:2px solid #2563eb"></i>Cây mẫu</span></div>
      <div class="tree-grid">${o}</div>`;
  } else {
    noiDung = `<p class="hint">Vườn ${esc(v.ten.toLowerCase())} theo dõi chung cả vườn, không theo từng cây.</p>`;
  }
  const qs = theoLoai('quansat').filter((b) => b.duLieu.vuon === v.id).sort((a, b) => b.duLieu.ngay.localeCompare(a.duLieu.ngay)).slice(0, 15);
  $('#main').innerHTML = `
    <section class="card">
      ${vienChon('vuonCay', tatCa.map((x) => [x.id, `${x.bieuTuong} ${x.ten}`]), v.id)}
      <button class="btn soil big" id="qsMoi" type="button">＋ Quan sát ${v.theoDoiCay ? 'nhiều cây' : 'vườn'} (sức khỏe, ra hoa, sâu bệnh)</button>
    </section>
    <section class="card">
      <div class="row between"><h2>${esc(v.bieuTuong)} ${esc(v.ten)}${v.theoDoiCay && v.soCay ? ` · ${v.soCay} cây` : ''}</h2></div>
      ${noiDung}
    </section>
    <section class="card">
      <h2>Quan sát gần đây</h2>
      ${qs.length ? `<ul class="list">${qs.map(dongQuanSat).join('')}</ul>` : '<p class="empty">Chưa có lần quan sát nào.</p>'}
    </section>`;
  const nhom = $('.chips[data-nhom="vuonCay"]'); nhom.dataset.batBuoc = '1';
  nhom.addEventListener('doi', () => { vuonCay = layChon('vuonCay'); veCay(); });
  $('#qsMoi').onclick = () => moQuanSat(null, v.id, '');
  $$('#main .tree').forEach((t) => (t.onclick = () => moHoSoCay(v.id, +t.dataset.cay)));
  $$('#main [data-id]').forEach((li) => (li.onclick = () => moQuanSat(BG.find((b) => b.id === li.dataset.id))));
  if ($('#moCay')) {
    const mo = () => { const n = parseInt(gtO('timCay').replace(/\D/g, ''), 10); if (n >= 1 && n <= v.soCay) moHoSoCay(v.id, n); else bao(`Số cây từ 1 đến ${v.soCay}.`); };
    $('#moCay').onclick = mo;
    $('#timCay').addEventListener('keydown', (e) => { if (e.key === 'Enter') mo(); });
  }
  if ($('#luuSoCay')) $('#luuSoCay').onclick = async () => {
    const n = parseInt(gtO('soCayMoi'), 10);
    if (!(n > 0 && n <= 5000)) { bao('Số cây chưa hợp lệ.'); return; }
    v.soCay = n; await luuCaiDat(); veCay();
  };
}
function moTaSauBenh(vid, s) {
  if (!s?.doi_tuong) return '';
  if (s.so_kiem_tra > 0 && s.so_bi_hai !== null && s.so_bi_hai !== undefined) {
    const tl = (s.so_bi_hai / s.so_kiem_tra) * 100;
    return `${s.doi_tuong} ${s.so_bi_hai}/${s.so_kiem_tra} (${Math.round(tl)}%)${tl >= nguongCua(vid, s.doi_tuong) ? ' – VƯỢT NGƯỠNG' : ''}`;
  }
  return s.doi_tuong;
}
function dongQuanSat(b) {
  const d = b.duLieu, v = vuon(d.vuon);
  const rs = docDaiCay(d.cay, v.soCay || 9999);
  const cay = rs && rs.length ? rs.map(([a, c]) => (a === c ? maCay(v, a) : `${maCay(v, a)}–${maCay(v, c)}`)).join(', ') : 'Cả vườn';
  const sb = (d.sau_benh || []).map((s) => moTaSauBenh(d.vuon, s)).filter(Boolean);
  const vuot = sb.some((s) => s.includes('VƯỢT'));
  const phan = [d.suc_khoe && `Sức khỏe: ${d.suc_khoe}`, d.chieu_cao && `Cao ${soVN(d.chieu_cao)} m`, d.tan && `Tán ${soVN(d.tan)} m`, d.giai_doan && d.giai_doan, (d.muc_ra_hoa ?? '') !== '' && d.muc_ra_hoa !== null ? `Ra hoa mức ${d.muc_ra_hoa}` : '', d.ke_hoach && `→ ${d.ke_hoach}`].filter(Boolean);
  const soAnh = ANH.filter((a) => a.banGhi === b.id).length;
  return `<li class="item" data-id="${b.id}">
    <div class="top-line"><span>${vnNgay(d.ngay)} · ${esc(cay)}</span>${b.canGui ? '<span class="tag pend">Chờ gửi</span>' : ''}</div>
    ${phan.length ? `<div class="main-line">${esc(phan.join(' · '))}</div>` : ''}
    ${sb.length ? `<div class="meta">${sb.map((s) => `<span class="tag ${s.includes('VƯỢT') ? 'warn' : 'ok'}">${esc(s)}</span>`).join('')}</div>` : ''}
    ${d.ghi_chu ? `<div class="sub-line">${esc(d.ghi_chu.length > 160 ? d.ghi_chu.slice(0, 160) + '…' : d.ghi_chu)}</div>` : ''}
    ${soAnh ? `<div class="meta"><span class="tag">📷 ${soAnh}</span>${vuot ? '' : ''}</div>` : ''}
  </li>`;
}

function moHoSoCay(vid, so) {
  const v = vuon(vid);
  const id = `cay-${vid}-${so}`;
  const hs = BG.find((b) => b.id === id && !b.xoa);
  const h = hs?.duLieu || {};
  const namTrong = h.nam_trong || v.namTrong;
  const qs = theoLoai('quansat').filter((b) => b.duLieu.vuon === vid && trongDai(docDaiCay(b.duLieu.cay, v.soCay || 9999), so))
    .sort((a, b) => b.duLieu.ngay.localeCompare(a.duLieu.ngay));
  const nk = theoLoai('nhatky').filter((b) => b.duLieu.vuon === vid && (/vườn/i.test(b.duLieu.pham_vi || '') || trongDai(docDaiCay(b.duLieu.pham_vi, v.soCay || 9999), so)))
    .sort((a, b) => b.duLieu.ngay.localeCompare(a.duLieu.ngay)).slice(0, 10);
  const moi = {};
  for (const b of [...qs].reverse()) for (const k of ['suc_khoe', 'chieu_cao', 'tan', 'giai_doan', 'muc_ra_hoa', 'ke_hoach']) if (b.duLieu[k] !== null && b.duLieu[k] !== undefined && b.duLieu[k] !== '') moi[k] = { gt: b.duLieu[k], ngay: b.duLieu.ngay };
  const dongKV = (nhan, gt) => (gt === null || gt === undefined || gt === '' ? '' : `<dt>${nhan}</dt><dd>${esc(gt)}</dd>`);
  const moiKV = (nhan, k, donVi) => (moi[k] ? `<dt>${nhan}</dt><dd>${esc(soVN(moi[k].gt))}${donVi || ''} <span class="hint">(${vnNgayNgan(moi[k].ngay)})</span></dd>` : '');
  const than = `
    <section class="card">
      <dl class="kv">
        ${dongKV('Hàng – vị trí', h.hang ? `Hàng ${h.hang}${h.vi_tri ? ', vị trí ' + h.vi_tri : ''}` : '')}
        ${dongKV('Giống', h.giong)}${dongKV('Nguồn gốc', h.nguon_goc)}
        ${dongKV('Năm trồng', namTrong ? `${namTrong} (${new Date().getFullYear() - namTrong} tuổi)` : '')}
        ${dongKV('Cây mẫu', h.cay_mau ? 'Có' : '')}
        ${moiKV('Sức khỏe', 'suc_khoe')}${moiKV('Chiều cao', 'chieu_cao', ' m')}${moiKV('Đường kính tán', 'tan', ' m')}
        ${moiKV('Giai đoạn', 'giai_doan')}${moiKV('Mức ra hoa', 'muc_ra_hoa', '/5')}${moiKV('Kế hoạch', 'ke_hoach')}
      </dl>
      ${h.ghi_chu ? `<p class="hint">${esc(h.ghi_chu)}</p>` : ''}
      <button class="btn sm" type="button" id="suaHS">✏️ Sửa hồ sơ cố định (hàng, giống, năm trồng…)</button>
    </section>
    <section class="card timeline">
      <h2>Lịch sử quan sát (${qs.length})</h2>
      ${qs.length ? `<ul class="list">${qs.map(dongQuanSat).join('')}</ul>` : '<p class="empty">Chưa có lần quan sát nào cho cây này.</p>'}
    </section>
    ${nk.length ? `<section class="card"><h2>Việc đã làm cho cây này</h2><ul class="list">${nk.map((b) => dongNhatKy(b).replace('data-id', 'data-nk')).join('')}</ul></section>` : ''}`;
  moTamPhu(`${v.bieuTuong} Cây ${maCay(v, so)}`, than, `<button type="button" class="btn soil" id="qsCay">＋ Quan sát cây này</button>`);
  $('#suaHS').onclick = () => moSuaHoSo(vid, so);
  $('#qsCay').onclick = () => moQuanSat(null, vid, String(so));
  $$('#sheetBody [data-id]').forEach((li) => (li.onclick = () => moQuanSat(BG.find((b) => b.id === li.dataset.id))));
  $$('#sheetBody [data-nk]').forEach((li) => (li.onclick = () => moNhatKy(BG.find((b) => b.id === li.dataset.nk))));
}

function moSuaHoSo(vid, so) {
  const v = vuon(vid);
  const id = `cay-${vid}-${so}`;
  const b = BG.find((x) => x.id === id);
  const h = b && !b.xoa ? b.duLieu : {};
  const than = `
    <div class="grid2">
      <div class="field"><label for="hs_hang">Hàng số</label><input id="hs_hang" inputmode="numeric" value="${h.hang ?? ''}"></div>
      <div class="field"><label for="hs_vt">Vị trí trong hàng</label><input id="hs_vt" inputmode="numeric" value="${h.vi_tri ?? ''}"></div>
      <div class="field"><label for="hs_giong">Giống</label><input id="hs_giong" value="${esc(h.giong || '')}" placeholder="Ví dụ: 816, Ri6, Musang King"></div>
      <div class="field"><label for="hs_nam">Năm trồng</label><input id="hs_nam" inputmode="numeric" value="${h.nam_trong ?? ''}" placeholder="${v.namTrong || ''}"></div>
    </div>
    <div class="field"><span class="lbl">Nguồn gốc</span>${vienChon('hs_ng', NGUON_GOC, h.nguon_goc)}</div>
    <div class="field"><span class="lbl">Cây mẫu theo dõi (đếm chùm hoa, quả)</span>${vienChon('hs_mau', [['1', 'Có'], ['0', 'Không']], h.cay_mau ? '1' : '0')}</div>
    ${oMic('hs_gc', 'Ghi chú cố định', h.ghi_chu, 'Đặc điểm riêng của cây')}`;
  moTamPhu(`Hồ sơ cây ${maCay(v, so)}`, than, '<button type="button" class="btn primary" id="hs_luu">Lưu hồ sơ</button>');
  $('#hs_luu').onclick = async () => {
    const bg = b || { id, loai: 'cay' };
    bg.xoa = 0;
    bg.duLieu = { vuon: vid, so, hang: parseInt(gtO('hs_hang'), 10) || null, vi_tri: parseInt(gtO('hs_vt'), 10) || null, giong: gtO('hs_giong'), nam_trong: parseInt(gtO('hs_nam'), 10) || null, nguon_goc: layChon('hs_ng'), cay_mau: layChon('hs_mau') === '1', ghi_chu: gtO('hs_gc') };
    await luuBanGhi(bg);
    veLai(); moHoSoCay(vid, so); bao('Đã lưu hồ sơ cây.');
  };
}

function moQuanSat(b, vid, cay) {
  const sua = !!b;
  const d = b ? JSON.parse(JSON.stringify(b.duLieu)) : { ngay: homNay(), vuon: vid, cay: cay || '', sau_benh: [] };
  const v = vuon(d.vuon);
  const anhTT = { moi: [], bo: [] };
  const coHoa = d.vuon === 'macca' || d.vuon === 'saurieng' || d.vuon === 'caphe' || d.vuon === 'tieu';
  const dongSB = (s, i) => `<div class="section" data-sb="${i}">
      <div class="row between"><span class="lbl">Sâu bệnh ${i + 1}</span><button type="button" class="btn sm ghost" data-bo-sb="${i}">Bỏ</button></div>
      ${vienChon('sb_dt_' + i, doiTuongCua(d.vuon).map((x) => x.ten), s.doi_tuong)}
      <div class="grid2">
        <div class="field"><label for="sb_kt_${i}">Số kiểm tra (chùm, lá, quả, cây)</label><input id="sb_kt_${i}" inputmode="numeric" value="${s.so_kiem_tra ?? ''}"></div>
        <div class="field"><label for="sb_hai_${i}">Số bị hại</label><input id="sb_hai_${i}" inputmode="numeric" value="${s.so_bi_hai ?? ''}"></div>
      </div>
      <p class="note" id="sb_kq_${i}" hidden></p>
    </div>`;
  const than = `
    <div class="grid2">
      <div class="field"><label for="qs_ngay">Ngày</label><input type="date" id="qs_ngay" value="${d.ngay}"></div>
      <div class="field"><span class="lbl">Vườn</span><div style="padding:11px 0;font-weight:600">${esc(v.bieuTuong)} ${esc(v.ten)}</div></div>
    </div>
    ${v.theoDoiCay ? `<div class="field"><label for="qs_cay">Cây (để trống nếu kiểm tra ngẫu nhiên cả vườn)</label><input id="qs_cay" value="${esc(d.cay || '')}" placeholder="Ví dụ: 15 hoặc 1-20 hoặc 3, 7, 12-15"><span class="hint" id="qs_cay_gy"></span></div>` : ''}
    <div class="field"><span class="lbl">Sức khỏe</span>${vienChon('qs_sk', SUC_KHOE, d.suc_khoe)}</div>
    <div class="grid2">
      <div class="field"><label for="qs_cao">Chiều cao (m)</label><input id="qs_cao" inputmode="decimal" value="${soVN(d.chieu_cao)}"></div>
      <div class="field"><label for="qs_tan">Đường kính tán (m)</label><input id="qs_tan" inputmode="decimal" value="${soVN(d.tan)}"></div>
    </div>
    ${coHoa ? `<div class="field"><span class="lbl">Giai đoạn</span>${vienChon('qs_gd', GIAI_DOAN, d.giai_doan)}</div>
    <div class="field"><span class="lbl">Mức ra hoa (0 = không hoa, 5 = trên 80% cành có hoa)</span>${vienChon('qs_hoa', ['0', '1', '2', '3', '4', '5'], d.muc_ra_hoa ?? null)}</div>
    <div class="grid2">
      <div class="field"><label for="qs_chum">Số chùm hoa (cành đánh dấu)</label><input id="qs_chum" inputmode="numeric" value="${d.so_chum_hoa ?? ''}"></div>
      <div class="field"><label for="qs_chumqua">Số chùm còn quả</label><input id="qs_chumqua" inputmode="numeric" value="${d.so_chum_con_qua ?? ''}"></div>
    </div>` : ''}
    <div id="sbBox">${(d.sau_benh || []).map(dongSB).join('')}</div>
    <button type="button" class="btn" id="themSB">🐛 Thêm kiểm tra sâu bệnh</button>
    <div class="field"><span class="lbl">Kế hoạch xử lý</span>${vienChon('qs_kh', KE_HOACH, d.ke_hoach)}</div>
    ${oMic('qs_gc', 'Ghi chú', d.ghi_chu, 'Thấy gì: lá, đọt, thân, rễ, quả…')}
    ${khungAnh(b?.id)}
    <p class="note warn" id="qs_loi" hidden></p>`;
  const chan = `${sua ? '<button type="button" class="btn danger" id="qs_xoa">Xóa</button>' : ''}<button type="button" class="btn primary" id="qs_luu">${sua ? 'Lưu thay đổi' : 'Lưu quan sát'}</button>`;
  moTamPhu(sua ? 'Sửa quan sát' : `Quan sát ${v.ten.toLowerCase()}`, than, chan);
  ganKhungAnh(anhTT);
  let soSB = (d.sau_benh || []).length;
  const capNhatSB = (i) => {
    const dt = layChon('sb_dt_' + i), kt = parseInt(gtO('sb_kt_' + i), 10), hai = parseInt(gtO('sb_hai_' + i), 10);
    const el = $('#sb_kq_' + i); if (!el) return;
    if (dt && kt > 0 && hai >= 0) {
      const tl = (hai / kt) * 100, ng = nguongCua(d.vuon, dt), vuot = tl >= ng;
      el.hidden = false; el.className = 'note ' + (vuot ? 'warn' : 'ok');
      el.textContent = `Tỷ lệ bị hại ${Math.round(tl)}% – ${vuot ? `VƯỢT ngưỡng ${ng}%: cần xử lý` : `dưới ngưỡng ${ng}%: chưa cần phun`}`;
    } else el.hidden = true;
  };
  const ganSB = (i) => {
    const box = $(`[data-sb="${i}"]`);
    box.addEventListener('input', () => capNhatSB(i));
    box.addEventListener('doi', () => capNhatSB(i));
    $(`[data-bo-sb="${i}"]`).onclick = () => box.remove();
    capNhatSB(i);
  };
  (d.sau_benh || []).forEach((_, i) => ganSB(i));
  $('#themSB').onclick = () => { $('#sbBox').insertAdjacentHTML('beforeend', dongSB({}, soSB)); ganSB(soSB); soSB++; };
  if ($('#qs_cay')) {
    const gy = () => { const rs = docDaiCay(gtO('qs_cay'), v.soCay || 9999); $('#qs_cay_gy').textContent = gtO('qs_cay') ? (rs && rs.length ? `${rs.map(([a, c]) => (a === c ? maCay(v, a) : `${maCay(v, a)}–${maCay(v, c)}`)).join(', ')} · ${demCay(rs)} cây` : `Số cây chưa hợp lệ (1 đến ${v.soCay})`) : 'Cả vườn (kiểm tra ngẫu nhiên)'; };
    $('#qs_cay').addEventListener('input', gy); gy();
  }
  $('#qs_luu').onclick = async () => {
    const cayTxt = gtO('qs_cay');
    if (cayTxt && !docDaiCay(cayTxt, v.soCay || 9999)) { $('#qs_loi').hidden = false; $('#qs_loi').textContent = `Số cây chưa hợp lệ (từ 1 đến ${v.soCay}).`; return; }
    const sb = $$('[data-sb]').map((box) => {
      const i = box.dataset.sb;
      const dt = layChon('sb_dt_' + i); if (!dt) return null;
      const kt = parseInt(gtO('sb_kt_' + i), 10), hai = parseInt(gtO('sb_hai_' + i), 10);
      return { doi_tuong: dt, so_kiem_tra: isNaN(kt) ? null : kt, so_bi_hai: isNaN(hai) ? null : hai };
    }).filter(Boolean);
    const hoa = layChon('qs_hoa');
    const du = {
      ngay: gtO('qs_ngay') || homNay(), vuon: d.vuon, cay: cayTxt ? daiCayChu(docDaiCay(cayTxt, v.soCay || 9999)) : '',
      suc_khoe: layChon('qs_sk'), chieu_cao: docSo(gtO('qs_cao')), tan: docSo(gtO('qs_tan')),
      giai_doan: layChon('qs_gd'), muc_ra_hoa: hoa === null ? null : +hoa,
      so_chum_hoa: parseInt(gtO('qs_chum'), 10), so_chum_con_qua: parseInt(gtO('qs_chumqua'), 10),
      sau_benh: sb, ke_hoach: layChon('qs_kh'), ghi_chu: gtO('qs_gc'),
    };
    if (isNaN(du.so_chum_hoa)) du.so_chum_hoa = null;
    if (isNaN(du.so_chum_con_qua)) du.so_chum_con_qua = null;
    const coGi = du.suc_khoe || du.chieu_cao || du.tan || du.giai_doan || du.muc_ra_hoa !== null || du.so_chum_hoa || sb.length || du.ke_hoach || du.ghi_chu || anhTT.moi.length || (b && ANH.some((a) => a.banGhi === b.id));
    if (!coGi) { $('#qs_loi').hidden = false; $('#qs_loi').textContent = 'Chưa có nội dung nào để lưu.'; return; }
    const bg = b || { id: 'qs-' + taoMa(), loai: 'quansat' };
    bg.duLieu = du;
    await luuAnhKem(anhTT, bg);
    await luuBanGhi(bg);
    const vuot = sb.filter((s) => s.so_kiem_tra > 0 && (s.so_bi_hai / s.so_kiem_tra) * 100 >= nguongCua(du.vuon, s.doi_tuong));
    dongLai(); veLai();
    bao(vuot.length ? `Đã lưu. ⚠️ ${vuot.map((s) => s.doi_tuong).join(', ')} vượt ngưỡng: cân nhắc xử lý.` : 'Đã lưu quan sát.', vuot.length ? 6000 : 3000);
  };
  if (sua) $('#qs_xoa').onclick = () => xacNhanXoa($('#qs_xoa'), async () => { await xoaBanGhi(b); dongLai(); veLai(); bao('Đã xóa quan sát.'); });
}

/* ====================== Phần NHẮC VIỆC ====================== */
async function taoNhac(ngay, vid, viec, ghiChu, lapLai) {
  const b = { id: 'nh-' + taoMa(), loai: 'nhac', duLieu: { ngay, vuon: vid, viec, ghi_chu: ghiChu || '', lap_lai: lapLai || 0, xong: null } };
  await luuBanGhi(b);
  return b;
}
let xemXong = false;
function soNhacCanLam() { const h = homNay(); return theoLoai('nhac').filter((b) => !b.duLieu.xong && b.duLieu.ngay <= h).length; }
function veNhac() {
  const h = homNay();
  const ds = theoLoai('nhac');
  const chua = ds.filter((b) => !b.duLieu.xong).sort((a, b) => a.duLieu.ngay.localeCompare(b.duLieu.ngay));
  const xong = ds.filter((b) => b.duLieu.xong).sort((a, b) => b.duLieu.xong.localeCompare(a.duLieu.xong)).slice(0, 30);
  const nhom = [
    ['⚠️ Quá hạn', chua.filter((b) => b.duLieu.ngay < h)],
    ['📌 Hôm nay', chua.filter((b) => b.duLieu.ngay === h)],
    ['7 ngày tới', chua.filter((b) => b.duLieu.ngay > h && b.duLieu.ngay <= congNgay(h, 7))],
    ['Sau đó', chua.filter((b) => b.duLieu.ngay > congNgay(h, 7))],
  ];
  $('#main').innerHTML = `
    <section class="card">
      <button class="btn soil big" id="nhacMoi" type="button">＋ Thêm việc cần nhắc</button>
      <p class="hint">${CD.ketNoi.url ? 'Mỗi việc ở đây được đưa vào Lịch Google của anh khi đồng bộ, điện thoại sẽ báo lúc 18:30 hôm trước và 6:30 sáng ngày đến hạn.' : 'Sau khi kết nối Google Sheets (phần Sổ), các việc ở đây sẽ tự đưa vào Lịch Google để điện thoại báo.'}</p>
    </section>
    ${nhom.map(([ten, xs]) => (xs.length ? `<section class="card"><h2>${ten} (${xs.length})</h2><ul class="list">${xs.map(dongNhac).join('')}</ul></section>` : '')).join('')}
    ${chua.length ? '' : '<section class="card"><p class="empty">Không còn việc nào cần nhắc. 🎉</p></section>'}
    <section class="card">
      <button class="btn" type="button" id="xemXong">${xemXong ? 'Ẩn' : 'Xem'} việc đã xong (${ds.length - chua.length})</button>
      ${xemXong ? `<ul class="list">${xong.map(dongNhac).join('')}</ul>` : ''}
    </section>`;
  $('#nhacMoi').onclick = () => moNhac(null);
  $('#xemXong').onclick = () => { xemXong = !xemXong; veNhac(); };
  $$('#main .rem').forEach((li) => {
    const b = BG.find((x) => x.id === li.dataset.id);
    $('.body', li).onclick = () => moNhac(b);
    $('.done', li).onclick = () => danhDauXong(b);
  });
}
function dongNhac(b) {
  const d = b.duLieu, v = vuon(d.vuon), h = homNay();
  const lop = d.xong ? 'is-done' : d.ngay < h ? 'late' : d.ngay === h ? 'today' : '';
  const con = d.xong ? `Xong ${vnNgay(d.xong)}` : d.ngay < h ? `Trễ ${cachNgay(d.ngay, h)} ngày` : d.ngay === h ? 'Hôm nay' : `Còn ${cachNgay(h, d.ngay)} ngày`;
  return `<li class="item rem ${lop}" data-id="${b.id}">
    <button type="button" class="done" aria-label="${d.xong ? 'Bỏ đánh dấu xong' : 'Đánh dấu đã làm'}">${d.xong ? '↺' : '✓'}</button>
    <div class="body">
      <div class="top-line"><span>${vnThu(d.ngay)}, ${vnNgay(d.ngay)} · ${esc(v.bieuTuong)} ${esc(v.ten)}</span><span class="tag ${lop === 'late' ? 'warn' : lop === 'today' ? 'pend' : ''}">${con}</span></div>
      <div class="main-line">${esc(d.viec)}${d.lap_lai ? ` <span class="tag">🔁 ${d.lap_lai} ngày</span>` : ''}</div>
      ${d.ghi_chu ? `<div class="sub-line">${esc(d.ghi_chu.length > 140 ? d.ghi_chu.slice(0, 140) + '…' : d.ghi_chu)}</div>` : ''}
    </div>
  </li>`;
}
async function danhDauXong(b) {
  const d = b.duLieu;
  if (d.xong) { d.xong = null; await luuBanGhi(b); veLai(); bao('Đã chuyển lại thành chưa làm.'); return; }
  d.xong = homNay();
  await luuBanGhi(b);
  let them = '';
  if (d.lap_lai) {
    const goc = d.ngay > homNay() ? d.ngay : homNay();
    await taoNhac(congNgay(goc, d.lap_lai), d.vuon, d.viec, d.ghi_chu, d.lap_lai);
    them = ` Lần tới: ${vnNgay(congNgay(goc, d.lap_lai))}.`;
  }
  veLai();
  bao('Đã xong.' + them);
}
function moNhac(b) {
  const sua = !!b;
  const d = b ? { ...b.duLieu } : { ngay: congNgay(homNay(), 1), vuon: CD.vuonGan || 'macca', viec: '', ghi_chu: '', lap_lai: 0 };
  const than = `
    <div class="field"><label for="nh_viec">Việc cần làm</label><input id="nh_viec" value="${esc(d.viec)}" placeholder="Ví dụ: Phun lần 2 sầu riêng"></div>
    <div class="field"><label for="nh_ngay">Ngày</label><input type="date" id="nh_ngay" value="${d.ngay}">
      <div class="chips">${[[1, 'Mai'], [3, '+3 ngày'], [7, '+1 tuần'], [14, '+2 tuần'], [30, '+1 tháng']].map(([n, t]) => `<button type="button" class="pick" data-cong="${n}">${t}</button>`).join('')}</div></div>
    <div class="field"><span class="lbl">Vườn</span>${vienChon('nh_vuon', [...CD.vuon.map((v) => [v.id, `${v.bieuTuong} ${v.ten}`]), ['chung', '🏡 Chung']], d.vuon)}</div>
    <div class="field"><span class="lbl">Lặp lại</span>${vienChon('nh_lap', LAP_LAI, d.lap_lai || 0)}</div>
    ${oMic('nh_gc', 'Ghi chú (liều lượng, lưu ý)', d.ghi_chu)}
    ${sua && d.xong ? `<p class="note ok">Đã xong ngày ${vnNgay(d.xong)}.</p>` : ''}
    <p class="note warn" id="nh_loi" hidden></p>`;
  const chan = `${sua ? '<button type="button" class="btn danger" id="nh_xoa">Xóa</button>' : ''}<button type="button" class="btn primary" id="nh_luu">Lưu</button>`;
  moTamPhu(sua ? 'Sửa việc cần nhắc' : 'Thêm việc cần nhắc', than, chan);
  $('.chips[data-nhom="nh_vuon"]').dataset.batBuoc = '1';
  $('.chips[data-nhom="nh_lap"]').dataset.batBuoc = '1';
  $$('[data-cong]').forEach((p) => (p.onclick = () => { $('#nh_ngay').value = congNgay(homNay(), +p.dataset.cong); }));
  $('#nh_luu').onclick = async () => {
    const viec = gtO('nh_viec');
    if (!viec) { $('#nh_loi').hidden = false; $('#nh_loi').textContent = 'Anh ghi việc cần làm.'; return; }
    const bg = b || { id: 'nh-' + taoMa(), loai: 'nhac' };
    bg.duLieu = { ...d, viec, ngay: gtO('nh_ngay') || homNay(), vuon: layChon('nh_vuon') || 'chung', lap_lai: +(layChon('nh_lap') || 0), ghi_chu: gtO('nh_gc') };
    await luuBanGhi(bg);
    dongLai(); veLai(); bao('Đã lưu việc cần nhắc.');
  };
  if (sua) $('#nh_xoa').onclick = () => xacNhanXoa($('#nh_xoa'), async () => { await xoaBanGhi(b); dongLai(); veLai(); bao('Đã xóa.'); });
}

/* ====================== Phần SỔ: thống kê, đồng bộ, cài đặt ====================== */
let namTK = new Date().getFullYear();
function veSo() {
  const nk = theoLoai('nhatky').filter((b) => b.duLieu.ngay.startsWith(String(namTK)));
  const tongVT = nk.reduce((s, b) => s + (b.duLieu.cp_vat_tu || 0), 0);
  const tongNC = nk.reduce((s, b) => s + (b.duLieu.cp_nhan_cong || 0), 0);
  const theoVuon = [...CD.vuon, VUON_CHUNG].map((v) => {
    const xs = nk.filter((b) => b.duLieu.vuon === v.id);
    return { v, vt: xs.reduce((s, b) => s + (b.duLieu.cp_vat_tu || 0), 0), nc: xs.reduce((s, b) => s + (b.duLieu.cp_nhan_cong || 0), 0), cong: xs.reduce((s, b) => s + (b.duLieu.so_cong || 0), 0) };
  });
  const maxV = Math.max(1, ...theoVuon.map((x) => x.vt + x.nc));
  const thang = Array.from({ length: 12 }, (_, i) => nk.filter((b) => +b.duLieu.ngay.slice(5, 7) === i + 1).reduce((s, b) => s + (b.duLieu.cp_vat_tu || 0) + (b.duLieu.cp_nhan_cong || 0), 0));
  const maxT = Math.max(1, ...thang);
  const nam = [...new Set(theoLoai('nhatky').map((b) => +b.duLieu.ngay.slice(0, 4)))];
  if (!nam.includes(namTK)) nam.push(namTK);
  nam.sort();
  const choGui = BG.filter((b) => b.canGui).length + ANH.filter((a) => !a.url).length;
  $('#main').innerHTML = `
    <section class="card">
      <div class="row between"><h2>Chi phí năm ${namTK}</h2>${vienChon('namTK', nam.map(String), String(namTK))}</div>
      <div class="stat-big">${tien(tongVT + tongNC)} đ</div>
      <p class="hint">Vật tư ${tien(tongVT)} đ · Nhân công ${tien(tongNC)} đ · ${nk.length} lần ghi</p>
      <h3>Theo vườn</h3>
      <div class="bars">${theoVuon.filter((x) => x.vt + x.nc > 0 || x.v.id !== 'chung').map((x) => `<div class="bar-row"><span>${esc(x.v.bieuTuong)} ${esc(x.v.ten)}</span><div class="bar"><i style="width:${((x.vt + x.nc) / maxV) * 100}%"></i></div><span class="v">${tienNgan(x.vt + x.nc)}</span></div>`).join('')}</div>
      <h3>Theo tháng</h3>
      <div class="bars">${thang.map((t, i) => (t ? `<div class="bar-row"><span>Tháng ${i + 1}</span><div class="bar"><i style="width:${(t / maxT) * 100}%"></i></div><span class="v">${tienNgan(t)}</span></div>` : '')).join('') || '<p class="empty">Chưa có chi phí nào trong năm.</p>'}</div>
    </section>

    <section class="card">
      <h2>Đồng bộ Google Sheets</h2>
      ${CD.ketNoi.url ? `<p class="note ${choGui ? 'pend' : 'ok'}">${choGui ? `Còn ${choGui} mục chờ gửi lên sổ.` : 'Mọi thứ đã nằm trên Google Sheets.'}${CD.lanDongBo ? ` Lần gửi gần nhất: ${new Date(CD.lanDongBo).toLocaleString('vi-VN')}.` : ''}</p>
        <div class="row"><button class="btn primary" type="button" id="dbNgay">Đồng bộ ngay</button>${CD.so ? `<a class="btn" href="${esc(CD.so)}" target="_blank" rel="noopener">Mở sổ Google Sheets</a>` : ''}</div>`
      : `<p class="note pend">Chưa kết nối. Dữ liệu đang lưu an toàn trên điện thoại này. Kết nối để có bản sao trên Google Sheets, lưu ảnh lên Drive và nhắc việc qua Lịch Google.</p>`}
      <details ${CD.ketNoi.url ? '' : 'open'}><summary>Cài đặt kết nối</summary>
        <div class="field"><label for="kn_url">Địa chỉ ứng dụng web (bắt đầu bằng https://script.google.com/…)</label><input id="kn_url" type="url" value="${esc(CD.ketNoi.url)}"></div>
        <div class="field"><label for="kn_khoa">Khóa kết nối (8 ký tự, trong trang "Cài đặt" của bảng tính)</label><input id="kn_khoa" value="${esc(CD.ketNoi.khoa)}" autocapitalize="off" autocomplete="off"></div>
        <div class="row" style="margin-top:8px"><button class="btn primary" type="button" id="kn_luu">Lưu và kiểm tra</button><a class="btn" href="huong-dan.html" target="_blank">📖 Hướng dẫn kết nối</a></div>
        <p class="note" id="kn_kq" hidden></p>
      </details>
    </section>

    <section class="card">
      <h2>Vườn và cây</h2>
      ${CD.vuon.map((v) => `<div class="grid3" data-vuon="${v.id}">
        <div class="field"><label>${esc(v.bieuTuong)} ${esc(v.ten)}: số cây</label><input inputmode="numeric" data-k="soCay" value="${v.soCay || ''}" ${v.theoDoiCay ? '' : 'disabled placeholder="Theo dõi chung"'}></div>
        <div class="field"><label>Mã bắt đầu bằng</label><input data-k="tienTo" value="${esc(v.tienTo || '')}" ${v.theoDoiCay ? '' : 'disabled'}></div>
        <div class="field"><label>Năm trồng chung</label><input inputmode="numeric" data-k="namTrong" value="${v.namTrong || ''}"></div>
      </div>`).join('')}
      <p class="hint">Trồng thêm cây: anh tăng "số cây" ở trên, các cây mới nối tiếp mã (ví dụ sầu riêng trồng thêm 130 cây thì đổi 17 thành 147: SR018 đến SR147).</p>
      <button class="btn" type="button" id="luuVuon">Lưu thông tin vườn</button>
    </section>

    <section class="card">
      <h2>Ngưỡng xử lý sâu bệnh (%)</h2>
      <p class="hint">Khi tỷ lệ bị hại bằng hoặc cao hơn ngưỡng, ứng dụng báo đỏ. Mặc định 10%; anh chỉnh theo kinh nghiệm hoặc khuyến cáo kỹ thuật.</p>
      ${CD.vuon.map((v) => `<details><summary>${esc(v.bieuTuong)} ${esc(v.ten)}</summary>
        <div class="grid2" data-nguong="${v.id}">${doiTuongCua(v.id).map((dt, i) => `<div class="field"><label>${esc(dt.ten)}</label><input inputmode="numeric" data-i="${i}" value="${dt.nguong}"></div>`).join('')}</div>
        <div class="row" style="margin-top:8px"><input placeholder="Thêm đối tượng mới" data-them="${v.id}" style="flex:1"><button class="btn sm" type="button" data-them-nut="${v.id}">Thêm</button></div>
      </details>`).join('')}
      <button class="btn" type="button" id="luuNguong">Lưu ngưỡng</button>
    </section>

    <section class="card">
      <h2>Mẫu hay dùng</h2>
      ${(CD.mau || []).length ? `<ul class="list">${CD.mau.map((m) => `<li class="item" style="cursor:default"><div class="row between"><span class="main-line">${esc(vuon(m.vuon).bieuTuong)} ${esc(m.ten)}</span><button class="btn sm danger" type="button" data-xoa-mau="${m.id}">Xóa</button></div>${m.vat_tu ? `<div class="sub-line">${esc(m.vat_tu)}</div>` : ''}</li>`).join('')}</ul>` : '<p class="empty">Chưa có mẫu. Khi ghi việc, bấm "Lưu thành mẫu".</p>'}
    </section>

    <section class="card">
      <h2>Sao lưu và khôi phục</h2>
      <div class="row">
        <button class="btn" type="button" id="taiSaoLuu">⬇️ Tải tệp sao lưu</button>
        <label class="btn">⬆️ Khôi phục từ tệp<input type="file" accept="application/json,.json" id="tepKhoiPhuc" hidden></label>
        ${CD.ketNoi.url ? '<button class="btn" type="button" id="taiTuSo">☁️ Tải lại từ Google Sheets</button>' : ''}
      </div>
      <p class="hint">Tệp sao lưu chứa toàn bộ chữ và số (không gồm ảnh; ảnh đã nằm trên Drive khi đồng bộ). Dùng khi đổi điện thoại.</p>
    </section>
    <p class="hint" style="text-align:center">Sổ vườn ${PHIEN_BAN} · dữ liệu nằm trên điện thoại này và Google Sheets của anh</p>`;

  const nhomNam = $('.chips[data-nhom="namTK"]'); nhomNam.dataset.batBuoc = '1';
  nhomNam.addEventListener('doi', () => { namTK = +layChon('namTK'); veSo(); });
  if ($('#dbNgay')) $('#dbNgay').onclick = async () => { await dongBo(true); if (tabHienTai === 'so') veSo(); };
  $('#kn_luu').onclick = async () => {
    CD.ketNoi = { url: gtO('kn_url'), khoa: gtO('kn_khoa').toLowerCase() };
    await luuCaiDat();
    const kq = $('#kn_kq'); kq.hidden = false; kq.className = 'note pend'; kq.textContent = 'Đang kiểm tra…';
    try {
      const r = await goiSo({ viec: 'thu' });
      CD.so = r.so || ''; await luuCaiDat();
      kq.className = 'note ok'; kq.textContent = 'Kết nối thành công. Đang gửi dữ liệu lên sổ…';
      await taiTuSo(true);
      await dongBo(true);
      veSo();
    } catch (e) { kq.className = 'note warn'; kq.textContent = loiDongBo(e); }
  };
  $('#luuVuon').onclick = async () => {
    for (const box of $$('[data-vuon]')) {
      const v = CD.vuon.find((x) => x.id === box.dataset.vuon);
      const so = parseInt($('[data-k="soCay"]', box).value, 10);
      if (v.theoDoiCay) { v.soCay = so > 0 ? so : 0; v.tienTo = $('[data-k="tienTo"]', box).value.trim().toUpperCase() || v.tienTo; if (v.soCay >= 100 && (v.soChuSo || 2) < 3) v.soChuSo = 3; }
      v.namTrong = parseInt($('[data-k="namTrong"]', box).value, 10) || null;
    }
    await luuCaiDat(); bao('Đã lưu thông tin vườn.');
  };
  $('#luuNguong').onclick = async () => {
    for (const box of $$('[data-nguong]')) $$('input', box).forEach((o) => { const n = parseFloat(o.value.replace(',', '.')); if (n >= 0) CD.doiTuong[box.dataset.nguong][+o.dataset.i].nguong = n; });
    await luuCaiDat(); bao('Đã lưu ngưỡng sâu bệnh.');
  };
  $$('[data-them-nut]').forEach((n) => (n.onclick = async () => {
    const vid = n.dataset.themNut, o = $(`[data-them="${vid}"]`), ten = o.value.trim();
    if (!ten) return;
    (CD.doiTuong[vid] ||= []).splice(Math.max(0, CD.doiTuong[vid].length - 1), 0, { ten, nguong: 10 });
    await luuCaiDat(); veSo(); bao(`Đã thêm "${ten}".`);
  }));
  $$('[data-xoa-mau]').forEach((n) => (n.onclick = () => xacNhanXoa(n, async () => { CD.mau = CD.mau.filter((m) => m.id !== n.dataset.xoaMau); await luuCaiDat(); veSo(); })));
  $('#taiSaoLuu').onclick = taiSaoLuu;
  $('#tepKhoiPhuc').addEventListener('change', khoiPhucTep);
  if ($('#taiTuSo')) $('#taiTuSo').onclick = () => taiTuSo(false);
}

async function taiSaoLuu() {
  const goi = { ung_dung: 'so-vuon', phien_ban: PHIEN_BAN, luc: new Date().toISOString(), caiDat: { ...CD, ketNoi: { url: CD.ketNoi.url, khoa: '' } }, banGhi: hienCo().map((b) => ({ ...b })), anh: ANH.map((a) => ({ id: a.id, banGhi: a.banGhi, url: a.url || null })) };
  const blob = new Blob([JSON.stringify(goi, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = `so-vuon-${homNay()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  await DB.ghi('kv', new Date().toISOString(), 'lanSaoLuu');
  bao('Đã tải tệp sao lưu vào thư mục Tải xuống.');
}
async function khoiPhucTep(e) {
  const tep = e.target.files[0]; if (!tep) return;
  try {
    const goi = JSON.parse(await tep.text());
    if (goi.ung_dung !== 'so-vuon') throw 0;
    let n = 0;
    for (const b of goi.banGhi || []) {
      const cu = BG.find((x) => x.id === b.id);
      if (!cu || (b.capNhat || '') > (cu.capNhat || '')) { await DB.ghi('banghi', b); n++; }
    }
    for (const a of goi.anh || []) if (!ANH.some((x) => x.id === a.id)) await DB.ghi('anh', { ...a, blob: null });
    if (goi.caiDat) { const giu = CD.ketNoi; CD = { ...goi.caiDat, ketNoi: CD.ketNoi.url ? giu : goi.caiDat.ketNoi }; await luuCaiDat(); }
    await napDuLieu(); veLai();
    bao(`Đã khôi phục ${n} mục.`);
  } catch { bao('Tệp này không phải tệp sao lưu của Sổ vườn.'); }
  e.target.value = '';
}
async function taiTuSo(imLang) {
  if (!imLang) bao('Đang tải dữ liệu từ Google Sheets…', 10000);
  try {
    const r = await goiSo({ viec: 'tai' });
    let n = 0;
    // Sổ đã có dữ liệu: bỏ các mục sổ cũ nạp sẵn trên máy này mà sổ không còn (đã xóa ở máy khác)
    if ((r.banGhi || []).length) {
      const coTrenSo = new Set(r.banGhi.map((x) => x.id));
      for (const b of BG.filter((x) => x.tuSoCu && !coTrenSo.has(x.id))) await DB.xoa('banghi', b.id);
      BG = BG.filter((x) => !(x.tuSoCu && !coTrenSo.has(x.id)));
    }
    for (const x of r.banGhi || []) {
      if (!x.loai) continue;
      const cu = BG.find((b) => b.id === x.id);
      if (cu && cu.canGui && !cu.tuSoCu) continue; // trên máy có bản mới hơn chưa gửi
      if (cu && (cu.capNhat || '') >= (x.capNhat || '')) continue;
      const du = { ...x.duLieu }; const anh = du.anh || [];
      delete du._loai; delete du._capNhat; delete du._lich; delete du.anh; delete du.vuonTen;
      await DB.ghi('banghi', { id: x.id, loai: x.loai, capNhat: x.capNhat, duLieu: du, daGui: 1, canGui: 0 });
      for (const a of anh) if (!ANH.some((y) => y.id === a.id)) await DB.ghi('anh', { id: a.id, banGhi: x.id, url: a.url, blob: null });
      n++;
    }
    await napDuLieu(); veLai();
    if (!imLang) bao(`Đã tải ${n} mục từ Google Sheets.`);
  } catch (e) { if (imLang) throw e; bao(loiDongBo(e), 6000); }
}

/* ====================== Đồng bộ ====================== */
const TRANG = { nhatky: 'Nhật ký', quansat: 'Quan sát cây', cay: 'Hồ sơ cây', nhac: 'Lịch nhắc' };
const TIEU_DE = {
  nhatky: ['Ngày', 'Vườn', 'Công việc', 'Phạm vi', 'Vật tư, liều lượng', 'Thời tiết', 'Số công', 'Tiền vật tư', 'Tiền công', 'Tổng tiền', 'Kết quả, ghi chú', 'Ảnh'],
  quansat: ['Ngày', 'Vườn', 'Cây', 'Sức khỏe', 'Chiều cao (m)', 'Tán (m)', 'Giai đoạn', 'Mức ra hoa', 'Chùm hoa', 'Chùm còn quả', 'Sâu bệnh', 'Vượt ngưỡng', 'Kế hoạch', 'Ghi chú', 'Ảnh'],
  cay: ['Mã cây', 'Vườn', 'Hàng', 'Vị trí', 'Giống', 'Nguồn gốc', 'Năm trồng', 'Cây mẫu', 'Ghi chú'],
  nhac: ['Ngày', 'Vườn', 'Việc', 'Ghi chú', 'Lặp lại (ngày)', 'Đã xong'],
};
function hangCua(b) {
  const d = b.duLieu, v = vuon(d.vuon);
  const anh = ANH.filter((a) => a.banGhi === b.id && a.url).map((a) => a.url).join('\n');
  const tenCay = (s) => { const rs = docDaiCay(s, v.soCay || 9999); return rs && rs.length ? rs.map(([a, c]) => (a === c ? maCay(v, a) : `${maCay(v, a)}–${maCay(v, c)}`)).join(', ') : 'Cả vườn'; };
  if (b.loai === 'nhatky') return [d.ngay, v.ten, d.cong_viec, d.pham_vi, d.vat_tu, d.thoi_tiet, d.so_cong, d.cp_vat_tu, d.cp_nhan_cong, (d.cp_vat_tu || 0) + (d.cp_nhan_cong || 0) || '', d.ghi_chu, anh];
  if (b.loai === 'quansat') {
    const sb = (d.sau_benh || []).map((s) => moTaSauBenh(d.vuon, s));
    return [d.ngay, v.ten, tenCay(d.cay), d.suc_khoe, d.chieu_cao, d.tan, d.giai_doan, d.muc_ra_hoa, d.so_chum_hoa, d.so_chum_con_qua, sb.join('; '), sb.some((s) => s.includes('VƯỢT')) ? 'Có' : '', d.ke_hoach, d.ghi_chu, anh];
  }
  if (b.loai === 'cay') return [maCay(v, d.so), v.ten, d.hang, d.vi_tri, d.giong, d.nguon_goc, d.nam_trong || v.namTrong, d.cay_mau ? 'Có' : '', d.ghi_chu];
  return [d.ngay, v.ten, d.viec, d.ghi_chu, d.lap_lai || '', d.xong || ''];
}
function goiDi(b) {
  const anh = ANH.filter((a) => a.banGhi === b.id && a.url).map((a) => ({ id: a.id, url: a.url }));
  return { id: b.id, loai: b.loai, trang: TRANG[b.loai], tieuDe: TIEU_DE[b.loai], hang: b.xoa ? [] : hangCua(b), duLieu: { ...b.duLieu, vuonTen: vuon(b.duLieu.vuon).ten, anh }, capNhat: b.capNhat, xoa: !!b.xoa };
}
async function goiSo(yc) {
  if (!CD.ketNoi.url) throw { ma: 'chua_ket_noi' };
  if (!navigator.onLine) throw { ma: 'mat_mang' };
  const ctl = new AbortController();
  const hen = setTimeout(() => ctl.abort(), 90000);
  let r;
  try {
    r = await fetch(CD.ketNoi.url, { method: 'POST', body: JSON.stringify({ ...yc, khoa: CD.ketNoi.khoa }), signal: ctl.signal, redirect: 'follow' });
  } catch { throw { ma: 'mang' }; } finally { clearTimeout(hen); }
  let j;
  try { j = await r.json(); } catch { throw { ma: 'dia_chi' }; }
  if (!j.ok) throw { ma: j.loi === 'sai_khoa' ? 'sai_khoa' : 'may_chu', chiTiet: j.loi };
  return j;
}
function loiDongBo(e) {
  switch (e?.ma) {
    case 'chua_ket_noi': return 'Chưa kết nối Google Sheets (phần Sổ → Cài đặt kết nối).';
    case 'mat_mang': return 'Đang không có mạng. Dữ liệu vẫn an toàn trên máy, sẽ tự gửi khi có sóng.';
    case 'mang': return 'Không gửi được (sóng yếu hoặc địa chỉ sai). Dữ liệu vẫn an toàn trên máy.';
    case 'dia_chi': return 'Địa chỉ ứng dụng web chưa đúng, hoặc chưa chọn "Bất kỳ ai" khi triển khai.';
    case 'sai_khoa': return 'Khóa kết nối chưa đúng. Xem lại ô B2 trong trang "Cài đặt" của bảng tính.';
    default: return 'Google báo lỗi: ' + (e?.chiTiet || 'không rõ') + '.';
  }
}
let dangDongBo = false, henDongBo;
function dongBoSau() { clearTimeout(henDongBo); henDongBo = setTimeout(() => dongBo(false), 1500); }
async function dongBo(thuCong) {
  if (dangDongBo) return;
  if (!CD.ketNoi.url) { if (thuCong) bao(loiDongBo({ ma: 'chua_ket_noi' })); return; }
  if (!navigator.onLine) { if (thuCong) bao(loiDongBo({ ma: 'mat_mang' })); return; }
  dangDongBo = true; hienTrangThaiDongBo();
  try {
    // 1. Ảnh
    for (const a of ANH.filter((x) => !x.url && x.blob)) {
      const b = BG.find((x) => x.id === a.banGhi);
      if (!b || b.xoa) continue;
      const du = await new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(a.blob); });
      const d = b.duLieu, v = vuon(d.vuon);
      const r = await goiSo({ viec: 'anh', id: a.id, tenTep: `${d.ngay}_${v.id}_${a.id}`, kieu: a.kieu || 'image/jpeg', duLieu: du, moTa: `${vnNgay(d.ngay)} · ${v.ten} · ${d.cong_viec || d.viec || d.cay || ''}` });
      a.url = r.url; await DB.ghi('anh', a);
      b.canGui = 1; await DB.ghi('banghi', b);
      hienTrangThaiDongBo();
    }
    // 2. Bản ghi
    const can = BG.filter((b) => b.canGui);
    for (let i = 0; i < can.length; i += 40) {
      const lo = can.slice(i, i + 40);
      const gui = lo.map((b) => ({ b, capNhat: b.capNhat }));
      const r = await goiSo({ viec: 'gui', banGhi: lo.map(goiDi) });
      if (r.so && r.so !== CD.so) CD.so = r.so;
      for (const kq of r.ketQua || []) {
        const g = gui.find((x) => x.b.id === kq.id); if (!g || !kq.ok) continue;
        const b = g.b;
        if (b.capNhat !== g.capNhat) continue; // đã sửa trong lúc gửi: gửi lại lần sau
        if (b.xoa) { await DB.xoa('banghi', b.id); BG = BG.filter((x) => x.id !== b.id); continue; }
        b.canGui = 0; b.daGui = 1; await DB.ghi('banghi', b);
      }
      hienTrangThaiDongBo();
    }
    CD.lanDongBo = new Date().toISOString(); await luuCaiDat();
    if (thuCong) bao('Đã đồng bộ xong với Google Sheets.');
  } catch (e) {
    if (thuCong) bao(loiDongBo(e), 6000);
  } finally {
    dangDongBo = false; hienTrangThaiDongBo();
  }
}
function hienTrangThaiDongBo() {
  const c = $('#syncChip');
  const n = BG.filter((b) => b.canGui).length + ANH.filter((a) => !a.url && a.blob).length;
  if (dangDongBo) { c.className = 'chip pend'; c.textContent = '⟳ Đang gửi…'; return; }
  if (!CD?.ketNoi?.url) { c.className = 'chip pend'; c.textContent = n ? `💾 ${n} trên máy` : '💾 Trên máy'; return; }
  if (!n) { c.className = 'chip'; c.textContent = '✓ Đã lưu sổ'; return; }
  c.className = navigator.onLine ? 'chip pend' : 'chip bad';
  c.textContent = navigator.onLine ? `⟳ ${n} chờ gửi` : `📵 ${n} chờ sóng`;
}
$('#syncChip').addEventListener('click', () => { if (!CD.ketNoi.url) chuyenTab('so'); else dongBo(true); });
window.addEventListener('online', () => { hienTrangThaiDongBo(); dongBo(false); });
window.addEventListener('offline', hienTrangThaiDongBo);
// Quay lại ứng dụng: vẽ lại (trừ phần Sổ, để không mất chữ anh đang dán vào ô kết nối)
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (tabHienTai !== 'so' && $('#sheet').hidden) veLai(); else hienTrangThaiDongBo(); dongBo(false); } });

/* ====================== Điều hướng ====================== */
let tabHienTai = 'ghi';
const VE = { ghi: veNhatKy, cay: veCay, nhac: veNhac, so: veSo };
function chuyenTab(t) {
  tabHienTai = t;
  $$('.bottom button').forEach((b) => (b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  veLai();
  window.scrollTo(0, 0);
}
function veLai() {
  const h = homNay();
  $('#today').textContent = `${vnThu(h)}, ${vnNgay(h)}`;
  VE[tabHienTai]();
  const n = soNhacCanLam();
  const bd = $('#nhacBadge'); bd.hidden = !n; bd.textContent = n;
  hienTrangThaiDongBo();
}
$$('.bottom button').forEach((b) => b.addEventListener('click', () => chuyenTab(b.dataset.tab)));

/* ====================== Khởi động ====================== */
(async () => {
  try {
    await napCaiDat();
    await napDuLieu();
    const n = await napSoCu();
    chuyenTab(soNhacCanLam() ? 'nhac' : 'ghi');
    if (n) bao(`Đã chuyển ${n} mục từ sổ cũ sang (nhật ký, hồ sơ cây C001, lịch năm).`, 6000);
    if (navigator.storage?.persist) navigator.storage.persist();
    dongBo(false);
  } catch (e) {
    $('#main').innerHTML = `<section class="card"><p class="note warn">Không mở được dữ liệu trên máy: ${esc(e?.message || e)}. Anh thử tải lại trang.</p></section>`;
  }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
