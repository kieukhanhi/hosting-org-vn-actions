# ESC SSL — Giai đoạn 4: Chuẩn hóa nguồn dữ liệu và kiểm thử

**Ngày:** 03/12/2026 (giờ Việt Nam). **Trạng thái Giai đoạn 4: DONE** — kiểm thử nguồn và production PASS. **Tồn đọng thương mại Giai đoạn 3:** vẫn cần xác minh trước khi ghi SKU/giá SAN/bảo hành hoặc xử lý sản phẩm cũ.

## Nguồn thực tế và phạm vi

- WordPress/WooCommerce Product quản lý Product ID, tên, giá `price`, giá đăng ký, nội dung, mô tả ngắn, media và ACF `member_product_id`.
- ESC Table `meta.api="Product"` chỉ quản lý thứ tự/danh sách tham chiếu, `sub`, `hot`, ảnh trình bày tùy bảng. **Tất cả 10 bảng SSL dùng cùng mapping**: `key → Product ID`, `api-title=itemName.vi`, `api-price1=itemPrice.vi`, `api-features=itemDescriptionShort.vi`.
- Astro `mapProducts` chiếu dữ liệu này xuống các card; Product Detail/Related dùng cùng nguồn Product; Member cart nhận Member Product ID, **không phải WooCommerce ID hoặc CA SKU**.
- Quy tắc nguồn chính thức: [docs/ssl-data-contract.md](https://github.com/ngocnhanvo/escvn-astro/blob/master/docs/ssl-data-contract.md).

## Các thay đổi đã triển khai

**Repo `ngocnhanvo/escvn-astro@master`** — source HEAD `eb04254efb4fda4293290f9a66a0ab111147142b`.

- 10 component Product table: `Geotrust_00`, `Sectigo_00`, `Digicert_00`, `Globalsign_00`, `Dvssl_00/01`, `Ovssl_00/01`, `Evssl_00/01`.
- Một helper chung `src/lib/ssl/sslCardAction.ts` quyết định đăng ký Member hay xem chi tiết/tư vấn khi thiếu mapping. Card cung cấp `data-esc-ssl-product-id` để QA kiểm tra tham chiếu.
- Hai bộ test mới: `sslCardAction.test.ts`, `sslApiProjection.test.ts`.
- **Không thay đổi** WooCommerce/CMS, SKU, giá, quyền lợi, nội dung, ảnh, shortcode, ESC Table row hoặc thứ tự, architecture/build/cache/pipeline.

**Repo `ngocnhanvo/escvn-actions@main`**:
- Workflow kiểm tra source: `.github/workflows/ssl-phase4-source-verify.yml`.
- Workflow QA độc lập (manual, push của chính QA, lịch thứ Hai 08:00 ICT): `.github/workflows/ssl-phase4-contract.yml`.
- Chương trình QA: `scripts/ssl-phase4-contract-qa.mjs`. REST WordPress là oracle độc lập với render Astro, không dùng cùng dữ liệu chiếu làm expected. Artifact JSON + screenshot công khai, không dùng tài khoản khách, không tạo đơn.

## Evidence và nghiệm thu

| Lớp | Kết quả | Bằng chứng |
|---|---|---|
| Kiểm kê ESC Table nguồn | **PASS** — 10 bảng/60 rows/33 Product ID | [Preflight](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47025951436) |
| Unit/source kiểm tra 10 card | **PASS** — 47 tệp test / 261 test, 0 SSL-specific error | [Source QA](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47026440789) |
| Build WordPress/VPS hiện hành | **PASS** — `WORDPRESS_DIRECT_QA_PASS duration_seconds=44.7` | [Build run](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47026625273) |
| Đối chiếu production REST/HTML | **PASS** — 0 faults; 10 bảng/60 rows/33 Product; 120 lượt card; 38 lượt detail; desktop 1366/mobile 390; 0 tràn ngang | [Public QA](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47026810956) |
| Hành động có tác dụng phụ | **0** CMS writes; **0** Member cart mutations; **0** test orders | [Public QA](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47026810956) |

## Cảnh báo đã ghi nhận, không tự điền

- 4 Product thiếu `ACF tld` mặc dù có Member ID: WP IDs **953**, **954**, **952**, **947**.
- 1 Product thiếu Member ID: WP **949** (`sectigo-positivessl-multi-domain-ev`); card đã chuyển sang xem chi tiết/tư vấn an toàn từ Giai đoạn 3.
- WooCommerce **33/33** chưa có CA/reseller SKU được ánh xạ; chưa có dữ liệu đủ xác thực phí SAN, quyền lợi bảo hành theo SKU. Đây không phải lỗi hợp đồng dữ liệu kỹ thuật, không sửa tự động.
- Các trang Sectigo legacy (ngoài 33 sản phẩm chính) còn giá khác với Member khi chia sẻ cùng Member ID (Phase 3), chưa thay giá/ẩn/xóa/redirect.

**Checkpoint tiếp theo:** Chỉ khi có tài liệu nhà phân phối được duyệt mới xác minh/gán SKU, các điều kiện SAN và bảo hành, xử lý trạng thái sản phẩm Sectigo cũ. Bất kỳ thay đổi dữ liệu thương mại nào phải có before/readback/rollback và chạy lại workflow QA sau build.

**Lưu ý:** Kết quả này chứng minh parity nguồn ↔ frontend, **không chứng minh tính đúng thương mại của các số liệu mà chưa có tài liệu SKU nhà phân phối**.
