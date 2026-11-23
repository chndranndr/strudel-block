import * as Blockly from 'blockly';
import {
  cat,
  fastcat,
  note,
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

const DRUM_ROW_VELOCITIES = [0.95, 0.85, 0.5] as const;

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

function isBlockActive(block: Blockly.Block): boolean {
  return block.isEnabled() && !block.isInsertionMarker();
}

function compileDrumGridBlock(
  block: Blockly.Block,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const grid = normalizeDrumGrid(block.getFieldValue('GRID'));
  const stepCount = grid[0]?.length ?? 8;
  const layers: Array<Pattern<StrudelHapValue>> = [];

  for (let r = 0; r < DRUM_ROW_SOUNDS.length; r++) {
    const row = grid[r];
    const soundName = DRUM_ROW_SOUNDS[r];
    const vel = DRUM_ROW_VELOCITIES[r] ?? 0.85;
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
  block: Blockly.Block,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const instrument = String(block.getFieldValue('INSTRUMENT') ?? 'toy_piano');
  const notes = normalizeMelodyNotes(block.getFieldValue('NOTES'));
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

function compileStatementChain(
  firstBlock: Blockly.Block | null,
  ctx: CompileContext,
): Array<Pattern<StrudelHapValue>> {
  const compiled: Array<Pattern<StrudelHapValue>> = [];
  let cursor = firstBlock;

  while (cursor) {
    if (isBlockActive(cursor)) {
      compiled.push(compileBlock(cursor, ctx));
    }
    cursor = cursor.getNextBlock();
  }

  return compiled;
}

function compileStatementStack(
  block: Blockly.Block,
  inputName: string,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  const tracks = compileStatementChain(block.getInputTargetBlock(inputName), ctx);
  return stackPatterns(tracks);
}

function compileBlock(
  block: Blockly.Block,
  ctx: CompileContext,
): Pattern<StrudelHapValue> {
  switch (block.type) {
    case BLOCK_TYPES.SONG_ROOT:
    case BLOCK_TYPES.PLAY_TOGETHER:
      return compileStatementStack(block, 'TRACKS', ctx);

    case BLOCK_TYPES.PLAY_IN_ORDER: {
      const parts = compileStatementChain(block.getInputTargetBlock('PARTS'), ctx);
      return catPatterns(parts);
    }

    case BLOCK_TYPES.DRUM_GRID:
      return compileDrumGridBlock(block, ctx);

    case BLOCK_TYPES.MELODY_PIANO:
      return compileMelodyPianoBlock(block, ctx);

    case BLOCK_TYPES.SOUND_FX: {
      const sound = String(block.getFieldValue('SOUND') ?? 'pop');
      const rawRate = Number(block.getFieldValue('RATE') ?? '1');
      const rate =
        rawRate === 2 || rawRate === 4 || rawRate === 8 || rawRate === 16 ? rawRate : 1;
      if (rate === 1) {
        return s(sound).velocity(0.9);
      }
      return fastcat(...Array.from({ length: rate }, () => s(sound).velocity(0.9)));
    }

    case BLOCK_TYPES.SPEED_MODIFIER: {
      const rawSpeed = Number(block.getFieldValue('SPEED') ?? 2);
      const requested = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
      const clampedTotal = clampSpeedMultiplier(ctx.speedMultiplier * requested);
      const effectiveFactor = clampedTotal / ctx.speedMultiplier;
      const inner = compileStatementStack(block, 'BODY', {
        ...ctx,
        speedMultiplier: clampedTotal,
      });
      return applySpeedFactor(inner, effectiveFactor);
    }

    case BLOCK_TYPES.REVERSE_MODIFIER: {
      const inner = compileStatementStack(block, 'BODY', ctx);
      return inner.rev();
    }

    case BLOCK_TYPES.EVERY_MODIFIER: {
      const rawCycles = Number(block.getFieldValue('CYCLES') ?? 2);
      const cycles = rawCycles === 4 ? 4 : 2;
      const effect = String(block.getFieldValue('EFFECT') ?? 'rev');
      const inner = compileStatementStack(block, 'BODY', ctx);
      return inner.every(cycles, compileEveryTransform(effect, ctx.speedMultiplier));
    }

    case BLOCK_TYPES.ROBOT_ECHO: {
      const size = String(block.getFieldValue('SIZE') ?? 'small');
      const inner = compileStatementStack(block, 'BODY', ctx);
      return size === 'big' ? inner.delay(0.45).room(0.6) : inner.delay(0.25).room(0.3);
    }

    case BLOCK_TYPES.COZY_FILTER: {
      const mode = String(block.getFieldValue('MODE') ?? 'normal');
      const inner = compileStatementStack(block, 'BODY', ctx);
      if (mode === 'underwater') {
        return inner.lpf(600);
      }
      if (mode === 'sparkly') {
        return inner.hpf(800);
      }
      return inner;
    }

    case BLOCK_TYPES.VOLUME_KNOB: {
      const level = String(block.getFieldValue('LEVEL') ?? 'normal');
      const inner = compileStatementStack(block, 'BODY', ctx);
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
  workspace: Blockly.Workspace,
  options: CompileOptions = {},
): Pattern<StrudelHapValue> {
  const ctx: CompileContext = {
    includeStepTicks: options.includeStepTicks ?? true,
    speedMultiplier: 1,
  };

  const roots = workspace
    .getTopBlocks(true)
    .filter((block) => block.type === BLOCK_TYPES.SONG_ROOT && isBlockActive(block));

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
