# Kiểm thử ứng dụng

Từ root:

```sh
npm run typecheck
npm run test:api
npm run test:auth
npm run test:svg
npm run build
npm run build:ios
```

`i18n.cjs` (nằm trong `test:api`) đối chiếu ba bộ dịch tiếng Anh, tiếng Trung giản thể và phồn thể: cùng
danh sách câu, cùng chỗ điền giá trị, không sót tiếng Việt, mọi câu app hiển thị đều có bản
dịch, và định dạng tiền/ngày theo từng ngôn ngữ. Câu tiếng Việt trong mã nguồn là câu gốc;
thêm câu mới thì thêm bản dịch vào `src/i18n/en.ts`, `src/i18n/zh.ts` và `src/i18n/hk.ts`.
`live-voice.cjs` kiểm tra nhận giọng, phát câu trả lời, ngắt lời, ngôn ngữ Live và vị trí
vùng sáng so với Dynamic Island/tai thỏ.
`push-notifications.cjs` (cũng trong `test:api`) kiểm tra phần thông báo đẩy trên điện thoại
bằng module Expo giả: Expo Go, bản chưa gắn dự án, xin quyền, từ chối và bấm vào thông báo.

TypeScript bật strict và kiểm tra biến/tham số không dùng. `api-transport.cjs` kiểm tra ưu tiên URL API, ID ổn định khi thử lại, lấy kết quả đã lưu và hủy yêu cầu. `chat-messages.cjs` kiểm tra gộp bước upload nội bộ vào caption khi khôi phục lịch sử, giữ gallery và không tải lại ảnh đã hủy.

`svg-gradients.cjs` chạy bộ trích gradient native thật của phiên bản
`react-native-svg` đang cài. Bài này tái hiện cảnh báo `offset=".55"`, rồi kiểm
tra giá trị Stop của dock/biểu đồ không cảnh báo và vẫn giữ mốc 0.55. Browser có
thể chấp nhận chuỗi này nên riêng kiểm tra web không phát hiện được lỗi native.

## API UI giả lập

Từ `backend/`:

```sh
.venv/bin/python tests/chat_reliability_server.py
```

Server dùng shop, đơn hàng, ảnh mẫu và AI có độ trễ hoàn toàn giả lập. Không sao chép shop hoặc gửi dữ liệu lên model.

Dừng phiên Expo phát triển đang chạy trước khi xuất bundle QA, để tránh dùng chung cache với địa chỉ API giả lập. Sau kiểm thử, xuất lại bundle bình thường rồi khởi động `npm run demo`.

Từ root, terminal khác:

```sh
EXPO_PUBLIC_API_URL=http://127.0.0.1:8123/api/v1 npm run build
backend/.venv/bin/python -m http.server 5174 --bind 127.0.0.1 --directory frontend/dist/web
```

Với Playwright/Chrome đã cài, terminal khác từ root:

```sh
node frontend/tests/app-audit.cjs
node frontend/tests/dashboard-periods.cjs
node frontend/tests/daily-plan.cjs
node frontend/tests/dock-themes.cjs
node frontend/tests/management-editing.cjs
node frontend/tests/order-tracking.cjs
node frontend/tests/order-chat.cjs
node frontend/tests/chat-reliability.cjs
node frontend/tests/chat-scroll.cjs
node frontend/tests/chat-history.cjs
node frontend/tests/dashboard-live.cjs
node frontend/tests/chat-motion.cjs
node frontend/tests/chat-reports.cjs
node frontend/tests/chat-product-sync.cjs
node frontend/tests/keyboard.cjs
node frontend/tests/notifications.cjs
```

Nếu Playwright không nằm trong dependency cục bộ, đặt `PLAYWRIGHT_MODULE` tới module đã cài và `CHROME_EXECUTABLE` tới Chrome. `QA_APP_URL` và `QA_API_ORIGIN` có thể đổi địa chỉ test. Không dùng API shop thật cho các test có tạo/sửa dữ liệu.

- `app-audit`: năm tab ở 320/375/430 px, ảnh sản phẩm, tìm kiếm, đơn, input co giãn, keyboard viewport, biểu đồ rỗng, lỗi đồng bộ và giao diện tối.
- `dashboard-periods`: đổi Hôm nay/7/30 ngày khi API chậm, bấm liên tục, phản hồi về trễ, cache 60 giây, khung không co giật, đồng bộ lỗi và phản hồi sai kỳ.
- `daily-plan`: thứ tự việc cần làm, xem trước và chọn đơn, không ghi trước khi xác nhận, thử lại đúng mã yêu cầu khi mất phản hồi, đơn vừa bị sửa, bấm hai lần liên tiếp, bốn thẻ gợi ý ở màn chat, máy chủ cũ chưa có kế hoạch, bốn ngôn ngữ ở 320–1280px. API bị chặn hoàn toàn bằng fixture.
- `dock-themes`: 16 lần đổi sáng/tối ở 320/390/430/520px; kiểm tra material, viền, backdrop, vùng chạm 44px, logo nhô lên, thanh chọn khi bấm nhanh, bản nháp chat và bàn phím. Kiểm tra thêm thẻ sản phẩm/đơn dài và nút cuối tab Shop với màn hình cao 640px ở cả hai theme. API bị chặn hoàn toàn bằng fixture, không cần 8123.
- `management-editing`: chọn ngày, chuyển nhanh trước/sau, phản hồi muộn, lỗi ngày và phục hồi; lịch ở 320/390/520px; form sửa tên/mô tả/giá/tồn, nhập tiền có phân cách, tồn 0, review, retry cùng UUID sau khi server đã lưu, bỏ thay đổi và 409. Xác minh `/qa/identity` trước khi chạy và chỉ ghi shop tạm tại 8123. Chạy **sau app-audit**; chạy lại cần khởi động lại đúng server QA để có dữ liệu gốc.
- `order-tracking`: thao tác đơn QA #10 ngay trong app, review trước khi ghi, chọn hãng, vận đơn, sao chép mã, timeline, cập nhật trạng thái từ phiên khác, giữ bản đang nhập và xử lý 409; không mở tab web. Có ảnh 320/390/520px, dark và reduced motion. Cần API QA sạch; có thể chạy sau `order-editor` (bài đó dùng đơn #5), nhưng không chạy hai bài đồng thời.
- `order-chat`: tra đơn #3 từ chat, mở chi tiết ngay trong app, hỏi tiếp bằng câu ngắn; đơn đã giao cũ có trạng thái khớp lịch sử mà không dựng giờ giao. Kiểm tra 320/390/520px và không có lệnh ghi hay popup.
- `chat-reliability`: Dừng, gửi tiếp sau Dừng, mất phản hồi sau commit, tải lại app và khôi phục upload mà không tạo bản nháp trùng.
- `chat-scroll`: hiệu ứng ba chấm đang gõ, câu trả lời dài tự cuộn, giữ vị trí khi đang đọc tin cũ, nút về cuối và composer co giãn.
- `chat-history`: vuốt trái thực tế, ghim/bỏ ghim, lưu qua reload, hủy/xác nhận xóa hội thoại đang mở và vùng chạm ở 320px.
- `dashboard-live`: số đơn/doanh thu tự cập nhật, khung giữ nguyên, tạm ngừng khi rời Quản lý, cập nhật ngay khi quay lại và phục hồi sau lỗi kết nối.
- `chat-motion`: chuyển tab hiện nội dung đầy đủ ngay, không fade/trượt cả trang; chỉ một tab tương tác, giữ vị trí cuộn sản phẩm, không tải lại danh mục vừa xem và vẫn làm mới sau đồng bộ thủ công. Kiểm tra bản nháp, mở/đóng lịch sử, input 55 dòng và Giảm chuyển động. Chặn toàn bộ API bằng fixture; không cần 8123.
- `chat-product-sync`: soạn, thêm ảnh, đăng và đổi giá sản phẩm qua chat; mất phản hồi khi đăng rồi thử lại không tạo sản phẩm trùng; danh sách sản phẩm tự cập nhật. Ghi vào shop tạm nên cần server QA vừa khởi động.
- `keyboard`: mở bàn phím giả lập ở sáu cỡ điện thoại (320×568 đến 430×932, có cả trường hợp iOS đẩy trang lên), chạm từng ô của màn đăng nhập, chat, tìm kiếm, sửa sản phẩm và sửa đơn. Ô đang nhập và nút gửi/lưu phải nằm trên bàn phím, không bị thanh dưới hay phần tử khác đè lên. Chỉ nhập thử, không lưu.
- `notifications`: thẻ báo ở mọi tab, chuông và số chưa đọc, mở đúng màn từ thông báo, bật/tắt trong Shop, mất kết nối, máy chủ cũ chưa có thông báo, các ngôn ngữ và sáng/tối. API bị chặn hoàn toàn bằng fixture.
- `chat-reports`: gọi API QA thật để đối chiếu biểu đồ với facts, chạm chọn mốc,
  mở/thu bảng, tồn kho và kỳ không phát sinh. Kiểm tra sáng/tối ở 320/390/520px.
  Cần server QA 8123 và web 5174 ở trên; có thể đổi bằng `QA_APP_URL`.
  Không dùng shop thật; thông tin đăng nhập được chặn bằng fixture.

Ảnh và JSON kết quả nằm trong `docs/evaluations/`, được gitignore. Khi xong, dừng hai server QA và chạy lại `npm run build` để bỏ địa chỉ API thử khỏi bundle web.

Server 8123 bỏ qua xác thực. `qa-server.cjs` trả lời các yêu cầu đăng nhập bằng một người
bán giả, và `enterApp(page)` bấm qua màn đăng nhập. Gọi `enterApp` sau mỗi lần mở hoặc tải
lại trang vì phiên web không được lưu. Với `QA_API_ORIGIN` ở cổng 8124, đăng nhập chạy thật.

Các test browser không thay thế kiểm tra safe area, bàn phím, Dynamic Type và vòng đời app trên iPhone thật.

## Kiểm tra đăng nhập thật

Server kiểm tra nghiệp vụ 8123 có override xác thực **chỉ ở fixture test**. Khi
kiểm tra ranh giới bảo mật phải dùng server auth 8124, tạo shop/user hoàn toàn
tạm và giữ nguyên dependency xác thực production:

```sh
backend/.venv/bin/python backend/tests/auth_ui_server.py
```

Phục vụ bundle web ở 5174 như trên, rồi chạy:

```sh
QA_API_ORIGIN=http://127.0.0.1:8124 node frontend/tests/auth-login.cjs
```

`auth-transition.cjs` dùng cùng server QA 8124: kiểm tra vẽ đủ SHIP CODE trước
khi hiện ảnh logo, ghi khoảng cách khung hình trên Chrome, chuyển cảnh sau xác
thực, Giảm chuyển động và `401` xuất hiện ngay giữa chuyển cảnh. Chạy tuần tự
với `auth-login.cjs`; khởi động lại **server QA** giữa hai bài để làm mới dữ liệu
và bộ đếm đăng nhập. Không chạy song song vì bài hết hạn phiên ảnh hưởng cả shop QA.
Ảnh/JSON nằm trong `docs/evaluations/auth-transition/`. Đo Chrome không đại diện
cho tốc độ khung hình trên iPhone thật.

Kiểm tra vòng đời phiên với React renderer riêng đã cài như hướng dẫn ở dưới:

```sh
QA_NODE_MODULES=/tmp/sellerpilot-qa/node_modules node --test frontend/tests/auth-session.cjs
```

Bài này mô phỏng Keychain/API: không token không gọi `/auth/me`, token bị từ chối
chỉ kiểm tra một lần rồi xóa, mất mạng giữ phiên, chờ Face ID và phản hồi cũ không
xóa phiên mới. Không đọc Keychain hoặc thông tin đăng nhập thật.

Script xác minh server QA, dùng tài khoản tổng hợp riêng, kiểm tra trước đăng
nhập không tải dữ liệu shop, sai mật khẩu, đăng xuất/thu hồi, hết hạn và không
lưu token vào browser storage; ảnh riêng tư yêu cầu Bearer; chụp login cả sáng/tối
ở 320/390/430/1024px. Không dùng tài khoản
hoặc API thật. `npm run test:auth` kiểm tra adapter Keychain/Face ID và 401 bằng
mock; chưa thay thế thử trên iPhone có bản native. [Quy trình Face ID](../../docs/AUTHENTICATION.md).

## Kiểm tra lỗi nhảy trang khi đổi kỳ

`dashboard-periods.cjs` và `dashboard-live.cjs` tự chặn API bằng dữ liệu trong
`management-fixture.cjs`, không cần server 8123 và không dùng database shop.
Chỉ cần bundle web đang được phục vụ ở 5174. `dashboard-periods` đo vị trí cuộn,
chiều cao trang, thẻ doanh thu và trạng thái đơn trong lúc tải chậm, lúc lỗi và
khi hồi phục; kiểm tra thêm cache, phản hồi sai kỳ, dữ liệu rỗng và giao diện tối.
Ảnh và kết quả của bài này mặc định nằm ở `docs/evaluations/dashboard-periods/`
(đổi bằng `QA_OUTPUT`).

`dashboard-state.cjs` kiểm tra hook React với API giả: chỉ cử chỉ kéo mới bật
`refreshing`, chuyển kỳ hủy lượt cũ, phản hồi muộn không ghi đè và polling không
thay snapshot khi số liệu giữ nguyên. Có thể cài bộ chạy riêng ngoài repo:

```sh
npm install --prefix /tmp/sellerpilot-qa --no-save react@19.3.0 react-test-renderer@19.3.0
QA_NODE_MODULES=/tmp/sellerpilot-qa/node_modules node --test frontend/tests/dashboard-state.cjs
QA_NODE_MODULES=/tmp/sellerpilot-qa/node_modules node --test frontend/tests/navigation-state.cjs
QA_NODE_MODULES=/tmp/sellerpilot-qa/node_modules node --test frontend/tests/dashboard-native.cjs
```

React phát cảnh báo `react-test-renderer is deprecated`; bộ chạy này chỉ phục vụ
QA, không phải dependency của app. Hook test không mô phỏng hiệu ứng cuộn native.

`navigation-state.cjs` đếm render của các tab: cập nhật dashboard không dựng lại
hội thoại, danh sách và lớp kính không liên quan; đổi tab giữ bản nháp và không
tạo opacity/transform trên cả trang. Kiểm tra vòng lặp ba chấm dừng ở tab ẩn,
tuân theo Giảm chuyển động và không giữ native interaction handle.

`dashboard-native.cjs` dùng cùng React renderer để kiểm tra số tiền không phụ
thuộc native auto-fit/khung rộng 0, cùng lớp tint luôn nằm trên GlassView/BlurView
và nhánh Giảm độ trong suốt. Kiểm tra khoảng hở home indicator iPhone, giữ đủ
inset điều hướng Android và khoảng trống nội dung dùng chung với dock 86pt.
Đây là kiểm tra cây component/hình học, không giả lập UIKit.
`dashboard-visibility.cjs` chặn toàn bộ API bằng fixture, đăng nhập tổng hợp,
kiểm tra số 0/số tiền dài ở 320/390/430/520px sáng/tối, logo 192px ở Trợ lý và
sau đăng xuất. Chạy với bundle QA tại 5174; kết quả trong `docs/evaluations/`.
`dashboard-periods`, `dashboard-live`, `dock-themes` cũng dùng đăng nhập fixture;
không dùng tài khoản người bán thật.

`app-audit` và `chat-scroll` chuyển các yêu cầu API/ảnh qua `qa-server.cjs` tới
server giả lập 8123, kể cả khi bundle đang chứa địa chỉ API phát triển. Hai bài
này không cần xuất lại bundle với địa chỉ 8123. `chat-motion` dùng fixture riêng.

## Sửa và xử lý đơn ngay trong app

Sau khi chạy API QA với database tạm ở 8123 và phục vụ bundle web ở 5174:

```sh
node frontend/tests/order-editor.cjs
```

Bài này **ghi dữ liệu trong database QA tạm**, không dùng shop thật. Kiểm tra màn
chi tiết ở 320/390/520px, validation điện thoại, bước xem lại chưa ghi dữ liệu,
retry cùng UUID sau khi mất phản hồi, tải lại khi 409 và xác nhận/hủy đơn. Chạy
`app-audit.cjs` trước bài này nếu dùng chung một API QA; để chạy lại bài sửa đơn,
khởi động lại đúng server QA 8123 để có đơn #5 ở trạng thái ban đầu. Ảnh/kết quả
nằm tại `docs/evaluations/order-editor/` và không commit.

## Độ dễ đọc và bản nháp dài

`node frontend/tests/readability.cjs` chặn toàn bộ API bằng fixture; không ghi shop.
Kiểm tra nút trợ lý 62px nhô lên, đường khoét cong, bấm được phần phía trên, bốn
tab đủ 44px và chữ không bị thu xuống 10px; ảnh bấm đổi, tên/giá/tồn dài,
đọc toàn bộ mô tả và tải lịch sử đến muộn sau khi chuyển sang hội thoại mới.
Kiểm tra ở 320/390/430/520px; ảnh và JSON lưu tại `docs/evaluations/readability/`.
Bài này không thay thế Dynamic Type hoặc kiểm tra bàn phím iOS thật.

Các bài `chat-history` và `chat-reliability` cũng chuyển mọi API về server QA qua
`qa-server.cjs`; bundle không cần chứa địa chỉ 8123. Hai bài vẫn cần API QA đang chạy.
