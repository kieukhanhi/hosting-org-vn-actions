# ESC Seasonal Theme V1.0 — Checkpoint H07

- Date: 2026-12-12 (Asia/Ho_Chi_Minh)
- Status: PASS
- Scope: Full QA, Performance & Lighthouse Gate
- Production deploy: NOT RUN
- CMS writes during H07: NONE
- Astro candidate: `ngocnhanvo/escvn-astro@8a5cb5f5fb46bac7765a19f23ec53299936fa924`
- PHP scheduler source: `ngocnhanvo/escvn-php@fb4cf4ed85aa6a4267e055ae994f53479e3432e4`
- Actions run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48932329168
- Evidence artifact: `seasonal-theme-h07-evidence` (artifact ID 16599540517)

## Gates

- Source + scheduler regression: PASS
- Builder preview/read-only/source mapping: PASS
- Desktop seasonal effects: PASS
- Mobile static behavior: PASS
- Reduced motion: PASS
- Domain search: PASS
- Promotion popup: PASS
- Responsive/no horizontal overflow: PASS
- Zero seasonal runtime requests: PASS
- Layout geometry parity: PASS
- Console/network first-party errors: PASS
- Resource budget: PASS
  - CSS gzip: 511 B
  - seasonal markup gzip: 1,147 B
  - client JS: 0 B
  - homepage gzip delta: +1,298 B

## Lighthouse median — 5 runs each

| Form factor | Performance | Accessibility | Best Practices | SEO | LCP delta | TBT delta | CLS delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 96 → 96 | 100 → 100 | 96 → 96 | 100 → 100 | +84.34 ms | 0 ms | 0 |
| Mobile | 70 → 70 | 100 → 100 | 96 → 96 | 100 → 100 | +1.01 ms | 0 ms | 0 |

All H07 regression thresholds passed. Ready for Step 8 only after owner approval.
