# ESC.vn Mini Build — Source Dependency Contract (17/12/2026)


## UPDATE — 18/12/2026 Product SSG corpus audit (read-only)

- Deployed Full Astro remains `01f065bda4c2fd46060b43f2509b77e87d623a57`. Actual public eNextcloud VI/EN pages both display three Product pricing cards; no Mini LIVE deployment.
- First complete-source corpus attempt [#50177962902](https://github.com/webnvnesc/vps-buildweb/actions/runs/50177962902) **FAILED safely**, reporting **72 Product blocks**, **40 exact HTML matches**, **6 original-HTML mismatches**, **8 isolated component compile failures**, **18 not conclusively inspected because of bounded retry budget**. Two source-unsupported pages intentionally remain Full. These failures are genuine coverage gaps, not grounds to lift `safe_product_mini=false`.
- Read-only corpus script [`edad08ce`](https://github.com/webnvnesc/vps-buildweb/commit/edad08ce432c712cdd9aeaf2d85ce3bf3f04d827), workflow [`827a6410`](https://github.com/webnvnesc/vps-buildweb/commit/827a6410cb6fe19d0bf068cacd65f58c76a0c13c).
- To diagnose individual components without repeatedly restarting Vite, introduced **test-only** per-item error classification in an isolated Actions checkout, not the production Astro repository: [`7a90f8bc`](https://github.com/webnvnesc/vps-buildweb/commit/7a90f8bc763cb4e7cffc3a0b98d6650095ba1452), parser [`3bfbc0d8`](https://github.com/webnvnesc/vps-buildweb/commit/3bfbc0d8b069ed5346fb91f09394c735d138cd63), workflow [`ffa3dfbd`](https://github.com/webnvnesc/vps-buildweb/commit/ffa3dfbd10cb5aea452fab590a89ea50d82f89d6); diagnostic QA [#50178944602](https://github.com/webnvnesc/vps-buildweb/actions/runs/50178944602) was pending at this checkpoint. **Do not claim its result until verified.**
- Global Product Mini LIVE remains OFF pending a defensible all-route render contract, a legitimate published CMS event, exact signed release readback, and real rollback.



## UPDATE — 18/12/2026, Product route closure + source attestation + rollback unit QA

**STATUS: PARTIAL.** No actual Mini LIVE has been issued; WordPress Post/Product Mini flags remain OFF. The independently validated Full production source remains `01f065bda4c2fd46060b43f2509b77e87d623a57`. The additions below are controller/source-only and did NOT require new Astro/PHP release.

### Product URL/sitemap closure on production

- VPS controller [`c9101f3`](https://github.com/webnvnesc/vps-buildweb/commit/c9101f339e83f413c4bc944892380f3bd50d0543) introduced `product_route_identity_stable` before Product v5 signed staging: compare the entire normalized Product ID→localized `slug`/`slugP` map. Any changed Product URL, language, added/deleted Product falls back to the existing Full workflow; changed title, price, or other fields do not create a field-specific event classifier.
- Initial private QA [#50176467880](https://github.com/webnvnesc/vps-buildweb/actions/runs/50176467880) **FAIL** because the first guard rejected duplicate URLs that already existed in the deployed Full. Anonymous [inventory #50176718669](https://github.com/webnvnesc/vps-buildweb/actions/runs/50176718669) **SUCCESS**: 556 Product groups each with `vi,en` keys, 562 distinct generated paths and 550 pre-existing duplicate generated route occurrences. No paths, Product IDs or payload contents were logged.
- Revised guard [`2e61d56`](https://github.com/webnvnesc/vps-buildweb/commit/2e61d56cff387920d705ace6efef7d24685dd42a) retains existing duplicate mappings but still forbids any changed ID→URL/locale relation. Negative tests [`ce92a5fe`](https://github.com/webnvnesc/vps-buildweb/commit/ce92a5fef666dd2fd216bbe33710ea048a515e55): [CI #50176845724](https://github.com/webnvnesc/vps-buildweb/actions/runs/50176845724) **SUCCESS**.
- Private Product v5 QA [#50176823721](https://github.com/webnvnesc/vps-buildweb/actions/runs/50176823721) **SUCCESS** with the actual Full snapshot. Baseline 556 groups PASS, synthetic title-only projection PASS, synthetic slug change correctly refused, paired eNextcloud VI/EN Product HTML/Page JSON + signed 5-member overlay PASS. This test never called WordPress mutations or production activation.

### Independent source closure proof — diagnostic only

- Added `scripts/esc-mini-product-source-proof.py` [`53fd303a`](https://github.com/webnvnesc/vps-buildweb/commit/53fd303a63976853886e25bf9218984f94229dd5), integrated into manifest output [`6483d85f`](https://github.com/webnvnesc/vps-buildweb/commit/6483d85f1b578749605882fb5768837b4950697b); negative tests [`c104d6e`](https://github.com/webnvnesc/vps-buildweb/commit/c104d6e324f8e6687e3cec84a0f2b9182702cbfb).
- [CI #50177279283](https://github.com/webnvnesc/vps-buildweb/actions/runs/50177279283) **SUCCESS**; [read-only deployed Full footprint #50177297089](https://github.com/webnvnesc/vps-buildweb/actions/runs/50177297089) **SUCCESS**: `product_source_attested=true`, `product_proof_reason=PASS_CANDIDATE_ONLY`, `post_source_attested=true`, `safe_post_skip=true`, **`safe_product_mini=false`**.
- This is proof of a known SSG-source candidate, **NOT proof of all possible downstream Product uses or permission to lift the production Mini gate**. Existing custom REST API source contracts, multiple independently modified ESC Tables, PHP/SSR/catalog dependencies and new future paths must remain fail-closed until proven per-event.

### Rollback contract regression

- Added unit checks [`3c9b9f82`](https://github.com/webnvnesc/vps-buildweb/commit/3c9b9f82a81f467b8fa98f53670dd1916991d5be) for existing signed `mini-rollback` protocol: exact revision echo mandatory, invalid revision causes no network call, missing/false/wrong receipts rejected.
- [CI #50177459035](https://github.com/webnvnesc/vps-buildweb/actions/runs/50177459035) **SUCCESS**. This is **mocked local protocol QA, not a real hosting rollback**.

**Remaining acceptance blockers (do not silently bypass):** a legitimate published WordPress Post/Product delta that is safely attributable to every affected route; confirmed signed atomic Mini LIVE on production with live hash/readback and post-activation cache coherence; real rollback/restore proof; custom-API and ambiguous multi-Table dependency handling. Do not create a fake Post/Product edit to force this test. All Mini deployment flags remain OFF, with Full Build as fallback.



## UPDATE — 18/12/2026 05:43 ICT — eNextcloud Product v5 real Full-snapshot parity PASSED

**Supersedes the earlier pending/failure status for the subsequent fixed implementation below.** [Product v5 signed overlay QA #50174834760](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174834760) **SUCCESS** using deployed Astro Full SHA `01f065bda4c2fd46060b43f2509b77e87d623a57`:

- `ESC_MINI_PRODUCT_PARITY=PASS` for `dich-vu-luu-tru-enextcloud`, Table `eNextcloud_00`, 3 Product rows.
- `ESC_MINI_PRODUCT_PARITY=PASS` for `enextcloud-storage-service`, same Table, 3 Product rows.
- Both fragments baseline HTML match original Full byte-for-byte after preserving the single unchanged static Astro script from Full. A changed script, altered original markup, or unsupported source still triggers fail-closed Full fallback. Negative script tests PASS at [#50174904903](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174904903).
- `ESC_PRODUCT_MULTI_READONLY=PASS staged=5 routes=2 source=01f065bd`: compiled HTML + Page JSON for both locales and one normalized `cms-products.json`, validated as a coherent signed Product v5 batch with immutable Full baseline.
- Existing Kaspersky v5 stages, including same-HTML/different-JSON case, also PASS in the same QA workflow.
- This QA was **read-only and never deployed a Product Mini overlay**. `safe_product_mini=false` and ALL Mini LIVE gates remain OFF. Do not equate the proved two routes with completeness of the entire Product graph, custom-API tables, exceptional pages, image and rollback coverage.



## UPDATE — 18/12/2026 05:40 ICT — New Full deployed, eNextcloud fragment restored, Post attested

**Supersedes the earlier production source SHA statements below.** Actual Full Build at Astro `01f065bda4c2fd46060b43f2509b77e87d623a57` has been deployed. **Post/Product Mini LIVE remains OFF, and is NOT accepted.** No fabricated or real CMS write was issued as part of this continuation.

- Astro: `ngocnhanvo/escvn-astro@master` [`01f065bd`](https://github.com/ngocnhanvo/escvn-astro/commit/01f065bda4c2fd46060b43f2509b77e87d623a57) added `src/astro/tablepress/ENextcloud_00.astro`, using the existing Cloud Hosting price-card renderer for the actual eNextcloud Product table.
- Public-source diagnostic: `webnvnesc/vps-buildweb@main` [`3a1dd614`](https://github.com/webnvnesc/vps-buildweb/commit/3a1dd61460696e07db6052fe685350a54615bce4) reports table **field names/types/counts only**. [Read-only inventory #50172745632](https://github.com/webnvnesc/vps-buildweb/actions/runs/50172745632) initial and attempt 2 **SUCCESS**.
- Source [Astro QA #50173012171](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50173012171) **SUCCESS**. Approved production request [#50173200536](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173200536) and actual Full [#50173222347](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173222347) **SUCCESS**: build source SHA, signed artifact, FTPS upload, signed unzip and activation, release marker exact SHA, production QA + receipt all PASS. Full Build used the EXISTING release path; no separate deployment bypass.
- Re-inspection of freshly deployed Full (inventory #50172745632 attempt 2): `source_sha=01f065bd...`; **151/151 WordPress SSG pages marked** and `fragment_missing_diagnostics=[]`; both `dich-vu-luu-tru-enextcloud` and `enextcloud-storage-service` now have `blocks_ready=true`, one Product Table `eNextcloud_00` with three Product IDs.
- New strict Post attestation [`5e4f8c6`](https://github.com/webnvnesc/vps-buildweb/commit/5e4f8c6b52eecae0aad5b1c817bdc349b94a35e7) pins **only** the new exact Full SHA, verifies eNextcloud fragment/source and preserves the prior source/API/route checks. [Negative unit tests `9a071ca`](https://github.com/webnvnesc/vps-buildweb/commit/9a071caec71b6b8aaad61313cab253f6cf86c2d7), [Dependency QA #50173713878](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173713878), [VPS footprint #50173683879](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173683879) all **SUCCESS**. On deployed Full: `safe_post_skip=true`, `post_source_attested=true`, `post_proof_reason=PASS`, **`safe_product_mini=false`**.
- Additional Product v5 QA on the **real eNextcloud VI/EN pair** found a genuine byte-parity mismatch: [#50173844353](https://github.com/webnvnesc/vps-buildweb/actions/runs/50173844353) **FAIL**. Three pricing cards were present in both renderings but 552 bytes differ at the static Astro script tail (baseline: 12,279 vs recompiled: 11,727 bytes); the pipeline correctly refused to stage or deploy.
- Implemented narrow preservation of the **immutable Full-published static client script** only if the surrounding baseline HTML is byte-identical and updated Astro script is itself unchanged, otherwise Full fallback; no generic HTML diff bypass. Source commits `1c3e1f3`, `c2f92ca` (fixed regex); corrected negative tests `4ad0e54`, [Dependency QA #50174904903](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174904903) **SUCCESS**. **Live-snapshot Product Mini QA on this updated version is still pending** ([#50174834760](https://github.com/webnvnesc/vps-buildweb/actions/runs/50174834760)); this must PASS before claiming parity.
- Other blockers remain: five exceptional WordPress routes, five standalone compiled HTML routes, custom API and mixed/multi-Table dependencies, Product image/membership scope, signed atomic LIVE Mini and rollback acceptance. Product catalog routes `/products` and `/san-pham` consume public JSON but that alone is NOT a global Product Mini proof.
- **Safety decision:** keep all Mini deployment flags OFF. Fall back to Full for uncertain Product or custom-API edits. Do not inject fake published Post/Product updates to force live QA.


## UPDATE — Deployed Full, independent source attestation and live snapshot QA (17/12/2026 ~23:48 ICT)

**NEW VERIFIED STATE (supersedes older 'Full unavailable' paragraphs below).** Astro Full is deployed and independently verified. **Product/Post Mini live activation is NOT accepted; feature gates remain OFF.** No fabricated Post/Product CMS write was made.

### Release and exact immutable source

- Deployed Astro source: `ngocnhanvo/escvn-astro@master` `ee141cc62ed0cf99fb1d31d23f6934666b9ea486`.
- Existing approved production path discovered and used: `webnvnesc/vps-buildweb@main/.github/workflows/esc-production-request.yml`; request file `requests/deploy-esc.txt` updated in controller commit [`ac583573`](https://github.com/webnvnesc/vps-buildweb/commit/ac5835731872c818afbe26dc6ac76f2584a7c6b2). This dispatches the SAME `build-esc.yml` with `deploy_production=true`, validates requested Astro HEAD, retains single-writer lock and signed transport; it is NOT the build-only nor the legacy private Build Hub lacking credentials.
- [Production request #50103571701](https://github.com/webnvnesc/vps-buildweb/actions/runs/50103571701) **SUCCESS**; [actual Full production build #50103599715](https://github.com/webnvnesc/vps-buildweb/actions/runs/50103599715) **SUCCESS**. Job `154481452978` logs `BUILD PASS: esc ee141cc...`, `BUILD_SUCCESS=PASS`, `ESC_VERIFIED_FTPS=PASS`, `ESC_SIGNED_UNZIP=PASS`, `DEPLOY_READY=PASS`, `QA_PASS release-marker exact SHA`, `ESC_PRODUCTION_QA_PASS=PASS`, `ESC_PRODUCTION_QA_RECEIPT=PASS`.
- Production release source and `last-build-report.json` were read back by self-hosted QA under the normal lock; do NOT infer Mini was enabled merely because Full passed.

### Deployed SSG dependency and renderer evidence

- [Inventory #50079552919 attempt 2](https://github.com/webnvnesc/vps-buildweb/actions/runs/50079552919) **SUCCESS**, reusing approved read-only QA against deployed Full: **151/151** WP SSG Pages carry dependency marker, **0** unmatched WordPress routes; authored `/ten-mien-moi-on-ad-ap/` alias is now correctly marked. Five independent authored HTML outputs remain unmarked: 404, 500, `ban-do-ho-kinh-doanh`, `tao-cv-truc-tuyen/builder`, `ten-mien-moi`.
- Five unusual WP pages: `lich-su-mua-hang`, `products`, `san-pham`, `dns-shield`, `vibe-host`. Woo catalog archives `/products`, `/san-pham` both read `/data/cms-products.json` at visit time; compiled HTML shows `data-product-source="public-json"`, no old `data-products=` snapshot.
- Product dependencies appear on 66 SSG pages. Two eNextcloud pages still have declared Product table `eNextcloud_00` but no fragment markers. New **read-only diagnostic #50105157932** [run](https://github.com/webnvnesc/vps-buildweb/actions/runs/50105157932) **SUCCESS**: in BOTH `enextcloud-storage-service` and `dich-vu-luu-tru-enextcloud`, `PublicPage` content is nonempty, one referenced shortcode matches one declared Table, but **0** component fragments. Source `ExtractHTML.astro` resolves `eNextcloud_00` to `ENextcloud_00.astro`; the matching component is **absent** from the current Astro tablepress source inventory. Do not misclassify these Page dependencies as independent or force-enable Product Mini; a verified compatible original component or an authoritative data-flow correction is required.
- Read-only diagnostic instrumented by controller commits [`5c3c804`](https://github.com/webnvnesc/vps-buildweb/commit/5c3c8044c041c1951f51def79ae58c67c04e0ee6) and [`7c1ea36`](https://github.com/webnvnesc/vps-buildweb/commit/7c1ea364fe98b1e2c56329085aee7e71d9805596). No CMS write, deployment or flags changed.

### Current attestation and signed Mini QA

- Controller source [`e550ce45`](https://github.com/webnvnesc/vps-buildweb/commit/e550ce45eb816b909192bd150c7d1293784d30de) exact-pins new real Full source and verifies the alias only on its new marked revision, with negative regression for missing marker, hidden API or wrong revision. Old revision proofs remain fail-closed.
- [Manifest QA #50104314102](https://github.com/webnvnesc/vps-buildweb/actions/runs/50104314102) **SUCCESS**; [Full footprint read-only #50104314212](https://github.com/webnvnesc/vps-buildweb/actions/runs/50104314212) **SUCCESS**, report `post_source_attested=true`, `post_proof_reason=PASS`, `safe_post_skip=true`, `ESC_POST_OUTSIDE_SSG_SKIP=PASS`, `safe_product_mini=false`.
- [Post Astro parity #50104604170](https://github.com/webnvnesc/vps-buildweb/actions/runs/50104604170) **SUCCESS** on deployed Full, `ESC_MINI_POST_V5_OVERLAY_READONLY=PASS files=2`; `ESC_MINI_POST_MULTI_READONLY=PASS staged=4 routes=2` for both recruitment pages, SHA guarded, no publish.
- [Product v5 signed parity #50072590227 attempt 2](https://github.com/webnvnesc/vps-buildweb/actions/runs/50072590227) **SUCCESS** on deployed Full `ee141cc6`: `ESC_PRODUCT_MINI_V5_SIGNED_OVERLAY=PASS`, `ESC_PRODUCT_MINI_V5_SAME_HTML_JSON_DELTA=PASS`, `ESC_PRODUCT_MINI_CATALOG_GUARD=NO_EMBEDDED_CATALOG`, `ESC_PRODUCT_MINI_DYNAMIC_CATALOG=PASS routes=2`, `ESC_PRODUCT_MULTI_READONLY=PASS staged=5 routes=2`. These are **read-only synthetic overlays**, not proof of live Product Mini activation.

### Remaining unfulfilled acceptance gates

1. Fix or explicitly source-prove Product dependencies of the two eNextcloud pages and five unusual WP Pages + five standalone HTML outputs (including any client JS and image assets), without losing Post attestation. All new Page/Table/API cases should be discovered automatically from Full; unknown APIs and altered routes must fail closed.
2. Prove atomic replacement of **every** affected Page HTML/JSON, multiple Product Tables per Page, custom API dynamic Product/Post membership, images, stale revision, mixed events and rollback; preserve the conservative Full fallback for unproven scopes.
3. Only after these code gates and authorized genuine public Post/Product changes, run real production Mini publish, independent live HTML/JSON SHA + signed manifest/provenance/revision and verified rollback. WordPress ESC Table real Save→reload→REST readback on a disposable approved record remains untested; read-only Browser QA alone does not prove write persistence.
4. Do not switch WordPress feature flags or perform a no-op CMS modification to manufacture QA. Safe `post` out-of-scope classification is **proven** read-only, but production `Post Mini` / `Product Mini` remains OFF; changes continue through Full Build as needed.

**STATUS: PARTIAL — Full production & independent source QA PASS, Post and Product offline signed parity PASS, production Mini live acceptance and Product dependency closure remain open.**

---


## UPDATE — Owner correction and Mini Build readiness (17/12/2026, night ICT)

**Owner decision:** The non-empty API gate in Astro `miniBuildMetadata.ts` and VPS contract validator is **correct; leave it unchanged**. In WordPress ESC Table, when `Nguồn API = Không sử dụng`, Product/Post dependency checkboxes must be disabled, cleared and never persisted. Continue graph completion, Post/Product renderer, Full source attestation and live acceptance; do NOT enable unsafe Mini.

### Source committed and production result

- PHP `ngocnhanvo/escvn-php@master` runtime [`e07ce47`](https://github.com/ngocnhanvo/escvn-php/commit/e07ce47cd68c75b365f219189ca9e470a7b4fd11): UI `lockUnused`, Save null, backend clearing of stale contract and REST omission when API empty. Documentation-only later commit `20cdf52` does not require re-deploy.
- PHP CI [#50100075415](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50100075415) **SUCCESS**; same runtime installed production via approved ESC Table workflow [#50100295943](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50100295943) **SUCCESS**, including FTP atomic install and REST smoke.
- Read-only authenticated browser QA [#50099650213 attempt 2](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50099650213) **SUCCESS** on live UI; verified controls disabled, both false, native Save payload `null` for forged old checkbox, `cms_writes=0`. **Real Save→Reload→REST mutation has NOT been performed.**
- Astro `ngocnhanvo/escvn-astro@master` source [`ee141cc`](https://github.com/ngocnhanvo/escvn-astro/commit/ee141cc62ed0cf99fb1d31d23f6934666b9ea486): authored WordPress alias `/ten-mien-moi-on-ad-ap/` now emits its own inert `miniPageMarker(cmsPage)` only when the CMS slug matches; reuses existing cached CMS data; standalone sibling does not gain duplicate marker. Astro source CI [#50100749965](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50100749965) **SUCCESS**. **Astro source is NOT certified as deployed Full**.
- VPS `webnvnesc/vps-buildweb@main` source [`d30e1f7`](https://github.com/webnvnesc/vps-buildweb/commit/d30e1f747dcf46a0389a82d406924c48bbcfe23b): Post attestation supports original `a7345eb8`, published Full candidate `c7a85270d201b00c374dc166be39cd4181e01ceb`, and earlier Astro metadata-only `30146f69`, but additionally proves BOTH compiled public catalog HTML documents use `data-product-source="public-json"` without `data-products=` (new sources), or embedded legacy HTML only for the old source. Unknown future SHA, changed route inventory, content, renderer still fail closed. VPS CI [#50100268569](https://github.com/webnvnesc/vps-buildweb/actions/runs/50100268569) **SUCCESS**.
- A read-only VPS footprint run [#50099944459](https://github.com/webnvnesc/vps-buildweb/actions/runs/50099944459) was **BLOCKED/FAIL** before the attest step: the local VPS `last-build-report.json` did NOT identify a validated deployed Full release after a build-only run. This is an essential provenance check; never change a SHA or force the flag to bypass it.

### Active deficits — do not mark done

1. Rebuild/publish a genuine production Full from current Astro `master` via the **existing authorized WordPress/VPS production path**, check live `esc-release.json`, and validate compiled SSG markers and `last-build-report.json`. The `requests/build-esc.txt` push workflow is build-only (`deploy_production=false`); the old ESC actions private Build Hub dispatch is missing `BUILD_HUB_DISPATCH_TOKEN`. No alternate deploy.
2. Independently inventory **five unsupported SSG WP Pages**, five authored HTML outputs, the alias marker after the next Full, and eNextcloud fragment completeness. Current scan also has 1 missing WordPress alias in old Full. New SSG Pages with API dependencies should be indexed automatically; multiple Tables on the same Page require atomic verified render or Full fallback.
3. Product v5 cannot yet prove every dynamic API / client script / unknown dependency, image delta, or multiple changed Tables per Page. Do not misclassify a shared Product JSON update as full route HTML+Page JSON parity. Post v5 has offline two-route signed overlay proof, but no real production Mini.
4. Re-run source attestation on *deployed* Full SHA (new `ee141cc` source is intentionally NOT yet whitelisted), and validate exact route/HTML SHA. `safe_post_skip` and `safe_product_mini` must remain false until evidence qualifies.
5. Run real production acceptance: draft edit no build; out-of-scope Post SKIP; in-scope Post MINI; Product JSON + all affected SSG pages; mixed/unknown FULL; concurrent revisions, signed live SHA and rollback. Run Post LIVE first; Product only after closure+renderer+asset parity. **No production CMS mutation has been invented for QA.**

**STATUS: PARTIAL.** PHP UI deployed + browser QA PASS; Astro alias source and VPS attestation checks pass CI; no genuinely validated new Full release, Post Mini LIVE, or Product Mini LIVE. Keep Full fallback / gates OFF.

---


## UPDATE — ESC Table checkbox-only dependency UI (17/12/2026, 22:42 ICT)

- Owner requirement: expose **only two independent checkboxes**: `Phụ thuộc Product`, `Phụ thuộc Post`. Both may be checked; no ID inputs, scope dropdown, render dropdown or override toggle.
- PHP `ngocnhanvo/escvn-php@master` HEAD `84019fffaac29aeb21dd47ab38721552b1c2ed3b`:
  - Editor persists checked entries as `{type:product|post, scope:all}` and `render:build`.
  - Both unchecked persists an explicit empty `dependencies:[]` contract, never silently inherits API defaults.
  - Safe source-change guard, capabilities, nonce, CAS TablePress journal and runtime Full fallback retained.
  - UI mounts adjacent to existing ESC Table Source API row; no old fake DOM ID.
- Astro `ngocnhanvo/escvn-astro@master` HEAD `30146f6980390ab76f8c91f65fa7d4cbefd79c98`: accepts explicit empty dependency declaration and retains safe Full fallback; two checked types produce separate per-Page source edges.
- CI: PHP/ESC Table [#50091286037](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50091286037) **SUCCESS**; Astro Mini QA [#50091395070](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50091395070) **SUCCESS**; architecture [#50091394854](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50091394854) **SUCCESS**.
- Production [#50091502615](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50091502615) **SUCCESS**, checkout exact PHP SHA `84019ff...`, atomic FTP install and REST status smoke PASS.
- **Unverified:** authenticated WordPress ESC Table editor browser UI readback/save; production Full SSG marker and reverse manifest activation for new checkbox selections; original custom API Mini renderer remains **disabled** until signed HTML+JSON parity proof.
- No Astro Full Build was requested for the admin UI-only change. Keep existing safety gates.

## VERIFIED NOW

- WordPress source `ngocnhanvo/escvn-php@master`: `9d52968919c52e003d3a16144a6faa09a420c56a` (contract, TablePress data-source REST decoration, editor AJAX, CAS journal, PHP regression, docs).
- Astro source `ngocnhanvo/escvn-astro@master`: `fb90b0f1dfe043b4b94fce3ad006123739f262f9` (read `meta.mini`, preserve source scopes in SSG page marker, conservative tests).
- VPS scanner `webnvnesc/vps-buildweb@main`: `d8d89b16009a27a3a384a7faf1a60057e60ff19c` (reverse dependency index with strict validation, force Full for unverified contracts, multiple-page test).
- PHP CI `ngocnhanvo/escvn-actions` [#50084691928](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50084691928): **SUCCESS**.
- Astro QA [#50084432966](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50084432966): **SUCCESS** (original component renderer regression included).
- VPS scanner QA [#50084751280](https://github.com/webnvnesc/vps-buildweb/actions/runs/50084751280): **SUCCESS**.
- ESC Table production deploy [#50084984705](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50084984705): **SUCCESS** including REST status smoke HTTP 200. WordPress source-level contract code is deployed.
- Read-only LIVE REST QA [#50085580394](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50085580394): **SUCCESS** (collection/detail parity, typed numeric ID).
- Full production build request [#50085221625](https://github.com/ngocnhanvo/escvn-actions/actions/runs/50085221625): **FAIL**, missing `BUILD_HUB_DISPATCH_TOKEN` in Actions. Private Hub workflow itself is **build-only NO FTP**, not a production release substitute.
- Build-only Full verification [#50085717452](https://github.com/webnvnesc/vps-buildweb/actions/runs/50085717452): **SUCCESS**, Astro source `fb90b0f1dfe043b4b94fce3ad006123739f262f9`, build stage 24 seconds; logs explicitly show `deploy_production=false` and no remote writes. Does **NOT** publish production.

## BEHAVIOR

Admin ESC Table > edit > **Phụ thuộc Mini Build** now exposes only Product/Post checkbox flags; selected types use `scope:all` and `render:build`. Back-end remains able to read legacy `scope:ids|all|unknown` and `render:build|client` contracts. Overrides saved in option `esc_table_mini_contracts` and anchored to specific table/API URL. First-party PHP endpoints can declare `esc_table_mini_api_contract` once. REST responds with `meta.mini`; the original Full SSG pipeline inherits metadata without per-page edits or additional network dependency scans. The on-demand scanner produces `dependency_index.product|post.all|unknown|by_id`, mapping API → ESC Table → Pages.

Saving a changed override emits a real TablePress journal revision by existing CAS journal. The new contract metadata will be seen by a following Full Build.

The source-level **dependency graph is NOT a Mini renderer**. Unknown API and unverified custom-API data, including `render:client`, conservatively require Full Build. No backend routes/HTML are selectively deployed for these sources. Legacy Post/Product Mini gates remain disabled on production; no change to feature flags.

## NEXT REQUIRED WORK

1. Restore/authorize existing production build gateway credentials (missing `BUILD_HUB_DISPATCH_TOKEN`) or use the already-approved WordPress/VPS Direct production Full Build control. Do not introduce an alternate bypass/deploy workflow. Build-only CI does not imply new Astro markers are live.
2. On production admin, verify ESC Table editor panel, save a test source contract once (with permission), check `meta.mini` on table list/detail/delta feed, and verify the resulting journal entry. No test contract was fabricated during this implementation.
3. After approved Full Build and production smoke, inspect the generated per-page SSG markers and verify one ESC Table reused on multiple Pages is included in reverse index.
4. Implement & prove generic custom API refresh from original Astro component (including changing result membership / multi-type dependencies), atomic Page JSON + HTML replacements, signed provenance & rollback. Only after real LIVE QA permit custom-API Mini. Otherwise retain Full.

## Primary documentation

`ngocnhanvo/escvn-php@master/docs/esc-mini-dependency-contract.md`

Status: **PARTIAL** — source contract and production WordPress deployed, Astro Full publication and custom Mini rendering not yet accepted.
