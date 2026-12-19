# ESC SSL — Thay câu mô tả Wildcard (03/12/2026)

**Yêu cầu:** thay đúng chuỗi `tên miền phụ cùng một cấp (*.example.com, không gồm a.b.example.com; tên miền gốc khi có SAN)` bằng `tất cả tên miền phụ cùng cấp và tên miền gốc khi có SAN`.

**Nguồn:** WordPress Product, không sửa component Astro hoặc bản ghi ESC Table.

## Phạm vi thực tế

- GlobalSign: `778` globalsign-alpha-wildcard-ssl, `947` globalsign-wildcard-dv-ssl, `769` globalsign-ov-wildcard-ssl.
- Sectigo: `944` sectigo-positivessl-wildcard-dv, `954` sectigo-essential-wildcard-dv, `952` sectigo-premiumssl-wildcard-ov.
- Mỗi sản phẩm sửa chính xác `content.raw` và `excerpt.raw`: **6 bản ghi, 12 vị trí**.
- Không thay đổi Product IDs, mô tả ngoài chuỗi, giá, Member ID, SKU, SAN thương mại, warranty, media, ACF, ESC Table hoặc thứ tự.
- Không sửa các phần mô tả Wildcard khác khi không khớp câu người dùng nêu.

## Bằng chứng

1. [Quét 33 sản phẩm và 4 trang SSL (chỉ đọc)](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47033441790): xác nhận 6 bản ghi, 12 vị trí.
2. [WordPress apply/readback](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47033582427): `WILDCARD_CMS_PASS changed=6 fieldsChanged=12 protectedFields=PASS`; có artifact backup để rollback; 0 dữ liệu tạm.
3. [Production build WordPress/VPS](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47033792333): `WORDPRESS_DIRECT_QA_PASS duration_seconds=40.9`.
4. [Public QA + regression](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47033982564): 6/6 Product REST source, 2 bảng giá và 6 trang chi tiết trên 1366/390 px đều PASS; `SSL_PHASE4_CONTRACT_PASS` với 10 bảng/60 tham chiếu/33 sản phẩm/120 card-check/38 detail-check, 0 lỗi kỹ thuật. Vẫn còn 5 cảnh báo mapping Member/ACF tld từ Giai đoạn 3, không thuộc thay đổi này.

**Trạng thái:** DONE — nội dung production được xác nhận bằng QA độc lập.
