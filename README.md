<div align="center">

# 🎹 Strudel Block Studio

**Snap blocks together. Press Play. Hear what changes.**

A visual music studio for kids ages 6–11, parents, and teachers.
Make a song without typing code, then peek at the Strudel patterns behind the music.

[Get started](#run-locally) · [Try a remix](#remix-challenge) · [Sound pack guide](docs/sound-packs.md) · [Documentation](docs/index.md)

![8-Bit Adventure playing at 136 BPM, with drum and melody blocks on the left and the corresponding Strudel code on the right.](docs/images/studio.png)

*8-Bit Adventure · 136 BPM · Two chiptune melodies, a drum beat, and a hint of laser.*

</div>

## Remix challenge

**Can you change the sound of the drums every four loops while keeping the melody the same?**

1. Choose **8-Bit Adventure** from the song menu and press **Play**.
2. Find the purple **Every 4 Loops do 2x Faster** block. Listen for the moment the drums double in speed.
3. Switch **2x Faster** to **Underwater**. Leave both **Melody** blocks where they are.
4. Open **Peek at Code** and look for `.every(4`. What do you think you'll hear if you change the 4 to a 2 in the purple block?

Only the drums change because **Drum Beat** is the only block inside the purple one. Try moving a melody inside it, too, and listen for the difference.

## From a beat to a song

| Want to… | Try this |
| --- | --- |
| Build a beat | Tap the dots in **Drum Beat**. For longer patterns, use the drum machine with up to 16 rows and 32 steps. |
| Play a chord | Open **Piano roll** and turn on C4, E4, and G4 in the same column. Together they make a C major chord. |
| Design a sound | Pick a waveform in **Synth**, then adjust *attack* and *release* to hear how each note fades in and out. |
| Arrange a song | Use **Play Together** to layer sounds and **Play One After Another** to play them in sequence. |
| Learn as you play | Open **Missions** for six guided challenges. |

## Run locally

Install **Git** and **Node.js 24** with npm, then run these commands in your terminal.

```sh
git clone https://github.com/chndranndr/strudel-block.git
cd strudel-block
npm ci
npm run dev
```

Open the local URL printed by Vite and press **Play** to enable audio.

### Use Studio offline in the classroom

Run `npm run build` followed by `npm run preview`. Open the preview URL and wait for the **Ready to play offline!** message. Before class, disconnect from the internet and reload the page in the same browser to check that everything works.

Studio includes **15 built-in samples** and requires no account. Open **Library** to add sounds. The [sound pack guide](docs/sound-packs.md) explains how to install local WAV packs or open the optional collection of 848 sounds. The full collection is about 2.82 GB.

## Save and share

- **Share** creates a link to your block arrangement. Anyone opening it needs the same extra samples to hear the song as you do.
- **Library → Save project** creates an editable `.studio` file. It includes samples your song uses from packs marked CC0. For private samples and local bank folders, the file stores only references.
- **Save WAV** creates an audio recording you can play outside Studio.

## For developers

[Blockly](https://github.com/google/blockly) powers the visual editor. A TypeScript compiler turns the blocks into [Strudel](https://strudel.cc/) patterns for playback and generates the code shown in **Peek at Code**. Audio passes through a limiter before it reaches the speakers or the WAV recorder.

| Command | Purpose |
| --- | --- |
| `npm run check` | Check types, formatting, documentation, and architecture boundaries. |
| `npm test` | Run unit tests with Vitest. |
| `npm run build` | Build the static PWA in `dist/`. |
| `npm run legibility` | Check the built app for layout issues, accessibility problems, and browser errors. |
| `npm run eval` | Test user journeys, offline behavior, and bundle size. |
| `npm run parity:inventory` | Map Strudel operations to visual blocks. |
| `npm run parity:audio` | Compare audio rendered from blocks with reference Strudel patterns. |

**Project status** — Musical parity with Strudel is still under test. The [implementation ledger](docs/plans/strudel-parity.md) tracks coverage, audio tolerances, and remaining gaps.

[Architecture](docs/architecture.md) · [Quality and testing](docs/quality.md) · [Audio safety and privacy](docs/reliability-security.md) · [Contributor guide](AGENTS.md)
