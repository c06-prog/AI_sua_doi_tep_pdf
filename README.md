# ScanText Studio

Công cụ quét mặt chữ từ tài liệu PDF / ảnh scan, tự động nhận diện **màu sắc, kích cỡ, phông chữ, độ đậm, độ nghiêng, đường chân chữ** và cho phép chỉnh sửa trực tiếp giữ nguyên định dạng gốc.

## Tính năng chính
- **Tải PDF nhiều trang & Ảnh scan**: Tách trang tự động bằng PyMuPDF, hỗ trợ thêm trang, nhân bản trang (`⧉`), dán ảnh trực tiếp (`Ctrl + V`), kéo thả sắp xếp thứ tự và xóa trang.
- **OCR tiếng Việt vượt nền khó**: Tiền xử lý tách nền màu vàng, watermark, sọc hoa văn phía sau chữ giúp nhận diện chính xác cả trên giấy chứng nhận/biểu mẫu scan.
- **Nhận diện kiểu chữ tự động**: Phân tích màu mực thực tế (kèm bút hút màu `🧪`), cỡ chữ, phông `Times New Roman` / `Arial`, độ đậm (`Bold`), độ nghiêng (`Italic`), góc xoay dòng và đường chân chữ (`baseline`).
- **Bôi chữ nào sửa chữ đó & Trợ lý AI Tìm/Sửa**:
  - Kéo chuột bôi chọn đúng cụm từ muốn sửa hoặc gõ lệnh tiếng Việt tự nhiên (vd: `Tìm 'MÁY KHOAN CỌC' sửa thành 'MÁY ÉP CỌC' in đậm viết hoa`).
  - Xóa nền chữ cũ thông minh bằng OpenCV Inpainting, bảo toàn dấu và dòng chữ lân cận.
- **Chỉnh sửa trực tiếp trên ảnh**: Kéo trượt ngang, nới rộng/thu hẹp cạnh khung, kéo chấm góc chỉnh cỡ chữ cả dòng, đổi kiểu HOA/thường (`AA / Aa / aa`) và xuất lại **PNG** hoặc **PDF**.

## Cài đặt & Chạy
```bash
pip install -r requirements.txt
python server.py
```
Hoặc nhấp đúp vào `run.bat` trên Windows, sau đó mở **http://127.0.0.1:8765**.
