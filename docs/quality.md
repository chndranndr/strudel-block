# Quality Scorecard & Technical Debt Ledger

## Verification scorecard

| Signal | Surface | Current Evidence | Budget / Gate | Source |
| --- | --- | --- | --- | --- |
| Unit tests | Compiler, fields, storage, missions, audio engine & WAV recorder, playhead bus, telemetry | `npm test` — 12 files, 114 tests passing | 100% pass, zero skipped assertions | [package.json](../package.json) |
| Type check & build | Strict TypeScript + Vite chunked PWA bundle + Workbox SW | `npm run build` (`tsc --noEmit && vite build`) | Exit 0, zero type errors | [tsconfig.json](../tsconfig.json) |
| Offline bundle & sample size | Built `dist/` + `public/samples/` (15 manifest entries) | Checked by `npm run check:invariants` and `npm run eval` | `dist/` < 5 MB (`5,242,880` B); `public/samples/` <= 2 MB (baseline ~770 KB) | [prd.md §3](../prd.md#3-non-functional-requirements) |
| Architecture & invariants | Layer imports, zero `eval`, zero external URLs, limiter & block parity | `npm run check` (`check-architecture`, `check-invariants`, `check-docs`, `check-format`) | Zero violations; verified with negative controls via `scripts/verify-guardrails.mjs` | [architecture.md](architecture.md) |
| Interactive legibility | Headless Chromium/Edge CDP over isolated `dist/` server | `npm run legibility` | DOM + ARIA accessibility + `#studio-health` ready + 0 console/page errors | [scripts/browser-legibility.mjs](../scripts/browser-legibility.mjs) |
| End-to-end journeys | Boot, Peek at Code, preset switch, `#s=` share reload, Play/Stop + limiter, Bluetooth sync, 1/16 custom field edit, tablet viewport, malformed `#s=` recovery, true offline SW reload, Guided Missions, WAV audio export, row and wave editors, pack recovery, measured A4 WAV pitch, screenshot | `npm run eval` | All 18 evaluation gates green | [scripts/eval-journeys.mjs](../scripts/eval-journeys.mjs) |
| Musical parity | API inventory, 83 post-limiter comparisons and optional offline bank checks | `npm run parity:inventory` and `npm run parity:audio` | See [scope and tolerances](plans/strudel-parity.md) | [Audio comparison](../scripts/render-reference.mjs) |
| Concurrent workspace isolation | Distinct ephemeral ports + `.harness/sessions/<id>/` dirs | `node scripts/workspace-session.mjs test` + `npm run eval` | Collision-free parallel sessions + deterministic teardown | [scripts/workspace-session.mjs](../scripts/workspace-session.mjs) |
| CI & static deployment | GitHub Actions (`ci.yml`, `maintenance.yml`, `deploy.yml`) | Workflows validated locally via `npm run check`; awaiting first hosted CI/Pages run after push | Verify green CI + Pages deploy on push / PR to `main` | [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) |

## Manual device release QA checklist

Headless Chromium CDP covers automated functional, offline SW, and tablet layout assertions, while hardware audio and capacitive multi-touch feel require a quick check on physical devices before public classroom release:

- **iOS Safari autoplay unlock:** Open the deployed URL on an iPad/iPhone, verify tapping **Play** or tapping a `FieldDrumGrid` pad immediately transitions AudioContext to `running` without requiring a second tap.
- **Swipe-to-paint & 1/16 ergonomics:** Swipe smoothly across `FieldDrumGrid` rows on touchscreens and confirm `>= 44px` buttons feel accurate with zero page bounce or horizontal scroll.
- **Bluetooth wireless audio sync:** Pair Bluetooth headphones, toggle **Metronome** + **Play**, and verify adjusting the **Sync** slider (`-50` to `+250` ms) aligns visual playheads with wireless audio.
- **WAV clip export UX (`Save WAV`):** Record a 2-loop clip on physical iOS Safari and Android Chrome/tablets, confirming `<a download>` (or iOS share/Downloads viewer) saves a valid `.wav` file with clean post-limiter levels and no clipping.
- **Subpath GitHub Pages verification:** After pushing to `main` with Pages enabled in repo settings, open the published GitHub Pages URL and confirm offline reload works under the `/strudel-block/` subpath.

## Technical debt & known gaps ledger

| ID | Category | Finding & Evidence | Impact | Planned Remediation |
| --- | --- | --- | --- | --- |
| `DEBT-01` | Architecture boundary | `src/audio/samples.ts` imports `stepTicks` from `../compiler/ast-to-pattern.ts` for `createPhase0TestPattern()` (used only in `src/audio/engine.test.ts`). | Creates an inverse `audio -> compiler` dependency edge. | Move `createPhase0TestPattern()` into `src/audio/engine.test.ts` or retire it once Phase 0 test fixture is migrated, then remove the exception in `scripts/check-architecture.mjs`. |
| `DEBT-02` | Legacy compat alias | `registerPhase0Blocks()` in `src/workspace/blocks.ts` is an alias for `registerStudioBlocks()` with no active callers outside `blocks.ts`. | Minor API surface clutter. | Remove after confirming no external demos or tests depend on `registerPhase0Blocks`. |
| `DEBT-03` | Touch ergonomics (1/16 mode) | `src/styles/dropdown-editors.css` sets `.is-sixteenth .drum-pad` width to `34px` and `.is-sixteenth .piano-slot-btn` width to `36px` (height stays `>= 44px`), narrower than the `44x44px` target used in 2/4/8-step modes. | Tight horizontal spacing on small phones/tablets when editing 16-step grids. | Test tablet playability or switch 16-step popup to horizontal paging/2-row wrapping (`2x8`) if mis-taps occur. |
| `DEBT-04` | Code duplication | `src/compiler/ast-to-pattern.ts` and `src/compiler/ast-to-code.ts` each define local `isBlockActive` and `clampSpeedMultiplier` helpers. | Minor drift risk if speed bounds or block-active rules change. | Extract shared AST traversal/helper utilities into a small `src/compiler/ast-helpers.ts` module when touching compiler rules. |
| `DEBT-05` | Hardware & CI gaps | GitHub Actions workflows are configured locally for `chndranndr/strudel-block` and awaiting first push + CI run; physical iPad/iOS Safari AudioContext, Bluetooth latency drift, and sustained 15-block 60 FPS tablet profiling are not exercised by headless desktop browser runs. | Hosted CI remains unverified until pushed; device-specific audio/gesture quirks require physical QA before public classroom release. | Push to GitHub to observe green CI and run `/kuskus reconcile`; complete tablet Safari + Bluetooth audio checklist in [prd.md §7](../prd.md#7-implementation-plan). |
