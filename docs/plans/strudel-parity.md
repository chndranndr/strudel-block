# Goal

Enable visual composition with the musical behavior of the pinned Strudel release. Keep the existing 12 starter blocks usable alongside the extended toolbox. This is the implementation ledger for phases 3.5 through 3.9.

# Acceptance criteria

Every required musical capability must have a reference, a visual equivalent, a deterministic test or documented statistical comparison, and evidence for playback and code generation. The final gate also requires offline operation, bounded scheduling, post-limiter WAV capture, cross-device persistence and physical device checks. Do not count a sound substitution as a timbre match.

# Scope / non-goals

Use the stable packages pinned at implementation start. Core, pattern, tonal and the test-only mini parser use 1.3.0. Webaudio uses 1.4.0. The lockfile records exact sources. Keep arbitrary JavaScript, remote sample loading, MIDI and OSC outside the studio. Preserve the 15 local samples and the 5 MiB app and 2 MiB bundled sample budgets.

# Current state

Phase 4 remains gated. The toolbox has 42 blocks. Run `npm run parity:inventory` to inspect the pinned core, pattern, tonal, mini and webaudio exports and public Pattern properties in `.harness/artifacts/strudel-inventory.json`. The audit records 1,668 identity groups, classifies individual names, resolves control aliases and flags 28 canonical control names without an explicit mapping. The report lists five display or analysis controls, eleven MIDI, timecode or routing controls, three dynamic source controls and nine unused FM source-zero entries. They remain visible in the audit. The `reviewByFamily` lists group unresolved names across re-exports. The family labels for other exports identify candidates for review. They do not certify musical coverage. Re-exports, partial mappings and helpers make raw counts unsuitable for a parity percentage. Newly encountered uncategorized pattern operations fail the audit.

## Reference checks

- `src/compiler/reference.test.ts` compares four cycles of onset, duration and event values for both endpoints of each of the 327 numeric controls and the default settings of all 74 transforms. The reference uses direct Strudel calls on a mini-notation melody. The suite also covers 180 menu values across 29 settings, 14 combiners and ten indexed selectors at two rates, seven signal generators, binary rhythm placement, bipolar waves and exponential ranges. The code drawer is checked for method names and selected arguments. Event agreement alone cannot demonstrate an audible effect in Web Audio. Arbitrary generated code is never executed.
- **Chord** offers all 219 dictionary/symbol pairs from the six pinned dictionaries. Choose a root, shape, instrument, anchor pitch and octave, alignment and offset. Chain blocks in Play One After Another for progressions. Tests compare every shape on D at A4 and all six alignment modes on Dm7. Bass mode extracts the root at the selected octave. Define up to eight variants per custom chord slot with ascending semitones. Voice lead selects nearby voicings through a progression within a chosen range and exports the selected notes. Degree-based harmony supports scale-step transposition.
- `npm run parity:audio` builds a disposable browser fixture. Both the visual score and an independently constructed Strudel pattern run through the pinned Web Audio output and the studio limiter at 44.1 kHz for one to six cycles at one cycle per second. The 83 cases include all 15 bundled samples, the 16 synth choices, two synthesized drums, indexed and pitched packs, selected controls, binary rhythm, bass root, scale transposition, indexed squeeze, bipolar filter, slice, reverse, Dm7, voice leading, a six-cycle arrangement, FM, compression, stretch and effect tails. The report is `.harness/artifacts/audio-parity.json`.
- For 81 cases the gate checks every stereo PCM16 value within one quantization unit, rejects silence and clipping, and requires audible second-half energy for delay, release and room. The fixture seeds page randomness and waits for the generated reverb impulse. The vocal filter requires at most one unit for the first 330 ms, a maximum of 16 across the render and RMS error below one unit. A repeated direct render records release variation. SuperSaw randomizes phases inside its worklet. Across 16 renders per side, the mean fundamental must be within 5 Hz of C4 and within 4 Hz of the reference. Mean RMS and second-half RMS must be within 20% and 25% of the reference respectively. These are test tolerances, not perceptual equivalence guarantees.
- The post-limiter reference shares the audio engine and assets with Studio. This isolates compiler differences. It cannot establish equivalence with a separate REPL master chain, all possible tails or arbitrary effect combinations.
- The optional offline checks cover six pinned collections. See [the folder workflow](../sound-packs.md#full-offline-banks). The decode report is `.harness/artifacts/bank-audio.json`. The per-mapping report in `.harness/artifacts/bank-renders.json` compares stereo PCM16 against an independent single-recording registration. The fixture holds a single event on each side for the decoded duration rounded up to a whole second. This extends event duration without changing playback rate. The full run covered 4,558 unique mappings and 16,921 seconds per side, with a longest window of 45 seconds and a maximum absolute PCM16 difference of zero. Each comparison requires nonzero signal, no clipping and at most one unit of error. This checks sample selection at the specified root and variant. Pitch interpolation between recorded roots and variations in live scheduling are outside this check.
- `npm audit` and `npm audit --omit=dev` reported zero findings after overriding Workbox Build's glob dependency to 14.0.9. Recheck the override when Workbox changes. The PWA build and offline journey exercise this dependency.

# Plan

1. **3.5** Compare timing, parameter values, code and storage against the pinned baseline. Keep a shared score between playback and Peek at Code.
2. **3.6** Register sounds locally, support pack installation, resolve missing sounds at playback, and preserve original IDs across transfers.
3. **3.7** Extend rhythmic structure, pitched rows and harmony. Keep starter fields for existing projects.
4. **3.8** Extend signals, transformations and effects. Check combinations and density before querying audio.
5. **3.9** Add named references, reusable visual transforms, track controls and arrangements. Complete the remaining comparisons before proceeding to Phase 4.

# Progress

| Domain | Reference example | Visual path | Evidence and remaining work |
| --- | --- | --- | --- |
| Timing | `cat(s("dog"), silence, s("bell"))` | Play One After Another with an empty group | Onsets at cycles 0, 2 and 3 and exported rest tested |
| Melody and accents | `note("~ c4 _ ~ e4 _ g4 _")` | Mini Piano with holds plus Drum Beat | Four cycles compared against independent mini parser in reference.test.ts |
| Euclidean rhythm | `s("dog(3,8)")` | Spread 3 over 8 | Four cycles compared against mini parser |
| Structure | `timeCat([2,a],[1,silence],[1,b])` | Fit into one cycle + Hold + Rest | Weighted events, alignment, polymeter, step sequencing and indexed picks tested. Arbitrary nested notation still needs fixtures |
| Instruments | `note("c4").s("sine")` | Melody or Piano roll + Synth | Synth and stock sample render fixtures pass. Offline folder checks cover 848 sounds and 4,485 decoded files |
| Drums | `stack(s("clap ~ clap"),s("~ shaker ~ ~"))` | Drum machine with 3 and 4 steps | Per-row timing, probability endpoints, mute and solo tested. Optional kits stay outside the bundle |
| Harmony | `n(2).scale("C4:major")` | Degree, scale, voices, inversion and arp | Degree triads, inversion and the six Chord dictionaries tested. Custom variants and voice leading covered by targeted fixtures |
| Signals | `sine.range(300,3000).slow(4)` | Low pass wave editor or connected signal | Four cycles, math and reload tested. Visual editing covers periodic waves on the filter and numeric controls |
| Effects | `s("dog").delayfeedback(0.9).pan(0.5)` | Numeric control or wave | Event endpoints and selected PCM and tail checks pass. Extended routing and compressor equivalence remain open |
| Sampling | `s("dog").slice(4,1).speed(-1)` | Transform inside reverse sample | Event boundaries tested. Slice, reverse and stretch render fixtures included |
| Generative music | `s("dog").degradeBy(0.5)` | Chance, choose, random wave and transforms | Probability extremes tested. Weighted endpoints and a repeatable 256-cycle distribution tested. Broader randomness comparisons remain |
| Reuse | `stack(a,a.gain(0.25))` | Define + Use and Define effect + Input music | Gain, cycles, circular references, expansion, track solo and repeated sections tested. Slots are predefined |
| Export | `s("marimba")` during fallback | Library, Share, Save project, Peek at Code, Save WAV | Browser tests cover install/reload/removal and a 440 Hz PCM16 recording. Offline project open and re-export preserve included WAV bytes in a browser test. Physical iOS and Android are excluded from this verification run |

# Decisions

The workspace stores the requested instrument. Compilation resolves it to a playable local sound. Both export paths follow the current playback choice. The destination REPL needs matching samples for identical sound. Portable projects carry only referenced CC0 samples. Private and unavailable sounds remain references. Import details are in [Sound packs](../sound-packs.md).

The compiler rejects cyclic definitions, excessive nesting and estimated expansion over 4096 units. This provisional bound limits pattern construction. It does not measure simultaneous voices or guarantee real-time performance on a tablet.

# Verification

Run `npm run parity:inventory`, `npm run parity:audio`, `npm run check`, `node scripts/verify-guardrails.mjs`, `npm test`, `npm run build`, `npm run legibility`, `npm run eval` and `npm run doctor`. Use [composition tests](../../src/compiler/composition.test.ts), [reference tests](../../src/compiler/reference.test.ts), [sound tests](../../src/workspace/sound-library.test.ts) and [browser journey](../../scripts/parity-journey.mjs) for focused regressions.

# Remaining risks

Review remaining operations individually, including variable-length step sequences, function-valued selectors, custom signals and tonal registry helpers. Test nested arrangements, extreme settings, effect tails beyond the source duration and alternate pitch selection against independent references. Keep Phase 4 gated until the remaining musical capabilities have evidence. Test latency, memory, offline reload, WAV downloads and file import on physical tablets. Before rolling back to the v1 reader, preserve a v2 file export. Old releases cannot read v2 blocks.
