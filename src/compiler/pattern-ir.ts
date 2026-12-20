import { get as scaleType } from '@tonaljs/scale-type';
import { voicingRegistry } from '@strudel/tonal';
import chordTools from 'chord-voicings';
import { fromSemitones } from '@tonaljs/interval';
import { definitionResolver, statementChain } from '../workspace/structure.ts';
import type { Row } from '../workspace/field-rows.ts';
import { bipolarWaves, generators, pickers, combiners, effectLimits, mathOps, settings, transforms, unaryMath } from '../workspace/operations.ts';
import { resolveSound } from '../workspace/sound-library.ts';
import type * as Blockly from 'blockly';
import { BLOCK_TYPES } from '../workspace/blocks.ts';

export const DRUM_VELOCITIES = [0.95, 0.85, 0.5] as const;
export interface PatternNode {
  id: string;
  type: string;
  fields: Record<string, unknown>;
  parts: PatternNode[];
  value?: PatternNode;
  original?: PatternNode;
  dictionary?: Record<string, number[][]>;
  notes?: string[];
}

export function workspaceToIR(workspace: Blockly.Workspace): PatternNode[] {
  let count = 0;
  const costs = new WeakMap<PatternNode, number>();
  const resolveDefinition = definitionResolver(workspace);
  const visiting = new Set<string>();
  const shapes = workspace.getTopBlocks(true).filter(b =>
    b.type === BLOCK_TYPES.SHAPE && b.isEnabled() && !b.isInsertionMarker());
  function read(block: Blockly.Block, depth: number, argument?: PatternNode[]): PatternNode {
    if (++count > 4096 || depth > 64) throw new Error('Pattern is too complex');
    const node: PatternNode = { id: block.id, type: block.type, fields: {}, parts: [] };
    for (const input of block.inputList) {
      for (const field of input.fieldRow) {
        if (field.name) node.fields[field.name] = field.getValue();
      }
      for (const child of statementChain(input.connection?.targetBlock() ?? null)) {
        if (child.muted) {
          const rest = { id: child.block.id, type: BLOCK_TYPES.REST, fields: {}, parts: [] };
          costs.set(rest, 1);
          node.parts.push(rest);
          continue;
        }
        const part = read(child.block, depth + 1, argument);
        if (input.name === 'VALUE') node.value = part;
        else node.parts.push(part);
      }
    }
    if (node.type === BLOCK_TYPES.DRUM_MACHINE && Array.isArray(node.fields.ROWS)) {
      node.fields.ROWS = node.fields.ROWS.map(row => ({ ...row, sound: resolveSound(row.sound, 'bd') }));
    }
    if (typeof node.fields.INSTRUMENT === 'string') {
      node.fields.INSTRUMENT = resolveSound(node.fields.INSTRUMENT);
    }
    if (node.type === BLOCK_TYPES.VOICING && String(node.fields.SHAPE).startsWith('custom:')) {
      const slot = String(node.fields.SHAPE).slice(7);
      const variants = shapes.filter(b => b.getFieldValue('SLOT') === slot);
      if (!variants.length) throw Error('Define chord ' + slot + ' first');
      if (variants.length > 8) throw Error('Use up to eight shapes per chord');
      node.dictionary = { '': variants.map(b => {
        const notes = ['FIRST', 'THIRD', 'FIFTH', 'SEVENTH', 'NINTH', 'LAST']
          .slice(0, Number(b.getFieldValue('COUNT'))).map(key => Number(b.getFieldValue(key)));
        if (notes.some((n, i) => i > 0 && n <= notes[i - 1]!)) throw Error('Use increasing chord intervals');
        return notes;
      }) };
    }
    if (node.type === BLOCK_TYPES.INPUT) {
      if (!argument) throw new Error('Place Input music inside a defined effect');
      node.parts = argument;
    }
    if (node.type === BLOCK_TYPES.USE || node.type === BLOCK_TYPES.APPLY) {
      const effect = node.type === BLOCK_TYPES.APPLY;
      const key = (effect ? BLOCK_TYPES.FUNCTION : BLOCK_TYPES.DEFINE) + ':' + node.fields.SLOT;
      if (visiting.has(key)) throw new Error('Circular reference: ' + node.fields.SLOT);
      const definition = resolveDefinition(block);
      if (definition === null) throw new Error('Duplicate definition: ' + node.fields.SLOT);
      if (!definition) throw new Error('Define ' + (effect ? 'effect ' : 'motif ') + node.fields.SLOT + ' first');
      visiting.add(key);
      if (effect && Number(node.fields.CYCLES) > 1) node.original = { ...node };
      node.parts = read(definition, depth + 1, effect ? node.parts : undefined).parts;
      visiting.delete(key);
    }
    if (node.type === BLOCK_TYPES.PLAY_IN_ORDER) {
      node.parts = node.parts.flatMap(p => p.type === BLOCK_TYPES.SECTION
        ? Array<PatternNode>(Number(p.fields.COUNT)).fill(p) : [p]);
    }
    const cost = density(node, costs);
    if (cost > 4096) throw new Error('Pattern is too dense. Reduce repeats or layers.');
    if (node.type === BLOCK_TYPES.LEAD) leadVoices(node);
    costs.set(node, cost);
    return node;
  }
  const roots = workspace.getTopBlocks(true)
    .filter(b => b.type === BLOCK_TYPES.SONG_ROOT && b.isEnabled() && !b.isInsertionMarker())
    .map(b => read(b, 0));
  if (roots.reduce((n, root) => n + costs.get(root)!, 0) > 4096) {
    throw new Error('Pattern is too dense. Reduce repeats or layers.');
  }
  return roots;
}

function density(node: PatternNode, costs: WeakMap<PatternNode, number>): number {
  const { fields, parts, type } = node;
  const original = node.original?.parts ?? [];
  let cost = Math.max(1, [...parts, ...original].reduce((sum, p) => sum + costs.get(p)!, 0));
  if (type === BLOCK_TYPES.TRANSFORM) {
    const { op } = transformCall(node);
    if (['take', 'extend', 'replicate', 'expand', 'contract', 'ply', 'plyForEach', 'chop', 'echo', 'echoWith', 'stut', 'shuffle', 'scramble', 'chunk', 'inside', 'outside',
      'fastChunk', 'chunkInto', 'chunkBackInto', 'chunkBack', 'plyWith', 'striate', 'fastGap', 'repeatCycles',
      'euclidRot', 'euclidLegato', 'euclidLegatoRot', 'linger', 'focus', 'zoom'].includes(op)) {
      cost *= Number(fields.A);
    }
    if (op === 'off' || op.startsWith('jux') || op === 'within') cost *= 2;
  }
  if (type === BLOCK_TYPES.COMBINE && fields.COMBINE === 'tour') cost *= parts.length;
  if (type === BLOCK_TYPES.PICK && fields.MODE === 'fastcat') cost *= 4;
  if (type === BLOCK_TYPES.COMBINE && ['polymeter', 'stackRepeat', 'stepalt'].includes(combiner(node))) {
    cost *= 32;
  }
  if (type === BLOCK_TYPES.EUCLID) cost *= Number(fields.SLOTS);
  if (type === BLOCK_TYPES.SOUND_FX) cost *= Number(fields.RATE);
  if (type === BLOCK_TYPES.DRUM_GRID) cost *= 64;
  if (type === BLOCK_TYPES.MELODY_PIANO) cost *= 32;
  if (type === BLOCK_TYPES.VOICING) cost *= node.dictionary ? 6 : 5;
  if (type === BLOCK_TYPES.HARMONY) cost *= Number(fields.VOICES);
  if (Array.isArray(fields.ROWS)) cost *= fields.ROWS.reduce((sum, row) => sum + 2 * row.steps.length, 0);
  return cost;
}

type Expression =
  | { kind: 'generator'; op: typeof generators[number]; args: [number] | [number, number] }
  | { kind: 'weighted'; first: number; second: number; weight: number }
  | { kind: 'pair'; mode: 'fastcat' | 'cat' | 'choose'; first: number; second: number }
  | { kind: 'math'; op: typeof mathOps[number]; arg?: number; input: Expression }
  | { kind: 'wave'; wave: 'sine' | 'tri' | 'saw' | 'square' | 'rand' | 'perlin' | 'cosine' | 'itri' | 'isaw' | 'isquare' | typeof bipolarWaves[number]; bipolar: boolean; exponential: boolean; min: number; max: number; period: number };

function expression(node: PatternNode, low: number, high: number): Expression {
  const { WAVE, MIN, MAX, PERIOD, OP, ARG, MODE, FIRST, SECOND } = node.fields;
  if (node.type === BLOCK_TYPES.GENERATOR) {
    const op = generators.find(name => name === OP);
    if (!op) throw Error('Invalid generator');
    const n = Number(node.fields.NUMBER);
    const steps = Number(node.fields.STEPS);
    if (op === 'binaryN') return { kind: 'generator', op, args: [n, steps] };
    if (op === 'binary' && !n) return { kind: 'generator', op: 'binaryN', args: [0, 1] };
    const value = op === 'brandBy' ? Math.min(100, n) / 100 : op === 'binary' || op === 'steady' ? n : steps;
    return { kind: 'generator', op, args: [value] };
  }
  if (node.type === BLOCK_TYPES.MATH) {
    if (!node.value) throw new Error('Connect a wave or a number pattern');
    const op = mathOps.find(name => name === OP);
    if (!op) throw new Error('Invalid math');
    if ((op === 'div' || op === 'mod') && Number(ARG) === 0) throw new Error('Cannot divide by zero');
    const arg = unaryMath.some(name => name === op) ? undefined
      : op === 'segment' ? Math.max(1, Math.min(32, Math.round(Number(ARG))))
      : op === 'pow' ? Math.max(0, Math.min(8, Math.round(Number(ARG)))) : Number(ARG);
    return { kind: 'math', op, arg, input: expression(node.value, -20000, 20000) };
  }
  if (node.type === BLOCK_TYPES.VALUES) {
    if (MODE === 'weighted') {
      return { kind: 'weighted', first: Number(FIRST), second: Number(SECOND), weight: Number(node.fields.WEIGHT) };
    }
    return { kind: 'pair', mode: MODE === 'alternate' ? 'cat' : MODE === 'choose' ? 'choose' : 'fastcat',
      first: Number(FIRST), second: Number(SECOND) };
  }
  const bipolar = bipolarWaves.find(name => name === WAVE);
  const exponential = node.fields.CURVE === 'exponential';
  const min = Math.min(high, Math.max(low, Number(MIN)));
  const max = Math.min(high, Math.max(low, Number(MAX)));
  if (exponential && !(min > 0 && max > 0)) throw Error('Exponential waves need positive endpoints');
  return { kind: 'wave', bipolar: !!bipolar, exponential,
    wave: bipolar ?? (WAVE === 'tri' || WAVE === 'saw' || WAVE === 'square' || WAVE === 'rand' || WAVE === 'perlin' ||
      WAVE === 'cosine' || WAVE === 'itri' || WAVE === 'isaw' || WAVE === 'isquare' ? WAVE : 'sine'), min, max,
    period: Number(PERIOD) };
}

export type ParameterExpression = Expression;

export function effectCall(node: PatternNode) {
  const filter = node.type === BLOCK_TYPES.CONTROL;
  const op = (filter ? 'lpf' : node.fields.OP) as keyof typeof effectLimits;
  if (!Object.hasOwn(effectLimits, op)) throw new Error('Unknown effect');
  const [low, high] = effectLimits[op]!;
  const value = node.value ? expression(node.value, low, high)
    : Math.max(low, Math.min(high, Number(filter ? node.fields.HZ : node.fields.AMOUNT)));
  return { op, value, low, high };
}

export function transformCall(node: PatternNode): { op: string; args: number[]; action?: string } {
  const op = node.fields.OP as typeof transforms[number];
  if (!transforms.includes(op)) throw new Error('Unknown transform');
  const a = Number(node.fields.A);
  const b = Math.min(a - 1, Number(node.fields.B));
  const action = String(node.fields.ACTION);
  switch (op) {
    case 'reverseSample': return { op: 'speed', args: [-1] };
    case 'slice': case 'splice': return { op, args: [a, b] };
    case 'compress': case 'zoom': return { op, args: [b / a, (b + 1) / a] };
    case 'euclidLegato': return { op, args: [b + 1, a] };
    case 'euclidRot': case 'euclidLegatoRot': return { op, args: [b + 1, a, Number(node.fields.ROTATE)] };
    case 'focus': return { op, args: [b / a, (b + 1) / a] };
    case 'within': return { op, args: [b / a, (b + 1) / a], action };
    case 'pressBy': case 'linger': case 'undegradeBy': return { op, args: [(b + 1) / a] };
    case 'juxBy': case 'juxFlipBy': case 'someCyclesBy': case 'sometimesBy':
      return { op, args: [(b + 1) / a], action };
    case 'revv': case 'brak': case 'press': case 'degrade': case 'undegrade':
    case 'fit': case 'palindrome': return { op, args: [] };
    case 'unison': return { op, args: [Math.min(a, 8)] };
    case 'n': return { op, args: [Number(node.fields.B)] };
    case 'duckorbit': case 'orbit': return { op, args: [b] };
    case 'loop': return { op, args: [1] };
    case 'arp': return { op, args: [b] };
    case 'stut': return { op, args: [Math.min(a, 8), 0.5, 0.125] };
    case 'echoWith': return { op, args: [Math.min(a, 8), 0.125], action };
    case 'echo': return { op, args: [Math.min(a, 8), 1 / 8, 0.5] };
    case 'always': case 'never': case 'almostNever': case 'almostAlways': case 'someCycles': case 'juxFlip':
    case 'sometimes': case 'often': case 'rarely': case 'jux': return { op, args: [], action };
    case 'off': return { op, args: [1 / a], action };
    case 'plyForEach': case 'firstOf': case 'lastOf': case 'plyWith': case 'chunkBack': case 'fastChunk':
    case 'chunkInto': case 'chunkBackInto':
    case 'inside': case 'outside': case 'chunk': return { op, args: [a], action };
    default: return { op, args: [a] };
  }
}

export function euclidArgs({ fields }: PatternNode): [number, number] {
  const slots = Number(fields.SLOTS);
  return [Math.min(Number(fields.HITS), slots), slots];
}

export function harmony({ fields }: PatternNode) {
  const name = String(fields.SCALE);
  const count = scaleType(name).intervals.length;
  if (!count) throw Error('Unknown scale');
  const degrees = Array.from({ length: Number(fields.VOICES) }, (_, i) => Number(fields.DEGREE) - 1 + 2 * i);
  for (let i = 0; i < Math.min(Number(fields.INVERT), degrees.length - 1); i++) {
    const first = degrees.shift()!;
    degrees.push(first + count);
  }
  return { degrees, shift: Number(fields.SHIFT), scale: `${fields.ROOT}${fields.OCT}:${name.replaceAll(' ', ':')}`, instrument: String(fields.INSTRUMENT), play: fields.PLAY };
}

// A conditional change wraps the whole group. Account for the fastest or
// slowest descendant, including the unmodified branch of nested Every blocks.
export function conditionalSpeed(node: PatternNode, speed: number, min: number, max: number) {
  const effect = node.fields.EFFECT;
  if (effect !== 'fast2' && effect !== 'slow2') return speed;
  function extreme(part: PatternNode, parent: number): number {
    const factor = part.type === BLOCK_TYPES.SPEED_MODIFIER ? Number(part.fields.SPEED) : 1;
    const current = Math.max(min, Math.min(max, parent * factor));
    const children = part.original ? [...part.parts, ...part.original.parts] : part.parts;
    const choose = effect === 'fast2' ? Math.max : Math.min;
    let bound = current;
    for (const child of children) bound = choose(bound, extreme(child, current));
    if (part.type === BLOCK_TYPES.EVERY_MODIFIER && part.fields.EFFECT === effect) {
      return effect === 'fast2' ? Math.min(max, bound * 2) : Math.max(min, bound / 2);
    }
    return bound;
  }
  return node.parts.reduce((bound, part) => (effect === 'fast2' ? Math.max : Math.min)(
    bound, extreme(part, speed),
  ), speed);
}

export function rhythmSteps(node: PatternNode) {
  return (node.fields.ROWS as Row[])[0]!.steps.map(hit => hit ? 1 : 0);
}

export function voicing({ fields: f, dictionary: custom }: PatternNode) {
  const [dictionary, suffix] = String(f.SHAPE).split(':');
  return {
    symbol: String(f.ROOT) + (custom ? '' : suffix), dictionary: custom ?? dictionary!, anchor: String(f.ANCHOR) + f.OCT,
    mode: String(f.MODE), offset: Number(f.OFFSET), instrument: String(f.INSTRUMENT),
  };
}

export function choice({ fields }: PatternNode) {
  const [op, token] = String(fields.SETTING).split(':');
  const value = op && Object.hasOwn(settings, op) ? settings[op]!.find(item => String(item) === token) : undefined;
  if (!op || value === undefined) {
    throw new Error('Unknown tone setting');
  }
  return { op, value };
}

// Use the same picker as tonal.voicings, keeping its history local to a single progression.
function leadVoices({ fields, parts }: PatternNode) {
  const { dictionaryVoicing, minTopNoteDiff } = chordTools.default ?? chordTools;
  let lastVoicing: string[] | undefined;
  for (const part of parts) {
    if (part.type === BLOCK_TYPES.REST) continue;
    if (part.type !== BLOCK_TYPES.VOICING) throw Error('Use only Chord or Rest inside Voice lead');
    if (part.fields.MODE === 'bass') continue;
    const { symbol, dictionary } = voicing(part);
    const shapes = typeof dictionary === 'string' ? voicingRegistry[dictionary].dictionary
      : { '': dictionary['']!.map(notes => notes.map(n => fromSemitones(n)).join(' ')) };
    const notes = dictionaryVoicing({
      dictionary: shapes, chord: symbol, range: [String(fields.LOW), String(fields.HIGH)],
      picker: minTopNoteDiff, lastVoicing,
    });
    if (!notes.length) throw Error('Widen the Voice lead range for ' + symbol);
    part.notes = notes;
    lastVoicing = notes;
  }
}

export function chipParameters({ fields: f }: PatternNode) {
  const wave = String(f.WAVE);
  const shape = ['sine', 'triangle', 'sawtooth', 'tan', 'noise'].indexOf(wave);
  return [0.25, 0, Number(f.FREQ), Number(f.ATTACK), Number(f.HOLD), Number(f.RELEASE),
    Math.max(0, shape), wave === 'square' ? 0 : 1, Number(f.SLIDE), 0, Number(f.JUMP), Number(f.WHEN)];
}

export function drumVoice(id: string) {
  const split = id.lastIndexOf('_');
  return split < id.length - 1 && /^bank_(tidaldrummachines|EmuSP12)_/.test(id)
    ? { sound: id.slice(split + 1), bank: id.slice(0, split) }
    : { sound: id, bank: undefined };
}

export function combiner({ fields }: PatternNode) {
  const name = combiners.find(key => key === fields.COMBINE);
  if (!name) throw Error('Unknown combiner');
  return name;
}

export function picker({ fields }: PatternNode) {
  const op = pickers.find(key => key === fields.OP);
  if (!op) throw new Error('Unknown selection mode');
  const mode = fields.MODE === 'cat' ? 'cat' : 'fastcat';
  return { op, mode, indices: [0, 1, 2, 3].map(i => Number(fields['I' + i])) } as const;
}
