# Hướng dẫn triển khai website META Z lên VPS

Mục tiêu: chạy dự án bằng Docker trên VPS và trỏ domain `metazvn.net`, `www.metazvn.net` về website.

> **Cách chuẩn: dùng `vps/install.sh` trong chính repo này.** Nó tự làm Docker + container +
> Nginx + TLS và không bao giờ chiếm cổng 80 của máy (container bind `127.0.0.1:${APP_HOST_PORT:-8080}`).
> Chi tiết: `vps/README-VPS.txt`. Các bước thủ công dưới đây vẫn đúng nếu bạn tự cấu hình,
> nhưng nhớ: `docker compose up` một mình chỉ đủ khi Nginx phía trước trỏ đúng cổng 8080.

## 1. Chuẩn bị VPS

Khuyến nghị:

- Ubuntu 22.04 hoặc 24.04.
- RAM tối thiểu 2 GB.
- Có quyền SSH root hoặc user sudo.
- Port cần mở: `80`, `443`. Nếu chỉ dùng Cloudflare proxy vào port 80 thì vẫn nên mở `80`.

Cài Docker:

```bash
sudo apt update
sudo apt install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo tee /etc/apt/keyrings/docker.asc > /dev/null
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

Kiểm tra:

```bash
docker --version
docker compose version
```

## 2. Đưa source lên VPS

Tạo thư mục deploy:

```bash
sudo mkdir -p /opt/metaz-web
sudo chown -R $USER:$USER /opt/metaz-web
cd /opt/metaz-web
```

Có thể dùng một trong hai cách:

### Cách A: dùng Git

```bash
git clone <REPO_CUA_BAN> .
```

### Cách B: upload source bằng SCP/SFTP

Chỉ upload source cần thiết. Không upload:

- `node_modules/`
- `dist/`
- `.env` dev/local nếu có
- file backup thừa

Runtime data production sẽ nằm ở:

```text
/opt/metaz-web/data
```

## 3. Tạo file cấu hình production

Tại VPS, trong `/opt/metaz-web`, tạo file `.env` cho Docker Compose interpolation:

```bash
nano .env
```

Nội dung mẫu:

```env
GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com
JWT_SECRET=PASTE_RANDOM_64_HEX_HERE
MASTER_ADMIN_EMAIL=admin@example.com
ALLOWED_ORIGINS=https://metazvn.net,https://www.metazvn.net
TRUST_PROXY=1
```

Tạo `JWT_SECRET` mạnh:

```bash
openssl rand -hex 32
```

Lưu ý:

- `MASTER_ADMIN_EMAIL` phải là email Google đầu tiên được cấp quyền `super_admin`.
- Không dùng secret test/local.
- Không cần `ALLOW_DEV_BYPASS`; chức năng bypass đã bị xóa.

## 4. Cấu hình Google OAuth

Vào Google Cloud Console > APIs & Services > Credentials > OAuth 2.0 Client ID.

Authorized JavaScript origins:

```text
https://metazvn.net
https://www.metazvn.net
```

Nếu test local thì thêm:

```text
http://localhost:3000
```

Với Google Identity Services popup/token flow hiện tại, thường **không cần Authorized redirect URI** cho website này.

## 5. Cấu hình Cloudflare DNS

Trong Cloudflare > DNS > Records:

Tạo/sửa:

```text
Type: A
Name: metazvn.net hoặc @
Content: IP_VPS_CUA_BAN
Proxy status: Proxied
TTL: Auto
```

```text
Type: A
Name: www
Content: IP_VPS_CUA_BAN
Proxy status: Proxied
TTL: Auto
```

Ví dụ nếu VPS IP là `172.235.254.120`:

```text
@    A    172.235.254.120    Proxied
www  A    172.235.254.120    Proxied
```

Không cần tạo DNS riêng cho các trang quản trị vì website dùng path:

```text
https://metazvn.net/admin
https://metazvn.net/admin-permissions
```

## 6. Cloudflare SSL/TLS

Khuyến nghị production tốt nhất:

- Cloudflare SSL/TLS mode: `Full (strict)`.
- Cài Nginx + Cloudflare Origin Certificate trên VPS.

Quy tắc cứng của bản hiện tại:

- Container **chỉ bind `127.0.0.1:${APP_HOST_PORT:-8080}`** — không bao giờ chiếm `0.0.0.0:80`,
  vì VPS này có thể đang chạy dự án khác trên cổng 80 (lỗi `address already in use`).
- Nginx (hoặc proxy đang có) mới là thứ nghe `80`/`443` và `proxy_pass http://127.0.0.1:8080`.
- Đổi cổng: sửa `APP_HOST_PORT` trong `.env` rồi chạy `./vps/update.sh --no-pull`, đồng thời
  sửa `proxy_pass` trong site nginx cho khớp.

Nếu origin chỉ chạy HTTP thì Cloudflare phải để `Flexible`; muốn giữ `Full (strict)` thì origin
bắt buộc có cert hợp lệ — Cloudflare Origin Certificate (khuyến nghị, hạn 15 năm) hoặc Let's Encrypt.

## 7. Build và chạy container

Trong `/opt/metaz-web`:

```bash
docker compose up -d --build
```

Xem trạng thái:

```bash
docker compose ps
docker compose logs -f metaz-web
```

Kiểm tra health:

```bash
curl http://127.0.0.1:8080/healthz
```

Kết quả đúng:

```json
{"ok":true}
```

## 8. Kiểm tra website

Mở:

```text
https://metazvn.net
https://www.metazvn.net
```

Kiểm tra luồng:

1. Vào trang chủ.
2. Đăng nhập Google bằng `MASTER_ADMIN_EMAIL`.
3. Vào được Console/Admin.
4. Vào `/admin`.
5. Vào `/admin-permissions`.
6. Thêm email Google của manager/admin khác nếu cần.
7. Đăng nhập thử bằng email Google chưa cấp quyền: chỉ được ở trang chủ, không dùng được chức năng.

## 9. Backup dữ liệu

SQLite database nằm trong:

```text
/opt/metaz-web/data/database.db
```

Backup nhanh:

```bash
mkdir -p /opt/backups/metaz
cp /opt/metaz-web/data/database.db* /opt/backups/metaz/
```

Khuyến nghị tạo cron backup hằng ngày:

```bash
crontab -e
```

Thêm:

```cron
0 2 * * * mkdir -p /opt/backups/metaz/$(date +\%F) && cp /opt/metaz-web/data/database.db* /opt/backups/metaz/$(date +\%F)/
```

## 10. Update phiên bản mới

Nếu dùng Git:

```bash
cd /opt/metaz-web
git pull
docker compose up -d --build
docker compose logs -f metaz-web
```

Trước khi update nên backup:

```bash
mkdir -p /opt/backups/metaz/pre-update-$(date +%F-%H%M)
cp /opt/metaz-web/data/database.db* /opt/backups/metaz/pre-update-$(date +%F-%H%M)/
```

## 11. Troubleshooting

### Website không mở được

Kiểm tra:

```bash
docker compose ps
docker compose logs metaz-web
curl http://127.0.0.1:8080/healthz
```

Kiểm tra firewall:

```bash
sudo ufw status
```

Mở port nếu cần:

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

### Cloudflare trả lỗi 526 (mọi trang trắng, kể cả với người dùng thật)

526 do chính Cloudflare phát ra, nghĩa là Cloudflare không xác minh được certificate của
origin — không phải lỗi app. Origin chỉ nghe HTTP port 80 thì buộc phải đặt SSL/TLS mode =
`Flexible`; muốn dùng `Full (strict)` thì Nginx phải có cert hợp lệ cho cả `metazvn.net` và
`www.metazvn.net` (Cloudflare Origin Certificate hoặc Let's Encrypt). Chẩn đoán trên VPS:

```bash
echo | openssl s_client -connect 127.0.0.1:443 -servername www.metazvn.net 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
sudo nginx -T | grep -E 'server_name|listen 443|ssl_certificate'
curl -s --resolve metazvn.net:443:127.0.0.1 https://metazvn.net/healthz
```

`subject` == `issuer` là self-signed; `notAfter` đã qua là hết hạn. Cả hai trường hợp đều
khắc phục bằng `sudo ./install.sh --origin-cert ...` trong bundle.

### Login Google thất bại

Kiểm tra:

- `GOOGLE_CLIENT_ID` đúng.
- Google OAuth Authorized JavaScript origins có `https://metazvn.net`.
- Domain đang dùng HTTPS.
- Email Google đã được thêm vào hệ thống hoặc đúng `MASTER_ADMIN_EMAIL`.

### Lỗi session/cookie

Kiểm tra:

- `NODE_ENV=production` trong container.
- `ALLOWED_ORIGINS` đúng domain.
- Cloudflare/Nginx không đổi host sai.

## 12. Checklist trước khi công khai

- [ ] DNS `@` và `www` trỏ đúng IP VPS.
- [ ] Cloudflare proxy bật.
- [ ] Google OAuth origin đúng.
- [ ] `.env` production có đủ `GOOGLE_CLIENT_ID`, `JWT_SECRET`, `MASTER_ADMIN_EMAIL`.
- [ ] `docker compose ps` báo container healthy/running.
- [ ] `/healthz` trả `{"ok":true}`.
- [ ] Đăng nhập bằng master admin OK.
- [ ] Email chưa cấp quyền không dùng được chức năng.
- [ ] Backup database đã có.
