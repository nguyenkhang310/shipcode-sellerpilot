# Báo cáo nâng cấp SellerPilot

Ngày 28/12/2026 · [Kế hoạch và checklist](SELLERPILOT_PLAN.md)

## Trải nghiệm sau thay đổi

1. Đăng nhập và mở **Quản lý → Kế hoạch hôm nay**. Khi dashboard hoạt động, ứng dụng sử dụng chu kỳ đồng bộ hiện có để quét đơn chờ, tồn thấp và đánh giá chưa trả lời. Nếu có sản phẩm hết hàng, hệ thống đưa tồn kho lên trước. Mỗi nhóm dẫn tới màn hình xử lý tương ứng. Với đánh giá, ưu tiên phản hồi nhóm 1–2 sao.
2. Chọn **Xem trước nhóm đơn**, kiểm tra mã, số lượng và giá trị. Bỏ chọn những đơn chưa muốn xử lý, rồi bấm **Xác nhận**. Mỗi lượt xét tối đa 10 đơn chờ cũ nhất. Đơn hợp lệ chuyển sang **Chờ lấy hàng**, giữ nguyên tình trạng thanh toán. Danh sách đang duyệt không nhận thêm đơn khi đồng bộ. Có kết quả từng đơn và tổng số thành công.
3. Trong chat, nhấn **Lập kế hoạch hôm nay** hoặc hỏi “Việc buổi sáng, ưu tiên đánh giá trước”. Gemini có thể chọn và sắp xếp ba công cụ đọc theo mục tiêu. Nếu không có khả năng này, quá 5 giây hoặc kết quả sai cấu trúc, backend dùng quy tắc cục bộ. Live có thể tra cứu cùng kế hoạch qua công cụ đọc shop. Chủ shop duyệt nhóm trên dashboard.
4. Khi AI không khả dụng, câu “Đăng sản phẩm bàn phím Nova K75 giá 990k” giữ tên và giá 990.000₫ trong bản nháp rồi hỏi tồn kho. Quy trình đăng thật vẫn yêu cầu đủ thông tin, ảnh và xác nhận.
5. Nút **EN / VI** ở đăng nhập và thanh trên cùng đổi ngôn ngữ giao diện. Mặc định là tiếng Việt. Ngôn ngữ hội thoại Live có lựa chọn riêng. Khi khởi tạo mới, shop mẫu UTech có tên và mô tả sản phẩm tiếng Việt nhất quán hơn.

## Chi tiết theo file

### Lập kế hoạch và xử lý đơn

| File | Thay đổi |
|---|---|
| `backend/app/services/daily_plan.py` | Mới. Chọn bước đọc theo yêu cầu, tổng hợp đơn hợp lệ theo shop, mẫu SKU tồn thấp, đánh giá 1–2 sao. Tạo phản hồi Việt hoặc Anh và chuyển sang quy tắc cục bộ khi cần. |
| `backend/app/ai/advisor_contracts.py` | Định nghĩa DailyTools, chỉ chấp nhận danh sách giới hạn trong orders, inventory và reviews. |
| `backend/app/ai/gemini.py` | Thêm lựa chọn công cụ dựa trên mục tiêu và số lượng việc. Kiểm tra đích HTTPS trước khi POST sang Gemini hoặc Groq. |
| `backend/app/api/v1/endpoints/management.py` | Bổ sung daily_plan vào phản hồi dashboard của shop đã xác thực. |
| `backend/app/services/chat_dispatch.py` | Chuyển yêu cầu kế hoạch sang chat, tránh ghi nhầm vào bản nháp đang mở. |
| `backend/app/services/chat.py` | Chạy bước lập kế hoạch và ghi nhận công cụ trong lượt chat. |
| `backend/app/services/live_shop.py` | Trả lời yêu cầu kế hoạch qua công cụ đọc dữ liệu Live. |
| `frontend/src/api/types.ts` | Bổ sung kiểu dữ liệu bước, mẫu tồn kho, số đánh giá cần ưu tiên và phiên bản từng đơn. |
| `frontend/src/features/dashboard/DailyPlan.tsx` | Mới. Xem trước, chọn đơn, duyệt, theo dõi và thử lại với mã yêu cầu ban đầu. Tái sử dụng API cập nhật từng đơn. |
| `frontend/src/features/dashboard/DashboardScreen.tsx` | Hiển thị kế hoạch theo shop, vô hiệu hóa duyệt khi mất đồng bộ và dịch các phần chính. |
| `frontend/src/features/dashboard/ActionQueue.tsx` | Đồng bộ ưu tiên với kế hoạch và dịch nhãn công việc. |

### Bảo mật và xử lý lỗi

| File | Thay đổi |
|---|---|
| `backend/app/services/ai/guardrails.py` | Lọc bản sao văn bản gửi model, bao gồm dữ liệu lồng nhau. Che các mẫu email, số di động Việt Nam, Bearer, bí mật và trường riêng tư. Mở rộng mẫu chỉ dẫn độc hại Việt, Anh, Trung và các loại thao tác cần xác nhận. |
| `backend/app/services/chat_requests.py` | Áp dụng bộ lọc trước provider cho các lượt chat, gồm cả bản nháp và tư vấn. |
| `backend/app/api/v1/endpoints/browser_connector.py` | Áp dụng bộ lọc cho provider của connector, giữ nguyên phạm vi quyền. |
| `backend/app/api/v1/endpoints/live.py` | Lọc lịch sử, ngữ cảnh sản phẩm, văn bản đọc lại và phản hồi công cụ trước khi gửi Gemini. Từ chối một số chỉ dẫn đáng ngờ trong lời nói đã chuyển thành chữ hoặc đối số công cụ. |
| `backend/app/services/live_actions.py` | Kiểm tra điều kiện duyệt trước khi áp dụng thao tác Live. |
| `backend/app/services/product_edits.py` | Kiểm tra phê duyệt cho đề xuất chỉnh sửa hoặc lưu trữ sản phẩm. |
| `backend/app/services/product_drafts.py` | Tách tên khỏi giá và tồn kho, hỏi trường còn thiếu khi không có ảnh, kiểm tra xác nhận đăng qua chat. |
| `backend/app/core/security_headers.py` | Giới hạn đích POST suy luận theo máy chủ HTTPS. Hàm kiểm tra URL chung kiểm tra các IP trả về. |
| `docs/security-audit/REPORT.md` | Thay tuyên bố bảo đảm tuyệt đối bằng phạm vi thực tế và giới hạn, tách đánh giá lịch sử. |

### Giao diện và dữ liệu mẫu

| File | Thay đổi |
|---|---|
| `frontend/src/app/Language.tsx` | Mới. Quản lý ngôn ngữ và lưu lựa chọn trên thiết bị. |
| `frontend/src/App.tsx` | Cung cấp ngôn ngữ cho ứng dụng SellerPilot. |
| `frontend/src/components/layout/TopBar.tsx` | Thêm nút ngôn ngữ và điều chỉnh header hẹp. |
| `frontend/src/components/layout/BottomNav.tsx` | Dịch các tab. |
| `frontend/src/features/auth/LoginScreen.tsx` | Thêm đổi ngôn ngữ trước đăng nhập, dịch biểu mẫu và trợ giúp. |
| `frontend/src/features/auth/SecuritySettings.tsx` | Dịch nhãn tài khoản và đăng xuất. |
| `frontend/src/features/assistant/AssistantChat.tsx` | Dịch phần chào, gợi ý, nút nhập. Thêm lối vào kế hoạch và nhắc về quyền riêng tư khi gửi ảnh hoặc dùng Live. |
| `frontend/src/features/assistant/ProductDraftCard.tsx` | Dịch trạng thái bản nháp và thao tác đăng hoặc điền form. |
| `frontend/src/features/assistant/ProductEditCard.tsx` | Dịch nội dung xem trước, trạng thái và quyết định sửa hoặc xóa. |
| `frontend/src/features/assistant/live/preferences.tsx` | Dịch nhãn cài đặt giọng nói. |
| `frontend/src/features/dashboard/PerformanceOverview.tsx` | Dịch chỉ số và thông tin so sánh. |
| `frontend/src/features/dashboard/ManagementCharts.tsx` | Dịch biểu đồ, đơn vị rút gọn và phân bố trạng thái. |
| `frontend/src/features/dashboard/PeriodPicker.tsx` | Dịch bộ chọn kỳ và lịch. |
| `frontend/src/features/dashboard/ManagementSheet.tsx` | Dịch danh mục, hàng tồn, công việc và cài đặt. |
| `frontend/src/features/dashboard/ProductEditor.tsx` | Dịch trường sản phẩm, xem lại, lưu và xác nhận xóa. |
| `frontend/src/features/dashboard/OrdersPanel.tsx` | Dịch tìm kiếm, bộ lọc, thanh toán và thao tác đơn. |
| `frontend/src/features/dashboard/orderPresentation.ts` | Dùng chung nhãn trạng thái và thao tác đơn theo ngôn ngữ. |
| `frontend/src/features/dashboard/OrderTracking.tsx` | Dịch tiến trình giao hàng và các bước tiếp theo. |
| `frontend/src/features/dashboard/OrderEditor.tsx` | Dịch biểu mẫu, xem trước và duyệt cập nhật đơn. |
| `UTE MALL/demo_catalog.py` | Mới. Tạo tên và mô tả mẫu từ nhóm hàng, nhãn hiệu, thông số có sẵn và mã sản phẩm cho nguồn ABO của UTech. |
| `UTE MALL/bootstrap_demo.py` | Áp dụng chuẩn hóa khi tạo shop mới. Giữ bản catalog gốc, ID, SKU và liên kết đơn hàng. |

### Kiểm thử và theo dõi

| File | Thay đổi |
|---|---|
| `backend/tests/test_daily_workflow.py` | Mới. Kiểm tra phạm vi shop, phiên bản đơn, thử lại, chọn công cụ, bản nháp không ảnh, dữ liệu vào model, ảnh kèm văn bản và lọc chỉ dẫn. |
| `frontend/tests/daily-plan.cjs` | Mới. Kiểm thử Chromium sau khi build web. Chặn mọi yêu cầu mạng và mô phỏng đăng nhập, xem trước, mất kết nối, thử lại và đổi ngôn ngữ. |
| `docs/SELLERPILOT_PLAN.md` | Checklist lập trước khi triển khai, cập nhật theo tiến độ. |
| `docs/SELLERPILOT_REPORT.md` | Báo cáo này. |

## Kết quả xác minh

- Backend đạt 979 bài kiểm thử. Pytest ghi nhận 3.386 cảnh báo, gồm các cảnh báo API Python sắp ngừng hỗ trợ.
- `npm run typecheck`, `npm run test:api`, `npm run test:auth`, `npm run test:extension`, `npm run build` và `git diff --check` đều đạt.
- `npm ci`, `npm run doctor` và khởi động `npm run demo -- --no-reload` đã thực hiện. Doctor và demo dùng bản sao tạm, 24 shop và 1.500 đơn mô phỏng. Đối chiếu 273 sản phẩm UTech có tên riêng biệt và giữ đúng ID, SKU.
- Chromium kiểm tra tại 320, 390 và 1024 px. Không phát sinh lệnh ghi trước khi duyệt. Khi lần đầu mất kết nối, thử lại dùng đúng mã yêu cầu. Đơn bỏ chọn không được gửi. API thật được kiểm tra riêng bằng TestClient với SQLite tạm.
- Bài kiểm thử trình duyệt dùng Playwright và Chromium. Sau khi build web, chạy `node frontend/tests/daily-plan.cjs` với `PLAYWRIGHT_MODULE` và `CHROME_EXECUTABLE` nếu chúng không ở đường dẫn mặc định.

## Giới hạn cần biết

- Quét chủ động diễn ra khi dashboard đang hoạt động. Chưa có tác vụ nền khi đóng app hoặc thông báo đẩy. Bước nhập hàng và trả lời đánh giá dẫn đến màn hình tương ứng để chủ shop xử lý. Xác nhận nhiều đơn là các giao dịch riêng, có thể thành công một phần. Mã thử lại được giữ khi danh sách duyệt còn mở.
- Che thông tin áp dụng cho văn bản nhận dạng được. Ảnh và âm thanh gốc vẫn có thể chứa thông tin cá nhân. Không có OCR hay xử lý che giọng nói tại thiết bị. Kiểm thử dùng provider giả lập, chưa gọi Gemini thật hoặc kiểm tra quyền mic, tắt/bật, ngắt lời và mở lại trên điện thoại thật.
- Tiếng Anh áp dụng cho các luồng chính. Một số thông báo, nội dung chat, dữ liệu của người bán và màn hình phụ vẫn có thể là tiếng Việt. Web mô phỏng giữ nguyên thương hiệu. Shop đã có dữ liệu và các shop khác không bị ghi đè.
