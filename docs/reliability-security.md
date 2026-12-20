# Reliability, Audio Safety, Security & Observability

## Audio & ear safety

1. **Mandatory Master Safety Bus (`src/audio/engine.ts`, `src/audio/recorder.ts`)**:
   - `createMasterSafetyBus(ctx)` chains `DynamicsCompressorNode` (`threshold: -6 dB`, `knee: 6 dB`, `ratio: 16:1`, `attack: 0.002s`, `release: 0.15s`) into a ceiling `GainNode` (`gain: 0.8`) before `ctx.destination`.
   - `wireSuperdoughToSafetyBus()` reroutes Strudel/Superdough's `output.destinationGain` into `safetyBus.input` and wraps `output.initializeAudio()` so internal resets cannot bypass the limiter.
   - `scheduleMetronomeClick()` and `scheduleCelebrationChime()` also connect directly into `safetyBus.input`.
   - `AudioClipRecorder` taps post-limiter `safetyBus.masterGain` completely client-side so exported `.wav` clips preserve ear-safety limiting.
   - Enforced mechanically by `scripts/check-invariants.mjs` (`threshold <= -3`, `ratio >= 10`, `masterGain <= 0.85`).
2. **Autoplay Unlock**:
   - `unlockAudioContextSync()` creates and resumes `AudioContext` synchronously inside Play button and pad-tap gesture handlers (`ADR-05` / Risk Table in `prd.md`).

## Scheduler & visual playhead stability

- **Speed clamping (`src/compiler/ast-to-pattern.ts`)**: nested `speed_modifier` and `every_modifier` factors clamp between `MIN_SPEED_MULTIPLIER = 0.25` and `MAX_SPEED_MULTIPLIER = 8` to prevent scheduler stalls.
- **Debounced compilation & error retention**: `LivePatternCompiler` ignores UI/viewport/drag noise, debounces recompilation by `150ms`, and retains `lastValidPattern` inside `try/catch`.
- **Single-rAF `PlayheadBus` (`src/audio/playhead-bus.ts`)**: drains due ticks against `ctx.currentTime - (baseLatency + outputLatency) - offset`, deduplicates per block, flushes on `visibilitychange`, hot-swap, and stop, and never invokes `getBBox()` inside `setActiveStep()`.

## Security & child privacy (COPPA)

- **No `eval()` or dynamic code execution**: patterns are constructed from `@strudel/core` TypeScript primitives; `scripts/check-invariants.mjs` rejects `eval(` and `new Function` in production `src/`.
- **Strict untrusted boundary parsing (`src/workspace/storage.ts`)**: `decodeSongFromHash()` and `loadSongFromLocalStorage()` enforce `MAX_ENCODED_HASH_LENGTH = 16384`, `MAX_DECOMPRESSED_JSON_BYTES = 200000`, `MAX_BLOCK_NESTING_DEPTH = 64`, `CORE_BLOCK_TYPES` allowlisting, and `clampStudioBpm()` (`60–150`). `FieldDrumGrid` and `FieldMiniPiano` normalize untrusted matrix/note values through `normalizeDrumGrid()` and `normalizeMelodyNotes()`.
- **Zero external runtime network calls**: no third-party analytics, CDNs, accounts, or PII. Enforced mechanically across `src/` and `index.html` by `scripts/check-architecture.mjs` and `scripts/check-invariants.mjs`. All 15 sample assets live under `public/samples/`.

## Local offline observability (`src/telemetry/studio-telemetry.ts`)

Because this is a COPPA-aligned offline static SPA, telemetry stays 100% local in memory and DOM with zero network transmission:

- **Structured logs**: bounded ring buffer (`maxLogs = 200`) with `{ seq, ts, level, component, event, data? }`; `warn` and `error` mirror through a single `consoleSink`. Raw `console.*` calls elsewhere in production `src/` are rejected by `scripts/check-invariants.mjs`.
- **Metrics**: `bootstrapMs`, `compileCount`, `compileErrorCount`, `lastCompileMs`, `presetLoadCount`, `shareCount`, `missionCompleteCount`, `audioExportCount`, `audioExportErrorCount`, `playbackStartCount`, `playbackStopCount`, `auditionCount`, `auditionErrorCount`, `blockCount`, and `connectedRootCount`.
- **Spans**: bounded ring buffer (`maxTraces = 100`) timing `studio.bootstrap`, `song.apply_state`, `pattern.compile`, `song.share`, `transport.play`, `transport.stop`, `audio.audition`, and `audio.export_wav`.
- **Machine-readable health signal**:
  - `document.documentElement.dataset.studioHealth` (`"booting" | "ready" | "degraded"`)
  - `<script id="studio-health" type="application/json">` in `<head>`
  - `window.__STUDIO_TELEMETRY__.getHealth() / getMetrics() / getLogs() / getTraces() / getSnapshot()`

## Versioned scores and packs

The v2 reader accepts v1 and unversioned workspaces. Both sides of the URL codec enforce the same length and decoded size budgets. Imported rows pass through the same shape checks as the fields. The compiler limits reference expansion, conditional speed and estimated density before querying the scheduler. Local WAV packs have strict PCM and size checks. See [sound packs](sound-packs.md) for limits and licensing. There are no external sample URLs or automatic downloads.

### Optional bank directory

Only the development script `scripts/parity-banks.mjs` fetches the pinned upstream collections. The PWA requires an explicit directory selection, resolves manifest names against selected File objects and registers local blob URLs. The reader rejects duplicate filenames, missing clips, remote paths, oversized entries and invalid pitch maps. Browser selection does not recheck Git blob IDs. Use the verified mirror for reference comparisons. The folder is excluded from portable exports and service worker caches.

Control expressions coerce invalid numeric results to zero before clamping. Tempo events stay within 0.25–0.625 cycles per second. Bytebeat expressions and dynamic source code stay outside the visual operation lists.
