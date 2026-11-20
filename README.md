# META Z website

Website nhận diện chính thức của META Z VN, công bố mục đích sử dụng API theo từng sản phẩm, tài liệu quyền riêng tư và cổng quản trị key phần mềm.

## Chạy tại máy

```bash
npm ci
npm run build
npm start
```

Tạo `.env` từ `.env.example` và cấu hình tối thiểu `JWT_SECRET`, `GOOGLE_CLIENT_ID`, `MASTER_ADMIN_EMAIL`. `npm run dev` chạy Vite ở chế độ phát triển; API cần `npm start` ở cổng 3000.

## Cấu trúc

- `index.html`, `site.css`, `visual-home.css`, `site.js`: trang nhận diện META Z VN, giới thiệu sản phẩm và đăng nhập quản trị.
- `platform-access.html`, `platform-review.css`: mục đích, phạm vi và trạng thái tích hợp API theo sản phẩm.
- `privacy.html`, `data-deletion.html`, `terms.html`: quyền riêng tư (website, ZPage/Facebook, Z-ADS), cách yêu cầu xóa dữ liệu và điều khoản dịch vụ; bản tiếng Anh nằm trong `en/`.
- `download.html`, `download.js`: thư viện phần mềm, lấy link phiên bản từ `/api/license/download-links`.
- `admin.html`, `admin-permissions.html`: quản trị key, tài khoản và quyền sản phẩm.
- `style.css`, `admin-refresh.css`: giao diện trang quản trị.
- `public/tiktok-business-messaging*.html` (bản tiếng Việt: `*-vi.html`), `public/tiktok-review.css`: trang thông tin xét duyệt tích hợp TikTok của ZPage; CI `.github/workflows/tiktok-review-pages.yml` kiểm tra câu chữ của các trang này.
- `public/brands/`, `public/visuals/`: logo nền tảng và hình minh họa cho giao diện.
- `server.js`, `server/`: API Express, xác thực Google, license và SQLite.

Chi tiết triển khai VPS: [HUONG_DAN_TRIEN_KHAI_VPS_METAZVN.md](./HUONG_DAN_TRIEN_KHAI_VPS_METAZVN.md).
