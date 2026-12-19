# ESC SSL — Hỗ trợ lựa chọn đã triển khai (03/12/2026)

**Trạng thái: DONE.** Page VI `chungchiso-ssl` WordPress ID 47118 trên https://esc.vn/chungchiso-ssl.

## Phạm vi

- New section `tongquanssl_01`: 31 nhãn do ESC Table quản lý, shortcode Insert Code native; `tongquanssl_00` FAQ giữ nguyên.
- New Astro UI: `src/astro/tablepress/Tongquanssl_01.astro`, theo phong cách thẻ `ovssl_00` **không dùng trực tiếp** thành phần `ovssl_00` và không thay đổi 10 bảng giá SSL hiện hữu.
- Lọc theo 3 nhóm câu hỏi: cá nhân/doanh nghiệp, một/nhiều domain và subdomain none/one/many, mức bảo mật quy ước ESC **DV Cơ bản, OV/EV Nâng cao** (không đồng nghĩa thuật toán mã hóa TLS mạnh hơn). Hệ thống không đề xuất sai Multi-Domain Wildcard hoặc OV/EV cho cá nhân.
- 33 gói SSL đọc từ WordPress Product; tên, giá, ảnh, mô tả thuộc nguồn Product. Đăng ký theo `sslCardAction` và Member ID.
- Bộ lọc `src/lib/ssl/sslSelector.ts`, client module `src/lib/ssl/sslSelectorBrowser.ts` dùng chung public và ESC Visual Builder; Editability Map trong `docs/ssl-selector-contract.md`.
- Astro HEAD (production) `08ae03ca204b260ff0903c1b0a53e0ecd882e9f2` trên `ngocnhanvo/escvn-astro@master`. WordPress/PHP source không đổi.

## Bằng chứng

1. [Inventory 33 nguồn Product và Page](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47053023783): PASS; 33 published Product, Page ID 47118.
2. [Lưu mới TablePress và insert shortcode native](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47054520510): `SSL_SELECTOR_CMS_PASS`, labels=31, protectedFields=PASS, cleanup=0.
3. [Unit test và Astro typecheck source cuối](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47057051036): 48/48 files, 266/266 tests PASS; `SSL_SELECTOR_TYPECHECK_PASS`.
4. [Build production WordPress/VPS sau source cuối](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47057253027): `WORDPRESS_DIRECT_QA_PASS`.
5. [Kiểm thử public source cuối](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47057538046): `SSL_SELECTOR_PUBLIC_QA_PASS`, 9 scenarios x 2 widths = 18, 33 Product, 0 faults, 0 cart mutations, 0 orders. Screenshot desktop/mobile artifact.
6. [Builder preview tương tác và chọn đúng cell](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47057519746): `SSL_SELECTOR_BUILDER_QA_PASS` read, 31 nhãn, 33 sản phẩm, row `0:label`.
7. [Builder Save/REST readback/restore](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47057805551): `SSL_SELECTOR_BUILDER_QA_PASS` save, đúng 1 label ghi thử và khôi phục, cmsWrites=2, cleanupRemaining=0.
8. [Hồi quy 10 bảng SSL](https://github.com/ngocnhanvo/escvn-actions/actions/runs/47055058181): `SSL_PHASE4_CONTRACT_PASS`, 10 bảng, 60 tham chiếu, 33 Product, 120 cards, 38 details, 0 faults.

## Giới hạn dữ liệu thương mại

5 cảnh báo REVIEW từ checkpoint SSL Phase 3/4 vẫn còn: SKU CA, SAN, điều khoản bảo hành, mapping Member cho ID 949 và legacy Sectigo. Không sửa giá, trạng thái bán, SKU, đơn hàng; sản phẩm không có cấu hình Member ID đi tới chi tiết/tư vấn. Bộ lọc không cam kết multi-wildcard chưa được xác minh.

## Hoàn tác

- Bỏ shortcode section `tongquanssl_01` khỏi đúng Page 47118 thông qua editor native (bảo toàn FAQ), build lại qua pipeline WordPress/VPS.
- Astro rollback theo `master` SHA được xác minh. ESC Table mới là nội dung nhãn, không chứa giá hay Product ID; không xóa các Table khác.
