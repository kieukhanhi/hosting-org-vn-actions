# Hosting.org.vn — quy trình build độc lập

Ba repository duy nhất: `kieukhanhi/hosting-org-vn-actions`, `kieukhanhi/hosting-org-vn-astro` và `kieukhanhi/hosting-org-vn-php`, nhánh main.

Đích duy nhất: https://webnew.hosting.org.vn/ — /domains/webnew.hosting.org.vn/public_html/. WordPress là nguồn CMS tại https://admin.hosting.org.vn/wp-admin (workflow cố định origin https://admin.hosting.org.vn), không cần build PHP ở mỗi lượt Astro.

## Cấu hình một lần

Trong Settings → Secrets and variables → Actions của **hosting-org-vn-actions**:

| Loại | Tên | Giá trị |
|---|---|---|
| Secret | SOURCE_REPO_PAT | PAT chỉ đọc Contents của 2 repo private hosting Astro và PHP |
| Secret | ENV_FILE | .env của website mới; WC_URL=https://admin.hosting.org.vn, WC_URL_CLIENT là URL HTTPS hợp lệ; workflow sẽ chuẩn hóa trường công khai này thành https://webnew.hosting.org.vn trên bản sao môi trường dùng cho build/deploy; giữ đủ các cấu hình dữ liệu/SSR cần thiết |
| Secret | FTP_SERVER | hostname FTPS DirectAdmin |
| Secret | FTP_USERNAME | tài khoản FTPS chỉ có quyền trên website mới và WordPress tương ứng |
| Secret | FTP_PASSWORD | mật khẩu FTPS |
| Secret | ESC_FTPS_CA_PEM | chỉ cần nếu server dùng CA không có trong trust store mặc định |
| Secret | WP_BUILD_DISPATCH_TOKEN | PAT riêng của WordPress, scoped đúng hosting-org-vn-actions, Contents: write và Actions: read |

Giá trị `WC_URL` phải khớp chính xác WordPress quản trị. Chỉ `WC_URL_CLIENT` được ghi đè trên bản sao môi trường; không đổi Secret lưu trên GitHub, không thay đổi mật khẩu/API key hoặc các trường khác. Không gửi token hoặc .env qua chat, không commit lên Git. Sau khi xoay SOURCE_REPO_PAT chạy lại bước cài bridge để cập nhật HMAC.

## Trình tự

1. Chạy workflow **Hosting.org.vn - Build Website** bằng Run workflow, deploy=false. Khi sửa workflow này trên main, GitHub cũng tự chạy build-only; không deploy. Build và kiểm tra ZIP; không đưa ZIP hoặc .env thành artifact công khai.
2. Chạy **Hosting.org.vn - Install WordPress build bridge**, confirm=INSTALL_WEBNEW. Chỉ triển khai các file đã liệt kê và hai khóa riêng bên ngoài public_html bằng FTPS xác minh TLS, kiểm tra HMAC readback, tự rollback khi lỗi. Không sửa wp-config.php hay database.
3. Mở WordPress mới, vào Build Website. Nút gửi repository_dispatch/wp_trigger_build, workflow build-hosting.yml chạy trên main. WordPress theo dõi đúng request_id theo run-name.
4. Build tải dữ liệu mới, kiểm tra entry SSR, tạo ZIP, cập nhật .env đã được kiểm tra truy cập công khai, upload FTPS, activate PHP kiểm tra checksum, xác nhận homepage trả marker SHA mới. Chỉ khi workflow có conclusion success WordPress mới ack chính xác snapshot thay đổi.
5. Nếu build PASS nhưng public smoke không PASS, kiểm tra Node.js app/restart và cache tại DirectAdmin. Cấu hình khởi động hiện hữu của hosting cần chỉ tới server/entry.mjs. Workflow không tự thay đổi cấu hình hosting hoặc khởi động lại service chưa được xác minh.

Các workflow ESC trước kia được lưu nguyên vẹn dưới legacy-esc-workflows, không còn được GitHub chạy. Không dùng repo Build Hub ESC cũ. Mini Build/Direct Worker ESC chưa được kích hoạt trên website mới.
