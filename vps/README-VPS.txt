================================================================================
  metazvn.net — Triển khai VPS từ Git (Ubuntu), sống chung với dự án khác
================================================================================

Repo là PRIVATE, nên VPS cần quyền đọc. Chọn 1:
  A) Deploy key (khuyến nghị, chỉ đọc, chỉ repo này):
       ssh-keygen -t ed25519 -C "metazvn-vps" -f ~/.ssh/metazvn_deploy -N ""
       cat ~/.ssh/metazvn_deploy.pub
     -> dán vào GitHub > repo > Settings > Deploy keys (tích Read only)
  B) Fine-grained Personal Access Token quyền Contents: Read-only
     -> clone bằng: https://<TOKEN>@github.com/Huyhoangg2111/website-metazvn-net.git

--------------------------------------------------------------------------------
BƯỚC 1 — Clone lần đầu
--------------------------------------------------------------------------------
  BRANCH là nhánh bạn vừa push (xem thông báo sau khi push).

    cd ~
    git clone -b BRANCH \
      git@github.com:Huyhoangg2111/website-metazvn-net.git metazvn-web
    cd metazvn-web/vps && chmod +x *.sh

  dist/ không nằm trong git — Dockerfile tự npm ci + vite build trong ảnh,
  nên host không cần cài Node.

--------------------------------------------------------------------------------
BƯỚC 2 — Chọn chế độ TLS (chỗ từng gây lỗi Cloudflare 526)
--------------------------------------------------------------------------------
  Cloudflare đang đứng trước metazvn.net. Ở mode Full/Full (strict) thì nginx
  trên VPS BẮT BUỘC có cert hợp lệ cho metazvn.net + www.metazvn.net.

  A. Cloudflare Origin Certificate — khuyến nghị, hạn 15 năm, không renew:
     Cloudflare > SSL/TLS > Origin Server > Create Certificate
       Hostnames: metazvn.net, *.metazvn.net | RSA 2048 | 15 years
     Tải 2 file vào ~/metazvn-web/vps/ rồi:

       sudo ./setup-swap.sh
       sudo ./install.sh --origin-cert ./origin-cert.pem ./origin-cert-key.pem

  B. Let's Encrypt DNS-01 (tự renew, không phụ thuộc proxy):
       echo "dns_cloudflare_api_token = <TOKEN>" > cf-token.ini
       sudo ./install.sh --certbot-dns ./cf-token.ini

  C. Let's Encrypt HTTP-01 (phải tạm chuyển @ và www sang DNS only):
       sudo ./install.sh --certbot-http

  D. Test nhanh, không dùng khi nộp hồ sơ:
       sudo ./install.sh --http-only   -> Cloudflare phải để Flexible

  Script dừng 1 lần để điền .env: GOOGLE_CLIENT_ID và MASTER_ADMIN_EMAIL.
  JWT_SECRET tự sinh. File .env nằm ở ~/metazvn-web/.env (đã gitignore).

--------------------------------------------------------------------------------
BƯỚC 3 — Cloudflare + Google
--------------------------------------------------------------------------------
  DNS  > Records: @ A <IP VPS> Proxied  |  www A <IP VPS> Proxied
  SSL/TLS > Overview: Full (strict)     (chế độ D thì để Flexible)
  Rules > Always Use HTTPS: Bật

  Google Cloud Console > OAuth client > Authorized JavaScript origins:
    https://metazvn.net
    https://www.metazvn.net

--------------------------------------------------------------------------------
CẬP NHẬT CODE SAU NÀY
--------------------------------------------------------------------------------
  cd ~/metazvn-web/vps && ./update.sh          # git pull + backup + rebuild
  ./update.sh --no-backup                      # bỏ backup lần này
  ./update.sh --no-pull                        # chỉ rebuild

--------------------------------------------------------------------------------
SỐNG CHUNG VỚI DỰ ÁN ĐANG CHẠY
--------------------------------------------------------------------------------
  install.sh dò cổng 80/443 trước:
    trống                       -> cài nginx mới, viết site metazvn
    do chính nginx giữ          -> KHÔNG cài nginx thứ hai, chỉ thêm site
                                   sites-available/metazvn + symlink + reload.
                                   Không sửa site cũ, không xoá default.
    do Caddy/Traefik/Apache     -> KHÔNG đụng 80/443; container vẫn chạy ở
    hoặc không dò được process     127.0.0.1:8080 và xuất nginx-snippet-metazvn.conf
  Cách ly: container_name metaz-web | cổng tự nhảy 8081+ nếu bận | DB ở
  ~/metazvn-web/data của riêng repo | cron nối thêm, không ghi đè | ufw chỉ
  allow 80,443.

  Kiểm tra trước khi cài:
    docker ps --format '{{.Names}}  {{.Ports}}'
    sudo ss -ltnp | grep -E ':80|:443|:8080'
    free -h

--------------------------------------------------------------------------------
NGHIỆM THU (máy của bạn)
--------------------------------------------------------------------------------
  curl -I https://metazvn.net/healthz          -> 200 (không phải 526)
  curl -I https://www.metazvn.net/healthz      -> 200
  curl -s https://metazvn.net/healthz          -> {"ok":true}
  curl -I https://metazvn.net/en/platform-access

  11 trang: / /en/ /platform-access /en/platform-access /privacy /en/privacy
            /data-deletion /en/data-deletion /download
            /tiktok-business-messaging.html /tiktok-business-messaging-reviewer.html
  Đăng nhập Google bằng MASTER_ADMIN_EMAIL -> vào /admin.
  Dự án cũ còn nguyên: docker ps (vẫn Up) và gọi domain cũ.

--------------------------------------------------------------------------------
GỠ BỎ (chỉ phần META Z)
--------------------------------------------------------------------------------
  cd ~/metazvn-web/vps
  sudo docker compose -f ../docker-compose.yml --env-file ../.env down
  sudo rm -f /etc/nginx/sites-enabled/metazvn /etc/nginx/sites-available/metazvn
  sudo nginx -t && sudo systemctl reload nginx
  # Database vẫn ở ~/metazvn-web/data — tự xoá khi chắc không cần

--------------------------------------------------------------------------------
CHẨN ĐOÁN
--------------------------------------------------------------------------------
  sudo docker logs metaz-web --tail 50
  curl http://127.0.0.1:8080/healthz           # thẳng container (port có thể đổi)
  sudo docker compose -f ~/metazvn-web/docker-compose.yml \
       --env-file ~/metazvn-web/.env config -q   # validate YAML
  curl -s http://127.0.0.1:8080/healthz          # 8080 = APP_HOST_PORT trong .env
  sudo ss -ltnp | grep -E ':80|:443'             # ai đang giữ 80/443

  "failed to bind host port 0.0.0.0:80: address already in use"
    -> là bản compose cũ (map 80:80). Bản hiện tại chỉ bind
       127.0.0.1:${APP_HOST_PORT:-8080}. Xử lý:
         cd ~/metazvn-web && git pull
         cd vps && ./update.sh
       Nếu vẫn muốn dùng cổng khác: sửa APP_HOST_PORT trong ~/metazvn-web/.env
       rồi ./update.sh --no-pull, và sửa proxy_pass trong site nginx cho khớp.
  echo | openssl s_client -connect 127.0.0.1:443 -servername www.metazvn.net </dev/null \
    | openssl x509 -noout -subject -issuer -dates
  526 = cert origin sai/hết hạn, hoặc origin chỉ HTTP mà Cloudflare để Full (strict).
================================================================================
