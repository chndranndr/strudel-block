import { effectLimits, transforms } from '../workspace/operations.ts';
import * as Blockly from 'blockly';
import { beforeAll, expect, it } from 'vitest';
import { registerStudioBlocks } from '../workspace/blocks.ts';
import { compileWorkspaceToPattern } from './ast-to-pattern.ts';
import { formatWorkspaceCode } from './ast-to-code.ts';

beforeAll(registerStudioBlocks);

function song(type: string) {
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const block = ws.newBlock(type);
  root.getInput('TRACKS')!.connection!.connect(block.previousConnection!);
  return { ws, block, events: (end = 1) => compileWorkspaceToPattern(ws, { includeStepTicks: false })
    .queryArc(0, end).filter(h => h.hasOnset()), code: () => formatWorkspaceCode(ws) };
}

const hit = { velocity: 0.7, chance: 1, length: 1 };

it('layers independently sized drum rows with per-hit probability, mute and solo', () => {
  const { ws, block, events, code } = song('studio_drums');
  const rows = [
    { sound: 'clap', steps: [hit, null, hit] },
    { sound: 'shaker', steps: [null, hit, { ...hit, chance: 0 }, null] },
    { sound: 'bd', steps: [hit, hit], mute: true },
  ];
  block.setFieldValue(rows, 'ROWS');
  expect(events().map(h => Number(h.whole!.begin)).sort()).toEqual([0, 0.25, 2 / 3]);
  expect(code()).toContain('shaker');
  block.setFieldValue([{ ...rows[0], solo: true }, rows[1]], 'ROWS');
  expect(events().map(h => h.value.s)).toEqual(['clap', 'clap']);
  ws.dispose();
});

it('plays a sustained chord without retriggering while a third pitch enters', () => {
  const { ws, block, events, code } = song('studio_roll');
  block.setFieldValue(['c4', 'e4', 'g4'].map((sound, i) => ({
    sound, steps: i === 2 ? [null, hit, null] : [{ ...hit, length: 2 }, null, null],
  })), 'ROWS');
  expect(events().map(h => h.value.note).sort()).toEqual(['c4', 'e4', 'g4']);
  expect(Number(events().find(h => h.value.note === 'c4')!.duration)).toBeCloseTo(2 / 3);
  expect(code()).toContain('timeCat');
  ws.dispose();
});

function append(parent: Blockly.Block, type: string) {
  const next = parent.workspace.newBlock(type);
  parent.getInput('BODY')!.connection!.connect(next.previousConnection!);
  return next;
}

it('preserves weighted subdivisions and an explicit rest', () => {
  const { ws, block, events, code } = song('studio_sequence');
  const long = append(block, 'studio_weight');
  long.setFieldValue(2, 'WEIGHT');
  append(long, 'sound_fx');
  const rest = ws.newBlock('studio_rest');
  long.nextConnection!.connect(rest.previousConnection!);
  const end = ws.newBlock('sound_fx');
  rest.nextConnection!.connect(end.previousConnection!);
  expect(events().map(h => Number(h.whole!.begin))).toEqual([0, 0.75]);
  expect(code()).toContain('[1, silence]');
  ws.dispose();
});

it('plays a diatonic triad and its first inversion', () => {
  const { ws, block, events, code } = song('studio_harmony');
  expect(events().map(h => h.value.note)).toEqual(['C4', 'E4', 'G4']);
  block.setFieldValue(1, 'INVERT');
  expect(events().map(h => h.value.note)).toEqual(['E4', 'G4', 'C5']);
  block.setFieldValue('arp', 'PLAY');
  expect(events().map(h => Number(h.whole!.begin))).toEqual([0, 1 / 3, 2 / 3]);
  expect(code()).toContain('fastcat(');
  ws.dispose();
});

it('places three Euclidean hits in eight slots', () => {
  const { ws, block, events, code } = song('studio_euclid');
  append(block, 'sound_fx');
  expect(events()).toHaveLength(3);
  expect(code()).toContain('.euclid(3, 8)');
  ws.dispose();
});

it('modulates pan with a typed signal and bounds feedback', () => {
  const { ws, block, events, code } = song('studio_effect');
  block.setFieldValue('pan', 'OP');
  const wave = ws.newBlock('studio_signal');
  wave.setFieldValue(0, 'MIN');
  wave.setFieldValue(1, 'MAX');
  block.getInput('VALUE')!.connection!.connect(wave.outputConnection!);
  const delay = append(block, 'studio_effect');
  delay.setFieldValue('delayfeedback', 'OP');
  delay.setFieldValue(4, 'AMOUNT');
  append(delay, 'sound_fx');
  expect(events()[0]!.value.pan).toBeCloseTo(0.5);
  expect(events()[0]!.value.delayfeedback).toBe(0.9);
  expect(code()).toContain('.delayfeedback(0.9).pan(sine.range(0, 1).slow(4))');
  ws.dispose();
});

it('distinguishes reversed audio from reversed steps and applies slice boundaries', () => {
  const { ws, block, events, code } = song('studio_transform');
  block.setFieldValue('reverseSample', 'OP');
  const slice = append(block, 'studio_transform');
  slice.setFieldValue('slice', 'OP');
  slice.setFieldValue(4, 'A');
  slice.setFieldValue(1, 'B');
  append(slice, 'sound_fx');
  expect(events()[0]!.value).toMatchObject({ speed: -1, begin: 0.25, end: 0.5 });
  expect(code()).toContain('.slice(4, 1).speed(-1)');
  ws.dispose();
});

it('renders each registered effect and transform through the installed Strudel engine', () => {
  for (const [kind, names] of [['studio_effect', Object.keys(effectLimits)], ['studio_transform', transforms]] as const) {
    const { ws, block, code, events } = song(kind);
    append(block, 'melody_piano');
    for (const name of names) {
      block.setFieldValue(name, 'OP');
      expect(code(), name).toContain('.' + (name === 'reverseSample' ? 'speed' : name) + '(');
      expect(() => events(2), name).not.toThrow();
    }
    ws.dispose();
  }
});

it('rejects exponentially nested subdivisions before querying audio', () => {
  const { ws, block } = song('studio_transform');
  let cursor = block;
  for (let i = 0; i < 5; i++) {
    cursor.setFieldValue('ply', 'OP');
    cursor.setFieldValue(32, 'A');
    cursor = append(cursor, 'studio_transform');
  }
  append(cursor, 'sound_fx');
  expect(() => compileWorkspaceToPattern(ws)).toThrow(/dense/);
  ws.dispose();
});

it('applies bounded arithmetic to numeric sequences without losing the expression', () => {
  const { ws, block, events, code } = song('studio_effect');
  block.setFieldValue('pan', 'OP');
  const math = ws.newBlock('studio_math');
  const pair = ws.newBlock('studio_values');
  pair.setFieldValue(0.1, 'FIRST');
  pair.setFieldValue(0.9, 'SECOND');
  math.setFieldValue('add', 'OP');
  math.setFieldValue(0.2, 'ARG');
  math.getInput('VALUE')!.connection!.connect(pair.outputConnection!);
  block.getInput('VALUE')!.connection!.connect(math.outputConnection!);
  append(block, 'sound_fx').setFieldValue('2', 'RATE');
  expect(events().map(h => Number(h.value.pan?.toFixed(2)))).toEqual([0.3, 1]);
  expect(code()).toContain('.add(0.2)');
  ws.dispose();
});

it('uses a shared motif twice with distinct levels and rejects circular definitions', () => {
  const { ws, block, events, code } = song('studio_use');
  const motif = ws.newBlock('studio_define');
  const voice = append(motif, 'sound_fx');
  const second = ws.newBlock('studio_use');
  second.setFieldValue(0.25, 'LEVEL');
  block.nextConnection!.connect(second.previousConnection!);
  expect(events().map(h => h.value.gain)).toEqual([1, 0.25]);
  expect(code()).toContain('.gain(0.25)');
  voice.dispose();
  append(motif, 'studio_use');
  expect(() => events()).toThrow(/circular/i);
  ws.dispose();
});

it('solos a track without erasing other tracks and repeats sections in order', () => {
  const { ws, block, events } = song('studio_section');
  block.setFieldValue(2, 'COUNT');
  const track = append(block, 'studio_track');
  append(track, 'sound_fx');
  const other = ws.newBlock('studio_track');
  other.setFieldValue('solo', 'MODE');
  append(other, 'sound_fx').setFieldValue('cat', 'SOUND');
  track.nextConnection!.connect(other.previousConnection!);
  const root = block.getParent()!;
  block.unplug();
  const order = ws.newBlock('play_in_order');
  root.getInput('TRACKS')!.connection!.connect(order.previousConnection!);
  order.getInput('PARTS')!.connection!.connect(block.previousConnection!);
  block.nextConnection!.connect(ws.newBlock('studio_rest').previousConnection!);
  expect(events(4).map(h => [Number(h.whole!.begin), h.value.s])).toEqual([[0, 'cat'], [1, 'cat'], [3, 'cat']]);
  other.setFieldValue('mute', 'MODE');
  expect(events()[0]!.value.s).toBe('dog');
  ws.dispose();
});

it('rejects repeating a dense section before expanding every cycle', () => {
  const { ws, block } = song('play_in_order');
  const section = ws.newBlock('studio_section');
  section.setFieldValue(32, 'COUNT');
  block.getInput('PARTS')!.connection!.connect(section.previousConnection!);
  const second = append(section, 'play_in_order');
  const repeat = ws.newBlock('studio_section');
  repeat.setFieldValue(32, 'COUNT');
  second.getInput('PARTS')!.connection!.connect(repeat.previousConnection!);
  append(repeat, 'drum_grid');
  expect(() => formatWorkspaceCode(ws)).toThrow(/dense/);
  ws.dispose();
});

it('allows one reusable transform to wrap two tracks without duplicating the source', () => {
  const { ws, block, events, code } = song('studio_apply');
  const fn = ws.newBlock('studio_function');
  const filter = append(fn, 'studio_effect');
  filter.setFieldValue('pan', 'OP');
  filter.setFieldValue(0.25, 'AMOUNT');
  append(filter, 'studio_input');
  append(block, 'sound_fx');
  const second = ws.newBlock('studio_apply');
  block.nextConnection!.connect(second.previousConnection!);
  append(second, 'sound_fx').setFieldValue('cat', 'SOUND');
  expect(events().map(h => [h.value.s, h.value.pan])).toEqual([['dog', 0.25], ['cat', 0.25]]);
  expect(code().match(/pan\(0.25\)/g)).toHaveLength(2);
  ws.dispose();
});

it('rejects exponential growth through repeated function inputs', () => {
  const { ws, block } = song('studio_apply');
  const fn = ws.newBlock('studio_function');
  const arg = append(fn, 'studio_input');
  arg.nextConnection!.connect(ws.newBlock('studio_input').previousConnection!);
  let next = block;
  for (let i = 0; i < 14; i++) next = append(next, 'studio_apply');
  append(next, 'sound_fx');
  expect(() => compileWorkspaceToPattern(ws)).toThrow(/dense|complex/);
  ws.dispose();
});

it('keeps conditional speed changes inside the cumulative eightfold limit', () => {
  const { ws, block, code, events } = song('every_modifier');
  block.setFieldValue('fast2', 'EFFECT');
  let cursor = block;
  for (let i = 0; i < 3; i++) {
    cursor = append(cursor, 'speed_modifier');
    cursor.setFieldValue('2', 'SPEED');
  }
  append(cursor, 'sound_fx');
  expect(events(2).length).toBe(16);
  expect(code()).not.toContain('x.fast(2)');
  ws.dispose();
});

it('uses a rhythm mask to structure a sound over three steps', () => {
  const { ws, block, events, code } = song('studio_rhythm');
  block.setFieldValue([{ sound: 'bd', steps: [hit, null, hit] }], 'ROWS');
  append(block, 'sound_fx');
  expect(events().map(h => Number(h.whole!.begin))).toEqual([0, 2 / 3]);
  expect(code()).toContain('.struct(fastcat(1, 0, 1))');
  ws.dispose();
});

it('turns a piano line into a pad with an editable envelope', () => {
  const { ws, block, events, code } = song('studio_synth');
  block.setFieldValue('sawtooth', 'VOICE');
  block.setFieldValue(0.4, 'ATTACK');
  append(block, 'melody_piano');
  expect(events()[0]!.value).toMatchObject({ s: 'sawtooth', attack: 0.4, decay: 0.2, sustain: 0.6, release: 0.3 });
  expect(code()).toContain('.s("sawtooth").attack(0.4).decay(0.2).sustain(0.6).release(0.3)');
  ws.dispose();
});

it('ignores unreferenced duplicate definitions and incomplete muted tracks', () => {
  const { ws, block, events } = song('studio_track');
  block.setFieldValue('mute', 'MODE');
  append(block, 'studio_use').setFieldValue('B', 'SLOT');
  ws.newBlock('studio_define');
  ws.newBlock('studio_define');
  block.nextConnection!.connect(ws.newBlock('sound_fx').previousConnection!);
  expect(events().map(h => h.value.s)).toEqual(['dog']);
  ws.dispose();
});

it('offers the visual wave editor on numeric controls as well as filters', () => {
  const { ws, block } = song('studio_effect');
  const fields = block.getInput('VALUE')!.fieldRow;
  expect(fields.some(f => f instanceof Blockly.FieldImage)).toBe(true);
  ws.dispose();
});

it('generates bounded repeatable probabilities and both endpoints of a weighted choice', () => {
  const { ws, block, code, events } = song('studio_effect');
  block.setFieldValue('pan', 'OP');
  const pair = ws.newBlock('studio_values');
  pair.setFieldValue('weighted', 'MODE');
  pair.setFieldValue(100, 'WEIGHT');
  block.getInput('VALUE')!.connection!.connect(pair.outputConnection!);
  append(block, 'sound_fx');
  expect(events(8).every(h => h.value.pan === 0)).toBe(true);
  pair.setFieldValue(0, 'WEIGHT');
  expect(events(8).every(h => h.value.pan === 1)).toBe(true);
  pair.setFieldValue(25, 'WEIGHT');
  const pans = () => events(256).map(h => h.value.pan);
  const sample = pans();
  expect(sample).toEqual(pans());
  expect(sample.filter(v => v === 0).length).toBeGreaterThan(32);
  expect(sample.filter(v => v === 0).length).toBeLessThan(96);
  expect(code()).toContain('wchoose(');
  ws.dispose();
});

it('voices chords from every pinned dictionary and preserves the alignment in code', async () => {
  const { voicingRegistry } = await import('@strudel/tonal');
  const { chord } = await import('@strudel/core');
  const { ws, block, events, code } = song('studio_voicing');
  block.setFieldValue('D', 'ROOT');
  block.setFieldValue('sine', 'INSTRUMENT');
  for (const dict of Object.keys(voicingRegistry)) {
    for (const suffix of Object.keys(voicingRegistry[dict].dictionary)) {
      block.setFieldValue(dict + ':' + suffix, 'SHAPE');
      const reference = chord('D' + suffix).dict(dict).anchor('A4').mode('below').offset(0).voicing();
      const notes = reference.queryArc(0, 1).map(h => h.value.note);
      expect(notes.length).toBeGreaterThan(0);
      expect(events().map(h => h.value.note)).toEqual(notes);
      expect(code()).toContain(`chord("D${suffix}").dict("${dict}")`);
    }
  }
  block.setFieldValue('lefthand:m7', 'SHAPE');
  for (const mode of ['below', 'duck', 'root', 'oldabove', 'oldroot', 'above']) {
    block.setFieldValue(mode, 'MODE');
    block.setFieldValue(-1, 'OFFSET');
    const reference = chord('Dm7').dict('lefthand').anchor('A4').mode(mode).offset(-1).voicing();
    expect(events().map(h => h.value.note)).toEqual(reference.queryArc(0, 1).map(h => h.value.note));
  }
  block.setFieldValue('F#', 'ANCHOR');
  block.setFieldValue(3, 'OCT');
  expect(code()).toContain('.anchor("F#3").mode("above").offset(-1).voicing().s("sine")');
  const copy = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(ws), copy);
  expect(formatWorkspaceCode(copy)).toEqual(code());
  copy.dispose();
  ws.dispose();
});

it('selects the last recording in a 64-clip sample bank without changing slice bounds', () => {
  const { ws, block, events, code } = song('studio_transform');
  append(block, 'sound_fx');
  block.setFieldValue('n', 'OP');
  block.setFieldValue(63, 'B');
  expect(events()[0]?.value.n).toBe(63);
  expect(code()).toContain('.n(63)');
  block.setFieldValue('slice', 'OP');
  expect(code()).toContain('.slice(4, 3)');
  ws.dispose();
});

it('exports typed filter, compressor and matrix FM controls using the pinned parameter names', () => {
  const { ws, block, events, code } = song('studio_effect');
  let current = block;
  for (const [name, amount] of [['fmi32', 2], ['fmh3', 4], ['compressor', -18], ['hresonance', 7]] as const) {
    current.setFieldValue(name, 'OP');
    current.setFieldValue(amount, 'AMOUNT');
    current = append(current, 'studio_effect');
  }
  append(current, 'sound_fx');
  expect(events()[0]?.value).toMatchObject({ fmi32: 2, fmh3: 4, compressor: -18, hresonance: 7 });
  expect(code()).toContain('.compressor(-18).fmh3(4).fmi32(2)');
  ws.dispose();
});

it('selects waveform and vocal formants without accepting arbitrary code', () => {
  const { ws, block, events, code } = song('studio_choice');
  block.setFieldValue('fmwave2:triangle', 'SETTING');
  const vowel = append(block, 'studio_choice');
  vowel.setFieldValue('vowel:ae', 'SETTING');
  append(vowel, 'sound_fx');
  expect(events()[0]?.value).toMatchObject({ fmwave2: 'triangle', vowel: 'ae' });
  expect(code()).toContain('.vowel("ae").fmwave2("triangle")');
  ws.dispose();
});

it('shares custom interval sets between chord blocks without global registration', () => {
  const { ws, block, events, code } = song('studio_voicing');
  const shape = ws.newBlock('studio_shape');
  shape.setFieldValue(3, 'THIRD');
  shape.setFieldValue(10, 'SEVENTH');
  block.setFieldValue('custom:A', 'SHAPE');
  block.setFieldValue('root', 'MODE');
  block.setFieldValue('C', 'ANCHOR');
  expect(events().map(h => h.value.note)).toEqual(['C4', 'Eb4', 'G4', 'Bb4']);
  expect(code()).toContain('.dict({"":[[0,3,7,10]]})');
  shape.dispose();
  expect(() => code()).toThrow(/Define chord/);
  ws.dispose();
});

it('leads a chord sequence by top note and repeats without shared history', () => {
  const { ws, block, events, code } = song('studio_lead');
  let chord = append(block, 'studio_voicing');
  for (const root of ['C', 'F', 'G']) {
    if (root !== 'C') {
      const next = ws.newBlock('studio_voicing');
      chord.nextConnection!.connect(next.previousConnection!);
      chord = next;
    }
    chord.setFieldValue(root, 'ROOT');
  }
  const notes = () => events(3).map(h => h.value.note);
  expect(notes()).toEqual(['C4', 'E4', 'G4', 'A3', 'C4', 'F4', 'B3', 'D4', 'G4']);
  expect(notes()).toEqual(notes());
  expect(code()).toContain('cat(');
  expect(code()).toContain('note("B3")');
  ws.dispose();
});

it('addresses long external banks and keeps the bounded chip synth settings in code', () => {
  const { ws, block, events, code } = song('studio_transform');
  block.setFieldValue('n', 'OP');
  block.setFieldValue(203, 'B');
  const synth = append(block, 'studio_synth');
  synth.setFieldValue('z_triangle', 'VOICE');
  const effect = append(synth, 'studio_effect');
  effect.setFieldValue('zcrush', 'OP');
  effect.setFieldValue(0.25, 'AMOUNT');
  append(effect, 'melody_piano');
  expect(events()[0]?.value).toMatchObject({ s: 'z_triangle', zcrush: 0.25, n: 203 });
  expect(code()).toContain('.n(203)');
  ws.dispose();
});

it('compiles a short ZZFX sound with bounded duration, pitch and level', () => {
  const { ws, block, events, code } = song('studio_chip');
  block.setFieldValue(880, 'FREQ');
  block.setFieldValue('square', 'WAVE');
  block.setFieldValue(999, 'HOLD');
  expect(events()[0]?.value).toMatchObject({ s: 'zzfx', zzfx: [0.25, 0, 880, 0.01, 1, 0.1, 0, 0, 0, 0, 0, 0] });
  expect(code()).toContain('s("zzfx").zzfx([0.25,0,880,0.01,1,0.1,0,0,0,0,0,0])');
  ws.dispose();
});

it('can trigger the lowest and highest root keys of the full piano bank', () => {
  const { ws, block, events } = song('studio_roll');
  block.setFieldValue(['a0', 'c8'].map(sound => ({ sound, steps: [hit] })), 'ROWS');
  expect(events().map(h => h.value.note)).toEqual(['a0', 'c8']);
  ws.dispose();
});

it('supports chained quantization, comparisons and modular arithmetic in a signal', () => {
  const { ws, block, events, code } = song('studio_effect');
  append(block, 'sound_fx');
  let parent = block;
  for (const [op, arg] of [['gt', 1], ['mod', 3], ['floor', 1]] as const) {
    const math = ws.newBlock('studio_math');
    math.setFieldValue(op, 'OP');
    math.setFieldValue(arg, 'ARG');
    parent.getInput('VALUE')!.connection!.connect(math.outputConnection!);
    parent = math;
  }
  const values = ws.newBlock('studio_values');
  values.setFieldValue(5.6, 'FIRST');
  parent.getInput('VALUE')!.connection!.connect(values.outputConnection!);
  expect(events()[0]?.value.pan).toBe(1);
  expect(code()).toContain('.floor().mod(3).gt(1)');
  ws.dispose();
});

it('keeps the scheduler tempo finite after an overflowing expression multiplied by zero', () => {
  const { ws, block, events } = song('studio_effect');
  block.setFieldValue('cps', 'OP');
  append(block, 'sound_fx');
  let parent = block;
  for (const op of ['mul', 'pow', 'pow', 'pow']) {
    const math = ws.newBlock('studio_math');
    math.setFieldValue(op, 'OP');
    math.setFieldValue(op === 'mul' ? 0 : 8, 'ARG');
    parent.getInput('VALUE')!.connection!.connect(math.outputConnection!);
    parent = math;
  }
  const values = ws.newBlock('studio_values');
  values.setFieldValue(100, 'FIRST');
  parent.getInput('VALUE')!.connection!.connect(values.outputConnection!);
  expect(events()[0]?.value.cps).toBe(0.25);
  ws.dispose();
});

it('transposes harmony by scale steps and can extract a bass root from a chord', () => {
  const keys = song('studio_harmony');
  keys.block.setFieldValue(-1, 'SHIFT');
  expect(keys.events().map(h => h.value.note)).toEqual(['B3', 'D4', 'F4']);
  expect(keys.code()).toContain('.scaleTranspose(-1)');
  keys.ws.dispose();
  const bass = song('studio_voicing');
  bass.block.setFieldValue('bass', 'MODE');
  bass.block.setFieldValue('D', 'ROOT');
  bass.block.setFieldValue(2, 'OCT');
  expect(bass.events().map(h => h.value.note)).toEqual(['D2']);
  expect(bass.code()).toContain('.rootNotes(2)');
  bass.ws.dispose();
});
