# Local sound libraries

Open **Library** to search and audition installed sounds, install a local JSON pack, or import a Studio project. Choose an installed sound in Melody, Piano roll, or a Drum machine row. Change kit remaps existing drum rows without changing the rhythm. Removing a pack keeps references in the song and uses Marimba for notes or Kick for drum rows until the matching version is installed again.

## Pack format

A pack is a UTF-8 JSON file. Replace the placeholder with a base64 string containing a complete WAV file.

```json
{
  "v": 1,
  "id": "bells",
  "version": 1,
  "license": "private",
  "sounds": {
    "gong": "BASE64_WAV"
  }
}
```

Use lowercase ASCII letters and digits for IDs. Start with a letter and use at most 24 characters. Versions range from 1 to 999999. A pack holds 1 to 64 WAV clips in total and up to 8 MiB of encoded data. Each WAV must have a standard 44-byte PCM16 header, one or two channels, 8–96 kHz and at most 30 seconds. A single WAV string uses C4 as the root. Use a new version for changed files. The local catalog accepts up to 32 packs and 24 MiB of JSON.

To make a private test pack in PowerShell from the existing bell sample, run this from the repository root. Choose a new output filename if the example file already exists.

```powershell
$wav = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path 'public/samples/bell.wav').Path))
@{ v = 1; id = 'bells'; version = 1; license = 'private'; sounds = @{ gong = $wav } } |
  ConvertTo-Json | Out-File -Encoding utf8 -NoClobber -FilePath 'bells.json'
```

No remote links, paths or scripts are used.

## Variants and pitched banks

A sound can also be a list of one-shot recordings or a map of pitch names to lists. Use lowercase notes a–g, optional # or b, and an octave from 0 through 8. The following example replaces the `sounds` object in the pack above. Each placeholder represents a different complete WAV.

```json
{
  "kick": ["KICK_SOFT", "KICK_HARD"],
  "keys": {
    "c3": ["LOW_PIANO"],
    "f#4": ["HIGH_SOFT", "HIGH_HARD"]
  }
}
```

Strudel picks the nearest recorded pitch and transposes it to the played note. Wrap the instrument or drum block in Transform, choose **n** and set **index** to 1 for the second recording. Index starts at 0 and supports up to 255. Parts does not limit n. In older builds Parts capped n, so review saved songs that set index above Parts minus one.

## Transfer

**Share** carries the original sound references. **Save project** creates a JSON file with a `.studio` extension, a versioned song and the referenced sounds from packs marked `CC0-1.0`. Mark a pack CC0 only when the samples are actually released under those terms. The app relies on the pack declaration. Private sounds are excluded. A referenced sound includes all its variants and roots. Project assets are scoped to the open project. An embedded pack temporarily replaces the entire installed pack with the same ID and version so that private clips cannot inherit a project license. Install the corresponding pack for continued access after a page reload. The project size limit is 24 MiB.

**Peek at Code** and **Save WAV** use the active sound. If you copy code to a different REPL, supply the same sounds under the same names. The app does not upload audio.

## Full offline banks

In **Library**, choose **Open offline banks** and select the entire `.harness/artifacts/strudel-banks` directory, including `studio-banks.json`. This folder contains about 2.82 GB. Choose the directory again after a page reload. **Close offline banks** releases the selection. Songs store bank names and indices. Share links and portable projects leave the recordings on your computer. A recipient needs the same folder for the same sound.

The folder covers the six manifests in the [pinned dough-samples catalog](https://github.com/felixroos/dough-samples/tree/9eacfc86ec4393e68a463ff52b01c19cfaa77f38). These are tidal-drum-machines, piano, Dirt-Samples, EmuSP12, vcsl and mridangam. Check the individual collections' licenses before sharing recordings. This optional folder is ignored by Git and excluded from the app bundle.

Developers can run `npm run parity:banks` for the remote manifest and file inventory. Add `-- --download` to fetch missing recordings and verify each local file against the size and Git blob ID at the pinned revisions. The script repairs eight VCSL Tom1 paths and retains both variants of the case-colliding B2 root in dantranh. The catalog has 848 sounds, 4,558 root/index mappings and 4,485 unique files. The browser validates the folder structure and sizes locally. File identity verification belongs to the download command.

Run `npm run parity:audio -- --banks` to decode all files and check six representative renders. Use `npm run parity:audio -- --all-clips` for a held event covering each decoded recording at its mapped root and index, and `npm run eval -- --banks` to exercise the folder picker in the offline app.
