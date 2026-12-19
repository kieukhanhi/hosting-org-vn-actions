# ESC Microsoft Licenses — Giai đoạn 3 hoàn tất (2026-12-09)

## Kết quả WordPress CMS — PASS

- **Nguồn VI:** Page `47204`, `ban-quyen-microsoft`, hash nội dung gốc `c945b8938077e87d9e58e9ca1c0398da2b4be782303c4dc40bb95d96e7148f70`, không bị thay đổi.
- **Đích EN:** Page `47206`, `microsoft-licenses`, hash mới sau lưu/readback `e00bf52c38c0957db13f9ee383fd1329ab747ef356df6e8c47f9258754f948a9`.
- **FAQ EN:** Bảng `banquyenmicrosoft_00_en` chứa đúng 5 câu đã duyệt; Page EN tham chiếu bằng native WordPress **Insert Code**.
- **Bảo toàn hình ảnh:** 6/6 URL ảnh content giống trang VI; ảnh preview FAQ `/wp-content/uploads/2026/08/faq-ms.png` kế thừa bảng VI.
- **CTA EN:** 11 liên kết `/contact`, không còn `/lien-he` trong HTML chuẩn bị và lưu.
- **ACF/slug/title:** Giữ nguyên metadata và WordPress Page identity. Không sửa Page VI hoặc FAQ VI.
- **Dọn bản ghi tạm:** Import đầu tiên tạo `banquyenmicrosoft_136`, đã kiểm tra chính xác 5 câu và chuyển đổi **tại chỗ** sang `banquyenmicrosoft_00_en`; không tạo thêm record, không còn tạm (`cleanup_remaining=0`).
- Bước đọc lại độc lập **STAGE3_CMS_VERIFY_PASS**.

## Bằng chứng GitHub Actions

1. Preflight retry: [Run 48259311382, attempt 2](https://github.com/ngocnhanvo/escvn-actions/actions/runs/48259311382/attempts/2) — **PASS**, WordPress authentication và source hash.
2. Lần áp dụng đầu: [Run 48263574471, attempt 1](https://github.com/ngocnhanvo/escvn-actions/actions/runs/48263574471/attempts/1) — import trả về ID tự động ngoài kỳ vọng, Page update bị dừng.
3. Kiểm kê read-only: [Run 48264191754, attempt 2](https://github.com/ngocnhanvo/escvn-actions/actions/runs/48264191754/attempts/2) — tìm thấy duy nhất bảng `banquyenmicrosoft_136` đúng bản dịch, EN Page vẫn chưa cập nhật.
4. Khôi phục bảng: [Run 48264846318](https://github.com/ngocnhanvo/escvn-actions/actions/runs/48264846318) — **PASS**, rename `136 -> 00_en`, preview ảnh đúng, cleanup 0.
5. Cập nhật Page EN: [Run 48263574471, attempt 2](https://github.com/ngocnhanvo/escvn-actions/actions/runs/48263574471/attempts/2) — **PASS**:
   `STAGE3_NATIVE_INSERT_CODE_PASS`, `STAGE3_PAGE_CMS_PASS changed=1 images=6 ctas=11`, `STAGE3_CMS_VERIFY_PASS`.

## Phạm vi chưa thực hiện

- **Giai đoạn 4:** Chưa chủ động kích hoạt production build/deploy và chưa chạy QA public sau build trên `https://esc.vn/microsoft-licenses`. Do site Astro build tĩnh, cập nhật WordPress **không chứng minh** website public đã hiển thị bản mới.
- Cần review độc lập: FAQ VI có thể ghi sai thời điểm hết hỗ trợ Office 2021; bản dịch EN theo đúng nguồn hiện tại, không sửa nội dung VI ngoài scope. Rà soát VAT 0% nếu sửa nghiệp vụ về sau.

## Điều kiện tiếp theo

Chỉ khi người dùng yêu cầu Giai đoạn 4 thì kích hoạt **production pipeline hiện hữu** rồi chạy browser QA parity VI/EN, hình ảnh, giá, CTA, mobile/desktop; không tạo pipeline deploy thứ hai.

Chế độ code: auto-build
Cổng ghi source: bypass
Trạng thái: DONE — hoàn tất
