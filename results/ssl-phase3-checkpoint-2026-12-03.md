# ESC SSL — Checkpoint Giai đoạn 3 (03/12/2026)

**Trạng thái:** PARTIAL — đã đối chiếu mã Member và xử lý nút đăng ký bị lỗi; phần SKU nhà phân phối, các điều kiện thương mại và quyết định ngừng bán sản phẩm cũ còn chờ nguồn có thẩm quyền.

**Môi trường:** `ngocnhanvo/escvn-astro@master` → https://esc.vn; `ngocnhanvo/escvn-php@master` → https://admin.esc.vn; Actions `ngocnhanvo/escvn-actions@main`.

## Chứng cứ kiểm toán (không ghi dữ liệu)

- [Rà soát 33 SSL, WooCommerce, Member và CTA](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47023221677) — PASS.
- [Đối chiếu chính xác các cặp giá cũ/mới với Member](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47024225144) — PASS.
- [Kiểm tra mã nguồn Astro và unit tests](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47023995661) — PASS.
- [Build production bằng WordPress Build Website chính thức](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47024149003) — `WORDPRESS_DIRECT_QA_PASS`.
- [QA công khai hai kích thước màn hình và ảnh đối chiếu](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47024426568) — PASS.

## 1. Mapping WooCommerce / Member / SKU

- Kiểm tra **33** sản phẩm SSL trong phạm vi báo cáo 01/12/2026.
- Trường **WooCommerce SKU đều trống: 33/33**. Việc này không chứng minh không tồn tại SKU bên nhà phân phối; đơn giản là **không có dữ liệu SKU nhà phân phối đã được ánh xạ trong WooCommerce**.
- **32/33** sản phẩm có Member Product ID tồn tại trong bản export danh mục Member (`scripts/data/member-products.json`).
  - **28** bản ghi có `ACF tld` trùng chính xác tên mã Member.
  - **4** bản ghi có Member ID tồn tại nhưng `ACF tld` rỗng, **chưa xác minh độc lập bằng ACF tld**: `globalsign-wildcard-dv-ssl` → `102400`, `sectigo-essential-wildcard-dv` → `100900`, `sectigo-premiumssl-wildcard-ov` → `101600`, `sectigo-ssl-dv` → `100800`. Những ID này cũng được kiểm tra trong nguồn danh mục Member công khai khi có gói tương ứng.
  - **1** bản ghi thiếu Member Product ID và `ACF tld`: `sectigo-positivessl-multi-domain-ev` (WooCommerce Product ID `949`). Không tự gán ID của dòng EV Multi-Domain khác do khác tên/gói.
- **Member Product ID ≠ WooCommerce Product ID ≠ CA/reseller SKU**. Không tạo hoặc gán CA SKU dựa trên tên gần đúng.
- [Sửa Astro commit `1647961`](https://github.com/ngocnhanvo/escvn-astro/commit/1647961eb800e8c7dba916678dcfbba065765779):
  - Card `Sectigo_00` của sản phẩm chưa ánh xạ Member chuyển thành **Xem chi tiết / Tư vấn**, không gắn `data-esc-buy-now`.
  - Product Detail thay nút Thêm giỏ bị lỗi thành **Liên hệ tư vấn** tới `/lien-he` khi Member checkout đang bật nhưng thiếu cấu hình; giữ nguyên giao diện đăng ký của sản phẩm có mapping hợp lệ.
  - QA production desktop 1366 px + mobile 390 px PASS; không tạo đơn và không can thiệp giỏ hàng trong QA.

## 2. Cặp Sectigo cũ và mới có cùng Member ID

Tất cả dưới đây đều là **giá đăng ký/năm**, đọc từ sản phẩm WordPress xuất bản và giao diện Member công khai ngày 03/12/2026. Không tự sửa giá, ngừng bán hoặc redirect vì chưa có quyết định thương mại và SKU nhà phân phối tương ứng.

| Cặp / tình trạng | Member ID | Giá trang cũ | Giá trang mới | Giá Member | Kết luận |
|---|---:|---:|---:|---:|---|
| `sectigo-premiumssl-wildcard` → `sectigo-premiumssl-wildcard-ov` | 101600 | 5.400.000đ | 3.800.000đ | 3.800.000đ | **Lệch 1.600.000đ**; có rủi ro nhầm gói |
| `sectigo-ssl-wildcard` → `sectigo-essential-wildcard-dv` | 100900 | 4.950.000đ | 2.230.000đ | 2.230.000đ | **Lệch 2.720.000đ**; có rủi ro nhầm gói |
| `sectigo-ssl` → `sectigo-ssl-dv` | 100800 | 1.380.000đ | 1.380.000đ | 1.380.000đ | Giá khớp, vẫn là hai URL sản phẩm |
| `sectigo-ssl-ucc` | 101500 | 4.725.000đ | Chưa đối chiếu | Chưa xác thực trên form Member | Có mã trong export, cần xác nhận SKU và trạng thái bán |

**Trạng thái thực tế:** Cả 4 trang Sectigo cũ đang ở trạng thái publish/truy cập 200 trên ESC. Các bản ghi cũ được điều hướng qua Prev/Next; chưa có bằng chứng chắc chắn về SKU ngừng bán nên **không xóa, ẩn, gỡ liên kết hoặc tự áp dụng redirect**.

## 3. Bảo hành: phân biệt loại hạn mức

Tham chiếu chính: [Sectigo Relying Party Agreement v2.4, Appendix A](https://www.sectigo.com/uploads/legal/Sectigo-Relying-Party-Agreement-v2.4.pdf).

- SectigoSSL EV / SectigoSSL EV Multi-Domain: **Maximum Certificate Coverage** = **10.000 USD/giao dịch đủ điều kiện**; **Total Payment Limit** = **1.750.000 USD/cộng dồn**.
- PositiveSSL EV / PositiveSSL EV Multi-Domain: **10.000 USD/giao dịch đủ điều kiện**; **1.000.000 USD/cộng dồn**.
- Đây là quyền lợi có **điều kiện pháp lý** của bên dựa vào chứng thư (relying party), không phải bảo hiểm đền bù mặc định cho người mua SSL. Không thay `10.000 USD` bằng `1.750.000 USD` theo kiểu một con số duy nhất.
- Trang GeoTrust quảng bá [OV 1.250.000 USD](https://www.geotrust.com/tls-ssl/geotrust-ov-ssl) và [EV 1.500.000 USD](https://www.geotrust.com/tls-ssl/tls-ssl-certificates), trong khi nội dung ESC cho một số sản phẩm cũ là `250.000 USD`/`500.000 USD`. Cần phân biệt mã SKU, phiên bản điều khoản và loại quyền lợi trước khi sửa công bố.
- **Không sửa số tiền bảo hành trên CMS trong Giai đoạn 3** do chưa có mapping CA/reseller SKU được xác nhận.

## 4. SAN, www/non-www, phí bổ sung

- Các gói Multi-Domain trong audit cần phân biệt số SAN **đi kèm** và **SAN mua thêm**. Riêng `sectigo-multi-domain-ssl-ov` đã có lưu ý liên hệ ESC để xác nhận chi phí và khả năng bổ sung SAN.
- Trang PositiveSSL chính thức nêu gói Multi-Domain có **3 tên miền đi kèm**, nhưng số lượng tối đa mua thêm giữa các biến thể/tài liệu công khai có thể khác nhau; không lấy tối đa của sản phẩm khác áp cho SKU ESC.
- Chưa có **bảng báo giá SAN bổ sung** từ tài khoản phân phối của ESC, chưa có bằng chứng chắc chắn về `www`/non-`www` được tính miễn phí trong mọi Multi-Domain, điều kiện renew hoặc mức giới hạn tổng SAN của từng SKU.
- **Không đổi giá/giới hạn SAN/SKU/cặp www** khi chưa có tài liệu thương mại hiện hành.

## 5. Đầu vào cần chốt để hoàn thành Phase 3

1. Bảng **CA/reseller SKU ↔ Member Product ID ↔ WooCommerce Product ID**, xác nhận SKU và loại DV/OV/EV cho 33 sản phẩm, đặc biệt trường hợp `949`.
2. Bảng giá nhà phân phối hiện hành: **giá cơ bản, SAN bổ sung, số SAN bao gồm, giới hạn tối đa, cách tính `www` và apex, chu kỳ dịch vụ và cấp lại chứng thư**.
3. Bảng điều khoản **bảo hành** theo SKU (mức per-transaction, cumulative, đối tượng được bảo vệ, thời điểm hiệu lực).
4. Xác nhận sản phẩm Sectigo cũ nào **đang bán / đổi tên / bị thay thế / ngừng bán**. Đặc biệt hai cặp Member ID trùng mà giá WordPress cũ lệch giá Member.
5. Sau khi xác nhận, sửa đúng WooCommerce/Member ở nguồn sở hữu; cập nhật thông tin cần thiết, giữ backup và readback; build theo WordPress/VPS pipeline chính thức và chạy QA đầy đủ. Nếu ngừng bán, mới thực hiện hide/redirect/related-products theo quyết định cụ thể.

**Giới hạn hiện tại:** Không có tài liệu giá/SKU của nhà phân phối trong file kiểm toán hoặc các repo đã kiểm tra. Công việc xác minh cấu trúc, giá công khai và sửa trải nghiệm thiếu Member ID đã làm; phần xác nhận thương mại **chưa thể kết luận DONE** khi thiếu dữ liệu có thẩm quyền.

**An toàn:** CMS writes = 0 cho Giai đoạn 3; source Astro thay đổi đúng 2 component; 0 đơn hàng test, 0 cart mutation, 0 thay đổi giá, SKU, bảo hành hoặc trạng thái sản phẩm.
