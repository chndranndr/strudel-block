import '@strudel/tonal';
import { segments, type Row } from '../workspace/field-rows.ts';
import { rhythmSteps, conditionalSpeed, harmony, voicing, choice, picker, combiner, chipParameters, drumVoice, euclidArgs, DRUM_VELOCITIES, effectCall, transformCall, workspaceToIR, type ParameterExpression, type PatternNode } from './pattern-ir.ts';
import * as Blockly from 'blockly';
import {
  sine2, cosine2, tri2, itri2, saw2, isaw2, square2, isquare2, rand2,
  run, randrun, irand, brandBy, binary, binaryN, steady,
  sine, saw, square, tri, rand, perlin, cosine, itri, isaw, isquare,
  wchoose, choose, cat,
  fastcat, stackLeft, stackRight, stackCenter, stackRepeat, stepcat, polymeter,
  polyrhythm, tour, stepalt, slowcatPrime, chooseCycles, randcat,
  chord, n, note,
  pure,
  s,
  silence,
  stack,
  timeCat,
  type Pattern,
  type StrudelHapValue,
} from '@strudel/core';
import { BLOCK_TYPES } from '../workspace/blocks.ts';
import { DRUM_ROW_SOUNDS, normalizeDrumGrid } from '../workspace/field-drum-grid.ts';
import {
  HOLD_TOKEN,
  REST_TOKEN,
  normalizeMelodyNotes,
} from '../workspace/field-mini-piano.ts';

export const MIN_SPEED_MULTIPLIER = 0.25;
export const MAX_SPEED_MULTIPLIER = 8;
export const COMPILER_DEBOUNCE_MS = 150;

const RELEVANT_EVENT_TYPES = new Set<string>([
  Blockly.Events.BLOCK_CREATE,
  Blockly.Events.BLOCK_DELETE,
  Blockly.Events.BLOCK_CHANGE,
  Blockly.Events.BLOCK_MOVE,
  Blockly.Events.FINISHED_LOADING,
]);

export interface CompileOptions {
  includeStepTicks?: boolean;
}

interface CompileContext {
  includeStepTicks: boolean;
  speedMultiplier: number;
}

/**
 * Generates silent visual-only haps carrying block step indices.
 * Wrapped inside the same Strudel pattern tree as audio layers so time modifiers
 * (.fast, .slow, .rev) keep playheads synchronized with audio.
 */
export function stepTicks(blockId: string, steps = 8): Pattern<StrudelHapValue> {
  if (steps <= 0) {
    return silence;
  }
  if (steps === 1) {
    return pure<StrudelHapValue>({ _playhead: { blockId, step: 0 } });
  }
  const ticks = Array.from({ length: steps }, (_, step) =>
    pure<StrudelHapValue>({ _playhead: { blockId, step } }),
  );
  return fastcat(...ticks);
}

function clampSpeedMultiplier(multiplier: number): number {
  return Math.max(MIN_SPEED_MULTIPLIER, Math.min(MAX_SPEED_MULTIPLIER, multiplier));
}

function applySpeedFactor(
  pattern: Pattern<StrudelHapValue>,
  factor: number,
): Pattern<StrudelHapValue> {
  if (factor > 1) {
    return pattern.fast(factor);
  }
  if (factor < 1) {
    return pattern.slow(1 / factor);
  }
  return pattern;
}

function stackPatterns(patterns: Array<Pattern<StrudelHapValue>>): Pattern<StrudelHapValue> {
  if (patterns.length === 0) {
    return silence;
  }
  if (patterns.length === 1) {
    return patterns[0]!;
  }
  return stack(...patterns);
}

function catPatterns(patterns: Array<Pattern<StrudelHapValue>>): Pattern<StrudelHapValue> {
  if (patterns.length === 0) {
    return silence;
  }
  if (patterns.length === 1) {
    return patterns[0]!;
  }
  return cat(...patterns);
}

function compileDrumGridBlock(
  block: PatternNode,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const grid = normalizeDrumGrid(block.fields.GRID);
  const stepCount = grid[0]?.length ?? 8;
  const layers: Array<Pattern<StrudelHapValue>> = [];

  for (let r = 0; r < DRUM_ROW_SOUNDS.length; r++) {
    const row = grid[r];
    const soundName = DRUM_ROW_SOUNDS[r];
    const vel = DRUM_VELOCITIES[r] ?? 0.85;
    if (!row || !soundName || !row.some((hit) => hit === 1)) {
      continue;
    }
    const steps = row.map((hit) =>
      hit ? s(soundName).velocity(vel) : silence,
    );
    layers.push(fastcat(...steps));
  }

  if (layers.length === 0) {
    return silence;
  }

  if (ctx.includeStepTicks) {
    layers.push(stepTicks(block.id, stepCount));
  }
  return stackPatterns(layers);
}

function compileMelodyPianoBlock(
  block: PatternNode,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const instrument = String(block.fields.INSTRUMENT ?? 'toy_piano');
  const notes = normalizeMelodyNotes(block.fields.NOTES);
  const hasAnyNote = notes.some(
    (token) => token !== REST_TOKEN && token !== HOLD_TOKEN,
  );

  if (!hasAnyNote) {
    return silence;
  }

  const segments: Array<[number, Pattern<StrudelHapValue>]> = [];
  let i = 0;
  while (i < notes.length) {
    const token = notes[i] ?? REST_TOKEN;
    if (token === REST_TOKEN || token === HOLD_TOKEN) {
      let restSpan = 1;
      while (
        i + restSpan < notes.length &&
        (notes[i + restSpan] === REST_TOKEN || notes[i + restSpan] === HOLD_TOKEN)
      ) {
        restSpan++;
      }
      segments.push([restSpan, silence]);
      i += restSpan;
      continue;
    }

    let holdSpan = 1;
    while (i + holdSpan < notes.length && notes[i + holdSpan] === HOLD_TOKEN) {
      holdSpan++;
    }
    segments.push([
      holdSpan,
      note(token).s(instrument).velocity(0.85).clip(1).release(0.08),
    ]);
    i += holdSpan;
  }

  const melodyPattern = timeCat(...segments);

  if (ctx.includeStepTicks) {
    return stack(melodyPattern, stepTicks(block.id, notes.length));
  }
  return melodyPattern;
}

function compileEveryTransform(
  effect: string,
  currentSpeedMultiplier: number,
): (pattern: Pattern<StrudelHapValue>) => Pattern<StrudelHapValue> {
  switch (effect) {
    case 'fast2': {
      const clamped = clampSpeedMultiplier(currentSpeedMultiplier * 2);
      const factor = clamped / currentSpeedMultiplier;
      return (pat) => applySpeedFactor(pat, factor);
    }
    case 'slow2': {
      const clamped = clampSpeedMultiplier(currentSpeedMultiplier * 0.5);
      const factor = clamped / currentSpeedMultiplier;
      return (pat) => applySpeedFactor(pat, factor);
    }
    case 'rev':
      return (pat) => pat.rev();
    case 'echo':
      return (pat) => pat.delay(0.4).room(0.5);
    case 'underwater':
      return (pat) => pat.lpf(600);
    case 'sparkly':
      return (pat) => pat.hpf(800);
    default:
      return (pat) => pat;
  }
}

function compileStatementStack(
  block: PatternNode,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const tracks = block.parts.map(part => compileBlock(part, ctx));
  return stackPatterns(tracks);
}

function compileExpression(e: ParameterExpression): Pattern<number> {
  if (e.kind === 'wave') {
    const wave = { sine, saw, square, tri, rand, perlin, cosine, itri, isaw, isquare,
      sine2, cosine2, tri2, itri2, saw2, isaw2, square2, isquare2, rand2 }[e.wave];
    if (e.exponential) return (e.bipolar ? wave.fromBipolar() : wave).rangex(e.min, e.max).slow(e.period);
    return (e.bipolar ? wave.range2(e.min, e.max) : wave.range(e.min, e.max)).slow(e.period);
  }
  if (e.kind === 'generator') return { run, randrun, irand, brandBy, binary, binaryN, steady }[e.op](e.args[0], e.args[1]);
  if (e.kind === 'weighted') return wchoose([e.first, e.weight], [e.second, 100 - e.weight]);
  if (e.kind === 'pair') return { fastcat, cat, choose }[e.mode](pure(e.first), pure(e.second));
  const input = compileExpression(e.input);
  return Reflect.apply(Reflect.get(input, e.op), input, e.arg === undefined ? [] : [e.arg]) as Pattern<number>;
}

// Operation names have already been validated against the shared registry.
function invokeOperation(pattern: Pattern<StrudelHapValue> | Pattern<number>, op: string, args: unknown[]) {
  const method = Reflect.get(pattern, op);
  if (typeof method !== 'function') throw new Error('Unsupported Strudel operation: ' + op);
  return Reflect.apply(method, pattern, args) as Pattern<StrudelHapValue>;
}

function compileBlock(
  block: PatternNode,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  switch (block.type) {
    case BLOCK_TYPES.REST:
      return silence;
    case BLOCK_TYPES.WEIGHT:
      return compileStatementStack(block, ctx);
    case BLOCK_TYPES.PICK: {
      if (!block.parts.length) return silence;
      const { op, mode, indices } = picker(block);
      const index = { cat, fastcat }[mode](...indices.map(i => pure(i)));
      return invokeOperation(index, op, [block.parts.map(part => compileBlock(part, ctx))]);
    }
    case BLOCK_TYPES.COMBINE: {
      if (!block.parts.length) return silence;
      const combine = { stackLeft, stackRight, stackCenter, stackRepeat, stepcat, polymeter,
        polyrhythm, tour, stepalt, slowcatPrime, fastcat, chooseCycles, choose, randcat }[combiner(block)];
      return combine(...block.parts.map(part => compileBlock(part, ctx)));
    }
    case BLOCK_TYPES.SEQUENCE:
      return block.parts.length ? timeCat(...block.parts.map((p): [number, Pattern<StrudelHapValue>] =>
        [Number(p.fields.WEIGHT ?? 1), compileBlock(p, ctx)])) : silence;
    case BLOCK_TYPES.EUCLID:
      return compileStatementStack(block, ctx).euclid(...euclidArgs(block));
    case BLOCK_TYPES.SHAPE:
      return silence;
    case BLOCK_TYPES.LEAD:
      return catPatterns(block.parts.map(part => compileBlock(part, ctx)));
    case BLOCK_TYPES.VOICING: {
      const { symbol, dictionary, anchor, mode, offset, instrument } = voicing(block);
      if (mode === 'bass') return chord(symbol).rootNotes(Number(block.fields.OCT)).s(instrument);
      if (block.notes) return stackPatterns(block.notes.map(pitch => note(pitch).s(instrument)));
      return chord(symbol).dict(dictionary).anchor(anchor).mode(mode).offset(offset).voicing().s(instrument);
    }
    case BLOCK_TYPES.HARMONY: {
      const { degrees, shift, scale, instrument, play } = harmony(block);
      const voices = degrees.map((d, i) => {
        const degree = n(d).scale(scale);
        const voice = (shift ? degree.scaleTranspose(shift) : degree).s(instrument);
        return play === 'strum' ? voice.late(i / 64) : voice;
      });
      return play === 'arp' ? fastcat(...voices) : stackPatterns(voices);
    }

    case BLOCK_TYPES.CHOICE: {
      const { op, value } = choice(block);
      return invokeOperation(compileStatementStack(block, ctx), op, [value]);
    }
    case BLOCK_TYPES.EFFECT:
    case BLOCK_TYPES.CONTROL: {
      const inner = compileStatementStack(block, ctx);
      const { op, value, low, high } = effectCall(block);
      const parameter = typeof value === 'number' ? value
        : compileExpression(value).withValue(v => Math.max(low, Math.min(high, Number(v) || 0)));
      return invokeOperation(inner, op, [parameter]);
    }
    case BLOCK_TYPES.TRANSFORM: {
      const { op, args, action } = transformCall(block);
      const inner = compileStatementStack(block, ctx);
      return invokeOperation(inner, op, action ? [...args, compileEveryTransform(action, ctx.speedMultiplier)] : args);
    }

    case BLOCK_TYPES.MATH:
    case BLOCK_TYPES.GENERATOR:
    case BLOCK_TYPES.VALUES:
      return silence;
    case BLOCK_TYPES.DEFINE:
    case BLOCK_TYPES.TRACK:
    case BLOCK_TYPES.SECTION:
      return compileStatementStack(block, ctx);
    case BLOCK_TYPES.USE:
      return compileStatementStack(block, ctx).gain(Number(block.fields.LEVEL));
    case BLOCK_TYPES.FUNCTION:
    case BLOCK_TYPES.INPUT:
      return compileStatementStack(block, ctx);
    case BLOCK_TYPES.APPLY: {
      const modified = compileStatementStack(block, ctx);
      if (!block.original) return modified;
      const original = compileStatementStack(block.original, ctx);
      return original.every(Number(block.fields.CYCLES), () => modified);
    }
    case BLOCK_TYPES.CHIP:
      return s('zzfx').zzfx(chipParameters(block));
    case BLOCK_TYPES.SYNTH: {
      const f = block.fields;
      return compileStatementStack(block, ctx).s(String(f.VOICE)).attack(Number(f.ATTACK))
        .decay(Number(f.DECAY)).sustain(Number(f.SUSTAIN)).release(Number(f.RELEASE));
    }
    case BLOCK_TYPES.RHYTHM: {
      const beats = block.fields.OP === 'binary' ? binaryN(Number(block.fields.NUMBER), Number(block.fields.BITS))
        : fastcat(...rhythmSteps(block).map(step => pure(step)));
      const inner = compileStatementStack(block, ctx);
      return block.fields.OP === 'mask' ? inner.mask(beats) : inner.struct(beats);
    }
    case BLOCK_TYPES.SONG_ROOT:
    case BLOCK_TYPES.PLAY_TOGETHER:
      return compileStatementStack(block, ctx);

    case BLOCK_TYPES.PLAY_IN_ORDER: {
      const parts = block.parts.map(part => compileBlock(part, ctx));
      return catPatterns(parts);
    }

    case BLOCK_TYPES.DRUM_MACHINE:
    case BLOCK_TYPES.PIANO_ROLL: {
      const rows = block.fields.ROWS as Row[];
      const solo = rows.some(row => row.solo);
      const layers = rows.map((row, i) => {
        if (row.mute || (solo && !row.solo)) return silence;
        const parts = segments(row).map(({ weight, hit }): [number, Pattern<StrudelHapValue>] => {
          if (!hit) return [weight, silence];
          const drum = drumVoice(row.sound);
          const voice = block.type === BLOCK_TYPES.PIANO_ROLL
            ? note(row.sound).s(String(block.fields.INSTRUMENT)).clip(1)
            : drum.bank ? s(drum.sound).bank(drum.bank) : s(drum.sound);
          const sound = voice.velocity(hit.velocity);
          return [weight, hit.chance === 1 ? sound : sound.degradeBy(1 - hit.chance)];
        });
        const audio = timeCat(...parts);
        return ctx.includeStepTicks ? stack(audio, stepTicks(block.id + ':' + i, row.steps.length)) : audio;
      });
      const result = stackPatterns(layers);
      return block.fields.SWING ? result.swingBy(Number(block.fields.SWING) / 100, 4) : result;
    }

    case BLOCK_TYPES.DRUM_GRID:
      return compileDrumGridBlock(block, ctx);

    case BLOCK_TYPES.MELODY_PIANO:
      return compileMelodyPianoBlock(block, ctx);

    case BLOCK_TYPES.SOUND_FX: {
      const sound = String(block.fields.SOUND ?? 'pop');
      const rawRate = Number(block.fields.RATE ?? '1');
      const rate =
        rawRate === 2 || rawRate === 4 || rawRate === 8 || rawRate === 16 ? rawRate : 1;
      if (rate === 1) {
        return s(sound).velocity(0.9);
      }
      return s(sound).velocity(0.9).fast(rate);
    }

    case BLOCK_TYPES.SPEED_MODIFIER: {
      const rawSpeed = Number(block.fields.SPEED ?? 2);
      const requested = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
      const clampedTotal = clampSpeedMultiplier(ctx.speedMultiplier * requested);
      const effectiveFactor = clampedTotal / ctx.speedMultiplier;
      const inner = compileStatementStack(block, {
        ...ctx,
        speedMultiplier: clampedTotal,
      });
      return applySpeedFactor(inner, effectiveFactor);
    }

    case BLOCK_TYPES.REVERSE_MODIFIER: {
      const inner = compileStatementStack(block, ctx);
      return inner.rev();
    }

    case BLOCK_TYPES.EVERY_MODIFIER: {
      const rawCycles = Number(block.fields.CYCLES ?? 2);
      const cycles = rawCycles === 4 ? 4 : 2;
      const effect = String(block.fields.EFFECT ?? 'rev');
      const speed = conditionalSpeed(block, ctx.speedMultiplier, MIN_SPEED_MULTIPLIER, MAX_SPEED_MULTIPLIER);
      const inner = compileStatementStack(block, ctx);
      return inner.every(cycles, compileEveryTransform(effect, speed));
    }

    case BLOCK_TYPES.ROBOT_ECHO: {
      const size = String(block.fields.SIZE ?? 'small');
      const inner = compileStatementStack(block, ctx);
      return size === 'big' ? inner.delay(0.45).room(0.6) : inner.delay(0.25).room(0.3);
    }

    case BLOCK_TYPES.SIGNAL:
      return silence;
    case BLOCK_TYPES.COZY_FILTER: {
      const mode = String(block.fields.MODE ?? 'normal');
      const inner = compileStatementStack(block, ctx);
      if (mode === 'underwater') {
        return inner.lpf(600);
      }
      if (mode === 'sparkly') {
        return inner.hpf(800);
      }
      return inner;
    }

    case BLOCK_TYPES.VOLUME_KNOB: {
      const level = String(block.fields.LEVEL ?? 'normal');
      const inner = compileStatementStack(block, ctx);
      const gainLevel = level === 'whisper' ? 0.4 : level === 'loud' ? 1.0 : 0.8;
      return inner.gain(gainLevel);
    }

    default:
      return silence;
  }
}

/**
 * Walks only connected `song_root` blocks on the Blockly workspace to build
 * live `@strudel/core` Pattern objects without `eval()`.
 */
export function compileWorkspaceToPattern(
  workspace: Blockly.Workspace | PatternNode[],
  options: CompileOptions = {},
): Pattern<StrudelHapValue> {
  const ctx: CompileContext = {
    includeStepTicks: options.includeStepTicks ?? true,
    speedMultiplier: 1,
  };

  const roots = Array.isArray(workspace) ? workspace : workspaceToIR(workspace);

  if (roots.length === 0) {
    return silence;
  }

  return stackPatterns(roots.map((root) => compileBlock(root, ctx)));
}

export interface DraggableWorkspaceLike {
  isDragging?: () => boolean;
}

export function shouldRecompileForEvent(
  event: Blockly.Events.Abstract,
  workspace?: DraggableWorkspaceLike,
): boolean {
  if (event.isUiEvent) {
    return false;
  }
  if (workspace?.isDragging?.()) {
    return false;
  }
  return RELEVANT_EVENT_TYPES.has(event.type);
}

export interface LivePatternCompilerOptions {
  debounceMs?: number;
  compileFn?: (workspace: Blockly.Workspace) => Pattern<StrudelHapValue>;
  onError?: (error: unknown) => void;
}

/**
 * Listens for Blockly workspace structural/field changes, filters out UI/drag
 * noise, debounces recompilation (default 150ms), and retains the last valid
 * Pattern on transient compilation errors.
 */
export class LivePatternCompiler {
  private readonly workspace: Blockly.Workspace;
  private readonly onPattern: (pattern: Pattern<StrudelHapValue>) => void;
  private readonly debounceMs: number;
  private readonly compileFn: (workspace: Blockly.Workspace) => Pattern<StrudelHapValue>;
  private readonly onError?: (error: unknown) => void;

  private lastValidPattern: Pattern<StrudelHapValue> = silence;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private readonly listener: (event: Blockly.Events.Abstract) => void;

  constructor(
    workspace: Blockly.Workspace,
    onPattern: (pattern: Pattern<StrudelHapValue>) => void,
    options: LivePatternCompilerOptions = {},
  ) {
    this.workspace = workspace;
    this.onPattern = onPattern;
    this.debounceMs = options.debounceMs ?? COMPILER_DEBOUNCE_MS;
    this.compileFn = options.compileFn ?? ((ws) => compileWorkspaceToPattern(ws));
    this.onError = options.onError;

    this.listener = (event) => {
      const draggable = this.workspace as unknown as DraggableWorkspaceLike;
      if (!shouldRecompileForEvent(event, draggable)) {
        return;
      }
      this.scheduleCompile();
    };
    this.workspace.addChangeListener(this.listener);
  }

  compileNow(): Pattern<StrudelHapValue> {
    this.clearPendingTimer();
    try {
      const compiled = this.compileFn(this.workspace);
      this.lastValidPattern = compiled;
    } catch (error) {
      this.onError?.(error);
    }
    return this.lastValidPattern;
  }

  getLastValidPattern(): Pattern<StrudelHapValue> {
    return this.lastValidPattern;
  }

  dispose(): void {
    this.clearPendingTimer();
    this.workspace.removeChangeListener(this.listener);
  }

  private scheduleCompile(): void {
    this.clearPendingTimer();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      const pattern = this.compileNow();
      this.onPattern(pattern);
    }, this.debounceMs);
  }

  private clearPendingTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }
}
