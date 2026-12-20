import { effectLimits, settings, transforms } from '../workspace/operations.ts';
import * as Blockly from 'blockly';
import { note, s, stack, type Pattern } from '@strudel/core';
import { mini } from '@strudel/mini';
import { beforeAll, expect, it } from 'vitest';
import { registerStudioBlocks } from '../workspace/blocks.ts';
import { compileWorkspaceToPattern } from './ast-to-pattern.ts';
import { formatWorkspaceCode } from './ast-to-code.ts';

beforeAll(registerStudioBlocks);

function events(pattern: Pattern) {
  return pattern.queryArc(0, 4).filter(h => h.hasOnset()).map(h => ({
    at: h.whole!.begin.toFraction(), length: h.duration.toFraction(), ...h.value,
  })).sort((a, b) => a.at.localeCompare(b.at) || String(a.s).localeCompare(String(b.s)));
}

it('matches independent mini-notation with holds, leading rests, drum accents and multiple cycles', () => {
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const drums = ws.newBlock('drum_grid');
  const melody = ws.newBlock('melody_piano');
  root.getInput('TRACKS')!.connection!.connect(drums.previousConnection!);
  drums.nextConnection!.connect(melody.previousConnection!);
  drums.setFieldValue([[1, 0, 1, 0], [0, 1, 0, 1], [1, 1, 1, 1]], 'GRID');
  melody.setFieldValue(['-', 'c4', '-', '~', 'e4', '-', 'g4', '-'], 'NOTES');
  const reference = stack(
    stack(s(mini('bd ~ bd ~')).velocity(0.95), s(mini('~ sd ~ sd')).velocity(0.85), s(mini('hh*4')).velocity(0.5)),
    note(mini('~ c4 _ ~ e4 _ g4 _')).s('toy_piano').clip(1).velocity(0.85).release(0.08),
  );
  const actual = compileWorkspaceToPattern(ws, { includeStepTicks: false });
  expect(events(actual)).toEqual(events(reference));
  expect(formatWorkspaceCode(ws)).toContain('note("~ c4 _ ~ e4 _ g4 _")');
  ws.dispose();
});

it('matches Strudel mini-notation for Euclidean rhythms over a full four-cycle window', () => {
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const rhythm = ws.newBlock('studio_euclid');
  const dog = ws.newBlock('sound_fx');
  root.getInput('TRACKS')!.connection!.connect(rhythm.previousConnection!);
  rhythm.getInput('BODY')!.connection!.connect(dog.previousConnection!);
  expect(events(compileWorkspaceToPattern(ws))).toEqual(events(s(mini('dog(3,8)')).velocity(0.9)));
  ws.dispose();
});

function compareOperation(type: string, op: string, args: unknown[], amount?: number) {
  const ws = new Blockly.Workspace();
  try {
    const root = ws.newBlock('song_root');
    const operation = ws.newBlock(type);
    const melody = ws.newBlock('melody_piano');
    root.getInput('TRACKS')!.connection!.connect(operation.previousConnection!);
    operation.getInput('BODY')!.connection!.connect(melody.previousConnection!);
    if (type === 'studio_choice') operation.setFieldValue(op + ':' + args[0], 'SETTING');
    else operation.setFieldValue(op, 'OP');
    if (amount !== undefined) operation.setFieldValue(amount, 'AMOUNT');
    melody.setFieldValue(['c4', '~', 'g4', 'e4'], 'NOTES');
    const source = note(mini('c4 ~ g4 e4')).s('toy_piano').clip(1).velocity(0.85).release(0.08);
    const method = op === 'reverseSample' ? 'speed' : op;
    const expected = Reflect.apply(Reflect.get(source, method), source, args) as Pattern;
    const actual = compileWorkspaceToPattern(ws, { includeStepTicks: false });
    expect(events(actual), op).toEqual(events(expected));
    const code = formatWorkspaceCode(ws);
    expect(code).toContain('.' + method + '(');
    if (type !== 'studio_transform') expect(code).toContain('.' + method + '(' + JSON.stringify(args[0]) + ')');
  } finally {
    ws.dispose();
  }
}

it('matches direct Strudel events at both endpoints of every numeric control', () => {
  for (const [op, endpoints] of Object.entries(effectLimits)) {
    for (const amount of endpoints) compareOperation('studio_effect', op, [amount], amount);
  }
});

it('matches direct Strudel transforms with the default four-part subdivision', () => {
  const reverse = (pattern: Pattern) => pattern.rev();
  const args: Record<typeof transforms[number], unknown[]> = {
    take: [4], drop: [4], extend: [4], replicate: [4], expand: [4], contract: [4],
    reverseSample: [-1], unison: [4], duckorbit: [0], slice: [4, 0], splice: [4, 0],
    chop: [4], fit: [], palindrome: [], iter: [4], shuffle: [4], scramble: [4], ply: [4],
    zoom: [0, 0.25], compress: [0, 0.25], echo: [4, 0.125, 0.5], cut: [4], loop: [1],
    orbit: [0], n: [0], sometimes: [reverse], often: [reverse], rarely: [reverse],
    echoWith: [4, 0.125, reverse], stut: [4, 0.5, 0.125], plyForEach: [4, reverse],
    seed: [4], arp: [0], always: [reverse], never: [reverse],
    revv: [], brak: [], press: [], pressBy: [0.25], fastGap: [4], focus: [0, 0.25],
    iterBack: [4], repeatCycles: [4], swing: [4], striate: [4], loopAt: [4], linger: [0.25],
    degrade: [], undegrade: [], undegradeBy: [0.25], sometimesBy: [0.25, reverse],
    someCycles: [reverse], someCyclesBy: [0.25, reverse], almostAlways: [reverse], almostNever: [reverse],
    juxFlip: [reverse], juxBy: [0.25, reverse], juxFlipBy: [0.25, reverse],
    firstOf: [4, reverse], lastOf: [4, reverse], chunkBack: [4, reverse], fastChunk: [4, reverse],
    chunkInto: [4, reverse], chunkBackInto: [4, reverse], plyWith: [4, reverse], within: [0, 0.25, reverse],
    euclidRot: [1, 4, 0], euclidLegato: [1, 4], euclidLegatoRot: [1, 4, 0],
    jux: [reverse], off: [0.25, reverse], inside: [4, reverse], outside: [4, reverse], chunk: [4, reverse],
  };
  expect([...transforms].sort()).toEqual(Object.keys(args).sort());
  for (const op of transforms) compareOperation('studio_transform', op, args[op]);
});

it('matches direct Strudel events and code for every named setting', () => {
  for (const [op, values] of Object.entries(settings)) {
    for (const value of values) compareOperation('studio_choice', op, [value]);
  }
});

it('selects sample impulse responses and buses inside a bounded audio graph', () => {
  compareOperation('studio_choice', 'ir', ['clap']);
  compareOperation('studio_choice', 'bus', [2]);
  compareOperation('studio_effect', 'kcutoff', [1600], 1600);
});

it('uses the actual scale length for chord inversions across the pinned tonal catalog', async () => {
  const { names, get } = await import('@tonaljs/scale-type');
  const { n } = await import('@strudel/core');
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const harmony = ws.newBlock('studio_harmony');
  root.getInput('TRACKS')!.connection!.connect(harmony.previousConnection!);
  harmony.setFieldValue(1, 'INVERT');
  for (const name of names()) {
    harmony.setFieldValue(name, 'SCALE');
    const scale = 'C4:' + name.replaceAll(' ', ':');
    const reference = stack(...[2, 4, get(name).intervals.length].map(i => n(i).scale(scale).s('toy_piano')));
    expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })), name).toEqual(events(reference));
    expect(formatWorkspaceCode(ws)).toContain('.scale("' + scale + '")');
  }
  ws.dispose();
});

it('matches unipolar inverse waves and cosine on repeated note onsets', async () => {
  const core = await import('@strudel/core');
  for (const wave of ['cosine', 'itri', 'isaw', 'isquare'] as const) {
    const ws = new Blockly.Workspace();
    const root = ws.newBlock('song_root');
    const fx = ws.newBlock('studio_effect');
    const signal = ws.newBlock('studio_signal');
    const sound = ws.newBlock('sound_fx');
    root.getInput('TRACKS')!.connection!.connect(fx.previousConnection!);
    fx.getInput('BODY')!.connection!.connect(sound.previousConnection!);
    fx.getInput('VALUE')!.connection!.connect(signal.outputConnection!);
    signal.setFieldValue(wave, 'WAVE');
    fx.setFieldValue('lpf', 'OP');
    sound.setFieldValue('4', 'RATE');
    const reference = s('dog').velocity(0.9).fast(4).lpf(core[wave].range(300, 3000).slow(4));
    expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false }))).toEqual(events(reference));
    expect(formatWorkspaceCode(ws)).toContain(wave + '.range(');
    ws.dispose();
  }
});

it('bounds tempo events to the Studio toolbar range before they reach Cyclist', () => {
  compareOperation('studio_effect', 'cps', [0.25], 0);
  compareOperation('studio_effect', 'cps', [0.625], 20000);
});

it('matches independently combined patterns for alignment, cycle choices and polymeter', async () => {
  const core = await import('@strudel/core');
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const combine = ws.newBlock('studio_combine');
  const first = ws.newBlock('sound_fx');
  const second = ws.newBlock('sound_fx');
  root.getInput('TRACKS')!.connection!.connect(combine.previousConnection!);
  combine.getInput('BODY')!.connection!.connect(first.previousConnection!);
  first.nextConnection!.connect(second.previousConnection!);
  second.setFieldValue('cat', 'SOUND');
  second.setFieldValue('2', 'RATE');
  for (const op of ['stackLeft', 'stackRight', 'stackCenter', 'stackRepeat', 'stepcat', 'polymeter',
    'polyrhythm', 'tour', 'stepalt', 'slowcatPrime', 'fastcat', 'chooseCycles', 'choose', 'randcat']) {
    combine.setFieldValue(op, 'COMBINE');
    const ref = Reflect.apply(Reflect.get(core, op), core, [s('dog').velocity(0.9), s('cat').velocity(0.9).fast(2)]);
    expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })), op).toEqual(events(ref as Pattern));
    expect(formatWorkspaceCode(ws)).toContain(op + '(');
  }
  ws.dispose();
});

it('selects nested musical parts with native reset, restart, modulo and squeeze timing', async () => {
  const { fastcat, pure, cat } = await import('@strudel/core');
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const picker = ws.newBlock('studio_pick');
  root.getInput('TRACKS')!.connection!.connect(picker.previousConnection!);
  expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false }))).toEqual([]);
  const first = ws.newBlock('sound_fx');
  const second = ws.newBlock('sound_fx');
  picker.getInput('BODY')!.connection!.connect(first.previousConnection!);
  first.nextConnection!.connect(second.previousConnection!);
  second.setFieldValue('cat', 'SOUND');
  second.setFieldValue('2', 'RATE');
  picker.setFieldValue(4, 'I3');
  for (const mode of ['fastcat', 'cat'] as const) {
    picker.setFieldValue(mode, 'MODE');
    const index = { fastcat, cat }[mode](pure(0), pure(1), pure(0), pure(4));
    for (const op of ['pick', 'pickmod', 'pickOut', 'pickmodOut', 'pickReset', 'pickmodReset',
      'pickRestart', 'pickmodRestart', 'pickSqueeze', 'pickmodSqueeze']) {
      picker.setFieldValue(op, 'OP');
      const ref = Reflect.apply(Reflect.get(index, op), index, [[s('dog').velocity(0.9), s('cat').velocity(0.9).fast(2)]]);
      expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })), op).toEqual(events(ref as Pattern));
      expect(formatWorkspaceCode(ws)).toContain(mode + '(0, 1, 0, 4).' + op + '([');
    }
  }
  ws.dispose();
});

it('matches indexed, random and binary signals and binary rhythm placement', async () => {
  const core = await import('@strudel/core');
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const fx = ws.newBlock('studio_effect');
  const gen = ws.newBlock('studio_generator');
  const drum = ws.newBlock('sound_fx');
  root.getInput('TRACKS')!.connection!.connect(fx.previousConnection!);
  fx.getInput('BODY')!.connection!.connect(drum.previousConnection!);
  const math = ws.newBlock('studio_math');
  math.setFieldValue(100, 'ARG');
  const mul = ws.newBlock('studio_math');
  mul.setFieldValue('mul', 'OP');
  mul.setFieldValue(50, 'ARG');
  fx.getInput('VALUE')!.connection!.connect(math.outputConnection!);
  math.getInput('VALUE')!.connection!.connect(mul.outputConnection!);
  mul.getInput('VALUE')!.connection!.connect(gen.outputConnection!);
  fx.setFieldValue('lpf', 'OP');
  drum.setFieldValue('8', 'RATE');
  const source = s('dog').velocity(0.9).fast(8);
  for (const [op, args] of Object.entries({ run: [8], randrun: [8], irand: [8], brandBy: [0.5],
    binary: [50], binaryN: [50, 8], steady: [50] })) {
    gen.setFieldValue(op, 'OP');
    const seq = Reflect.apply(Reflect.get(core, op), core, args) as Pattern<number>;
    const reference = source.lpf(seq.mul(50).add(100));
    expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })), op).toEqual(events(reference));
    expect(formatWorkspaceCode(ws)).toContain(op + '(' + args.join(', ') + ')');
  }
  fx.dispose();
  const rhythm = ws.newBlock('studio_rhythm');
  root.getInput('TRACKS')!.connection!.connect(rhythm.previousConnection!);
  rhythm.getInput('BODY')!.connection!.connect(ws.newBlock('sound_fx').previousConnection!);
  rhythm.setFieldValue('binary', 'OP');
  expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })))
    .toEqual(events(s('dog').velocity(0.9).struct(core.binaryN(170, 8))));
  expect(formatWorkspaceCode(ws)).toContain('.struct(binaryN(170, 8))');
  ws.dispose();
});

it('maps bipolar waves and logarithmic sweeps without admitting invalid filter ranges', async () => {
  const core = await import('@strudel/core');
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const fx = ws.newBlock('studio_effect');
  const signal = ws.newBlock('studio_signal');
  const sound = ws.newBlock('sound_fx');
  root.getInput('TRACKS')!.connection!.connect(fx.previousConnection!);
  fx.getInput('BODY')!.connection!.connect(sound.previousConnection!);
  fx.getInput('VALUE')!.connection!.connect(signal.outputConnection!);
  fx.setFieldValue('lpf', 'OP');
  sound.setFieldValue('8', 'RATE');
  const source = s('dog').velocity(0.9).fast(8);
  for (const name of ['sine2', 'cosine2', 'tri2', 'itri2', 'saw2', 'isaw2', 'square2', 'isquare2', 'rand2'] as const) {
    signal.setFieldValue(name, 'WAVE');
    expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })))
      .toEqual(events(source.lpf(core[name].range2(300, 3000).slow(4))));
    expect(formatWorkspaceCode(ws)).toContain(name + '.range2(300, 3000)');
  }
  signal.setFieldValue('sine', 'WAVE');
  signal.setFieldValue('exponential', 'CURVE');
  expect(events(compileWorkspaceToPattern(ws, { includeStepTicks: false })))
    .toEqual(events(source.lpf(core.sine.rangex(300, 3000).slow(4))));
  expect(formatWorkspaceCode(ws)).toContain('sine.rangex(300, 3000)');
  fx.setFieldValue('pan', 'OP');
  signal.setFieldValue(0, 'MIN');
  expect(() => compileWorkspaceToPattern(ws)).toThrow(/positive/);
  ws.dispose();
});
