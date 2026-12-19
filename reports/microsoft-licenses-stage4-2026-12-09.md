# ESC Microsoft Licenses EN — Stage 4 production release (2026-12-09)

## Status: DONE / QA_PASS

- Source VI: https://esc.vn/ban-quyen-microsoft (WordPress Page ID 47204, unchanged).
- Target EN: https://esc.vn/microsoft-licenses (WordPress Page ID 47206).
- CMS EN body SHA256 verified in Stage 3: `e00bf52c38c0957db13f9ee383fd1329ab747ef356df6e8c47f9258754f948a9`.
- Original image sources: six URLs identical between VI and EN WordPress content in Stage 3. Production Astro generates responsive WebP images for both languages; six rendered image identities, order, and loaded state match by viewport.
- FAQ: five independent EN questions from TablePress `banquyenmicrosoft_00_en`, rendered publicly in English.
- Call-to-action: eleven EN `/contact` links.
- Product/price identity: 13 listed product names and nine price amounts checked.
- Layout: 1440x900 desktop and 390x844 mobile, both VI and EN, no mobile horizontal overflow.
- Localized: `html[lang]`, English content, links, canonical, language-switch pairs validated.

## Existing production build pipeline

- ESC Actions repository: `ngocnhanvo/escvn-actions@main`.
- Trigger: existing `.github/workflows/wordpress-build-e2e.yml` via authenticated WordPress Build Website, direct VPS build transport. No production pipeline change.
- Build-request commit: `3bdbb4fe0e5711ee9e339797b501294f40fdd323`.
- Build run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48268223152 — `completed/success`.
- Job log: `WORDPRESS_DIRECT_QA_PASS duration_seconds=42.5`, 2026-12-09 09:13:15 UTC.
- Frontend source HEAD at trigger: `ngocnhanvo/escvn-astro@master`, `9b66115afbc9e6c7b3942127aa7183cab1dd615c`. Content release was in WordPress; no Astro source change was required.

## Independent public QA

- Read-only Playwright: `scripts/microsoft-licenses-stage4-qa.mjs`; `.github/workflows/microsoft-licenses-stage4-qa.yml`.
- Final QA script commit: `4a8f35fc0648c28925ba7f406f47c0dc0a132377`.
- Final QA run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48270854302 — `completed/success`.
- Final summary: `MICROSOFT_LICENSES_STAGE4_QA_PASS checks=94 failures=0`.
- QA artifact: `microsoft-licenses-stage4-public-qa` (artifact ID 16267651867), includes reports and VI/EN desktop/mobile screenshots.
- Prior diagnostic runs failed on test assumptions about responsive image paths and HTML exposing source FAQ table id. Corrected test to check rendered image identities and five visible English FAQ questions. Site content was not changed during this QA repair.

## Out of scope / follow-up

- Review independently the historical Office 2019/2021 end-of-support statement and 0% VAT claim in the VI source. Stage 4 preserves the source business copy and does not introduce a new commercial claim or change the VI page.

Chế độ code: auto-build
Cổng ghi source: bypass
Trạng thái: DONE — hoàn tất
