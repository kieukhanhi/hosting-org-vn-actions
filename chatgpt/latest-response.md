# Phản hồi ChatGPT mới nhất — ESC.vn
Cập nhật: 18/12/2026 (Asia/Ho_Chi_Minh)
Project: esc.vn
Task status: PARTIAL — Full production PASS, Post skip PASS, Product v5 offline PASS; Mini LIVE chưa nghiệm thu

## Mini Build ESC.vn — checkpoint thực thi 18/12/2026

Đã kiểm tra các repository và run thực tế, phát hành Full Build mới theo đúng Build Hub production hiện hữu.

- Astro `ngocnhanvo/escvn-astro@master`: `01f065bda4c2fd46060b43f2509b77e87d623a57` (bổ sung `ENextcloud_00.astro` dùng renderer eCloud Hosting).
- Astro source QA [#50173012171](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50173012171) SUCCESS.
- Full production request [#50173200536](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173200536) SUCCESS; **actual signed Full Build** [#50173222347](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173222347) SUCCESS (SHA, FTPS, unzip, activation, production marker QA, receipt).
- Deployed Full inventory [#50172745632](https://github.com/webnvnesc/vps-buildweb/actions/runs/50172745632) attempt 2 SUCCESS: 151/151 WordPress SSG pages marked, 0 missing fragment; both Vietnamese/English eNextcloud pages now have valid Product block with 3 Product references.
- Strict Post source proof for this exact Astro SHA: `5e4f8c6` + negative tests `9a071ca`; [Dependency QA #50173713878](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173713878) and [VPS footprint #50173683879](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173683879) SUCCESS: `post_source_attested=true`, `safe_post_skip=true`; **`safe_product_mini=false`**.
- Product v5 test on eNextcloud real Full found original HTML byte-parity mismatch at static Astro client script (3 pricing cards remained present). Correctly rejected as Full fallback in [#50173844353](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173844353). New strict `restore_full_static_script` only reuses immutable Full script when all baseline HTML outside it matches exactly; no generic diff bypass. Fixed script-boundary regex in `c2f92ca`, negative unit tests in `4ad0e54`; [Dependency QA #50174904903](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174904903) SUCCESS.
- **Product eNextcloud v5 read-only QA PASS**: [#50174834760](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174834760) **SUCCESS** on deployed Full SHA `01f065bd...`: both Vietnamese/English `eNextcloud_00` pages 3 products, original Full fragment HTML byte-identical with static-script preservation, updated HTML and Page JSON parity PASS; one signed private 5-file batch `cms-products.json` + both HTML + both Page JSON PASS. Kaspersky source overlay and JSON-only update also PASS in the same workflow. **No WordPress write, no actual Product Mini LIVE deployment**.
- Full checkpoint with exact evidence: [ESC_MINI_DEPENDENCY_CONTRACT_2026-12-17.md](https://github.com/ngocnhanvo/escvn-actions/blob/main/docs/checkpoints/ESC_MINI_DEPENDENCY_CONTRACT_2026-12-17.md), commit `906b7bd`.

**Unresolved before Mini LIVE:** complete Product route/unknown HTML/custom API/multi-Table/image closure; prove Product v5 original HTML and Page JSON parity; real legitimate WordPress Post/Product event, signed atomic Mini LIVE, production SHA and rollback. Do not fabricate a CMS change for a test. Mini feature gates stay OFF. Full Build remains safe fallback.

Chế độ code: auto-build
Cổng ghi source: bypass
Trạng thái: PARTIAL — chưa hoàn tất
