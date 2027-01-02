# ShipCode SellerPilot

**[Dùng thử trên web](https://buinguyennguyenkhang03102006--sellerpilot.ap-south.modal.run)** · app thật trên
iPhone mô phỏng, Live, cửa hàng mẫu, quy trình agent và bằng chứng kỹ thuật. Mỗi người có một shop mẫu riêng.
Mã và cách đưa lên mạng ở [demo/](demo/README.md).

Trợ lý AI dành cho **chủ shop**, kết hợp ứng dụng quản lý trên iOS và website mô phỏng Shopee. Chủ shop có thể xem số liệu, trao đổi về kinh doanh, tính giá bán và soạn sản phẩm từ ảnh; các thay đổi quan trọng có bước xác nhận.

SellerPilot kết nối với gian hàng **UTech Official** trong bản Shopee Demo. Đây là hệ thống local của nhóm, không phải website Shopee chính thức và chưa kết nối API Shopee/TikTok Shop, thanh toán hoặc vận chuyển thực tế. Thư mục source vẫn là `UTE MALL/` để giữ ổn định đường dẫn database và các lệnh chạy đã có.

Đã bổ sung [luồng Chrome Extension](extensions/shopee-connector/README.md) dùng
chung các thành phần chat/ảnh, có bố cục desktop riêng, chọn mục tiêu bằng nhãn tài
khoản trên trang Shopee đã đăng nhập và hỗ trợ điền form. Không gửi nguyên văn
trang hay lấy số liệu local thay cho dữ liệu Shopee. Nhãn được chọn chưa phải
Shop ID xác thực qua API; có luồng đọc giao diện và thử đọc cùng phiên trên tab đã liên kết, không mở tab nền,
cache riêng theo shop và tổng hợp tồn kho cho AI. Gửi chat không tự mở
tab hoặc thử lại đồng bộ lỗi; đồng bộ chạy lúc liên kết mới hoặc bấm Cập nhật.
Bộ đọc còn phụ thuộc bố cục/phân trang Shopee, chưa đạt đủ
nghiệp vụ app hoặc xác minh lưu/đăng trên Shopee thật.

## Chuyển sang shop Shopee thật trên app

Mục tiêu triển khai được chốt ngày **10/11/2026**: người bán dùng SellerPilot
như một hệ thống quản lý shop thật, cấp quyền một lần rồi xem dữ liệu, phân tích
bằng AI và duyệt đăng sản phẩm ngay trong app. Extension và việc mở Seller Centre
trong WebView không đáp ứng đầy đủ mục tiêu này. **Phần tích hợp bên dưới là
thiết kế chuyển đổi, chưa có connector Shopee production trong mã hiện tại.**

BigSeller xác nhận kết nối Shopee qua API chính thức; họ có cả hướng dẫn kết nối
shop thông thường trên app. Không đồng nhất điều kiện của shop được kết nối với
điều kiện xét duyệt ứng dụng tích hợp. Chưa kiểm chứng được quy định hiện hành
cho hồ sơ SellerPilot vì cổng tài liệu Shopee trả 403 trong lần tra cứu này.
[Hướng dẫn kết nối BigSeller](https://help.bigseller.com/vi/detailPage/how-to-connect-a-shopee-store.393),
[kết nối shop thông thường trên app](https://help.bigseller.com/vi/detailPage/how-to-connect-regular-shopee-shop-on-bigseller-app.4624).

Hai đường triển khai cần quyền truy cập thực tế:

| Phương án | Điều kiện cần | Giới hạn cần xác minh |
| --- | --- | --- |
| SellerPilot tích hợp trực tiếp Shopee Open Platform | Ứng dụng được Shopee chấp thuận cho môi trường thật, thông tin ứng dụng và shop ủy quyền | Các nhóm quyền sản phẩm, đơn, tồn, vận chuyển, thanh toán; thời gian lịch sử có thể đọc |
| SellerPilot tích hợp qua BigSeller | Tài khoản BigSeller đã liên kết shop, dịch vụ API được duyệt và tài liệu riêng | Chi phí; quyền đăng sản phẩm/sửa giá/tồn và từng thao tác đơn phải được BigSeller xác nhận, không suy từ tính năng trên giao diện |

BigSeller cung cấp API **trả phí**, tài liệu riêng sau khi duyệt; không phải một
API miễn phí có thể sử dụng chỉ bằng tài khoản đăng nhập. MCP của họ hiện mô tả
truy vấn dữ liệu, không phải bằng chứng hỗ trợ đăng bán.
[API BigSeller](https://www.bigseller.com/blog/articleDetails/does-bigseller-support-api-integration.4689.htm),
[MCP BigSeller](https://help.bigseller.com/vi/detailPage/h%C6%B0%E1%BB%9Bng-d%E1%BA%ABn-s%E1%BB%AD-d%E1%BB%A5ng-bigseller-mcp.9409).

Thiết kế đề xuất cho tích hợp trực tiếp:

```mermaid
flowchart LR
    App[SellerPilot trên iPhone / Android] --> API[Backend SellerPilot]
    App --> Auth[Trang Shopee cấp quyền]
    Auth --> Callback[Callback xác minh phiên cấp quyền]
    Callback --> Tokens[Kho token mã hóa theo tài khoản và shop]
    API --> Queue[Hàng đợi đồng bộ và thao tác đã duyệt]
    Queue --> Connector[Connector Shopee được cấp quyền]
    Tokens --> Connector
    Connector <--> Shopee[Shopee Open Platform]
    Connector --> Mirror[Kho dữ liệu theo shop và nguồn]
    Mirror --> API
    API --> Reports[Thống kê và công cụ dữ liệu cho AI]
```

Các điểm cần thay trong repo, theo thứ tự triển khai:

1. Tách tài khoản SellerPilot khỏi xác thực shop nội bộ. Hiện
   `backend/app/services/auth.py` kiểm tra người dùng qua database UTE MALL;
   phiên app phải gắn quyền truy cập shop thật do người dùng đã ủy quyền.
2. Thay `get_shop()` và repository toàn cục bằng kết nối theo người dùng/shop
   đang chọn. Định danh dữ liệu bằng nguồn + shop + ID từ nền tảng; cache, hội
   thoại, ảnh và bản nháp cũng phải theo cùng phạm vi. Không đổi một biến URL
   rồi dùng database nội bộ làm dữ liệu Shopee.
3. Xây luồng cấp quyền, xác minh callback dùng một lần, đổi/làm mới token và thu
   hồi liên kết. Khóa ứng dụng/token chỉ lưu phía backend; không gửi mật khẩu
   Shopee cho AI hay đặt khóa bí mật trong bundle Expo.
4. Đồng bộ sản phẩm, biến thể, tồn và đơn theo phân trang; lưu mốc cập nhật riêng
   từng loại. Hàng đợi chạy trên server khi app đóng, chống trùng và đối soát sau
   lỗi; chỉ bật webhook theo contract được cấp. Báo cáo ghi phạm vi lịch sử và
   thời điểm cập nhật, thiếu dữ liệu không tự điền 0.
5. Giữ giao diện native năm tab; chuyển các truy vấn và công cụ AI sang kho dữ
   liệu shop thật. Không cộng doanh thu/đơn/tồn của hai nguồn với nhau. Trạng thái
   đơn và tiền thu/phí phải ánh xạ từ dữ liệu thực tế, không áp quy tắc local.
6. Tách bản nháp AI khỏi bước đăng thật. Connector xử lý ảnh, ngành hàng, thuộc
   tính, biến thể và vận chuyển theo yêu cầu Shopee. Sau khi người bán duyệt,
   gửi tác vụ, lưu ID nền tảng và đọc lại kết quả; mất phản hồi phải đối soát
   trước khi gửi lại để tránh đăng trùng. Đã tiếp nhận chưa đồng nghĩa đang bán.

Nghiệm thu trước khi thay nguồn mặc định: cấp/thu hồi quyền, hai shop và đổi tài
khoản, token hết hạn, phân trang đầy đủ, SKU/biến thể trùng tên, đơn hủy/hoàn,
đối chiếu kỳ thống kê theo giờ Việt Nam, mất mạng sau ghi, đăng trùng và trạng
thái chờ duyệt/từ chối. Phạm vi “đầy đủ” phải dựa trên API được cấp, không cam
kết mọi thông tin hoặc lịch sử vô hạn.

Điểm đang thiếu để chạy shop thật: **quyền tích hợp production và tài liệu/API
credentials tương ứng**. Tài khoản người bán hiện có chưa đủ để kiểm thử các
nghiệp vụ này. Chưa chuyển nguồn mặc định hay chạy thao tác ghi lên Shopee.

## Sản phẩm

| Thành phần | Công nghệ | Vai trò |
| --- | --- | --- |
| SellerPilot | Expo, React Native, TypeScript | Quản lý, sản phẩm, chat AI, đơn hàng và thông tin shop |
| SellerPilot API | FastAPI, SQLAlchemy, Alembic, SQLite | Đọc dữ liệu shop, kiểm tra tham số, quản lý tác vụ và xác nhận thay đổi |
| Shopee Demo (`UTE MALL/`) | Flask, Flask-SQLAlchemy, Jinja | Marketplace nhiều ngành hàng, người mua và Kênh Người Bán |
| AI | Gemini API; Groq dự phòng tùy chọn; CLI/Ollama tùy chọn | Hiểu yêu cầu, phân tích dữ liệu và soạn nội dung |

### Những gì đã hoạt động

- Tổng quan hôm nay/7/30 ngày hoặc từng ngày lịch sử: chọn lịch, chuyển ngày trước/sau, biểu đồ theo giờ và so sánh với ngày trước theo giờ Việt Nam. Bộ chọn kỳ có hiệu ứng trượt, hỗ trợ Giảm chuyển động.
- Danh mục có ảnh, tìm theo tên/SKU, hàng sắp hết và chi tiết đơn hàng.
- Xử lý đơn ngay trên app: sửa thông tin nhận hàng trước khi bàn giao, ghi chú, xác nhận/bàn giao/đã giao/hủy theo trạng thái hợp lệ. Xem lại trước khi lưu; chống ghi đè và hoàn kho trùng. [Phạm vi và cách dùng](docs/ORDER_MANAGEMENT.md).
- Theo dõi đơn ngay trên từng thẻ: tiến trình, lịch sử cập nhật, đơn vị vận chuyển/mã vận đơn và cập nhật nền. Không mở trang mua hàng; trạng thái và mã vận đơn do shop local ghi nhận, chưa tra cứu hãng vận chuyển thật.
- App, Kênh Người Bán và trang đơn của người mua dùng chung nhật ký/vận đơn; chọn hãng, lưu mã và sao chép ngay trong app. Chat tra trạng thái mới nhất theo mã đơn, hiểu câu hỏi tiếp và mở form xử lý trực tiếp.
- Chat tra toàn bộ danh mục shop theo nhiều từ khóa và khoảng giá đã nêu,
  ví dụ `Shop có chuột máy tính dưới 1tr không?`; đếm kết quả trước khi phân trang,
  không suy loại hàng shop có từ vài sản phẩm mẫu. Áp dụng cho database shop local;
  extension Shopee thật vẫn theo phạm vi dữ liệu trình duyệt đã đọc được.
- Chat có lịch sử, vuốt trái để ghim/bỏ ghim hoặc xóa hội thoại, bộ nhớ theo shop/SKU và tư vấn dựa trên dữ liệu backend cung cấp.
- Tính hòa vốn, lợi nhuận, biên lời, giá mục tiêu và tác động của giảm giá từ chi phí chủ shop cung cấp.
- Kế hoạch kinh doanh theo số liệu trong kỳ, lịch hành động, kịch bản video có cảnh/thoại/caption và hướng dẫn đo hiệu quả. [Cách dùng và giới hạn](docs/BUSINESS_ADVISOR.md).
- Đổi giá bằng đề xuất → xác nhận → cập nhật shop → nhật ký.
- Sửa tên/mô tả/giá/tồn thủ công ngay trong tab Sản phẩm hoặc đề xuất qua chat. Chọn SKU phân loại, xem trước thay đổi, xác nhận; chống ghi đè và xử lý trùng khi mất phản hồi. [Hướng dẫn sửa sản phẩm](docs/PRODUCT_EDITS.md).
- Tạo bản nháp từ tin nhắn hoặc tối đa 6 ảnh; AI soạn tên/mô tả, hiểu câu ngắn theo ngữ cảnh và hỏi phần thiếu. Có thể bổ sung ảnh sau, giữ giá/tồn đã cung cấp; duyệt bản nháp rồi đăng lên gian hàng local.
- Gửi ảnh kèm đoạn mô tả tự nhiên trong một lượt: AI nhận tên, giá, tồn và ngành hàng cùng lúc; giữ caption đã viết, phân biệt giá vốn/giá bán, nhận chỉnh sửa nhiều trường và chỉ hỏi phần còn thiếu. Tin nhắn hỗ trợ tối đa 4.000 ký tự.
- Mã yêu cầu chống xử lý trùng; Dừng hủy tác vụ trên backend; khôi phục kết quả sau mất kết nối.
- Ngữ cảnh giữ đủ tin nhắn dài trong ngân sách prompt; câu hỏi nối tiếp giữ kỳ thống kê đang bàn. Kế hoạch cho tương lai được tách khỏi số liệu đã ghi nhận.
- **Việc cần làm** xếp đơn chờ, hàng sắp hết và đánh giá theo thứ tự nên xử lý. **Duyệt nhanh** xem trước, chọn và xác nhận tối đa 10 đơn chờ cũ nhất; mất kết nối thì thử lại mà không xác nhận trùng. Hỏi “Việc cần làm hôm nay” trong chat hoặc Live để nghe cùng danh sách. [Chi tiết](docs/SELLERPILOT_REPORT.md).
- Website mua–bán dùng chung danh mục, giỏ hàng, đơn hàng, voucher, đánh giá và hộp thư.
- Logo Shopee vector, favicon local và nhận diện đồng bộ trên các trang mua/bán. Mỗi sản phẩm đang bán có 16–32 đánh giá mô phỏng bổ sung theo ngành hàng, phân trang/lọc sao và phản hồi shop. Không tạo đơn hàng hay thay đổi doanh thu/tồn kho khi tạo các bình luận này.

Các kỳ tổng quan đã xem được giữ trong bộ nhớ tối đa 60 giây để chuyển lại nhanh. Sau thời hạn hoặc khi đổi ngày theo giờ Việt Nam, app lấy dữ liệu mới. Kéo làm mới, nút Đồng bộ và thay đổi shop qua AI sẽ xóa cache các kỳ; số liệu của kỳ cũ không được hiển thị dưới kỳ vừa chọn khi đang tải.

Trong **Quản lý**, bấm biểu tượng lịch bên cạnh Hôm nay/7 ngày/30 ngày để chọn
một ngày từ năm 1970 đến hiện tại. Mũi tên chuyển từng ngày; Hôm nay trở về số
liệu đang cập nhật. Ngày lịch sử lấy đủ 00:00–24:00 theo giờ Việt Nam, hôm nay
chỉ lấy đến hiện tại; biểu đồ một ngày chia theo giờ. Việc cần làm và sản phẩm
bán chạy lũy kế vẫn là thông tin toàn shop, không phải lịch sử tồn kho của ngày đó.

Khi đang xem **Quản lý**, app kiểm tra số liệu mới mỗi 5 giây và cập nhật tại chỗ. Việc kiểm tra tạm dừng khi app chạy nền hoặc chuyển tab; quay về Quản lý sẽ lấy lại dữ liệu. Mất kết nối giữ số liệu đã lấy gần nhất và báo chưa đồng bộ.

Chuyển tab hiển thị nội dung ngay, không làm mờ/trượt cả trang hoặc chạy spring
trên từng nút; chỉ thanh chọn di chuyển trong 140ms, tắt khi bật Giảm chuyển động.
Các tab giữ bản nháp và vị trí cuộn. Danh mục sản phẩm vừa tải được giữ tối đa
30 giây trong phiên; thêm/sửa sản phẩm qua app hoặc chat và đồng bộ thủ công sẽ
buộc tải lại. Dashboard vẫn đọc dữ liệu mới ở nền khi quay lại, không bật hiệu
ứng kéo làm mới. Vòng lặp ba chấm tạm dừng khi rời Trợ lý; yêu cầu AI tiếp tục.

Ví dụ, chọn ảnh rồi nhắn: `Mình bán bàn phím Nova K75 màu trắng, giá vốn 500k, bán 990k, kho còn 20 cái. Đăng giúp mình.` AI chuẩn bị bản nháp để duyệt. Nhắn tiếp `Để 850 nghìn thôi, còn 12 chiếc nhé` sẽ sửa bản nháp hiện tại. Sản phẩm chỉ được đăng sau khi chủ shop xác nhận; giá/tồn không được tự đoán từ ảnh.

## Yêu cầu môi trường

- **Node.js 22 LTS từ 22.13**, hoặc 24 từ 24.3 / 26 trở lên; npm đi kèm Node. Repo có `.nvmrc` cho Node 22.
- **Python 3.11**; nên dùng bản từ python.org hoặc Homebrew thay Python hệ thống macOS.
- Git.
- iPhone cài Expo Go tương thích **Expo SDK 58**; hoặc Xcode + iOS Simulator trên macOS. Android và web cũng dùng được để phát triển.
- Gemini API key cho cấu hình mặc định; CLI/OpenCode/Ollama chỉ cần khi chọn provider tương ứng.

Cài công cụ từ nguồn chính thức: [Node.js](https://nodejs.org/), [Python](https://www.python.org/downloads/), [Expo Go](https://expo.dev/go), [Antigravity CLI](https://www.antigravity.google/docs/cli/install/), [OpenCode](https://opencode.ai/docs/), [Ollama](https://ollama.com/download).

> Backend API và UTE MALL dùng **hai virtualenv riêng**. Không dùng lẫn vì phiên bản dependency khác nhau. Mỗi lệnh bên dưới ghi rõ thư mục chạy.

### Cập nhật từ SDK 57 lên SDK 58

Từ thư mục gốc repo, dùng Node phù hợp rồi cài đúng lockfile:

```sh
git fetch origin
git switch main
git pull --ff-only origin main
nvm use
npm ci
npm exec --workspace frontend -- expo install --check
npm run doctor
npm run demo
```

Nếu terminal đang ở nhánh `checkpoint-before-pull` hoặc nhánh cũ, cần chuyển
sang `main` trước. Git sẽ dừng nếu còn thay đổi xung đột; lưu công việc đó vào
nhánh riêng trước khi chuyển, không dùng `reset --hard` để bỏ qua. Chỉ `git pull`
trên nhánh cũ không bảo đảm mã nguồn và database đang cùng phiên bản.

`npm run doctor` kiểm tra dependency thực tế với lockfile, môi trường Python,
nguồn shop, lịch sử migration và cổng, không ghi vào database. Lần đầu clone
vẫn cần hoàn thành bước 2–3 bên dưới trước khi chạy doctor/demo.

Lỗi `Can't locate revision identified by '20261021_12'` nghĩa là database đã
ghi nhận revision xác thực nhưng checkout đang dùng thiếu file migration tương
ứng. File chuẩn nằm ở `backend/alembic/versions/20261021_12_seller_auth.py` trên
`main`. Cập nhật **toàn bộ repo**, giữ nguyên `.env` và database; không xóa DB,
không chạy `alembic stamp head`, không sửa tay bảng `alembic_version`. Launcher
mới kiểm tra trường hợp này và dừng với hướng dẫn trước khi nâng schema.

`nvm use` chỉ cần khi đã cài nvm; nếu dùng Homebrew/Node installer, kiểm tra
`node --version` là Node 22.13+ trước khi chạy. Sau khi dừng terminal demo cũ,
`npm run demo` khởi động Expo với cache mới. Đóng màn báo SDK 57 trong Expo Go,
quét lại QR của terminal mới; Reload một bundle cũ không đổi SDK máy chủ.
Launcher in phiên bản Expo thực tế và từ chối chạy nếu `node_modules` còn SDK cũ
hoặc không khớp lockfile. Dùng Expo Go hỗ trợ SDK 58; development build có native
SDK khác cần build lại. Không chạy thêm một Metro cũ ở terminal khác.

Web SellerPilot mở tại **http://localhost:8081** khi chạy `npm run demo`;
`npm run web` dùng **5173** và cần backend đang chạy. API giữ cổng **8000**.
Trong demo, CORS cho phép localhost/IP LAN riêng ở hai cổng web trên. Không copy
`EXPO_PUBLIC_API_URL` chứa IP Wi-Fi của thành viên khác: launcher tự chọn IP máy
đang chạy; web không cấu hình URL riêng sẽ dùng hostname của trang hiện tại.

Phiên bản hiện tại: Expo 58, React 19.3, React Native 0.88. Native refs đã chuyển
sang strict API; splash dùng plugin `expo-splash-screen`. Nếu đã cài development
build thì cần build lại native sau khi đổi SDK. Face ID cần native build phù hợp,
không được kiểm chứng chỉ bằng Expo Go.
[Hướng dẫn nâng SDK của Expo](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/).

### Chuẩn bị trên Ubuntu

Các bước dưới đây áp dụng cho Ubuntu Desktop/Server. Cài công cụ hệ thống:

```sh
sudo apt update
sudo apt install -y build-essential curl git
```

Cài Node.js 22.13 trở lên từ [nodejs.org](https://nodejs.org/) và kiểm tra:

```sh
node --version
npm --version
git --version
```

Các lệnh tạo virtualenv phía dưới cần Python 3.11. Nếu Ubuntu chưa có `python3.11`, có thể dùng `uv` để cài riêng phiên bản này mà không thay Python hệ thống:

```sh
curl -LsSf https://astral.sh/uv/install.sh | sh
uv python install 3.11
```

Sau khi cài `uv`, mở terminal mới. Ở bước tạo virtualenv cho UTE MALL và backend bên dưới, dùng `uv venv --seed --python 3.11 <đường-dẫn-venv>` thay cho `python3.11 -m venv <đường-dẫn-venv>`. Ví dụ:

```sh
uv venv --seed --python 3.11 "UTE MALL/.venv"
uv venv --seed --python 3.11 backend/.venv
```

`--seed` cài pip trong virtualenv để các lệnh cài dependency bên dưới chạy như bình thường. Trên Ubuntu, dùng web hoặc Android để xem ứng dụng; iOS Simulator chỉ có trên macOS.

## 1. Clone và cài frontend

Từ terminal:

```sh
git clone https://github.com/nguyenkhang310/shipcode-sellerpilot.git
cd shipcode-sellerpilot
npm ci
```

Giữ terminal ở thư mục gốc repository khi chạy các lệnh `npm run ...` trong hướng dẫn này. Không chạy `npx expo start` từ thư mục home của máy.

## 2. Cài và khởi tạo UTE MALL

### macOS / Linux

Từ thư mục gốc:

```sh
python3.11 -m venv "UTE MALL/.venv"
"UTE MALL/.venv/bin/python" -m pip install -r "UTE MALL/requirements.txt"
"UTE MALL/.venv/bin/python" "UTE MALL/bootstrap_demo.py"
```

### Windows PowerShell

Từ thư mục gốc:

```powershell
py -3.11 -m venv "UTE MALL/.venv"
& ".\UTE MALL\.venv\Scripts\python.exe" -m pip install -r "UTE MALL\requirements.txt"
& ".\UTE MALL\.venv\Scripts\python.exe" "UTE MALL\bootstrap_demo.py"
```

Lần đầu, chương trình yêu cầu **tự đặt mật khẩu cho tài khoản `utech`**. Mật khẩu không hiện khi nhập. Không có mật khẩu chủ shop dùng chung trong source hoặc README.

Bootstrap tạo khóa session riêng trong `UTE MALL/.env`, nạp catalog công khai được đóng gói và sinh dữ liệu vận hành mô phỏng: 24 shop, 16 ngành, 5.843 sản phẩm nguồn, 1.500 đơn và 450 người mua giả lập. Catalog không chứa tài khoản, đơn hàng, lịch sử chat hoặc ảnh tải lên của máy phát triển. [Nguồn và giấy phép dữ liệu](THIRD_PARTY_NOTICES.md).

Demo một process dùng `LIMITER_STORAGE_URI=memory://` để chạy không cần Redis và không bật debugger. Bootstrap giữ nguyên cấu hình Redis nếu máy đã có. Khi triển khai nhiều process/server, cần chuyển bộ đếm giới hạn request sang Redis.

**Không chạy lại bootstrap trên shop đang dùng.** Chương trình từ chối ghi đè database đã có sản phẩm. Kiểm tra mà không khởi tạo lại:

```sh
"UTE MALL/.venv/bin/python" "UTE MALL/bootstrap_demo.py" --check
```

Muốn tạo một bộ demo riêng, cấu hình `STORE_DATABASE_PATH` trỏ tới file mới trước khi chạy bootstrap. Người tự động hóa có thể cung cấp `DEMO_SELLER_PASSWORD` qua môi trường riêng; không đưa mật khẩu vào lệnh, commit hoặc log.

## 3. Cài SellerPilot API

### macOS / Linux

Từ thư mục gốc:

```sh
python3.11 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.lock
backend/.venv/bin/python -m pip install --no-deps -e './backend[dev]'
cp .env.example .env
```

### Windows PowerShell

```powershell
py -3.11 -m venv backend/.venv
& ".\backend\.venv\Scripts\python.exe" -m pip install -r backend/requirements-dev.lock
& ".\backend\.venv\Scripts\python.exe" -m pip install --no-deps -e './backend[dev]'
Copy-Item .env.example .env
```

Nếu đã có `.env`, giữ cấu hình hiện tại và đối chiếu `.env.example`; không copy ghi đè. Backend đọc `.env` ở root rồi `backend/.env` nếu có; biến môi trường shell được ưu tiên.

### Chọn AI provider

**Gemini API — cấu hình mặc định**, gọi trực tiếp để bỏ bước khởi động CLI:

```dotenv
AI_PROVIDER=gemini
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
```

Dán key vào `.env` gốc repo, không phải `.env.example`. Tạo key tại
[Google AI Studio](https://aistudio.google.com/apikey), rồi chạy `npm run ai:check`.
Muốn đo thời gian từng luồng với shop kiểm thử tạm, chạy `npm run ai:benchmark`
(có dùng quota API thật). Backend mặc định dành tổng cộng 60 giây cho các bước
AI trong một lượt chat; câu đọc số liệu đơn giản được xử lý trực tiếp. Chi tiết
cấu hình và cách đọc báo cáo: [Gemini API setup](docs/GEMINI_API_SETUP.md).
File [.env.example](.env.example) đã chia các mục cho nhóm: key Gemini chính,
hai key bổ sung không bắt buộc, Groq dự phòng và khóa ghép nối extension tự sinh.
Chỉ cần một key Gemini để bắt đầu; nếu bật Groq, điền `GROQ_API_KEY` và đặt
`GROQ_FALLBACK_ENABLED=true` trong `.env`. Giữ trống các key không dùng.
Không đưa key vào frontend hoặc Git. Free Tier có giới hạn theo project; nhiều key
cùng project không tăng quota. Hỗ trợ tối đa ba key và Groq dự phòng tùy chọn;
xem [cài đặt Gemini và Groq cho nhóm](docs/GEMINI_API_SETUP.md).

**SellerPilot Live** dùng chung danh sách tối đa ba key Gemini với chat.
Live tự chọn key khi mở phiên và thử key hợp lệ tiếp theo khi key trước bị từ chối
hoặc đang chạm hạn mức. `GEMINI_PROJECT_ID` là tùy chọn. Khi để trống, backend thử
key tiếp theo và tạm nghỉ riêng key vừa gặp 429. Các key có cùng Project ID
được tạm nghỉ cùng nhau khi project chạm hạn mức.
Model Live mặc định là `gemini-3.8-live`. Giọng nữ là Sulafat cho mọi ngôn ngữ. Giọng nam là Sadachbia khi nói tiếng Việt, tiếng phổ thông, tiếng Quảng Đông và Puck khi nói tiếng Anh.
Câu chào thu sẵn trong `frontend/assets/live-greetings/` dùng cùng giọng; khi đổi giọng trong
`backend/app/services/live_language.py`, thu lại câu chào. App tự cân độ lớn của câu trả lời cho loa điện thoại.
Live cất tiếng ngay khi nhận được cụm từ đầu tiên và hiện từng chữ theo nhịp giọng đang phát.
Trong Live, luồng sáng nằm ngay trong thanh điều khiển và nhảy theo giọng của người bán lẫn trợ lý. Trên iOS 26 trở lên, nút nổi, công tắc chọn và ô chọn đang di chuyển ở thanh dưới dùng Liquid Glass của hệ thống; máy khác dùng hiệu ứng vẽ tương đương. Khi thay file lời chào, cập nhật luôn chuỗi độ lớn trong `frontend/src/features/assistant/live/greetings.ts`.
Sau khi chạy `npm ci` và khởi động lại `npm run demo`, đăng nhập rồi mở **Trợ lý**.
Bấm nút sóng âm cạnh ô chat trống và cấp quyền micro khi được hỏi.
Mục **Shop → Ngôn ngữ ứng dụng** đổi toàn bộ app sang tiếng Việt, tiếng Anh, tiếng Trung giản thể (简体中文) hoặc phồn thể (繁體中文, cho Hong Kong và Đài Loan).
Chat trả lời theo ngôn ngữ và kiểu chữ của câu hỏi. Tên sản phẩm, đơn hàng và nội dung do người bán nhập giữ nguyên.
Mục **Shop → Giọng trợ lý** lưu lựa chọn giọng nam/nữ và ngôn ngữ mở đầu: tiếng Việt, tiếng Anh, tiếng phổ thông hoặc tiếng Quảng Đông.
Khi app dùng chữ phồn thể, Live nói tiếng Quảng Đông và đổi sang tiếng phổ thông kiểu Đài Loan nếu bạn nói tiếng phổ thông.
Lựa chọn áp dụng cho giọng nói, nhận diện lời nói và báo cáo của phiên Live tiếp theo.
Web dùng `http://localhost:8081` hoặc HTTPS để trình duyệt cho phép micro. Trên
iOS/Android dùng Expo Go tương thích SDK 58 và quét QR mới. Nếu dùng bản native
tự build trước khi thêm `expo-audio`, cần build lại để nạp module và quyền micro.

Live xưng mình/bạn và dùng chung dữ liệu, biểu đồ và bản nháp với chat. Bạn có thể
hỏi số liệu, nhờ tư vấn kinh doanh, chỉnh sản phẩm, theo dõi và cập nhật đơn.
Để xóa khỏi gian hàng, dùng nút **Xóa sản phẩm** trong màn sửa, gửi tên/SKU trong chat
hoặc nói trong Live rồi xác nhận. Lịch sử đơn của sản phẩm được giữ lại.
SellerPilot đọc lại đề xuất rồi chờ bạn nói «xác nhận cập nhật sản phẩm» hoặc
«xác nhận cập nhật đơn» để lưu. Tính năng quảng cáo hỗ trợ lập kế hoạch và đo hiệu quả.

Để đăng hàng, mô tả sản phẩm bằng giọng nói rồi bấm **Thêm ảnh**. Ảnh được lưu
vào bản nháp ngay khi chọn xong. Khi trợ lý đọc lại thông tin, bạn nói
«xác nhận đăng» để đăng vào gian hàng đang dùng. Nếu không chọn ảnh mới, Live
giữ lại các ảnh đã có trong bản nháp.

Live phát lời chào lưu sẵn theo ngôn ngữ (Việt, Anh, phổ thông, Quảng Đông) và giọng đã chọn trong lúc
kết nối. Micro bắt đầu nghe sau lời chào. Khi điện thoại đổi mạng, Live nối lại đúng cuộc
trò chuyện và phiên cũ tự đóng. Dùng nút mic để tắt hoặc bật trong phiên và chỉnh âm lượng bằng nút âm lượng của thiết bị. Live tối đa 3 phút. Bản chép lời và báo cáo
được lưu trong cùng cuộc chat. SellerPilot không lưu bản ghi âm Live.

Khi Gemini báo hết tín dụng trả trước hoặc giới hạn lượt dùng, Live thử các khóa
khả dụng trong cùng lần kết nối. Các khóa có cùng `GEMINI_PROJECT_ID` chia sẻ thời
gian tạm nghỉ. Lỗi mạng tạm thời được tự thử lại, còn lỗi thanh toán dẫn đến
thông báo kiểm tra project trong AI Studio khi không còn khóa khả dụng.
Hạn mức phụ thuộc project trong AI Studio.
[Tài liệu Gemini Live](https://aistudio.google.com/docs/live-api).

Âm mở Live được kết xuất từ preset Soft của
[Gemini Live Studio](https://github.com/GoogleCloudPlatform/generative-ai/blob/main/gemini/multimodal-live-api/gemini-live-studio/frontend/src/lib/live/chime-synth.ts)
và được chỉnh âm lượng cho SellerPilot. Bản quyền Google LLC 2026, theo
[giấy phép Apache 2.0](frontend/assets/gemini-live-studio-LICENSE.txt).

**Antigravity CLI — lựa chọn bổ sung**, dùng tài khoản đã đăng nhập trên máy backend:

```dotenv
AI_PROVIDER=antigravity
ANTIGRAVITY_BINARY=agy
ANTIGRAVITY_MODEL=gemini-3.8-flash-low
ANTIGRAVITY_GENERATION_TIMEOUT_SECONDS=120
```

Cài và đăng nhập CLI `agy` theo tài liệu chính thức đã dẫn ở phần yêu cầu môi trường.
Không cần HDD, Ollama hoặc API key cho chế độ tài khoản đã đăng nhập. Provider dùng
headless CLI chính thức; nhận ảnh bằng công cụ xem ảnh trong workspace tạm riêng,
kiểm tra từng ảnh đã được đọc rồi mới nhận nội dung. Giữ `Use G1 Credits=off`,
quyền `request-review`, tắt truy cập ngoài workspace; không bật auto-approve.
Chạy `npm run ai:check` trước buổi demo. CLI có thêm thời gian khởi động và vẫn
phụ thuộc quota tài khoản; model có trong danh sách chưa chứng minh lượt sinh sẽ thành công.
Flash Low là mặc định cho demo. Câu đọc số liệu rõ ràng lấy trực tiếp từ database;
tư vấn thông thường gộp đọc hiểu và trả lời để giảm số lượt model. Không dùng
kết quả một lượt đo làm cam kết thời gian phản hồi.

**OpenCode / GLM** — `.env` ở thư mục gốc:

```dotenv
AI_PROVIDER=opencode
OPENCODE_MODEL=glm-5.3-flash-free
OPENCODE_GENERATION_TIMEOUT_SECONDS=90
```

Kiểm tra `opencode --version` chạy được trên terminal trước khi mở API. Backend tự tạo một OpenCode server riêng trên localhost, dùng session riêng cho mỗi lượt gọi và dọn session khi xong hoặc hủy. Không cần mở giao diện chat OpenCode song song. GLM được gọi qua provider của OpenCode và cần Internet; không chạy offline như Qwen.

Backend hiện dùng **API OpenCode 1.x**, đã kiểm chứng CLI **1.18.30**. Thành viên chưa cài có thể dùng `npm install -g opencode-ai@1.18.30`; không cài `@opencode/cli` v2 thay cho runtime này vì API server khác nhau. Nếu dùng nhiều bản, đặt `OPENCODE_BINARY` tới binary 1.x. Máy đã có bản 1.18.30 không cần cài lại.

Sau khi cài môi trường Python và cập nhật `.env`, chạy tại thư mục gốc:

```sh
npm run ai:check
```

Lệnh này gọi **GLM thật** bằng dữ liệu/ảnh tự vẽ để kiểm tra bốn agent: hiểu lệnh, hội thoại, trích chi phí và soạn sản phẩm từ ảnh. Không đọc shop hoặc lịch sử thật, không đăng sản phẩm, không sửa giá. Cần Internet; khi xong sẽ tự dọn server OpenCode thử nghiệm. Lỗi `free_tier_restricted` nghĩa gateway từ chối đường gọi của backend dù model còn trong danh sách; đổi key hay thử lại không bảo đảm được cấp quyền. Lỗi 429 là giới hạn dịch vụ, cần chờ theo thời gian phản hồi.

Code chỉ chấp nhận model Free đã cấu hình và kiểm tra metadata chi phí; không tự chuyển sang model tính phí. Model hoặc hạn mức miễn phí có thể không còn sẵn trên bản OpenCode của thành viên. Khi đó chat báo chế độ dự phòng; các truy vấn trực tiếp được hỗ trợ vẫn đọc dữ liệu shop. Đây không phải cam kết dịch vụ miễn phí lâu dài.

Lời gọi OpenCode có tối đa một lần thử lại cho lỗi dịch vụ tạm thời hoặc câu trả lời bị thiếu, trong cùng giới hạn thời gian của lượt gọi. Câu tư vấn tuyên bố thực hiện thay đổi khi chưa có kết quả backend sẽ được yêu cầu viết lại một lần; nếu vẫn sai thì dùng phản hồi dự phòng. Thông báo phân biệt phản hồi không hợp lệ, quá thời gian, giới hạn dịch vụ và mất kết nối. Log chẩn đoán chỉ ghi loại lỗi/bước xử lý, không ghi prompt hoặc nội dung shop.

Đầu ra JSON của agent phân loại, trích chi phí và soạn sản phẩm được kiểm tra schema. Nếu sai định dạng, backend yêu cầu sửa một lần trong cùng deadline; không tự đoán dữ kiện để vá JSON. Mọi giá bán, tồn kho và chi phí vẫn được đối chiếu với lời người bán và bộ tính Decimal.

Tiền Việt được quy đổi thống nhất: `5 xị = 500.000đ`, `hai củ rưỡi = 2.500.000đ`, `1tr2 = 1.200.000đ`. Giá mơ hồ sẽ được hỏi lại và nhớ trường đang chờ cho lượt tiếp theo. Khi tư vấn giá của bản nháp, có thể dùng lại giá vốn mà chính người bán đã cung cấp cho món đó. Xem [ngữ cảnh và độ ổn định chat](docs/CHAT_RELIABILITY.md).

**Ollama / Qwen** — lựa chọn local:

```sh
ollama pull qwen3:4b-instruct
```

```dotenv
AI_PROVIDER=ollama
OLLAMA_HOST=http://127.0.0.1:11434
OLLAMA_MODEL=qwen3:4b-instruct
```

Ollama phải đang chạy. Model Qwen hiện cấu hình là model văn bản: không thay thế khả năng nhận ảnh của GLM. Lần đầu đọc model từ HDD có thể chậm.

## 4. Chạy toàn bộ bằng một terminal

Sau khi đã cài môi trường và bootstrap ở các bước trên, từ root chạy:

```sh
npm run demo
```

Lệnh này kiểm tra app và web dùng chung database, kiểm tra cổng, chạy migration, mở UTE MALL + API + Expo và in QR/địa chỉ cho iPhone. Nếu dùng file dữ liệu riêng, đặt `SHOP_DATABASE_PATH` (API) và `STORE_DATABASE_PATH` (web) cùng đường dẫn tuyệt đối; lệnh dừng sớm nếu hai bên khác nguồn. **Ctrl+C một lần** sẽ dừng cả ba và OpenCode do backend tạo. Không tự cài package, seed lại shop hoặc kill tiến trình đang chiếm cổng. Muốn chỉ kiểm tra môi trường: `npm run demo -- --check`.

API tự nạp lại khi sửa file Python trong `backend/app`, để tránh app tiếp tục gọi code cũ. Khi trình diễn cần giữ tiến trình cố định, dùng `npm run demo -- --no-reload`; sau khi cập nhật code phải dừng và chạy lại. Đừng sửa code trong lúc đang gửi yêu cầu AI vì việc nạp lại có thể ngắt yêu cầu đó. Thay `.env` hoặc prompt `.md` vẫn cần khởi động lại. Endpoint `/api/v1/health` có `capabilities` để kiểm tra bản đang chạy hỗ trợ nhận thêm ảnh (`draft_image_append`), bỏ ảnh trùng nội dung (`draft_image_dedup`) và gửi đúng ngữ cảnh ảnh bổ sung cho AI (`draft_image_context_v2`).

Launcher tự dùng IP LAN hiện tại để tránh cấu hình IP cũ trong `frontend/.env`. Nếu muốn dùng URL riêng, khai báo `EXPO_PUBLIC_API_URL` / `EXPO_PUBLIC_STORE_URL` trong môi trường terminal trước khi chạy. iPhone cần cùng Wi-Fi với máy; lần gọi Qwen đầu tiên vẫn có thể chậm vì nạp model từ HDD.

### Thông báo cho người bán

Backend tự xem shop mỗi 15 giây (`NOTIFICATION_SCAN_SECONDS`, `0` là tắt) và báo ba việc:
đơn mới chờ xác nhận, sản phẩm sắp hết hoặc vừa hết hàng, đánh giá 1–2 sao chưa trả lời.
Lần xem đầu tiên chỉ ghi mốc, không báo lại dữ liệu cũ.

- **Trong app:** thẻ báo hiện ở mọi tab, chuông trên đầu màn hình mở 30 thông báo gần nhất.
  Bấm vào để mở đúng đơn hàng, tồn kho hoặc đánh giá.
- **Trình duyệt trên máy tính:** bật ở **Shop → Thông báo ngoài app**. Tab ẩn vẫn báo được, đóng hẳn
  tab thì không. Trình duyệt chỉ cho phép trên HTTPS hoặc `localhost`.
- **Điện thoại đã tắt app:** cần bản cài riêng. Expo Go không nhận thông báo đẩy.

Để bật thông báo đẩy trên điện thoại, làm một lần:

1. Tạo tài khoản Expo, vào `frontend/` chạy `npx eas-cli@latest init`. Lệnh này ghi
   `extra.eas.projectId` vào `app.json`.
2. Chạy `npx eas-cli@latest credentials` để thêm khóa đẩy: APNs cho iPhone (cần tài khoản
   Apple Developer trả phí), FCM V1 và `google-services.json` cho Android.
3. Cài bản riêng lên máy: trên Mac có Xcode chạy `npm run ios:native`, hoặc dùng
   `npx eas-cli@latest build --profile preview` với `EXPO_PUBLIC_API_URL` là địa chỉ API mà
   điện thoại truy cập được. Sau đó bật **Shop → Thông báo ngoài app**.

Thông báo đẩy đi qua máy chủ Expo rồi tới Apple/Google. Nội dung chỉ có số lượng và mã SKU,
không có tên khách, số điện thoại, địa chỉ hay số tiền. Đăng xuất sẽ ngừng gửi tới máy đó.
[Hướng dẫn của Expo](https://docs.expo.dev/push-notifications/push-notifications-setup/).

### Tạo đơn tự động trong buổi demo

Giữ `npm run demo` chạy, mở thêm một terminal tại root:

```sh
backend/.venv/bin/python simulate_orders.py
```

PowerShell: `& ".\backend\.venv\Scripts\python.exe" simulate_orders.py`.

Mặc định tạo một đơn cho **UTech Official mỗi 8 giây**, dùng giá và sản phẩm đang bán trong SQLite UTE MALL. Mở tab **Quản lý → Hôm nay**: số đơn, giá trị đơn và biểu đồ tự cập nhật trong khoảng 5 giây sau khi đơn được ghi. Đây là đơn mô phỏng, không gọi thanh toán hay đơn vị vận chuyển.

```sh
# Tạo đúng 10 đơn, cách nhau 5 giây, tất cả chờ xác nhận
backend/.venv/bin/python simulate_orders.py --count 10 --interval 5 --status pending
```

`Ctrl+C` dừng tạo đơn. Những đơn đã tạo được giữ lại trong shop và nhận diện bằng ghi chú `[SELLERPILOT-LIVE-DEMO]`; tồn sản phẩm/phân loại cũng được trừ như lúc mua hàng. Script dừng khi hết hàng, không tự tăng tồn. Trạng thái mặc định được trộn giữa chờ xác nhận/đã thanh toán/đang giao/đã giao; `--status` cho phép chọn một trạng thái cố định.

Database lấy từ `STORE_DATABASE_PATH` của terminal hoặc `UTE MALL/.env`, mặc định `UTE MALL/instance/ecommerce.db`. Dùng `--database /đường/dẫn/shop.db` để chỉ định bộ demo khác; đường dẫn tương đối của tùy chọn này tính từ thư mục terminal hiện tại. File phải tồn tại và có schema UTE MALL. Script không bootstrap, không xóa dữ liệu và không sửa shop khác; `--shop` đổi shop đích khi cần.

### Ghim và xóa lịch sử chat

Trong chat, mở nút ba gạch **Lịch sử**, vuốt một hàng sang trái để hiện **Ghim/Bỏ ghim** và **Xóa**. Có thể bấm dấu ba chấm trên hàng thay cho thao tác vuốt. Hội thoại đã ghim nằm trên đầu và được lưu ở backend.

Xóa có xác nhận, dừng lượt AI đang chạy trong hội thoại, xóa nội dung chat và ảnh bản nháp chưa đăng, đồng thời hủy đề xuất chưa xác nhận. Sản phẩm đã đăng, ảnh công khai, đơn hàng và nhật ký giao dịch được giữ nguyên. Bộ nhớ tư vấn của shop được quản lý riêng qua tính năng xóa bộ nhớ.

### Chạy từng dịch vụ khi phát triển

Các lệnh dưới đây là lựa chọn thay thế; không chạy đồng thời với `npm run demo`.

### Terminal A — UTE MALL

macOS/Linux, từ root:

```sh
cd "UTE MALL"
HOST=0.0.0.0 ./run_store.sh
```

PowerShell, từ root:

```powershell
cd "UTE MALL"
$env:HOST="0.0.0.0"
& ".\.venv\Scripts\python.exe" app.py
```

- Trang mua sắm: <http://127.0.0.1:5011>
- UTech Official: <http://127.0.0.1:5011/shop/utech-official>
- Kênh Người Bán: <http://127.0.0.1:5011/seller>

Đăng nhập bằng `utech` và mật khẩu đã đặt khi bootstrap. Tài khoản tự đăng ký trên web là **người mua**, không tự nhận quyền quản lý gian hàng.

App SellerPilot cũng yêu cầu tài khoản này trước khi mở dữ liệu shop. Quên mật
khẩu: chạy `npm run auth:reset` từ root, Enter để chọn `utech`, nhập mật khẩu mới
ít nhất 12 ký tự hai lần. Không chạy lại bootstrap để đặt mật khẩu.

Trên iPhone, bật Face ID trong **Shop → Tài khoản & bảo mật** sau lần đăng nhập
đầu. Face ID cần bản native có ký/cài trên máy; Expo Go và web dùng mật khẩu.
Mac có Xcode đầy đủ có thể chạy `npm run ios:native`. Hướng dẫn tài khoản,
Keychain, phiên và kiểm thử thiết bị: [Đăng nhập & Face ID](docs/AUTHENTICATION.md).

### Terminal B — SellerPilot API

macOS/Linux, từ root:

```sh
cd backend
HOST=0.0.0.0 ./run_api.sh
```

Script chạy Alembic trước khi mở API, nạp nóng Qwen nếu dùng Ollama và chạy một Uvicorn worker.

PowerShell, từ root:

```powershell
cd backend
& ".\.venv\Scripts\alembic.exe" upgrade head
& ".\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

- Swagger: <http://127.0.0.1:8000/docs>
- Health: <http://127.0.0.1:8000/api/v1/health>

`status=degraded` có thể nghĩa là AI chưa sẵn sàng dù database hoạt động. Xem `database`, `shop_database`, `ai_availability`, `model_available` trong phản hồi health.

### Terminal C — ứng dụng

Từ thư mục gốc:

```sh
npm run start --workspace frontend -- --clear
```

Trên Ubuntu, dùng Android Emulator/Expo Go trên Android để mở app, hoặc chạy bản web trong terminal riêng:

```sh
npm run web
```

Mở <http://localhost:5173> để xem bản web. Android Emulator không thể dùng `127.0.0.1` để gọi API trên máy Ubuntu; tạo `frontend/.env` với URL đặc biệt `10.0.2.2`:

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:8000/api/v1
EXPO_PUBLIC_STORE_URL=http://10.0.2.2:5011
```

Với điện thoại Android thật, dùng IP LAN của máy Ubuntu thay `10.0.2.2` và bảo đảm điện thoại cùng mạng Wi-Fi. API và UTE MALL phải bind `0.0.0.0` như các lệnh ở trên; nếu bật firewall, cho phép kết nối vào cổng 8000, 5011 và cổng Metro của Expo. Restart Expo sau khi sửa `.env`.

**iPhone thật:** điện thoại và máy chạy API phải cùng Wi-Fi. Không dùng `127.0.0.1` trên điện thoại để trỏ về máy tính. Khi không khai báo `EXPO_PUBLIC_API_URL`, bản phát triển Expo Go tự lấy IP LAN của Metro. Nếu cần chỉ định hoặc dùng tunnel, tạo `frontend/.env`:

```dotenv
EXPO_PUBLIC_API_URL=http://IP_LAN_CUA_MAY:8000/api/v1
EXPO_PUBLIC_STORE_URL=http://IP_LAN_CUA_MAY:5011
```

Thay `IP_LAN_CUA_MAY` bằng IP thật. Restart Expo sau khi thay `.env`. Các biến `EXPO_PUBLIC_*` được đóng gói vào app, không được chứa secret. Expo tunnel chỉ chuyển tiếp Metro, không tự mở cổng 8000/5011. `0.0.0.0` là địa chỉ bind server, không phải URL để nhập trong app.

## 5. Cài đặt và chạy Chrome Extension (Shopee Connector)

Extension SellerPilot chạy trên Chrome Side Panel, giúp đồng bộ số liệu và tự động điền form sản phẩm trên **Kênh Người Bán Shopee** (`https://banhang.shopee.vn/`).
Trong khung chat, nhấn **Enter** để gửi và **Shift+Enter** để xuống dòng.

### Bước 1: Build Extension từ thư mục gốc

```sh
# Tạo khóa ghép nối bảo mật nội bộ giữa backend và extension (chỉ chạy lần đầu)
npm run extension:setup

# Đóng gói tiện ích vào thư mục extensions/shopee-connector/dist
npm run extension:build
```

> **Lưu ý:** Thư mục `dist/` chứa mã đóng gói riêng cho từng máy, đã được `.gitignore`. Mỗi thành viên tự chạy lệnh build trên máy cá nhân, không chia sẻ file `dist/`.

### Bước 2: Nạp Extension vào trình duyệt Chrome

1. Mở Chrome (hoặc Brave/Cốc Cốc/Edge) và truy cập địa chỉ: `chrome://extensions/`.
2. Bật công tắc **Developer mode** (Chế độ cho nhà phát triển) ở góc trên bên phải.
3. Bấm nút **Load unpacked** (Tải tiện ích đã giải nén) ở góc trên bên trái.
4. Chọn đúng thư mục: `shipcode-sellerpilot/extensions/shopee-connector/dist` (chú ý: **không** chọn nhầm thư mục `frontend/dist/web`).

### Bước 3: Kết nối với Shopee Seller Center

1. Mở tab mới truy cập `https://banhang.shopee.vn/` và đăng nhập tài khoản người bán của bạn.
2. Mở Side Panel của SellerPilot (bấm icon tiện ích trên thanh công cụ của Chrome).
3. Bấm **Liên kết**, sau đó click vào **tên gian hàng/tài khoản trên thanh đầu trang Shopee** để xác nhận liên kết trong vòng 30 giây.
4. Sau khi kết nối, SellerPilot sẽ hiển thị giao diện chat AI và các tab dữ liệu Tổng quan, Sản phẩm, Đơn hàng được đồng bộ từ Shopee trong tab đã liên kết, không mở tab mới. Dữ liệu đọc được có thời gian cập nhật và phạm vi; một trang sản phẩm không được coi là toàn shop.

### Bước 4: Soạn và điền form sản phẩm lên Shopee

1. Trong ô chat Trợ lý AI, gửi ảnh sản phẩm kèm nội dung tự nhiên:
   *Ví dụ: "Mình bán mũ bảo hiểm thể thao, giá 200k, kho 20 cái. Đăng giúp mình."*
2. AI soạn tên/mô tả từ thông tin đã có; giá và tồn kho lấy từ lời người bán. Thiếu thông tin thì hỏi lại, không tự gán giá, kho, trọng lượng hoặc xuất xứ.
3. Bấm **Điền vào form** trên bản nháp:
   - Extension mở trang thêm sản phẩm trong đúng tab đã liên kết nếu cần.
   - Ảnh được chuyển cho bộ tải ảnh của Shopee; người bán kiểm tra ảnh đã được Shopee nhận.
   - Điền tên, mô tả, giá và tồn kho vào các ô nhận diện được. Kho bằng 0 được giữ nguyên.
   - Với form nhiều bước, người bán chọn ngành hàng và bấm Tiếp theo; extension tiếp tục điền trên đúng shop/tab trong tối đa 5 phút.
   - Thương hiệu/xuất xứ chỉ điền giá trị người bán cung cấp khi nhận diện được ô hoặc lựa chọn tương ứng.
   - Người bán tự kiểm tra ngành hàng, thuộc tính, trọng lượng và vận chuyển, sau đó bấm **Lưu & Hiển thị**. Điều hướng hoặc điền form không được coi là đã đăng bán.

### Cập nhật khi chỉnh sửa mã nguồn
Mỗi khi sửa đổi code frontend hoặc content script của extension:
```sh
npm run extension:build
npm run test:extension  # Kiểm tra contract, đồng bộ, điền form và đóng gói
```
Sau đó vào `chrome://extensions/` và bấm nút **Reload (biểu tượng mũi tên xoay vòng)** tại extension SellerPilot để cập nhật ngay.

## Kiểm tra trước khi làm demo / gửi thay đổi

Từ thư mục gốc:

```sh
npm run typecheck
npm run test:api
npm run test:auth
npm run test:extension
npm run build
npm run build:ios
```

Từ `backend/`:

```sh
.venv/bin/python -m pytest
.venv/bin/alembic upgrade head
```

Kiểm tra UTE MALL từ root:

```sh
"UTE MALL/.venv/bin/python" "UTE MALL/tests/bootstrap_test.py"
"UTE MALL/.venv/bin/python" -W ignore "UTE MALL/tests/commerce_test.py"
"UTE MALL/.venv/bin/python" -W ignore "UTE MALL/tests/demo_reviews_test.py"
"UTE MALL/.venv/bin/python" -W ignore "UTE MALL/tests/password_security_test.py"
```

Commerce test tạo bản sao SQLite tạm và thay thông tin đăng nhập **chỉ trong bản sao**. Backend tests cũng dùng database tạm; không gọi model bên ngoài. CI chạy kiểm tra TypeScript, API transport, extension, export web/iOS, backend và tạo demo UTE MALL mới để kiểm tra quy trình mua–bán cùng dữ liệu đánh giá.

Chạy từng script kiểm thử store bằng tiến trình Python riêng như trên. Không gộp
bằng `unittest discover`: các script cấu hình ứng dụng Flask và database tạm lúc
import, nên dùng chung tiến trình sẽ làm dữ liệu giữa các nhóm kiểm thử lẫn nhau.

`build:ios` xuất JS/Hermes bundle, **không tạo IPA**. EAS config nằm trong `frontend/eas.json`; cloud build chưa nằm trong quy trình local này.

Hướng dẫn kiểm thử giao diện, bàn phím mô phỏng, mất mạng và khôi phục: [frontend/tests/README.md](frontend/tests/README.md). Cần kiểm thử thêm bàn phím và việc chuyển app trên iPhone thật trước buổi trình diễn.

## Kiến trúc và quy tắc dữ liệu

```mermaid
flowchart LR
    Mobile[SellerPilot iOS] --> API[FastAPI]
    API --> AI[Gemini / Groq hoặc provider tùy chọn]
    API --> AgentDB[(Agent SQLite)]
    API --> StoreDB[(UTE MALL SQLite)]
    Store[UTE MALL Flask] --> StoreDB
    API --> Media[Ảnh sản phẩm]
    Store --> Media
```

- Model nhận lịch sử và dữ liệu có cấu trúc từ backend; không được tự chạy shell, SQL hay đọc file của dự án.
- Dữ liệu shop nằm tại `UTE MALL/instance/ecommerce.db`. Agent metadata nằm tại `backend/data/sellerpilot.db`.
- Ảnh chat nằm tại `UTE MALL/static/uploads/sellerpilot/`; file ảnh không nhét trong SQLite.
- Doanh số/tồn kho là dữ liệu shop; chi phí và giả định tính lời phải được người bán cung cấp. Không đồng nhất giá trị đơn với tiền thực thu.
- Chạy **một worker API**. Hàng đợi local và khóa trong bộ nhớ chưa dành cho nhiều process/server dùng chung DB.
- Không có transaction atomic xuyên hai SQLite và filesystem. Khi crash trong lúc ghi shop, cần đối chiếu bản nháp/nhật ký trước khi gửi lệnh mới.
- App có xác thực phiên cho thành viên của shop local đang cấu hình; triển khai nhiều shop, phân quyền theo chức danh và Internet cần triển khai riêng. [Chi tiết bảo mật và Face ID](docs/AUTHENTICATION.md).

[Luồng chat, bộ nhớ và chống trùng](docs/CHAT_RELIABILITY.md) · [Kế hoạch kinh doanh](docs/BUSINESS_ADVISOR.md).

## Cấu trúc source

```text
frontend/src/
  api/                         HTTP client, contracts, request recovery
  app/                         AppShell, điều hướng và bàn phím
  components/                  Header, thanh tab, logo, ảnh sản phẩm
  features/assistant/          Chat, lịch sử, media, proposal và bản nháp
  features/dashboard/          Quản lý, biểu đồ, sản phẩm và đơn hàng
  theme/                       Design tokens và styles đang dùng
backend/
  app/ai/                      Provider adapters, schemas và prompts
  app/api/v1/endpoints/         API routes
  app/integrations/ute_mall.py  Gateway tới database gian hàng
  app/services/                Điều phối chat, tác vụ, bộ nhớ, tính giá, đăng hàng
  app/models/                  Agent runs, proposal, audit, draft, memory, requests
  alembic/                     Migration database agent
  tests/                       Kiểm tra hành vi, lỗi và đồng thời
UTE MALL/
  app.py, seller.py             Website người mua và Kênh Người Bán
  models.py, commerce.py        Schema và quy tắc giao dịch
  bootstrap_demo.py            Khởi tạo máy mới, không ghi đè dữ liệu
  data/demo-catalog.json.gz     Catalog công khai đã chọn, không phải database
  static/catalog/              Ảnh dataset có attribution
  tests/                       Kiểm thử mua–bán trên database tạm
backend/tests/fixtures/        Bộ ca kiểm thử ý định, không nạp vào shop
```

`App.tsx` ở root chỉ re-export entry frontend để tương thích cấu hình IDE. README này là hướng dẫn vận hành; `docs/` chỉ giữ tài liệu cấu hình AI, xác thực, chat, kế hoạch kinh doanh, sản phẩm và đơn hàng. API đầy đủ được mô tả trực tiếp ở Swagger `/docs` của backend đang chạy.

## Xử lý sự cố

| Hiện tượng | Kiểm tra |
| --- | --- |
| `package.json does not exist` | Terminal đang ở sai thư mục. `cd shipcode-sellerpilot` trước khi chạy npm. |
| iPhone không kết nối | Cùng Wi-Fi, IP LAN đúng, API bind `0.0.0.0`, firewall cho phép cổng 8000/5011; restart Expo sau sửa `.env`. |
| Chat phản hồi dự phòng | Kiểm tra health, chạy `npm run ai:check` với provider đã cấu hình và đọc `fallback_reason`/`stage` trong log. |
| `no such table: chat_request` | Từ `backend/`, chạy `.venv/bin/alembic upgrade head`, rồi restart API. |
| Danh sách thông báo báo lỗi `503` | Database của API chưa có bảng mới. API tự cập nhật database cũ mỗi khi khởi động hoặc tự nạp lại. Nếu vẫn còn lỗi, xem log của API rồi chạy lại `npm run demo`. |
| Gửi ảnh báo dữ liệu quá lớn (`413`) | Mỗi sản phẩm tối đa 6 ảnh, mỗi ảnh tối đa 8 MB. Chọn ảnh nhỏ hơn. |
| Shop database không tồn tại | Chạy bootstrap UTE MALL trước API; không sửa tên thư mục bằng tay. |
| Chọn ảnh nhưng chưa gửi | Đây là bản đính kèm. Nhập yêu cầu rồi bấm nút gửi; chọn ảnh không tự đăng hàng. |
| Không nhớ mật khẩu `utech` | Hỏi người đã bootstrap máy đó; không có mật khẩu chung trong GitHub. Giữ nguyên DB, không seed đè để đổi mật khẩu. |
| Cổng đang được sử dụng | Dừng tiến trình cũ bằng Ctrl+C ở terminal tương ứng. Không mở nhiều API chung agent DB. |
| Ô chat không đổi sau cập nhật | Restart Expo với `--clear`, mở lại project đúng QR và kiểm tra đang chạy source mới. |

Dừng ba tiến trình bằng Ctrl+C ở từng terminal. API tự dọn OpenCode server do nó tạo; không dừng phiên OpenCode riêng của thành viên.

## Đóng góp

Tạo branch theo thay đổi, cập nhật test/hướng dẫn liên quan và chạy các kiểm tra trước khi mở pull request. Không commit `.env`, virtualenv, `node_modules`, database, mailbox, model, backup, ảnh upload hoặc kết quả hội thoại cá nhân. Không sửa trực tiếp dữ liệu nguồn để làm test pass. Kết quả UI test tự sinh trong `docs/evaluations/` và không thuộc source phát hành.
