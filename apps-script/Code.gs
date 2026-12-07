/**
 * SỔ VƯỜN – mã đồng bộ chạy trong tài khoản Google của chủ vườn.
 *
 * Nhiệm vụ:
 *  1. Nhận các lần ghi từ ứng dụng Sổ vườn trên điện thoại, ghi vào bảng tính này
 *     (mỗi lần ghi một dòng, có mã riêng nên ghi lại nhiều lần cũng không bị trùng).
 *  2. Lưu ảnh vào thư mục "Sổ vườn - Ảnh" trên Google Drive.
 *  3. Tạo sự kiện trong Lịch Google cho mỗi việc cần nhắc, để điện thoại tự báo.
 *  4. Trả toàn bộ dữ liệu về ứng dụng khi cần khôi phục (đổi máy, mất máy).
 *
 * Cài đặt: xem trang hướng dẫn trong ứng dụng (mục Sổ → Hướng dẫn kết nối).
 * Không cần sửa gì trong tệp này.
 */

const MUI_GIO = 'Asia/Ho_Chi_Minh';
const GIO_NHAC = '06:30';            // giờ báo trong ngày đến hạn
const NHAC_TOI_HOM_TRUOC = 12 * 60;  // thêm một lần báo lúc 18:30 hôm trước (phút)
const THU_MUC_ANH = 'Sổ vườn - Ảnh';
const TRANG_CAI_DAT = 'Cài đặt';

/** Chạy hàm này MỘT LẦN trong trình soạn mã để cấp quyền và lấy khóa kết nối. */
function caiDat() {
  const khoa = layKhoa_();
  layThuMucAnh_();
  CalendarApp.getDefaultCalendar();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(TRANG_CAI_DAT);
  if (!sh) sh = ss.insertSheet(TRANG_CAI_DAT, 0);
  sh.clear();
  sh.getRange(1, 1, 6, 2).setValues([
    ['SỔ VƯỜN – CÀI ĐẶT KẾT NỐI', ''],
    ['Khóa kết nối (nhập vào ứng dụng):', khoa],
    ['Thư mục ảnh trên Drive:', layThuMucAnh_().getUrl()],
    ['', ''],
    ['Lưu ý:', 'Các trang dữ liệu do ứng dụng tự tạo và tự ghi. Muốn sửa số liệu, anh sửa trong ứng dụng; sửa tay trong bảng sẽ bị ghi đè ở lần đồng bộ sau.'],
    ['', 'Cột "Dữ liệu" ở cuối mỗi trang dùng để khôi phục, không xóa và không sửa.'],
  ]);
  sh.getRange('A1').setFontWeight('bold').setFontSize(14);
  sh.getRange('B2').setFontWeight('bold').setFontSize(16).setFontColor('#15803d');
  sh.setColumnWidth(1, 260);
  sh.setColumnWidth(2, 520);
  SpreadsheetApp.flush();
  Logger.log('Khóa kết nối: ' + khoa);
  return khoa;
}

function layKhoa_() {
  const p = PropertiesService.getScriptProperties();
  let k = p.getProperty('KHOA');
  if (!k) {
    const chu = 'abcdefghjkmnpqrstuvwxyz23456789';
    k = '';
    for (let i = 0; i < 8; i++) k += chu.charAt(Math.floor(Math.random() * chu.length));
    p.setProperty('KHOA', k);
  }
  return k;
}

function layThuMucAnh_() {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('THU_MUC_ANH');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* thư mục đã bị xóa: tạo lại */ }
  }
  const f = DriveApp.createFolder(THU_MUC_ANH);
  p.setProperty('THU_MUC_ANH', f.getId());
  return f;
}

function traVe_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return traVe_({ ok: true, ten: 'So vuon', ghiChu: 'Dùng ứng dụng để gửi dữ liệu.' });
}

function doPost(e) {
  let yc;
  try {
    yc = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return traVe_({ ok: false, loi: 'Dữ liệu gửi lên không đọc được.' });
  }
  if (!yc.khoa || yc.khoa !== PropertiesService.getScriptProperties().getProperty('KHOA')) {
    return traVe_({ ok: false, loi: 'sai_khoa' });
  }
  const khoaGhi = LockService.getScriptLock();
  khoaGhi.waitLock(30000);
  try {
    if (yc.viec === 'thu') return traVe_({ ok: true, so: SpreadsheetApp.getActiveSpreadsheet().getUrl() });
    if (yc.viec === 'gui') return traVe_({ ok: true, ketQua: ghiNhieu_(yc.banGhi || []), so: SpreadsheetApp.getActiveSpreadsheet().getUrl() });
    if (yc.viec === 'anh') return traVe_(Object.assign({ ok: true }, luuAnh_(yc)));
    if (yc.viec === 'tai') return traVe_({ ok: true, banGhi: taiTatCa_() });
    return traVe_({ ok: false, loi: 'Không rõ việc cần làm.' });
  } catch (err) {
    return traVe_({ ok: false, loi: String(err && err.message || err) });
  } finally {
    khoaGhi.releaseLock();
  }
}

/* ---------- Ghi bản ghi ---------- */

function layTrang_(ss, ten, tieuDe) {
  let sh = ss.getSheetByName(ten);
  const day = ['Mã'].concat(tieuDe, ['Cập nhật', 'Dữ liệu']);
  if (!sh) {
    sh = ss.insertSheet(ten);
    sh.getRange(1, 1, 1, day.length).setValues([day]).setFontWeight('bold').setBackground('#dff5e6');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 90);
  } else {
    // Cập nhật tiêu đề nếu ứng dụng thêm cột mới
    const cu = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
    if (cu.length !== day.length || cu.some(function (v, i) { return v !== day[i]; })) {
      sh.getRange(1, 1, 1, day.length).setValues([day]).setFontWeight('bold').setBackground('#dff5e6');
    }
  }
  return sh;
}

function banDoMa_(sh) {
  const n = sh.getLastRow();
  const m = {};
  if (n < 2) return m;
  const ids = sh.getRange(2, 1, n - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0]) m[ids[i][0]] = i + 2;
  return m;
}

function chuyenO_(v) {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const p = v.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  return v === null || v === undefined ? '' : v;
}

function ghiNhieu_(ds) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ketQua = [];
  const nhom = {};
  ds.forEach(function (b) { (nhom[b.trang] = nhom[b.trang] || []).push(b); });
  Object.keys(nhom).forEach(function (ten) {
    const ds2 = nhom[ten];
    const sh = layTrang_(ss, ten, ds2[0].tieuDe);
    ds2.forEach(function (b) {
      try {
        let ma = banDoMa_(sh);
        const dong = ma[b.id];
        let lichId = '';
        if (b.loai === 'nhac') lichId = xuLyLich_(sh, dong, b);
        if (b.xoa) {
          if (dong) sh.deleteRow(dong);
          ketQua.push({ id: b.id, ok: true });
          return;
        }
        const duLieu = Object.assign({}, b.duLieu, { _loai: b.loai, _capNhat: b.capNhat, _lich: lichId || undefined });
        const hang = [b.id].concat(b.hang.map(chuyenO_), [new Date(b.capNhat), JSON.stringify(duLieu)]);
        const r = dong || Math.max(sh.getLastRow(), 1) + 1;
        sh.getRange(r, 1, 1, hang.length).setValues([hang]);
        hang.forEach(function (v, i) {
          if (v instanceof Date) sh.getRange(r, i + 1).setNumberFormat(i === hang.length - 2 ? 'dd/MM/yyyy HH:mm' : 'dd/MM/yyyy');
        });
        ketQua.push({ id: b.id, ok: true });
      } catch (err) {
        ketQua.push({ id: b.id, ok: false, loi: String(err && err.message || err) });
      }
    });
    // Nhật ký và quan sát: xếp theo ngày mới nhất ở trên cho dễ xem
    if (sh.getLastRow() > 2 && (ds2[0].loai === 'nhatky' || ds2[0].loai === 'quansat' || ds2[0].loai === 'nhac')) {
      sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).sort({ column: 2, ascending: ds2[0].loai === 'nhac' });
    }
  });
  return ketQua;
}

/* ---------- Lịch Google cho việc cần nhắc ---------- */

function xuLyLich_(sh, dong, b) {
  const lich = CalendarApp.getDefaultCalendar();
  let lichId = '';
  if (dong) {
    try {
      const cu = JSON.parse(sh.getRange(dong, sh.getLastColumn()).getValue() || '{}');
      lichId = cu._lich || '';
    } catch (e) { lichId = ''; }
  }
  let sk = null;
  if (lichId) { try { sk = lich.getEventById(lichId); } catch (e) { sk = null; } }
  const d = b.duLieu || {};
  const conNhac = !b.xoa && !d.xong && d.ngay;
  if (!conNhac) {
    if (sk) { try { sk.deleteEvent(); } catch (e) { /* đã xóa */ } }
    return '';
  }
  const batDau = Utilities.parseDate(d.ngay + ' ' + GIO_NHAC, MUI_GIO, 'yyyy-MM-dd HH:mm');
  const ketThuc = new Date(batDau.getTime() + 30 * 60000);
  const tieuDe = '🌱 ' + (d.vuonTen ? d.vuonTen + ': ' : '') + (d.viec || 'Việc vườn');
  const moTa = (d.ghi_chu || '') + '\n\n(Tạo từ ứng dụng Sổ vườn. Đánh dấu xong trong ứng dụng thì nhắc này tự xóa.)';
  if (sk) {
    sk.setTitle(tieuDe);
    sk.setTime(batDau, ketThuc);
    sk.setDescription(moTa);
  } else {
    sk = lich.createEvent(tieuDe, batDau, ketThuc, { description: moTa });
  }
  sk.removeAllReminders();
  sk.addPopupReminder(0);
  sk.addPopupReminder(NHAC_TOI_HOM_TRUOC);
  return sk.getId();
}

/* ---------- Ảnh ---------- */

function luuAnh_(yc) {
  const thuMuc = layThuMucAnh_();
  const tenTep = (yc.tenTep || yc.id) + '.jpg';
  const cu = thuMuc.getFilesByName(tenTep);
  if (cu.hasNext()) {
    const f = cu.next();
    return { url: f.getUrl(), tepId: f.getId() };
  }
  const blob = Utilities.newBlob(Utilities.base64Decode(yc.duLieu), yc.kieu || 'image/jpeg', tenTep);
  const f = thuMuc.createFile(blob);
  if (yc.moTa) f.setDescription(yc.moTa);
  return { url: f.getUrl(), tepId: f.getId() };
}

/* ---------- Tải về để khôi phục ---------- */

function taiTatCa_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const ra = [];
  ss.getSheets().forEach(function (sh) {
    if (sh.getName() === TRANG_CAI_DAT) return;
    const n = sh.getLastRow(), c = sh.getLastColumn();
    if (n < 2 || c < 3) return;
    const tieuDe = sh.getRange(1, 1, 1, c).getValues()[0];
    if (tieuDe[0] !== 'Mã' || tieuDe[c - 1] !== 'Dữ liệu') return;
    const vals = sh.getRange(2, 1, n - 1, c).getValues();
    vals.forEach(function (h) {
      if (!h[0] || !h[c - 1]) return;
      try {
        const d = JSON.parse(h[c - 1]);
        ra.push({ id: h[0], loai: d._loai, capNhat: d._capNhat, duLieu: d });
      } catch (e) { /* bỏ dòng hỏng */ }
    });
  });
  return ra;
}
