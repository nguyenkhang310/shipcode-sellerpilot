# Phạm vi kiểm chứng bảo mật SellerPilot

## Kết quả hiện tại

| Hạng mục | Cơ chế đang dùng | Giới hạn |
|---|---|---|
| Văn bản gửi AI | `GuardedProvider` lọc tin nhắn, lịch sử và dữ liệu lồng nhau trước khi gọi provider từ chat, bản nháp hoặc connector. Live lọc lịch sử, ngữ cảnh sản phẩm và kết quả công cụ gửi lên Gemini. | Che theo mẫu email, số di động Việt Nam, Bearer, một số bí mật và trường định danh. Email và số điện thoại được khôi phục trong câu trả lời để không làm hỏng nội dung người bán. Không bảo đảm nhận ra mọi địa chỉ hay tên riêng trong văn bản tự do. Dữ liệu gốc trong shop và lịch sử cục bộ vẫn giữ nguyên. |
| Ảnh và giọng nói | Lọc phần văn bản đi kèm. Gemini nhận dữ liệu ảnh và âm thanh để xử lý theo tính năng người bán sử dụng. | Không có OCR hoặc bộ lọc giọng nói tại thiết bị để che thông tin cá nhân trong dữ liệu nhị phân. Tránh gửi ảnh vận đơn và đọc thông tin nhạy cảm. |
| Chỉ dẫn độc hại | Nhận diện một số mẫu tiếng Việt, Anh và Trung, từ chối bằng câu cố định mà không gọi AI. Phân quyền, xác nhận và kiểm tra dữ liệu do backend đảm nhiệm. | Regex chỉ bao phủ các mẫu đã định nghĩa. |
| Thao tác ghi | Đăng, sửa, xóa sản phẩm và thao tác Live qua bước xem trước và xác nhận của từng luồng. Duyệt nhiều đơn dùng API đơn hàng đã xác thực với phiên bản và mã yêu cầu cho từng đơn. | Bước chọn và xác nhận nhiều đơn diễn ra ở giao diện. API vẫn cho chủ shop sửa từng đơn theo quyền vốn có. |
| Dữ liệu gửi lên | Body quá giới hạn bị từ chối bằng `413` trước khi nạp hết vào bộ nhớ: 1 MB cho API thường, 70 MB cho ảnh bản nháp và 12 MB cho extension khi có header đăng nhập. | Người gọi có header `Authorization` bất kỳ được dùng mức lớn trước khi token được kiểm tra. Triển khai Internet vẫn cần giới hạn ở proxy. |
| Thông báo đẩy | Chỉ gửi khi người bán bật. Nội dung qua Expo gồm số lượng, mã SKU và loại thông báo, không có tên khách, liên hệ hay số tiền. | Expo, Apple và Google xử lý mã thiết bị cùng nội dung này. Chưa thử trên điện thoại thật. |
| Nhật ký lỗi | Lỗi ngoài dự kiến ghi loại lỗi, tệp, dòng và mẫu đường dẫn, không ghi nội dung lỗi vì có thể chứa dữ liệu khách. | Cần tái hiện bằng dữ liệu mẫu khi muốn xem chi tiết. |
| Địa chỉ đích | Chỉ chấp nhận hai máy chủ HTTPS của Gemini và Groq cho POST suy luận, tắt chuyển hướng. Live dùng URL WSS cố định. | Kết nối nội bộ như Ollama dùng cấu hình quản trị riêng. Kiểm thử hàm kiểm tra IP không chứng minh an toàn cho mọi kết nối của hệ thống. |

Kiểm thử liên quan gồm [luồng API](../../backend/tests/test_daily_workflow.py), [hàm bảo vệ](../../backend/tests/test_security_audit.py), [Live](../../backend/tests/test_live.py) và [Gemini](../../backend/tests/test_gemini_client.py). Dùng dữ liệu giả lập, không gửi thông tin khách thật để kiểm thử.

`ENABLE_STRICT_SECURITY` điều khiển middleware header. Việc lọc bản sao gửi AI và kiểm tra đích POST độc lập với cờ này.

## Hồ sơ kiểm tra trước đây

Bảng dưới ghi nhận đánh giá lịch sử ngày 21/11/2026. Những mục chưa kiểm tra lại không được coi là chứng nhận an toàn cho phiên bản hiện tại.

| STT | Tiêu chí Kiểm toán | Bề mặt Tấn công (Cloudflare Skill) | Trạng thái | Bằng chứng Kiểm thử (PoC) |
| :---: | :--- | :--- | :---: | :--- |
| **1** | Chống XSS | `CLIENT-SIDE.md#dom-injection` | **SAFE** | Jinja2 autoescape & React text rendering an toàn |
| **2** | Chống Clickjacking | `CLIENT-SIDE.md#ui-redress-framing` | **VÁ XONG** | `X-Frame-Options: SAMEORIGIN` có mặt trong response |
| **3** | Chống SQL Injection | `WEB-PROTOCOL-AND-AUTH.md#injection` | **SAFE** | SQLAlchemy parameterized queries 100% |
| **4** | Chống NoSQL / Command Injection | `WEB-PROTOCOL-AND-AUTH.md#injection` | **SAFE** | Không dùng hàm `os.system` / `eval` với user input |
| **5** | Chống CSRF | `WEB-PROTOCOL-AND-AUTH.md#csrf` | **SAFE** | Flask-WTF CSRFProtect & Bearer token API |
| **6** | Auth & Session Protection | `WEB-PROTOCOL-AND-AUTH.md#auth-protocols` | **SAFE** | Scrypt hash salt riêng, Session rotate on login |
| **7** | Chống Broken Access Control & IDOR | `DATA-ISOLATION-AND-LIFECYCLE.md` | **SAFE** | Backend verify ownership `shop_id` của current user |
| **8** | Chống Information Disclosure | `ATTACK-CLASSES.md#secret-leakage` | **SAFE** | Khóa bí mật bọc `SecretStr`, không leak stack trace |
| **9** | Chống SSRF | `WEB-PROTOCOL-AND-AUTH.md#ssrf` | Kiểm thử hàm | Xem phạm vi đích kết nối ở trên |
| **10** | Bảo vệ File Upload | `WEB-PROTOCOL-AND-AUTH.md#file-upload-abuse` | **SAFE** | Kiểm tra magic bytes ảnh, sinh tên file ngẫu nhiên UUID |
| **11** | Bảo mật CORS & Headers | `CLIENT-SIDE.md#security-headers` | **VÁ XONG** | CORS origin regex chuẩn + `X-Content-Type-Options: nosniff` |
| **12** | Chống Open Redirect | `WEB-PROTOCOL-AND-AUTH.md#open-redirect` | **SAFE** | Sử dụng hàm `is_safe_url` kiểm tra domain |
| **13** | Quản lý Dependency & Supply Chain | `SUPPLY-CHAIN-AND-RELEASE.md` | **SAFE** | Package-lock.json đồng bộ, 0 CVE nghiêm trọng |
| **14** | Chống Race Condition | `RESOURCE-EXHAUSTION-AND-AVAILABILITY.md` | **SAFE** | Database transactions atomic, serialized reservation |
| **15** | Rate Limiting & Chống DoS | `RESOURCE-EXHAUSTION-AND-AVAILABILITY.md` | **SAFE** | Flask-Limiter kích hoạt trên auth/checkout |
| **16** | Bảo mật Browser Extension MV3 | `SUPPLY-CHAIN-AND-RELEASE.md#extension` | **SAFE** | CSP `script-src 'self'`, kiểm tra `sender.id`, lọc PII |
| **17** | Bảo vệ dữ liệu AI | AI-AND-LLM | Kiểm tra theo luồng | Xem phạm vi hiện tại ở trên |
