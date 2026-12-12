# Điểm danh thi bằng mã QR (v2)

Giám thị quét mã QR (MSSV) in trên danh sách dự thi → điện thoại hiện ảnh lớn + thông tin sinh viên để đối chiếu, chống thi hộ.

- `index.html` – app giám thị (quét QR, xác nhận đúng người, cảnh báo sai phòng / đã điểm danh).
- `admin.html` – trang quản trị (tải dữ liệu SV + ảnh, tạo đợt thi, in danh sách dự thi có cột QR).
- Máy chủ dữ liệu: Google Apps Script gắn với Google Sheet của trường (file `Code.gs` lưu riêng, không nằm trong repo này).

Repo chỉ chứa mã nguồn giao diện. **Không có dữ liệu sinh viên** – dữ liệu và ảnh nằm trong Google Sheets/Drive của trường, chỉ truy cập được sau khi đăng nhập tài khoản trường.
