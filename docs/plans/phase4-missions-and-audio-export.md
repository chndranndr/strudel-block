# Goal

Deliver Phase 4 Guided Missions with visual/audio celebrations (Track B) and client-side WAV audio clip export (Track C), adhering strictly to the 4-layer architecture in [architecture.md](../architecture.md), COPPA offline invariants in [reliability-security.md](../reliability-security.md), and the roadmap in [prd.md §7](../../prd.md#7-implementation-plan).

# Acceptance criteria

1. **Guided Missions (`src/workspace/missions.ts`, `src/workspace/storage.ts`, `src/main.ts`):**
   - Evaluates 6 kid-friendly missions (`beat-maker`, `speed-wizard`, `storyteller`, `rhythm-pro`, `surprise-twist`, `studio-producer`) strictly across active blocks connected to `song_root` (ignoring floating/disabled/all-silent blocks).
   - Persists completed mission IDs in `localStorage` (`strudel-block-studio:missions:v1`) with strict allowlist validation and supports clearing progress via **Reset**.
   - Renders a touch-friendly (`>= 44px`) **Missions `N/6`** toggle in the toolbar opening a collapsible drawer (mutually exclusive with **Peek at Code**).
   - Celebrates newly earned missions (on live user edits only, never initial load) with a lightweight CSS confetti burst (respecting `prefers-reduced-motion: reduce`), toast notification, and `scheduleCelebrationChime()` routed through `MasterSafetyBus`.
2. **Save Song as WAV (`src/audio/recorder.ts`, `src/main.ts`):**
   - Taps `safetyBus.masterGain` post-limiter without interrupting normal playback, encoding stereo 16-bit PCM WAV completely offline (`encodePcm16Wav` / `encodeWavBlob`).
   - Supports `AudioWorkletNode` (via inline Blob URL, zero external network fetches) with `ScriptProcessorNode` fallback, capturing 2 loops (`computeLoopDurationSeconds`, capped at 30s) or manual early stop via **Save WAV**.
3. **Observability & Verification:**
   - Exposes `missionCompleteCount`, `audioExportCount`, and `audioExportErrorCount` metrics plus `audio.export_wav` telemetry span in [studio-telemetry.ts](../../src/telemetry/studio-telemetry.ts).
   - Passes `npm run check`, `node scripts/verify-guardrails.mjs`, `npm test`, `npm run build`, `npm run legibility`, `npm run eval`, and `npm run doctor`.

# Scope / non-goals

- **In scope:** Track B (Guided Missions, persistence, drawer UI, confetti & limiter-routed chime) and Track C (offline post-limiter WAV clip recorder & download button).
- **Non-goals (deferred):** Track A (Drum Kit switcher on `drum_grid`), MP3/AAC encoding, cloud song uploads, or user accounts.

# Current state

- Phases 0–3 and the MVP Ship & QA checklist are complete on `main` (42 Vitest tests and 14 browser evaluation gates passing prior to Track B + C).
- Telemetry (`src/telemetry/studio-telemetry.ts`), safety limiter (`src/audio/engine.ts`), and custom field validators (`field-drum-grid.ts`, `field-mini-piano.ts`) are operational.

# Plan

1. Write failing TDD unit tests first for mission evaluation (`src/workspace/missions.test.ts`), mission persistence (`src/workspace/storage.test.ts`), WAV encoding/capture (`src/audio/recorder.test.ts`), and celebration chime (`src/audio/engine.test.ts`).
2. Implement `src/workspace/missions.ts`, extend `src/workspace/storage.ts`, add `scheduleCelebrationChime` / `playCelebrationChime()` to `src/audio/engine.ts`, and implement `src/audio/recorder.ts`.
3. Extend `StudioMetrics` in `src/telemetry/studio-telemetry.ts` and wire the **Missions** drawer, confetti burst, and **Save WAV** export flow in `index.html`, `src/styles/theme.css`, and `src/main.ts`.
4. Extend `scripts/eval-journeys.mjs` with end-to-end Guided Missions and WAV Export browser journeys, update `docs/architecture.md`, `docs/quality.md`, and `docs/reliability-security.md`, and run full verification.

# Progress

- **Track B (Guided Missions & Celebrations):** Implemented pure AST evaluator (`src/workspace/missions.ts`), `localStorage` persistence (`src/workspace/storage.ts`), `scheduleCelebrationChime` / `playCelebrationChime()` routed via `MasterSafetyBus` (`src/audio/engine.ts`), collapsible **Missions `N/6`** drawer & CSS confetti burst (`index.html`, `src/styles/theme.css`, `src/main.ts`), and `missionCompleteCount` telemetry (`src/telemetry/studio-telemetry.ts`).
- **Track C (Save Song as `.wav`):** Implemented post-limiter stereo PCM16 capture & encoder (`src/audio/recorder.ts`) using inline `AudioWorkletNode` + `ScriptProcessorNode` fallback (`DEFAULT_EXPORT_LOOPS = 2`, 30s max), wired **Save WAV** (`#btn-export-wav`) in `src/main.ts`, and added `audioExportCount` / `audioExportErrorCount` / `audio.export_wav` telemetry.
- **DropDownDiv workspace bounds fix:** Implemented and tested `clampDropDownInWorkspace()` (`src/workspace/field-drum-grid.ts`, `src/workspace/field-mini-piano.ts`, `src/workspace/fields.test.ts`) plus `transition: opacity 0.12s ease !important` (`src/styles/dropdown-editors.css`) so multi-row toolbars never overlap editor pads.
- **Docs & End-to-End Evaluation:** Updated `docs/architecture.md`, `docs/reliability-security.md`, `docs/quality.md`, and added `journey_guided_missions` + `journey_wav_audio_export` to `scripts/eval-journeys.mjs`.

# Decisions

- Record **2 loops (8 beats)** capped at 30 seconds by default for **Save WAV** to keep clip exports fast and memory-light on mobile/tablet browsers while cleanly supporting early manual stop.
- Capture post-limiter (`safetyBus.masterGain`) via inline `AudioWorkletNode` with `ScriptProcessorNode` fallback instead of `MediaRecorder` WebM so exports produce universally playable `.wav` files with guaranteed peak safety.

# Verification

- Executed full verification suite after final edits (`npm run build`, `npm run check`, `node scripts/verify-guardrails.mjs`, `npm test`, `npm run legibility`, `npm run eval`, `npm run doctor`, `npm run gc`):
  - `npm test`: 9 test files, 51 tests passing (`missions.test.ts`, `storage.test.ts`, `engine.test.ts`, `recorder.test.ts`, `fields.test.ts`, compiler, playhead bus, and telemetry tests).
  - `npm run build`: `tsc --noEmit` + Vite PWA build succeeded (`dist/sw.js` + `dist/manifest.webmanifest`).
  - `npm run eval`: All 16 Full-profile evaluation gates passing (including `journey_custom_field_editing`, `journey_guided_missions`, and `journey_wav_audio_export`), with zero console/page/log/dialog errors.

# Remaining risks

- Physical iOS Safari download/share sheet UX for generated `blob:` `<a download>` WAV links should be spot-checked on device alongside the existing [quality.md](../quality.md#manual-device-release-qa-checklist) checklist.
- Track A (Drum Kit switcher) remains queued as a follow-up enhancement.
