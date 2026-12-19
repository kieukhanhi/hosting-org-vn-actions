# ESC Seasonal Theme V1.0 — Checkpoint H08

- Date: 2026-12-12 (Asia/Ho_Chi_Minh)
- Status: PASS
- Scope: Production Release & Live QA
- Astro production source: `ngocnhanvo/escvn-astro@8a5cb5f5fb46bac7765a19f23ec53299936fa924`
- PHP production source: `ngocnhanvo/escvn-php@fb4cf4ed85aa6a4267e055ae994f53479e3432e4`

## Production release

- Visual Builder + seasonal scheduler deploy: PASS
  - Run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48933941190
- Direct VPS Build Hub bridge deploy: PASS
  - Run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48934148876
- H08 release/live QA: PASS
  - Run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48934864317
- Actions architecture check: PASS
  - Run: https://github.com/ngocnhanvo/escvn-actions/actions/runs/48934449178
- Evidence artifact: `seasonal-theme-h08-evidence` (ID 16599044763)

## Final seasonal configuration

- `enabled=true`
- `active_theme=christmas`
- `activation_mode=scheduled`
- `start_at=2026-12-15T00:00:00+07:00`
- `end_at=2026-12-27T00:00:00+07:00` (exclusive; active through 26/12)
- `timezone=Asia/Ho_Chi_Minh`
- `display_scope=homepage`
- `effects.logo_hat=true`
- `effects.christmas_lights=true`
- `effects.pine_decoration=true`
- `effects.snowfall=false`
- `effects.promotion_gift=true`
- `performance.mobile_animation=false`
- `performance.reduced_motion=true`
- `performance.max_particles=8`
- `performance.animation_duration=5`

## Emergency Off production verification

The H08 writer staged the upcoming schedule, switched `enabled=false` to verify the production Emergency Off path, and waited for the existing signed direct VPS Build Hub to finish before restoring the final upcoming schedule.

- Trigger source: `ESC Seasonal Scheduler`
- Transport: `direct`
- Build/deploy: PASS
- Build source SHA: `8a5cb5f5fb46bac7765a19f23ec53299936fa924`
- Queue-to-signed-worker completion: 41 seconds
- Production release marker: PASS
- Final schedule readback: PASS
- Cleanup remaining: 0

## Live QA

- Pre-release live smoke: PASS
- Post-release live smoke: PASS
- Domain search: PASS
- Promotion gift/popup: PASS
- Responsive / no horizontal overflow: PASS
- Seasonal effects remain absent before `start_at`: PASS

## Lighthouse production median — 5 runs each

| Form factor | Performance | Accessibility | Best Practices | SEO | LCP delta | TBT delta | CLS median delta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Desktop | 97 → 98 | 100 → 100 | 100 → 100 | 100 → 100 | +11.49 ms | 0 ms | 0 |
| Mobile | 99 → 99 | 100 → 100 | 100 → 100 | 100 → 100 | -99.37 ms | 0 ms | 0 |

All H08 production regression gates passed. ESC Seasonal Theme V1.0 is production-ready and scheduled to activate automatically at 00:00 on 15/12/2026 and return to the non-seasonal render at 00:00 on 27/12/2026.
