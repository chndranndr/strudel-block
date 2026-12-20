# Strudel Block Studio Knowledge Base

## Product intent

Strudel Block Studio (`strudle-block`) is a zero-typing, pastel, offline-capable visual music studio for children ages 6–11, parents, and STEM/music educators. Built on Blockly's rounded `zelos` renderer and `@strudel/core` / `@strudel/webaudio`, it lets learners snap blocks to compose rhythmic beats, pentatonic or chromatic melodies, sound effects, structural containers, and time/audio modifiers while keeping visual playheads synchronized to audio playback.

Full product requirements, user goals, non-goals, and `ADR-01` through `ADR-07` live in [prd.md](../prd.md).

## Knowledge map

- [Musical parity ledger](plans/strudel-parity.md) and [local sound packs](sound-packs.md).

- [AGENTS.md](../AGENTS.md): concise entry point, command surface, and mandatory operating contract.
- [prd.md](../prd.md): product specification, block taxonomy, NFRs, and architectural decision records.
- [architecture.md](architecture.md): current implementation architecture, file inventory, and enforced dependency boundaries.
- [quality.md](quality.md): verification scorecard, bundle budget, and technical debt ledger.
- [reliability-security.md](reliability-security.md): ear-safety limiter, scheduler protection, trust-boundary parsing, COPPA privacy invariants, and offline telemetry.
- [review-and-planning.md](review-and-planning.md): proportionate review loop, planning template criteria, and `/kuskus harden` escalation.
- [.harness/manifest.json](../.harness/manifest.json): Kuskus schema v2 capability and verification manifest.
- [ci.yml](../.github/workflows/ci.yml) and [maintenance.yml](../.github/workflows/maintenance.yml): GitHub Actions verification and weekly maintenance drift workflows.
- [package.json](../package.json): canonical npm script interface.

## Task workflow

For every ordinary feature, bug fix, refactor, documentation, or configuration task:

1. Read [AGENTS.md](../AGENTS.md), this workflow section, [.harness/manifest.json](../.harness/manifest.json), and the relevant domain document (`architecture.md`, `reliability-security.md`, `quality.md`, or `prd.md`).
2. Inspect current code, callers, commands, tests, requirements, and any dirty/untracked user files before proposing edits.
3. Record the actual problem, observable acceptance criteria, non-goals, and smallest safe scope. Challenge unsupported assumptions before coding.
4. Identify the changed observable contract and affected boundaries. Reuse the cheapest existing check (`npx vitest run <file>`, `npm run check:arch`, `npm run check:invariants`, `npm test`, `npm run legibility`) that can falsify the contract. A check that does not reach the defect is not evidence, and required checks must not be weakened.
5. Apply strict TDD (`red -> green -> refactor`) for applicable behavior code: an existing failing behavior test satisfies the red step, and a new test file is not required if extending an existing suite covers the requirement. Derive expected behavior from requirements/contracts rather than reading the implementation back into the test.
6. Use proportionate verification (`npm run build`, `npm run legibility`, `npm run eval`) for UI, styling, PWA packaging, build config, and browser integration surfaces. Report browser smokes and journeys as such, never as strict TDD.
7. Broaden checks to integration boundaries and plausible regressions, then review the diff and report concrete pass, fail, skipped, or blocked evidence with actual scope and explicit unexercised surfaces.
8. Clean up only evidenced, in-scope slop with the smallest safe diff. Never delete tracked product code solely on heuristic unused-code findings.

### Verification decision rules

- **Guardrail controls:** any newly added deterministic guardrail supporting a correctness claim must reject a known-broken negative control and accept a valid positive control (`node scripts/verify-guardrails.mjs`).
- **Premise escalation:** if two consecutive fixes sharing one premise fail the same gate, stop and write down the premise plus an observation that distinguishes it from an alternative before attempting a third fix.
- **Trust boundaries:** parse untrusted external inputs (`#s=` URL hashes, `localStorage`, Blockly field JSON, `/samples/manifest.json`) at boundaries via existing validators (`validateStoredSongState`, `normalizeDrumGrid`, `normalizeMelodyNotes`) rather than duplicating checks inside leaf callers.
- **Conditional procedures:** activate codemods, multi-step migrations, 2–3 UI/architecture prototypes, data-shape audits, formal checks, or persistent plans (`docs/plans/<slug>.md`) only when their explicit condition holds; keep ordinary single-session tasks lightweight.

## Maintenance entry points

- `npm run doctor`: read-only fail-fast check across manifest/docs validity, static checks (`tsc --noEmit`, formatting, docs, architecture, invariants), and Vitest unit tests.
- `npm run gc`: read-only report scanning regenerable workspace artifacts (`workspace_cleanup`) and semantic drift (`entropy_control`). Pass `--apply-cleanup` only when removing explicitly regenerable output such as `dist/` or `.harness/sessions/`.
- `/kuskus reconcile`: rescan repository truth and align stale docs, architecture rules, and manifest state after a major stack or structural change.
- `/kuskus harden <failure>`: convert an observed failure into the smallest durable executable check (`scripts/` or `src/**/*.test.ts`) or contextual doc rule.
