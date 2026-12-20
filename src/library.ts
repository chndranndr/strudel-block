import { readBankFolder, type FolderBank } from './workspace/bank-folder.ts';
import * as Blockly from 'blockly';
import { INSTRUMENT_FIELD } from './workspace/blocks.ts';
import { auditionNote, auditionSound, registerLocalWaves, type LocalBank } from './audio/samples.ts';
import { setAvailableSounds } from './workspace/sound-library.ts';
import { activePacks, parsePack, soundName, wavBytes, type SoundPack } from './workspace/sound-pack.ts';
import { accessPacks, packKey, PROJECT_LIMIT, readProject, writeProject } from './workspace/portable-project.ts';
import type { StoredSongState } from './workspace/storage.ts';

interface LibraryHost {
  capture(): StoredSongState;
  load(song: StoredSongState): void;
  refresh(): void;
  notify(message: string): void;
}

export function setupLibrary(host: LibraryHost) {
  let installed: SoundPack[] = [];
  let embedded: SoundPack[] = [];
  let folder = new Map<string, FolderBank>();
  const dialog = document.createElement('dialog');
  dialog.className = 'sound-dialog';
  dialog.innerHTML = `<form method="dialog"><h2>Sound library</h2>
    <label>Find a sound <input type="search" placeholder="Try piano"></label>
    <div class="sound-preview"></div>
    <p>Install a local pack or open a Studio project.</p>
    <input type="file" accept=".json,.studio" aria-label="Open project or install pack">
    <label>Open offline banks <input id="bank-folder" type="file" webkitdirectory multiple></label>
    <button type="button" id="close-banks" hidden>Close offline banks</button>
    <p role="status"></p><section></section>
    <button type="button" id="save-project">Save project</button>
    <button value="apply">Done</button></form>`;
  document.body.append(dialog);
  const file = dialog.querySelector<HTMLInputElement>('input[type=file]')!;
  const picker = dialog.querySelector<HTMLInputElement>('#bank-folder')!;
  const close = dialog.querySelector<HTMLButtonElement>('#close-banks')!;
  const search = dialog.querySelector<HTMLInputElement>('input[type=search]')!;
  const preview = dialog.querySelector('.sound-preview')!;
  const status = dialog.querySelector('p[role]')!;
  const list = dialog.querySelector('section')!;
  const active = () => activePacks(installed, embedded);

  const showSounds = () => {
    preview.replaceChildren();
    const add = (label: string, play: () => void) => {
      if (!label.toLowerCase().includes(search.value.trim().toLowerCase())) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = '▶ ' + label;
      button.onclick = play;
      preview.append(button);
    };
    for (const [label, id] of INSTRUMENT_FIELD.options) add(label!, () => auditionNote('c4', id));
    for (const id of ['bd', 'sd', 'hh', 'clap', 'shaker', 'cowbell', 'bell', 'laser', 'dog', 'cat', 'pop', 'sbd', 'goabd']) {
      add(id, () => auditionSound(id));
    }
    for (const name of folder.keys()) add(name.slice(5).replaceAll('_', ' '), () => auditionSound(name));
    for (const p of active()) {
      for (const name of Object.keys(p.sounds)) add(p.id + ' · ' + name, () => auditionNote('c4', soundName(p, name)));
    }
  };
  search.oninput = showSounds;
  search.onkeydown = e => { if (e.key === 'Enter') e.preventDefault(); };
  showSounds();

  async function refresh() {
    const waves = new Map<string, LocalBank>(folder);
    for (const pack of active()) {
      for (const [key, wav] of Object.entries(pack.sounds)) {
        const name = soundName(pack, key);
        if (typeof wav === 'string') waves.set(name, { c4: [wavBytes(wav)] });
        else if (Array.isArray(wav)) waves.set(name, wav.map(wavBytes));
        else waves.set(name, Object.fromEntries(Object.entries(wav).map(([root, clips]) =>
          [root, clips.map(wavBytes)])));
      }
    }
    await registerLocalWaves(waves);
    setAvailableSounds([...waves.keys()]);
    close.hidden = !folder.size;
    showSounds();
    list.replaceChildren();
    for (const p of installed) {
      const row = document.createElement('p');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.onclick = () => run(async () => {
        installed = await accessPacks(packKey(p));
        await refresh();
      });
      row.append(packKey(p) + ' ', remove);
      list.append(row);
    }
    status.textContent = waves.size + ' local sounds available in Melody.';
    host.refresh();
  }

  let busy = false;
  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    file.disabled = picker.disabled = close.disabled = true;
    try {
      await action();
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : 'Library unavailable';
      if (!dialog.open) host.notify(status.textContent);
    } finally {
      busy = false;
      file.disabled = picker.disabled = close.disabled = false;
      picker.value = '';
      file.value = '';
    }
  }

  async function changeFolder(next: Map<string, FolderBank>) {
    const previous = folder;
    folder = next;
    try { await refresh(); } catch (error) { folder = previous; throw error; }
  }
  picker.onchange = () => run(async () => changeFolder(await readBankFolder(Array.from(picker.files ?? []))));
  close.onclick = () => run(() => changeFolder(new Map()));

  file.onchange = () => run(async () => {
    const input = file.files?.[0];
    if (!input) return;
    if (input.size > PROJECT_LIMIT) throw new Error('File exceeds 24 MiB');
    const raw = JSON.parse(await input.text());
    if (raw?.format === 'studio-1') {
      const project = readProject(raw);
      const trial = new Blockly.Workspace();
      try {
        Blockly.serialization.workspaces.load(project.song.workspace, trial);
      } finally {
        trial.dispose();
      }
      if (!confirm('Replace the current song with this project?')) return;
      embedded = project.packs;
      await refresh();
      host.load(project.song);
      dialog.close();
      host.notify('Project opened');
    } else {
      installed = await accessPacks(parsePack(raw));
      await refresh();
    }
  });
  dialog.querySelector<HTMLButtonElement>('#save-project')!.onclick = () => run(async () => {
    const { blob, missing } = writeProject(host.capture(), active());
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'song.studio';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    status.textContent = missing ? 'Private or missing sounds saved as references only.' : 'Project saved.';
  });
  document.getElementById('btn-library')!.onclick = () => dialog.showModal();
  void run(async () => {
    installed = await accessPacks();
    if (installed.length) await refresh();
  });
  return () => {
    if (embedded.length) {
      embedded = [];
      void run(refresh);
    }
  };
}
