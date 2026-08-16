# Bàn giao phần TrackingBot

Ngày cập nhật: 2026-07-18  
Phạm vi: `server/trackingbot`, route quản trị TrackingBot và các vấn đề liên quan đến CAPTCHA, crawl trạng thái, worker/cron.

## 1. Mục tiêu và ràng buộc đã thống nhất

- Hệ thống tra cứu 4 đơn vị vận chuyển: 7-Eleven, HCT, FamilyMart và TCAT.
- Ưu tiên kết quả trạng thái đúng hơn tốc độ.
- Không sử dụng dịch vụ giải CAPTCHA trả phí.
- Hướng NopeCHA đã được loại bỏ.
- Hướng dài hạn được người dùng ưu tiên là huấn luyện model CAPTCHA riêng, nhẹ, chạy cục bộ trên VPS nhỏ.
- Model nếu triển khai phải được huấn luyện bên ngoài VPS (máy cá nhân hoặc Colab), VPS chỉ chạy inference.

## 2. Kiến trúc hiện tại

Luồng chính:

```text
Google Sheets / API quản trị
    -> server/trackingbot/main.js
    -> phát hiện hãng theo định dạng mã
    -> gọi tracking_<carrier>.js
    -> Puppeteer mở website hãng
    -> giải CAPTCHA nếu có
    -> đọc trạng thái tiếng Hoa
    -> main.js dịch sang trạng thái tiếng Việt
    -> ghi W:X:Y:Z vào Google Sheets
```

Nhận diện hãng trong `main.js`:

| Định dạng mã | Hãng |
|---|---|
| 10 chữ số | HCT |
| 1 chữ cái in hoa + 11 chữ số | 7-Eleven |
| 12 chữ số | TCAT |
| 11 chữ số | FamilyMart |

Google Sheets:

- Đọc từ `P2:W`.
- Mã vận đơn nằm tại phần tử đầu tiên của hàng đọc.
- Trạng thái cũ lấy từ cột W.
- Ghi trạng thái, ngày, giờ và thời gian chạy vào `W:X:Y:Z`.
- Hàng đã chứa `Thành công` hoặc `Hoàn` bị bỏ qua ở lần chạy sau.

## 3. Phần đã chỉnh và đã kiểm chứng

### 3.1 FamilyMart

File: `server/trackingbot/tracking_family.js`

Đã thay cách dò ảnh CAPTCHA theo vị trí gần nút reload bằng selector cố định:

```css
#imgCode
```

Phương thức lấy ảnh hiện tại:

```text
#imgCode
    -> chờ complete + naturalWidth/naturalHeight
    -> drawImage vào canvas theo kích thước gốc
    -> canvas.toDataURL("image/png")
    -> Buffer
    -> recognizeCaptcha(..., 6)
```

Lưu ý quan trọng:

- `ElementHandle.screenshot()` trên FamilyMart đã được thử thực tế nhưng chỉ tạo ảnh nền màu 250, kích thước 300x60, không chứa chữ.
- Canvas lấy được ảnh thật, có dải pixel 193-255.
- Không còn screenshot fallback trong luồng FamilyMart.
- Reload CAPTCHA lưu `src` cũ, click `#btnReload`, sau đó chờ `src` đổi và ảnh mới tải xong.

Kiểm chứng thực tế:

- OCR đọc `206580`.
- Người dùng đã mở đúng ảnh và xác nhận kết quả chính xác.
- Ảnh kiểm chứng: `family-captcha-imgCode-test.png`.

### 3.2 HCT

File: `server/trackingbot/tracking_htc.js`

Đã bỏ selector dựa trên URL:

```css
img[src$="BuildCaptcha.aspx"]
```

Selector duy nhất hiện tại:

```css
img[name="imgCode1"]
```

Phương thức lấy ảnh:

```text
img[name="imgCode1"]
    -> ElementHandle.screenshot()
    -> Buffer
    -> recognizeCaptcha(..., 4)
```

Không chuyển HCT sang canvas vì thử nghiệm cho thấy screenshot phù hợp hơn:

- Ảnh gốc HCT: 80x30.
- Ảnh hiển thị/screenshot: 106x36.
- OCR đọc `1405`.
- Người dùng xác nhận `1405` chính xác.
- Ảnh kiểm chứng: `hct-captcha-ocr-check.png`.

### 3.3 7-Eleven

File: `server/trackingbot/tracking_711.js`

Code cũ đã dùng đúng selector ổn định nên không cần thay phương thức:

```css
#ImgVCode
```

Phương thức lấy ảnh:

```text
#ImgVCode
    -> ElementHandle.screenshot()
    -> Buffer
    -> recognizeCaptcha(..., 4)
```

Kiểm chứng thực tế:

- Ảnh 80x40.
- OCR đọc `0065`.
- Người dùng xác nhận `0065` chính xác.
- Ảnh kiểm chứng: `711-captcha-ocr-check.png`.

### 3.4 Số lượt thử CAPTCHA

File: `server/trackingbot/config.js`

Đã giảm về 5 cho cả ba hãng có CAPTCHA:

```js
retry: {
    maxAttempts711: 5,
    maxAttemptsFamily: 5,
    maxAttemptsHTC: 5,
    delayBetweenAttempts: 1500,
    delayAfterSubmit: 3000,
}
```

Đã import config trực tiếp bằng Node và xác nhận runtime nhận cả ba giá trị bằng 5.

### 3.5 Kiểm tra kỹ thuật đã chạy

Các file sau đã qua `node --check`:

- `server/trackingbot/tracking_family.js`
- `server/trackingbot/tracking_htc.js`
- `server/trackingbot/tracking_711.js`
- `server/trackingbot/config.js`

Đã chạy live local việc lấy ảnh và OCR của cả ba hãng. Chưa có bộ test tự động.

## 4. Pipeline OCR hiện tại

File: `server/trackingbot/captcha_solver.js`

Hiện vẫn dùng `tesseract.js` và `jimp`, chưa có model riêng.

Mỗi CAPTCHA:

1. Tạo 6 biến thể ảnh bằng Jimp.
2. Chạy 4 chế độ PSM cho mỗi biến thể:
   - `SINGLE_LINE`
   - `SINGLE_WORD`
   - `SINGLE_BLOCK`
   - `RAW_LINE`
3. Có thể chạy tối đa 24 lượt OCR cho một CAPTCHA.
4. Chỉ giữ chuỗi toàn số có đúng độ dài 4 hoặc 6.
5. Voting theo số lần chuỗi xuất hiện.
6. Nếu bằng số phiếu, dùng confidence Tesseract làm tie-break.
7. Trả về chuỗi hoặc `null`.

Điểm cần lưu ý:

- Tesseract worker được tạo và terminate trong mỗi lần gọi `recognizeCaptcha()`.
- Không có confidence tối thiểu.
- Không có số phiếu tối thiểu.
- Chỉ cần một kết quả đúng độ dài cũng có thể được chọn.
- Hàm chỉ trả chuỗi, không trả confidence, số phiếu, model version hoặc nguyên nhân thất bại.
- Tesseract đôi lúc ghi nhiều dòng `Bottom=... Total count=0` ra console khi biến thể ảnh không có thành phần nhận dạng.

## 5. Phần chưa chỉnh — ưu tiên cao

### P0. Lỗi/timeout HCT và TCAT đang bị ghi thành “Tồn”

File: `server/trackingbot/main.js`

Trong `runSheet()` và `lookupCodes()`:

- Nếu HCT hoặc TCAT trả về `null`, timeout, lỗi mạng, lỗi parser hoặc CAPTCHA thất bại, code hiện ghi `Tồn`.
- Điều này trộn hai ý nghĩa hoàn toàn khác nhau:
  - Website xác nhận chưa có dữ liệu.
  - Tool không tra cứu được.

Đây có thể là nguồn trực tiếp tạo trạng thái sai.

Cần sửa theo mô hình kết quả có kiểu:

```js
{
    ok: false,
    kind: "not_found" | "captcha_failed" | "timeout" |
          "network_error" | "parse_failed",
    message: "",
}
```

Chỉ ghi `Tồn` khi website trả về tín hiệu `not_found` rõ ràng. Các lỗi còn lại nên ghi `Lỗi`, để trống hoặc đưa vào hàng chờ retry tùy quy tắc nghiệp vụ.

### P0. `runTrackingModule()` nuốt toàn bộ lỗi

`runTrackingModule()` catch mọi exception và trả `null`. Sau đó tầng gọi không còn biết lỗi là:

- Timeout.
- CAPTCHA sai.
- Website đổi HTML.
- Không có mã.
- Mạng lỗi.
- Chromium lỗi.

Cần giữ loại lỗi thay vì ép tất cả về `null`.

### P0. Timeout không hủy tác vụ Puppeteer đang chạy

`runTrackingModule()` dùng `Promise.race()` với timeout 3 phút, nhưng khi timeout thắng:

- `trackPromise` vẫn tiếp tục chạy.
- Browser/page có thể vẫn tồn tại.
- Worker có thể bắt đầu mã tiếp theo trong khi mã cũ vẫn chạy nền.

`browser_utils.js` có `killBrowsersAfter()` nhưng `main.js` không sử dụng nó.

Cần truyền `AbortSignal` xuống từng module hoặc quản lý browser theo task để đóng đúng browser khi timeout.

### P0. Cron và Start All có thể chạy chồng

File: `server/routes/admin/tracking.routes.js`

Cron callback gọi:

```js
runStartAll(true);
```

nhưng:

- Không `await`.
- Không có khóa `isRunAllActive`.
- Không kiểm tra một lần quét trước còn chạy hay không.
- `startSheet()` gọi `runningSheets.set(key, ctl)` mà không chặn key đã tồn tại.
- Route `/start-sheet` có kiểm tra trùng, nhưng `/start-all` và cron không có bảo vệ tương đương.

Hậu quả có thể xảy ra:

- Hai cron cycle chạy cùng lúc.
- Cùng sheet bị hai worker ghi đồng thời.
- Controller trong `runningSheets` bị ghi đè.
- Nút dừng chỉ giữ controller mới hơn.

Cần thêm khóa toàn cục và bỏ qua cron tick nếu job trước chưa hoàn tất.

### P0. Logic ép “Hoàn” từ toàn bộ lịch sử

#### 7-Eleven

`tracking_711.js` quét toàn bộ lịch sử. Nếu bất kỳ entry nào chứa `退貨門市`, module bỏ trạng thái mới nhất và trả trạng thái hoàn.

#### FamilyMart

`tracking_family.js` quét lịch sử. Nếu bất kỳ entry nào chứa `退回`, `resolveStatus()` ép thành:

```text
未取退回物流中心
```

Rủi ro:

- Entry lịch sử cũ có thể không còn đại diện trạng thái hiện tại.
- DOM có thể chứa dòng mô tả/header trùng keyword.
- Thời gian được ghép có thể là thời gian của trạng thái mới nhất, không phải thời gian của entry hoàn đã phát hiện.

Cần thống nhất quy tắc nghiệp vụ:

- Trạng thái cuối theo thời gian, hoặc
- “Đã từng hoàn” luôn thắng.

Nếu chọn trạng thái mới nhất, phải parse toàn bộ event, chuẩn hóa timestamp, sort và lấy event cuối thay vì giả định entry đầu tiên là mới nhất.

## 6. Phần chưa chỉnh — parser và mapping trạng thái

### 6.1 Mapping nằm trực tiếp trong `main.js`

Không có file `status_mapper.js`. Toàn bộ keyword tiếng Hoa và dịch tiếng Việt đang nằm trong `translateStatus()`.

Nên tách thành module riêng và thêm test fixture cho mỗi hãng.

### 6.2 Matching bằng `includes()` khá rộng

Một keyword ngắn có thể khớp mô tả dài ngoài dự kiến. Ví dụ HCT dùng `退回` để xác định hoàn.

Trong rule 7-Eleven có chuỗi trộn ngôn ngữ:

```text
包裹疑似空袋無內容物，待 với platform xác nhận
```

Chuỗi này nhiều khả năng không thể khớp nguyên văn website tiếng Hoa.

### 6.3 Parser 7-Eleven dễ lấy trùng DOM

Module quét `div, li, td, p, span`, nên cùng một status có thể xuất hiện ở cả node cha và node con. Code giả định entry đầu tiên tìm được là mới nhất nhưng chưa xác minh timestamp.

### 6.4 Parser HCT phụ thuộc cấu trúc cha/con

Module:

- Tìm thẻ `a` có text đúng bằng mã.
- Đi ngược tối đa 5 cấp cha.
- Chọn parent đầu tiên có ít nhất 3 children.
- Lấy child 1 làm thời gian, child 2 làm trạng thái.

Nếu website đổi wrapper hoặc thêm cột, parser sẽ đọc sai.

### 6.5 Parser FamilyMart quét toàn bộ body text

Module lọc dòng chữ Hoa, bỏ một số header và tìm ngày trong 2 dòng kế tiếp. Cách này dễ bị ảnh hưởng khi popup thay đổi bố cục.

### 6.6 TCAT coi thiếu selector là “TỒN”

`tracking_tcat.js` quét các thẻ `li` chứa `目前狀態` và `資料登入時間`. Nếu không tìm thấy status, module trả `"TỒN"` ngay cả khi nguyên nhân là HTML đã đổi.

## 7. Phần chưa chỉnh — hiệu năng và tài nguyên VPS

### 7.1 Một browser cho mỗi mã

`main.js` gọi `trackingX.track(code)` mà không truyền shared browser. Mỗi mã thường tạo một Chromium mới.

### 7.2 Số luồng có thể vượt cấu hình trung tâm

- `config.concurrency.maxParallel` mặc định là 2.
- Route quản trị mặc định `sheetThreads` là 3.
- `runStartAll()` truyền số thread từ app settings vào `runSheet()`, nên giá trị UI có thể ghi đè config.
- Chế độ `concurrent` chạy nhiều sheet song song, mỗi sheet lại có nhiều worker.

Trên VPS nhỏ, số Chromium thực tế có thể bằng:

```text
số sheet đồng thời x số thread mỗi sheet
```

### 7.3 Tesseract worker không được tái sử dụng

Mỗi lần OCR đều tải/tạo worker mới rồi terminate. Có thể tối ưu bằng worker singleton hoặc pool kích thước 1, nhưng phải benchmark RAM và xử lý shutdown.

## 8. Hướng model CAPTCHA riêng — chưa triển khai

Định hướng đã thống nhất:

- Ba model chuyên biệt:
  - 7-Eleven: 4 số.
  - HCT: 4 số.
  - FamilyMart: 6 số.
- CNN fixed-length nhỏ, không dùng Transformer.
- Huấn luyện trên PC/Colab.
- Export ONNX.
- VPS Node.js chỉ chạy inference bằng `onnxruntime-node`.
- Mục tiêu model dưới khoảng 1-2 MB/model; benchmark trước khi quantize INT8.
- Tesseract chỉ làm fallback cho confidence thấp trong giai đoạn chuyển đổi.

Những phần chưa có:

- Chưa có dataset collector.
- Chưa có `labels.csv`.
- Chưa có giao diện gắn nhãn.
- Chưa có code huấn luyện.
- Chưa có model `.onnx`.
- Chưa cài `onnxruntime-node`.
- Chưa có shadow mode so sánh model với Tesseract.

Quy tắc thu thập nhãn đề xuất:

- Chỉ coi OCR là nhãn đúng khi website xác nhận CAPTCHA đã được chấp nhận.
- CAPTCHA bị website từ chối không được dùng làm ground truth.
- Lưu riêng theo hãng, không lưu thông tin khách hàng/mã đơn chung trong tên ảnh.

## 9. Thứ tự triển khai tiếp theo được khuyến nghị

1. Sửa kiểu kết quả của tracking module, phân biệt `not_found`, `captcha_failed`, `timeout`, `parse_failed`, `network_error`.
2. Ngừng ghi `Tồn` cho lỗi/timeout HCT và TCAT.
3. Thêm khóa chống cron/start-all chạy chồng.
4. Hủy và đóng đúng browser khi timeout hoặc stop một sheet.
5. Bỏ logic ép hoàn chưa có quy tắc nghiệp vụ rõ ràng; parse event theo timestamp.
6. Lưu raw status, URL và parser version để điều tra khi mapping sai.
7. Tách mapping trạng thái khỏi `main.js`, thêm fixture test cho từng trạng thái.
8. Giảm concurrency mặc định trên VPS nhỏ xuống 1 và đo RAM/CPU.
9. Thêm dataset collector CAPTCHA.
10. Huấn luyện model nhỏ và chạy shadow mode trước khi thay Tesseract.

## 10. Lệnh kiểm tra nhanh

Kiểm tra cú pháp:

```powershell
node --check server/trackingbot/config.js
node --check server/trackingbot/captcha_solver.js
node --check server/trackingbot/tracking_711.js
node --check server/trackingbot/tracking_htc.js
node --check server/trackingbot/tracking_family.js
node --check server/trackingbot/tracking_tcat.js
node --check server/trackingbot/main.js
```

Chạy từng module standalone:

```powershell
node server/trackingbot/tracking_711.js <MA_7_ELEVEN>
node server/trackingbot/tracking_htc.js <MA_HCT>
node server/trackingbot/tracking_family.js <MA_FAMILY>
node server/trackingbot/tracking_tcat.js <MA_TCAT>
```

Lưu ý: chế độ standalone ghi kết quả vào `output.txt` tại working directory.

Chạy server:

```powershell
npm start
```

## 11. File liên quan

| File | Vai trò |
|---|---|
| `server/trackingbot/main.js` | Worker, phát hiện hãng, mapping trạng thái, Google Sheets |
| `server/trackingbot/config.js` | URL, retry, concurrency, độ dài CAPTCHA |
| `server/trackingbot/captcha_solver.js` | Jimp + Tesseract + voting |
| `server/trackingbot/tracking_711.js` | Crawl 7-Eleven |
| `server/trackingbot/tracking_htc.js` | Crawl HCT |
| `server/trackingbot/tracking_family.js` | Crawl FamilyMart |
| `server/trackingbot/tracking_tcat.js` | Crawl TCAT, không CAPTCHA |
| `server/trackingbot/browser_utils.js` | Khởi tạo/đóng Chromium |
| `server/routes/admin/tracking.routes.js` | API quản trị, cron, start/stop job |
| `tracking.html`, `tracking.js`, `tracking.css` | Giao diện quản trị TrackingBot |

## 12. Ảnh test tạm

Các ảnh sau là artifact kiểm chứng local, không phải tài nguyên production:

- `711-captcha-ocr-check.png`
- `hct-captcha-ocr-check.png`
- `family-captcha-imgCode-test.png`

Có thể xóa sau khi AI tiếp quản đã đối chiếu xong.

## 13. Ghi chú bàn giao

- Không đưa `credentials.json`, token hoặc dữ liệu Google Sheets vào log/tài liệu.
- Không coi việc OCR đúng một mẫu là bằng chứng accuracy tổng thể.
- Thay đổi CAPTCHA đã được kiểm chứng thủ công, nhưng chưa có regression test.
- Vấn đề trạng thái sai không chỉ do CAPTCHA; các nhánh ghi `Tồn`, logic ép `Hoàn`, parser DOM và worker chạy chồng đều phải được xử lý độc lập.
- Trước khi sửa tiếp, nên tạo tập mã test có expected status theo từng hãng và lưu raw status tiếng Hoa để so sánh.

## 14. Cập nhật 2026-07-19

- CAPTCHA local check: ~**8/9 đúng**, thời gian giải trung bình **~1s+** (script `server/trackingbot/test_captcha_local.js`).
- **Ưu tiên hiện tại:** chuẩn hóa kết quả tra cứu (typed result, không ghi `Tồn` cho lỗi, logic Hoàn, mapper/parser) — **không** ưu tiên tối ưu VPS trước.
- Lộ trình chi tiết (NOW / NEXT / LATER tối ưu browser pool + CAPTCHA model): xem  
  **`server/trackingbot/ROADMAP_NEXT.md`**.
