import * as Blockly from 'blockly';
import { auditionNote, auditionSound } from '../audio/samples.ts';
import { registerPlayheadField, unregisterPlayheadField } from '../audio/playhead-bus.ts';
import { resolveSound, installedNames, isPackSound, matchKit } from './sound-library.ts';

export interface Hit { velocity: number; chance: number; length: number }
export interface Row { sound: string; steps: (Hit | null)[]; mute?: boolean; solo?: boolean }
const drums = ['bd', 'sd', 'hh', 'clap', 'shaker', 'cowbell', 'bell', 'laser', 'pop', 'dog', 'cat', 'sbd', 'goabd'];
const notes = [0, 1, 2, 3, 4, 5, 6, 7, 8].flatMap(octave =>
  ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'].map(n => n + octave));
const newHit = (): Hit => ({ velocity: 0.8, chance: 1, length: 1 });

export function validateRows(value: unknown, melodic: boolean): Row[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 16) return null;
  const rows: Row[] = [];
  for (const row of value) {
    if (!(melodic ? notes.includes(row?.sound) : drums.includes(row?.sound) || isPackSound(row?.sound)) || !Array.isArray(row.steps) ||
        row.steps.length < 1 || row.steps.length > 32) return null;
    const steps: Row['steps'] = [];
    for (const hit of row.steps) {
      if (hit === null) {
        steps.push(null);
        continue;
      }
      if (!hit || !Number.isFinite(hit.velocity) || hit.velocity < 0 || hit.velocity > 1 ||
          !Number.isFinite(hit.chance) || hit.chance < 0 || hit.chance > 1 ||
          !Number.isInteger(hit.length) || hit.length < 1 || hit.length > 32) return null;
      steps.push({ velocity: hit.velocity, chance: hit.chance, length: hit.length });
    }
    rows.push({ sound: row.sound, steps, mute: row.mute === true, solo: row.solo === true });
  }
  return rows;
}

export function activeRows(rows: Row[]) {
  const solo = rows.some(row => row.solo);
  return rows.filter(row => !row.mute && (!solo || row.solo));
}

export function segments(row: Row) {
  const result: { weight: number; hit: Hit | null }[] = [];
  for (let i = 0; i < row.steps.length;) {
    const hit = row.steps[i] ?? null;
    let weight = 1;
    while (weight < (hit?.length ?? 1) && i + weight < row.steps.length && !row.steps[i + weight]) weight++;
    result.push({ weight, hit: hit?.chance && hit.velocity ? hit : null });
    i += weight;
  }
  return result;
}

class FieldRows extends Blockly.Field<Row[]> {
  private targets: { id: string; setActiveStep(step: number | null): void }[] = [];

  constructor(private melodic: boolean, private rhythm: boolean) {
    super(Blockly.Field.SKIP_SETUP);
    this.SERIALIZABLE = true;
    this.EDITABLE = true;
    this.setValue((rhythm ? ['bd'] : melodic ? ['g4', 'e4', 'c4'] : ['bd', 'sd', 'hh']).map((sound, i) => ({
      sound, steps: Array.from({ length: 8 }, (_, j) => (melodic ? j === 0 : i === 2 ? j % 2 === 0 : j % 4 === i * 2) ? newHit() : null),
    })), false);
  }

  static override fromJson(options: Blockly.FieldConfig & { melodic?: boolean; rhythm?: boolean }) {
    return new FieldRows(!!options.melodic, !!options.rhythm);
  }

  protected override doClassValidation_(value?: unknown) {
    const rows = validateRows(value, this.melodic);
    return this.rhythm && rows?.length !== 1 ? null : rows;
  }

  override saveState() { return structuredClone(this.getValue()); }
  override loadState(value: unknown) { this.setValue(value, false); }
  protected override getText_() {
    const rows = this.getValue() ?? [];
    return `${rows.length} rows · ${rows.reduce((n, r) => n + r.steps.filter(Boolean).length, 0)} hits ▾`;
  }

  private clearTargets() {
    for (const t of this.targets) unregisterPlayheadField(t.id, t);
    this.targets = [];
  }

  override dispose() {
    this.clearTargets();
    super.dispose();
  }

  protected override showEditor_() {
    const block = this.getSourceBlock();
    if (!block || block.isInFlyout) return;
    const rows = structuredClone(this.getValue()!);
    const dialog = document.createElement('dialog');
    dialog.className = 'sound-dialog row-editor';
    dialog.innerHTML = `<h2>${this.rhythm ? 'Rhythm' : this.melodic ? 'Piano roll' : 'Drum machine'}</h2>
      <p>Tap to toggle. Select Edit hit to change a note.</p>
      <button type="button" aria-pressed="false">Edit hit</button>
      <div class="hit-controls"></div><section></section>
      <button type="button">+ Row</button> <button value="apply">Done</button>`;
    const [edit, add, done] = dialog.querySelectorAll('button');
    const panel = dialog.querySelector('section')!;
    const controls = dialog.querySelector('.hit-controls')!;
    const choices = this.melodic ? notes : [...drums, ...installedNames()];
    if (this.rhythm) {
      edit!.hidden = add!.hidden = true;
      dialog.querySelector('p')!.textContent = 'Tap the steps that should play.';
    }
    if (!this.melodic && !this.rhythm) {
      const kits = document.createElement('select');
      kits.ariaLabel = 'Drum kit';
      const options = new Map([
        ['Classic', ['bd', 'sd', 'hh']], ['Percussion', ['bd', 'clap', 'shaker', 'cowbell']],
        ['Arcade', ['pop', 'laser', 'bell']], ['Synth drums', ['sbd', 'goabd', 'hh']],
      ]);
      for (const sound of installedNames()) {
        if (sound.startsWith('bank_') && !/^bank_(tidaldrummachines|EmuSP12)_/.test(sound)) continue;
        const name = sound.slice(5, sound.lastIndexOf('_'));
        options.set(name, [...(options.get(name) ?? []), sound]);
      }
      kits.add(new Option('Change kit…', ''));
      for (const name of options.keys()) kits.add(new Option(name, name));
      kits.onchange = () => {
        const kit = options.get(kits.value);
        if (!kit) return;
        rows.forEach((row, i) => {
          row.sound = kit[0]?.startsWith('bank_') ? matchKit(row.sound, kit) : kit[i % kit.length]!;
        });
        kits.value = '';
        commit();
        render();
      };
      panel.before(kits);
    }
    const commit = () => this.setValue(rows);
    const editHit = (hit: Hit, paint: () => void) => {
      controls.replaceChildren();
      for (const key of ['velocity', 'chance', 'length'] as const) {
        const label = document.createElement('label');
        const slider = document.createElement('input');
        const output = document.createElement('output');
        slider.type = 'range';
        slider.min = key === 'length' ? '1' : '0';
        slider.max = key === 'length' ? '32' : '100';
        const scale = key === 'length' ? 1 : 100;
        slider.value = String(Math.round(hit[key] * scale));
        output.value = slider.value;
        slider.oninput = () => { output.value = slider.value; };
        slider.onchange = () => {
          output.value = slider.value;
          hit[key] = Number(slider.value) / scale;
          commit();
          paint();
        };
        label.append(key, slider, output);
        controls.append(label);
      }
    };
    const render = () => {
      this.clearTargets();
      panel.replaceChildren();
      controls.replaceChildren();
      rows.forEach((row, i) => {
        const line = document.createElement('div');
        line.style.setProperty('--lane-color', ['#6644bb', '#176d82', '#ad4266', '#276d52'][i % 4]!);
        const select = document.createElement('select');
        select.ariaLabel = 'Sound row ' + (i + 1);
        for (const sound of choices) select.add(new Option(sound, sound));
        if (!choices.includes(row.sound)) select.add(new Option('Missing → Kick', row.sound));
        select.value = row.sound;
        select.onchange = () => { row.sound = select.value; commit(); paint(); };
        if (!this.rhythm) line.append(select);
        const button = (text: string, onClick: () => void) => {
          const el = document.createElement('button');
          el.textContent = text;
          el.onclick = onClick;
          line.append(el);
          return el;
        };
        if (!this.rhythm) for (const key of ['mute', 'solo'] as const) {
          const toggle = button(key === 'mute' ? 'M' : 'S', () => { row[key] = !row[key]; commit(); render(); });
          toggle.ariaPressed = String(!!row[key]);
          toggle.title = key === 'mute' ? 'Mute' : 'Solo';
          toggle.ariaLabel = toggle.title + ' row ' + (i + 1);
        }
        button('−', () => { row.steps.pop(); commit(); render(); }).disabled = row.steps.length <= 1;
        const count = document.createElement('span');
        count.textContent = String(row.steps.length);
        count.title = 'Steps per cycle';
        line.append(count);
        button('+', () => { row.steps.push(null); commit(); render(); }).disabled = row.steps.length >= 32;
        if (!this.rhythm) {
          const remove = button('×', () => { rows.splice(i, 1); commit(); render(); });
          remove.disabled = rows.length === 1;
          remove.ariaLabel = 'Remove row ' + (i + 1);
          remove.title = 'Remove row';
        }
        const buttons = row.steps.map((_, j) => {
          const pad = button(String(j + 1), () => {
            if (edit!.ariaPressed === 'true') {
              row.steps[j] ??= newHit();
              editHit(row.steps[j], paint);
            } else {
              row.steps[j] = row.steps[j] ? null : newHit();
              controls.replaceChildren();
            }
            paint();
            commit();
            if (row.steps[j]) {
              if (this.melodic) auditionNote(row.sound, resolveSound(block.getFieldValue('INSTRUMENT')), row.steps[j].velocity);
              else auditionSound(resolveSound(row.sound, 'bd'), row.steps[j].velocity);
            }
          });
          pad.className = j % 4 === 0 ? 'step-pad beat-start' : 'step-pad';
          return pad;
        });
        function paint() {
          let end = 0;
          buttons.forEach((pad, j) => {
            const hit = row.steps[j];
            const held = !hit && j < end;
            if (hit) end = j + hit.length;
            pad.ariaPressed = String(!!hit);
            pad.classList.toggle('held', held);
            pad.textContent = held ? '━' : String(j + 1);
            pad.ariaLabel = row.sound + ' step ' + (j + 1) + (held ? ' held' : '');
            pad.title = hit ? `Velocity ${Math.round(hit.velocity * 100)}%, chance ${Math.round(hit.chance * 100)}%` : '';
          });
        }
        paint();
        const target = {
          id: block.id + ':' + i,
          setActiveStep: (step: number | null) => buttons.forEach((pad, j) => pad.classList.toggle('playing', step === j)),
        };
        this.targets.push(target);
        registerPlayheadField(target.id, target);
        panel.append(line);
      });
      add!.disabled = rows.length >= 16;
    };
    edit!.onclick = () => {
      edit!.ariaPressed = String(edit!.ariaPressed !== 'true');
      controls.replaceChildren();
    };
    add!.onclick = () => {
      rows.push({ sound: choices.find(s => !rows.some(r => r.sound === s)) ?? choices[0]!, steps: Array(rows[0]!.steps.length).fill(null) });
      commit();
      render();
    };
    done!.onclick = () => dialog.close();
    dialog.onclose = () => { this.clearTargets(); dialog.remove(); };
    document.body.append(dialog);
    render();
    dialog.showModal();
  }
}

export function registerRows() {
  Blockly.fieldRegistry.register('studio_rows', FieldRows);
}
