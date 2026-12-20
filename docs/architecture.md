# Architecture Overview

## System layers

Strudel Block Studio uses a unidirectional reactive pipeline with vanilla TypeScript + CSS around a Blockly `zelos` workspace (`ADR-01`), direct AST-to-`Pattern` compilation without `eval()` (`ADR-02`), structured field serialization (`ADR-03`), and audio-timestamped SVG playhead sync (`ADR-04`):

1. **Workspace & State (`src/workspace/`)**: Block definitions, pastel Zelos theme, custom SVG + `DropDownDiv` editors (`FieldDrumGrid`, `FieldMiniPiano` supporting `2`/`4`/`8`/`16` step resolutions and `_` holds), 4 starter presets, 6 AST-evaluated Guided Missions (`missions.ts`), and `localStorage` + `fflate` `#s=` storage/persistence (`storage.ts`).
2. **Compiler (`src/compiler/`)**:
   - `pattern-ir.ts` reads connected blocks, expands referenced motifs and effects, checks estimated density and resolves sound IDs. Both compilers consume the same snapshot.
   - `ast-to-pattern.ts`: walks active connected `song_root` trees, applies clamped speed multipliers (`0.25x`–`8x`), injects `stepTicks(blockId, steps)` before outer time modifiers, filters UI/drag noise with a 150ms debounce, and retains the last valid `Pattern` on transient errors.
   - `ast-to-code.ts`: read-only Strudel code formatter for the "Peek at Code" drawer with explicit rest (`~`) and hold (`_`) tokens and zero `stepTicks` telemetry.
3. **Audio & Visual Sync (`src/audio/`)**:
   - `playhead-bus.ts`: dependency-free `requestAnimationFrame` bus compensating for `baseLatency + outputLatency` + Bluetooth sync offset, deduplicating per-block ticks, and mutating SVG playheads without triggering layout reflow.
   - `engine.ts`: lazy `AudioContext` unlock/resume, `Cyclist` scheduler wrapper, 4-beat optional metronome (`__metronome__`), limiter-routed celebration chime, split `_playhead` vs `_metronome` vs audio `onSchedule` routing, and permanent `MasterSafetyBus` (`DynamicsCompressorNode` + ceiling `GainNode`).
   - `recorder.ts`: client-side stereo PCM16 WAV clip exporter tapping post-limiter `safetyBus.masterGain` via inline `AudioWorkletNode` with `ScriptProcessorNode` fallback.
   - `samples.ts`: subpath-safe `/samples/manifest.json` loader, Web Audio synth registration, one-shot audition router, and legacy Phase 0 demo helper.
4. **Offline Telemetry (`src/telemetry/`)**:
   - `studio-telemetry.ts`: dependency-free structured logger, bounded span/log ring buffers, counters, `window.__STUDIO_TELEMETRY__` handle, and DOM `#studio-health` / `data-studio-health` health publisher.
5. **Composition Root & Styles (`src/main.ts`, `src/styles/`)**:
   - `src/library.ts` connects the IndexedDB pack store, temporary project sounds, preview and local Web Audio registration. `workspace/field-rows.ts` and `field-parameter.ts` host the extended editors.
   - `src/main.ts` wires Blockly, compiler, engine, recorder, playhead bus, autosaver, Guided Missions + confetti celebration, telemetry, toolbar controls, drawers, and `vite-plugin-pwa` offline registration.
   - `src/styles/theme.css` and `src/styles/dropdown-editors.css` provide responsive pastel layout and touch-friendly popup styles.

## Module inventory (`src/`)

| Path | Layer | Role |
| --- | --- | --- |
| `src/main.ts` | App Bootstrap | DOM wiring, workspace setup, preset/share flow, PWA SW registration, telemetry integration |
| `src/vite-env.d.ts` | Types | Vite client and `vite-plugin-pwa/client` ambient type declarations |
| `src/types/strudel.d.ts` | Types | Type declarations for `@strudel/core` and `@strudel/webaudio` APIs |
| `src/styles/theme.css` | Styles | Studio toolbar, responsive workspace host, code drawer, toast |
| `src/styles/dropdown-editors.css` | Styles | `DropDownDiv` custom drum grid and mini-piano editor styles |
| `src/workspace/theme.ts` | Workspace | Blockly `pastelZelos` theme and category styles |
| `src/workspace/blocks.ts` | Workspace | 12 starter and 22 additional `BLOCK_TYPES`, `STUDIO_TOOLBOX`, `INITIAL_WORKSPACE_STATE`, block registration |
| `src/workspace/field-drum-grid.ts` | Workspace | `FieldDrumGrid` 3-row (`bd`, `sd`, `hh`) matrix (`2/4/8/16` steps), swipe-to-paint, SVG playhead |
| `src/workspace/field-mini-piano.ts` | Workspace | `FieldMiniPiano` pentatonic/chromatic note sequencer (`2/4/8/16` steps, `~` rest, `-` hold), SVG playhead |
| `src/workspace/presets.ts` | Workspace | 4 curated starter songs (`happy-pop`, `sleepy-lullaby`, `8bit-adventure`, `silly-jungle`) |
| `src/workspace/missions.ts` | Workspace | Pure AST Guided Missions evaluator (`beat-maker` through `studio-producer`) |
| `src/workspace/storage.ts` | Workspace | `localStorage` autosave/missions/sync offset persistence and `fflate` `#s=` URL codec |
| `src/compiler/ast-to-pattern.ts` | Compiler | Direct Blockly AST -> `@strudel/core` `Pattern` compiler + `LivePatternCompiler` |
| `src/compiler/ast-to-code.ts` | Compiler | Read-only Strudel code emitter for the Peek at Code drawer |
| `src/audio/engine.ts` | Audio | `AudioEngine`, `MasterSafetyBus`, `wireSuperdoughToSafetyBus`, `createMetronomePattern`, `scheduleCelebrationChime` |
| `src/audio/recorder.ts` | Audio | Post-limiter stereo PCM16 WAV recorder & encoder (`AudioClipRecorder`, `encodePcm16Wav`) |
| `src/audio/samples.ts` | Audio | `loadLocalSamples`, `resolveSamplesBaseUrl`, `auditionSound`, `auditionNote`, `createPhase0TestPattern` |
| `src/audio/playhead-bus.ts` | Audio / Sync | `PlayheadBus` rAF queue and global field registration helpers |
| `src/telemetry/studio-telemetry.ts` | Telemetry | Offline structured logs, metrics, spans, and `#studio-health` DOM publisher |

## Dependency boundary matrix (enforced by `scripts/check-architecture.mjs`)

| Source module group | Allowed internal imports | Forbidden imports |
| --- | --- | --- |
| `src/telemetry/*.ts` | None | `blockly`, `@strudel/*`, `../audio/*`, `../compiler/*`, `../workspace/*`, `../main.ts` |
| `src/audio/playhead-bus.ts` | None | `blockly`, `@strudel/*`, any relative sibling or parent module |
| `src/audio/*.ts` | `./playhead-bus.ts`, `./samples.ts`, `../telemetry/*` | `blockly`, `../workspace/*`, `../styles/*`, `../main.ts`, `../compiler/*` (except tracked debt below) |
| `src/compiler/*.ts` | Workspace definitions, structure, sound selection, field data, local compiler modules, `../telemetry/*` | `@strudel/webaudio`, `../audio/*`, `../styles/*`, `../main.ts`; `ast-to-code.ts` also forbids `@strudel/core` |
| `src/workspace/blocks.ts`, `presets.ts`, `theme.ts` | Sibling workspace files only | `@strudel/core`, `@strudel/webaudio`, `../audio/*`, `../compiler/*`, `../styles/*`, `../main.ts` |
| `src/workspace/field-*.ts`, `storage.ts` | Sibling workspace files, `../audio/playhead-bus.ts`, `../audio/samples.ts`, `../audio/engine.ts` (`DEFAULT_BPM`), `../compiler/ast-to-pattern.ts` (`shouldRecompileForEvent`) | `@strudel/core`, `@strudel/webaudio`, `../styles/*`, `../main.ts` |
| `src/main.ts` | Composition root (any layer, including `src/styles/*.css`) | External runtime URLs |

**Tracked boundary exception:** `src/audio/samples.ts` imports `stepTicks` from `../compiler/ast-to-pattern.ts` solely for legacy `createPhase0TestPattern()` used by `src/audio/engine.test.ts`. See [quality.md](quality.md) for its retirement plan.

## Architectural Decision Records

All foundational decisions (`ADR-01` through `ADR-07`) are documented in [prd.md §6](../prd.md#6-key-architecture--product-decisions-adrs).

## Musical extensions

`src/workspace/operations.ts` supplies the menus and allowed operation names. `src/compiler/pattern-ir.ts` resolves slots, bounds expansion and normalizes arguments for playback and code export. Custom chord shapes belong to the workspace. Voice leading uses local progression state. The library passes only selected local files through `src/workspace/bank-folder.ts` to audio registration. Networked catalog preparation and browser comparison fixtures live under `scripts/` and are excluded from the PWA.
