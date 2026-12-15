# Điểm danh thi theo danh sách có ảnh (v3)

Mỗi phòng thi được phân công ngẫu nhiên 2 giám thị (GT1 bốc từ nhóm GT1 – phát đề, GT2 bốc từ nhóm GT2 – gọi tên). Giám thị 2 mở link, chọn đợt/phòng được gán, app tải danh sách thí sinh của phòng (ảnh, họ tên, MSSV, ngày sinh, lớp, ngành, khóa học). Đối chiếu mặt xong bấm **✔ Có mặt** → thẻ ẩn đi, chỉ còn thí sinh chưa xác nhận.

- `index.html` + `gt.js` – app giám thị (danh sách thẻ, hoàn tác, đánh dấu vắng, gửi nền khi mạng yếu).
- `admin.html` – trang quản trị (dữ liệu SV + ảnh, danh sách giám thị, 2 nhóm giám thị, phân công ngẫu nhiên 2 giám thị/phòng, in danh sách dự thi và bảng phân công).
- Máy chủ dữ liệu: Google Apps Script gắn với Google Sheet của trường (`Code.gs` lưu riêng, không nằm trong repo).

Repo chỉ chứa mã nguồn giao diện. **Không có dữ liệu sinh viên/giám thị.**
