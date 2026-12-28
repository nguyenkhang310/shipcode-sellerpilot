# Báo cáo nâng cấp quy trình hằng ngày

Ngày 28/12/2026 · [Kế hoạch và checklist](SELLERPILOT_PLAN.md)

Tài liệu mô tả phần quy trình hằng ngày sau khi nhánh `feat/sellerpilot-daily-workflow`
được gộp với bản nâng cấp giao diện, Live và ba ngôn ngữ.

## Trải nghiệm

1. **Quản lý → Việc cần làm** xếp đơn chờ, hàng sắp hết và đánh giá chưa trả lời theo thứ tự
   nên xử lý. Có sản phẩm hết hàng thì tồn kho lên trước. Mỗi dòng ghi lý do (đơn cũ nhất từ
   lúc nào, SKU nào đã hết, bao nhiêu đánh giá 1–2 sao) và mở đúng màn hình xử lý.
2. **Duyệt nhanh** mở danh sách tối đa 10 đơn chờ cũ nhất. Chủ shop xem mã, sản phẩm, số món,
   giá trị, bỏ chọn đơn chưa muốn xử lý rồi mới xác nhận. Đơn hợp lệ chuyển sang **Chờ lấy
   hàng**, tình trạng thanh toán giữ nguyên. Danh sách đang xem không tự nhận thêm đơn mới.
3. Từng đơn báo kết quả riêng. Mất kết nối giữa chừng thì dừng lại, bấm thử lại dùng đúng mã
   yêu cầu ban đầu nên không xác nhận trùng. Đơn vừa bị sửa ở nơi khác được bỏ qua và báo rõ.
4. Trong chat hoặc Live, hỏi “Việc cần làm hôm nay”, “What should I do today?” hay
   “今天要做什么”. Có thể đặt ưu tiên: “Việc buổi sáng, ưu tiên đánh giá trước”. Câu trả lời
   trong chat có nút mở bảng duyệt nhanh.
5. Khi AI không khả dụng, “Đăng sản phẩm bàn phím Nova K75 giá 990k” vẫn giữ tên và giá
   990.000₫ trong bản nháp rồi hỏi tồn kho. Đăng thật vẫn cần đủ thông tin, ảnh và xác nhận.

## Cách hoạt động

| Phần | File |
|---|---|
| Nhận yêu cầu, chọn bước, soạn câu trả lời Việt/Anh/Trung | `backend/app/services/daily_plan.py` |
| Gemini chọn công cụ đọc, chỉ khi chủ shop nêu mục tiêu mà quy tắc cục bộ chưa hiểu | `backend/app/ai/gemini.py`, `advisor_contracts.py` |
| `daily_plan` trong phản hồi dashboard của shop đã xác thực | `backend/app/api/v1/endpoints/management.py` |
| Nối vào chat và Live | `chat_dispatch.py`, `chat.py`, `chat_language.py`, `live_shop.py` |
| Thẻ Việc cần làm | `frontend/src/features/dashboard/ActionQueue.tsx` |
| Bảng duyệt nhanh, dùng lại API cập nhật từng đơn | `frontend/src/features/dashboard/BatchOrders.tsx` |
| Nút mở bảng duyệt từ chat | `frontend/src/features/assistant/OrderChatAction.tsx` |
| Lọc dữ liệu gửi AI, nhận diện chỉ dẫn độc hại | `backend/app/services/ai/guardrails.py` |
| Giới hạn máy chủ nhận yêu cầu AI | `backend/app/core/security_headers.py` |
| Tên và mô tả tiếng Việt cho shop mẫu tạo mới | `UTE MALL/demo_catalog.py` |

Phạm vi bảo mật và giới hạn: [docs/security-audit/REPORT.md](security-audit/REPORT.md).

## Khác với nhánh ban đầu

- **Bộ lọc chỉ dẫn độc hại** từng chặn nhầm câu bình thường như “Đừng quên đọc hướng dẫn sử
  dụng” hoặc “Bỏ qua các đơn đã hủy”. Mẫu nhận diện được thu hẹp và có kiểm thử cho cả câu
  thường lẫn câu tấn công. Tin bị từ chối nhận câu trả lời cố định theo ngôn ngữ của người dùng.
- **Email và số điện thoại** được che khi gửi AI và khôi phục trong câu trả lời, để chữ
  `[REDACTED_PHONE]` không lọt vào mô tả sản phẩm. Live đọc lại đúng số người bán vừa nói.
- **Kế hoạch hằng ngày** không chờ AI khi chỉ hỏi việc cần làm. Bổ sung tiếng Trung và nhiều
  cách hỏi hơn.
- **Ba kiểm tra xác nhận** thêm vào `product_drafts.py`, `product_edits.py`, `live_actions.py`
  được bỏ vì điều kiện đó luôn đúng tại vị trí gọi. Bước xem trước và xác nhận vẫn nằm ở luồng
  nghiệp vụ như trước.
- **`Language.tsx`** (hai ngôn ngữ) được thay bằng `frontend/src/i18n/` (Việt, Anh, Trung).
  **`DailyPlan.tsx`** được thay bằng thẻ Việc cần làm và `BatchOrders.tsx`.
- **Tên sản phẩm mẫu** đọc loại hàng từ tiêu đề gốc thay vì phân loại sai của nguồn, giữ hãng,
  cổng cắm, kích thước và dòng máy tương thích.

## Kiểm thử

- `backend/tests/test_daily_workflow.py`: phạm vi shop, phiên bản đơn, ưu tiên, ba ngôn ngữ,
  câu bình thường và câu tấn công, khôi phục liên hệ, danh sách máy chủ được phép.
- `frontend/tests/daily-plan.cjs`: thứ tự, chọn đơn, mất phản hồi, đơn vừa đổi, bấm hai lần,
  máy chủ cũ, ba ngôn ngữ ở nhiều độ rộng. API được giả lập hoàn toàn.
- `UTE MALL/tests/bootstrap_test.py`: tên sản phẩm mẫu.

## Giới hạn

- Backend quét shop khi API đang chạy và báo ở mọi tab. Máy chủ tắt thì không có thông báo;
  lần chạy lại sẽ báo phần phát sinh trong lúc tắt.
- Thông báo đẩy khi đã tắt app cần bản cài riêng, dự án Expo và khóa APNs/FCM. Phần này mới
  kiểm thử bằng API giả lập, chưa thử trên điện thoại thật.
- Duyệt nhiều đơn là các giao dịch riêng, có thể thành công một phần. Mã thử lại được giữ khi
  bảng duyệt còn mở.
- Nhập hàng và trả lời đánh giá vẫn làm ở màn hình tương ứng.
- Che thông tin chỉ áp dụng cho văn bản nhận dạng được, không áp dụng cho ảnh và âm thanh.
- Kiểm thử dùng AI giả lập. Lựa chọn công cụ của Gemini thật và Live trên điện thoại thật cần
  thử riêng.
- Shop đã có dữ liệu giữ nguyên tên sản phẩm.
