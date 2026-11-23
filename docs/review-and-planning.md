# Review Loop, Execution Planning & Hardening

## Proportionate review loop

For any non-trivial change (compiler rules, audio engine, custom Blockly fields, storage codecs, architecture/check scripts, or multi-file feature work), follow this sequence before reporting completion:

```text
implementation
  -> local deterministic verification (targeted unit tests + npm run check + npm test)
  -> independent or primary-agent review (against acceptance criteria, boundaries, invariants, and diff minimalism)
  -> feedback resolution (fix findings, extend regression tests/guardrails)
  -> final verification (re-run affected tests, npm run build, npm run doctor, and npm run eval for runtime/UI changes)
```

For trivial edits (typos, single-line doc updates), primary-agent inspection plus `npm run check` suffices without spawning extra workers.

### Review checklist

- Does the diff satisfy the stated observable acceptance criteria and non-goals with the smallest safe change?
- Are dependencies strictly obeying the layer rules in [architecture.md](architecture.md)?
- Do new or changed behavior tests derive expected results from requirements/contracts (not tautological mirrors of implementation code) and fail if the promised behavior breaks?
- Were browser/runtime claims verified via `npm run legibility` or `npm run eval` rather than inferred from unit tests or file existence?
- Are any unexercised surfaces (for example, iOS Safari touch/audio hardware) explicitly disclosed?

## Execution planning policy

- **Keep trivial work out of the repository.** Single-session bug fixes or small features do not create persistent plan files.
- **When to write a persistent plan:** use `docs/plans/<slug>.md` only for complex migrations, multi-session milestones (such as Phase 4 Guided Missions in [prd.md §7](../prd.md#7-implementation-plan)), or major architectural changes.
- **Required plan structure:** every plan under `docs/plans/` must include these exact sections and stay updated with real progress and verification evidence:

```markdown
# Goal
# Acceptance criteria
# Scope / non-goals
# Current state
# Plan
# Progress
# Decisions
# Verification
# Remaining risks
```

## Hardening recurring failures (`/kuskus harden`)

When a defect or operational failure recurs:

1. Reproduce the failure safely (or document why reproduction is blocked).
2. Classify the gap (`knowledge`, `verification`, `architecture-boundary`, `domain-invariant`, `observability`, `agent-legibility/tooling`, or `review`).
3. Prefer extending an existing executable guardrail (`scripts/check-architecture.mjs`, `scripts/check-invariants.mjs`, `scripts/check-docs.mjs`, or `src/**/*.test.ts`) over adding prose to [AGENTS.md](../AGENTS.md).
4. Validate the guardrail against a negative control (known broken case) and positive control (valid case) via `node scripts/verify-guardrails.mjs` or Vitest.
5. Keep [.harness/manifest.json](../.harness/manifest.json) aligned with any new check or artifact.
