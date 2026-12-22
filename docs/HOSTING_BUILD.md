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


## Persistent incremental cache (hosting.org.vn only)

Set the following **dotenv** entries in the existing repository secret `ENV_FILE`.
Keep the rest of the secret unchanged; do not paste it into workflow logs.

```dotenv
cacheAll=false
cachePage=true
cacheProduct=true
cacheTablePress=true
cacheRedirect=true
cacheMenu=true
cacheProductCategory=true
```

The workflow exports only these seven validated booleans; explicit false is honored.
Missing individual flags default to true and cacheAll defaults to false. Legacy
`cacheKey: 'true'` YAML lines are recognized for migration, but dotenv is recommended.
Conflicting or invalid values and cacheAll=true fail validation; the latter bypasses
WordPress change checks and is unsafe for publishing fresh content.

The first build after migration fetches the full WordPress dataset. Subsequent
builds restore the exact authenticated snapshot using GitHub Actions Cache,
like Aqua Thanh Xuân, then fetch WordPress deltas using the existing Astro
loaders. Changes to source revision, normalized ENV_FILE, or key rotate invalidate
the snapshot. The cache contains approved raw/processed JSON, version markers
and generated images, never .env, credentials, dist, node_modules or data.json.

Because this repository is public, **only an encrypted, authenticated bundle is
stored in GitHub Cache**. The existing private credential derives independent
encryption, ciphertext-authentication, and pointer-authentication keys; no
plaintext cache or key is exported. The existing private FTPS directory
`/domains/webnew.hosting.org.vn/.hosting-incremental-cache-v1/` keeps a small,
signed `github-cache-v3.pointer` containing the exact GitHub cache key and
fingerprint, not the WordPress dataset. FTPS reads have a 45-second total
deadline; pointer writes have a separate 60-second deadline.

No prefix/older-key fallback is allowed: an old snapshot could miss changes
already acknowledged by WordPress. A missing/incompatible/corrupt pointer,
missing/evicted cache or failed authentication triggers a fresh build. A stale
WordPress API fallback still blocks save and deploy. Before deployment, an
unchanged verified snapshot is reused; a changed snapshot is encrypted, saved
to GitHub, restored by its exact key and independently authenticated/read back.
Only then is the small signed pointer promoted by verified FTPS. A failure to
save/read back/publish blocks deploy, preserving pending WordPress change logs.
Build-only runs may save cache, never deploy. Old FTPS bundles are retained, but their active pointer names are retired by reversible rename before the new pointer is published; they are not read by this workflow. A rollback to the legacy workflow must run with
`refresh_cache=true` before publishing; never deploy from its stale bundle.

Use manual workflow dispatch with `deploy=false` and `refresh_cache=true` for
a cold build without publishing. Normal WordPress builds use the exact verified
incremental cache. Check `HOSTING_CACHE_POINTER`, `HOSTING_CACHE_RESTORE`,
`HOSTING_CACHE_IMAGES`, `HOSTING_CACHE_READBACK` and `HOSTING_CACHE_SAVE`.
The first migrated build is necessarily cold; benchmark the next warm build.
If the WordPress menu log route returns HTTP 404, discard only the cached menu
and require a successful full menu fetch; all other incremental snapshots remain.

## Build timing and offline delta preview

- Builds report separate elapsed seconds for dependencies, Astro, ZIP packaging and archive FTPS. Node 24 uses a private compile directory for the Astro step only; it is cleaned afterward. The GitHub-hosted runner does not retain this cache across jobs. The existing pnpm store cache and protected WordPress snapshot are unchanged.
- For a manual benchmark, set `deploy=false` and `skip_package=true` to run Astro and validate its entrypoints without creating a ZIP. This mode **still saves the normal private WordPress snapshot**; it is not a no-remote-write job. Standard builds and WordPress requests still package and validate the full signed release. Packaging cannot be skipped for deploy.
- Compare two previously built **local full Hosting ZIPs** with `python3 scripts/hosting/delta_preview.py old.zip new.zip candidate.zip`. The script reports whole-archive sizes and count of reusable assets. It keeps SSR, the homepage and root SEO controls, and omits only eligible client files with identical size and SHA-256. It makes no requests and never sends an archive. Use only test inputs outside public directories.
- Real Hosting releases prefer delta only when the signed PHP capability and manifest are verified and the validated candidate is at least 1 MiB smaller. Build-only previews report sizes and leave the full ZIP untouched. Missing/invalid inventory or no useful savings automatically keeps the original verified full ZIP. Use manual `force_full_zip=true` or repository Actions variable `HOSTING_FORCE_FULL_ZIP=true` to force the full format. After upload starts, a transfer/activation error fails that run; it does not silently retry a possibly ambiguous activation. Signed receipt, existing receiver integrity checks, and homepage verification stay mandatory.

Cache save logs distinguish unchanged reuse and encrypted GitHub snapshot storage. Only the signed pointer travels via FTPS; website release ZIPs retain existing signed delta/activation behavior. No WordPress or frontend publication is triggered by cache changes themselves; standard code updates run the existing Hosting build-only integration check.


### Parallel build preparation

The read-only signed WordPress preflight and private cache pointer lookup now overlap locked dependency installation. The FTPS target probe starts only after the cache-pointer FTPS session has ended, and overlaps encrypted cache download and authentication. Both mandatory preflights must finish successfully before Astro starts; the pointer still has its original bounded miss fallback. An explicit refresh never fetches a cached pointer. Main push integration builds exercise the read-only preflight but do not deploy. Public release ordering, cache verification before deployment, signed archive verification, runtime environment protection, activation and smoke remain unchanged.

### Delta inventory prefetch and exact release smoke

The signed live inventory is read during Astro compilation, authenticated again locally with a domain-separated MAC, and bound to the exact source, destination, workflow run/attempt and a five-minute freshness window. The candidate still goes through full archive validation, and the signed receiver independently verifies the reused files during activation. Missing or invalid prefetch data falls back to the existing live lookup; a failed optional inventory lookup retains the full ZIP. No direct publication happens in the prefetch step. The homepage now carries both the existing source marker and an exact run/attempt marker; smoke must return both, including when the source SHA has not changed. The first four readiness retries use a two-second delay followed by the prior five-second interval and overall deadline.
