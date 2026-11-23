# AGENTS.md

Repository instructions, source-of-truth map, and operating contract for **Strudel Block Studio** (`strudle-block`).

## Source of truth

- [prd.md](prd.md): product requirements, 12-block starter taxonomy, non-functional requirements, and ADRs (`ADR-01` through `ADR-07`).
- [docs/index.md](docs/index.md): repository knowledge index, task workflow, verification rules, and maintenance commands.
- [docs/architecture.md](docs/architecture.md): 4-layer unidirectional pipeline, module inventory, and enforced dependency boundaries.
- [docs/quality.md](docs/quality.md): quality scorecard, offline bundle budget, and tracked technical debt ledger.
- [docs/reliability-security.md](docs/reliability-security.md): ear-safety limiter, scheduler speed clamping, untrusted `#s=` / `localStorage` validation, COPPA privacy rules, and offline telemetry.
- [docs/review-and-planning.md](docs/review-and-planning.md): proportionate review loop, planning conventions, and failure-hardening workflow.
- [.harness/manifest.json](.harness/manifest.json): Kuskus schema v2 capability receipt and command mapping.
- [.github/workflows/ci.yml](.github/workflows/ci.yml) and [.github/workflows/maintenance.yml](.github/workflows/maintenance.yml): GitHub Actions verification and weekly read-only maintenance drift workflows.
- [package.json](package.json) and [scripts/](scripts/): single native command surface (`npm run ...`) and mechanical verification scripts.

## Command surface

| Command | Purpose |
| --- | --- |
| `npm install` | Install project dependencies. |
| `npm run dev` | Start Vite local development server. |
| `npm run build` | Run `tsc --noEmit` and build static PWA bundle into `dist/`. |
| `npm run format:check` | Check LF line endings, indentation, trailing whitespace, and JSON syntax (read-only). |
| `npm run check` | Run `tsc --noEmit`, formatting check, docs/manifest check, architecture boundary check, and taste/domain invariants. |
| `npm test` | Run Vitest unit test suite across `src/**/*.test.ts`. |
| `npm run legibility` | Launch an isolated headless browser session over `dist/` and inspect DOM, ARIA accessibility, telemetry health, and console errors. |
| `npm run session:start` | Start an isolated workspace server session under `.harness/sessions/<id>/` on a collision-free port. |
| `npm run session:stop` | Stop isolated workspace session(s) and clean session state. |
| `npm run eval` | Run full end-to-end journey evaluation (bundle budget, concurrent isolation, headless browser journeys, screenshot, and quality ledger). |
| `npm run doctor` | Run read-only fail-fast health diagnostics across manifest, static checks, and unit tests. |
| `npm run gc` | Inspect regenerable workspace waste (`workspace_cleanup`) and semantic drift (`entropy_control`) without deleting tracked product code. |

## Operating contract

This contract governs every ordinary feature, bug fix, refactor, documentation, and configuration task in this repository. Follow [docs/index.md#task-workflow](docs/index.md#task-workflow) without re-running `/kuskus init` unless the workflow itself is drifted or broken:

1. Read `AGENTS.md`, [docs/index.md#task-workflow](docs/index.md#task-workflow), [.harness/manifest.json](.harness/manifest.json), and relevant source-of-truth docs.
2. Inspect existing code, callers, commands, tests, requirements, and user-owned changes before editing.
3. State the actual problem, observable acceptance criteria, non-goals, and smallest safe scope.
4. Identify the changed observable contract and reuse the cheapest existing check that can falsify it; never weaken required checks to make reuse cheaper.
5. For applicable behavior code, use strict TDD (`red -> green -> refactor`); add or extend tests only for uncovered behavior, boundaries, failure modes, or invariants, derived from requirements rather than implementation internals. Use proportionate verification (such as `npm run legibility` or `npm run eval`) for UI, browser, build, and config surfaces.
6. Broaden verification to affected boundaries and plausible regressions, run `npm run check` and `npm test` (plus `npm run build` and `npm run eval` when runtime/UI/assets change), review the result, and report pass, fail, skipped, or blocked evidence with its actual scope and any unexercised surfaces.
7. Remove only evidenced, in-scope slop with the smallest safe diff; route deterministic recurring failures through `/kuskus harden` into `scripts/` or `src/**/*.test.ts`.
8. Exercise abstract thinking.

## Non-negotiable product invariants

- **Zero runtime network fetches (COPPA):** no external `http://` or `https://` runtime calls, analytics, or user accounts; all 15 audio samples live under `public/samples/`.
- **No `eval()` or `new Function()`:** block compilation builds `@strudel/core` `Pattern` objects directly in TypeScript.
- **Playhead performance:** `PlayheadBus` and field `setActiveStep` updates must never trigger `getBBox()` or Blockly layout reflow.
- **Ear safety & scheduler clamping:** `MASTER_LIMITER_CONFIG` keeps limiter ceiling protection active (`threshold <= -3`, `ratio >= 10`, `masterGain <= 0.85`), and nested speed modifiers clamp within `0.25x`–`8x`.
