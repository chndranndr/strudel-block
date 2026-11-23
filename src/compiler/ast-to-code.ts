import * as Blockly from 'blockly';
import { BLOCK_TYPES } from '../workspace/blocks.ts';
import { DRUM_ROW_SOUNDS, normalizeDrumGrid } from '../workspace/field-drum-grid.ts';
import {
  HOLD_TOKEN,
  REST_TOKEN,
  normalizeMelodyNotes,
} from '../workspace/field-mini-piano.ts';
import { MAX_SPEED_MULTIPLIER, MIN_SPEED_MULTIPLIER } from './ast-to-pattern.ts';

export interface FormatCodeOptions {
  bpm?: number;
  includeTempoHeader?: boolean;
}

interface CodeContext {
  speedMultiplier: number;
}

function isBlockActive(block: Blockly.Block): boolean {
  return block.isEnabled() && !block.isInsertionMarker();
}

function indentBlock(text: string, prefix = '  '): string {
  return text
    .split('\n')
    .map((line) => `${prefix}${line}`)
    .join('\n');
}

function clampSpeedMultiplier(multiplier: number): number {
  return Math.max(MIN_SPEED_MULTIPLIER, Math.min(MAX_SPEED_MULTIPLIER, multiplier));
}

function formatNumber(value: number): string {
  return String(Number(value.toFixed(4)));
}

function formatCombinator(name: 'stack' | 'cat', items: string[]): string {
  const nonSilent = items.filter((item) => item !== 'silence');
  if (nonSilent.length === 0) {
    return 'silence';
  }
  if (nonSilent.length === 1) {
    return nonSilent[0]!;
  }
  const body = nonSilent.map((item) => indentBlock(item)).join(',\n');
  return `${name}(\n${body}\n)`;
}

function formatDrumGridCode(block: Blockly.Block): string {
  const grid = normalizeDrumGrid(block.getFieldValue('GRID'));
  const layers: string[] = [];

  for (let r = 0; r < DRUM_ROW_SOUNDS.length; r++) {
    const row = grid[r];
    const soundName = DRUM_ROW_SOUNDS[r];
    if (!row || !soundName || !row.some((hit) => hit === 1)) {
      continue;
    }
    const tokens = row.map((hit) => (hit ? soundName : REST_TOKEN));
    layers.push(`s("${tokens.join(' ')}")`);
  }

  return formatCombinator('stack', layers);
}

function formatMelodyPianoCode(block: Blockly.Block): string {
  const instrument = String(block.getFieldValue('INSTRUMENT') ?? 'toy_piano');
  const notes = normalizeMelodyNotes(block.getFieldValue('NOTES'));
  const hasPlayableNote = notes.some(
    (token) => token !== REST_TOKEN && token !== HOLD_TOKEN,
  );

  if (!hasPlayableNote) {
    return 'silence';
  }

  let hasStartedNote = false;
  let hasHold = false;
  const formattedTokens = notes.map((token) => {
    if (token === REST_TOKEN) {
      hasStartedNote = false;
      return REST_TOKEN;
    }
    if (token === HOLD_TOKEN) {
      if (!hasStartedNote) {
        return REST_TOKEN;
      }
      hasHold = true;
      return '_';
    }
    hasStartedNote = true;
    return token;
  });

  const base = `note("${formattedTokens.join(' ')}").s("${instrument}")`;
  return hasHold ? `${base}.clip(1)` : base;
}

function formatEveryMethod(effect: string, currentSpeedMultiplier: number): string | null {
  switch (effect) {
    case 'fast2': {
      const clamped = clampSpeedMultiplier(currentSpeedMultiplier * 2);
      const factor = clamped / currentSpeedMultiplier;
      return factor === 1 ? null : `fast(${formatNumber(factor)})`;
    }
    case 'slow2': {
      const clamped = clampSpeedMultiplier(currentSpeedMultiplier * 0.5);
      const factor = clamped / currentSpeedMultiplier;
      return factor === 1 ? null : `slow(${formatNumber(1 / factor)})`;
    }
    case 'rev':
      return 'rev()';
    case 'echo':
      return 'delay(0.4).room(0.5)';
    case 'underwater':
      return 'lpf(600)';
    case 'sparkly':
      return 'hpf(800)';
    default:
      return null;
  }
}

function formatStatementChain(
  firstBlock: Blockly.Block | null,
  ctx: CodeContext,
): string[] {
  const result: string[] = [];
  let cursor = firstBlock;
  while (cursor) {
    if (isBlockActive(cursor)) {
      result.push(formatBlock(cursor, ctx));
    }
    cursor = cursor.getNextBlock();
  }
  return result;
}

function formatStatementStack(
  block: Blockly.Block,
  inputName: string,
  ctx: CodeContext,
): string {
  const items = formatStatementChain(block.getInputTargetBlock(inputName), ctx);
  return formatCombinator('stack', items);
}

function formatBlock(block: Blockly.Block, ctx: CodeContext): string {
  switch (block.type) {
    case BLOCK_TYPES.SONG_ROOT:
    case BLOCK_TYPES.PLAY_TOGETHER:
      return formatStatementStack(block, 'TRACKS', ctx);

    case BLOCK_TYPES.PLAY_IN_ORDER: {
      const parts = formatStatementChain(block.getInputTargetBlock('PARTS'), ctx);
      return formatCombinator('cat', parts);
    }

    case BLOCK_TYPES.DRUM_GRID:
      return formatDrumGridCode(block);

    case BLOCK_TYPES.MELODY_PIANO:
      return formatMelodyPianoCode(block);

    case BLOCK_TYPES.SOUND_FX: {
      const sound = String(block.getFieldValue('SOUND') ?? 'pop');
      const rawRate = Number(block.getFieldValue('RATE') ?? '1');
      const rate =
        rawRate === 2 || rawRate === 4 || rawRate === 8 || rawRate === 16 ? rawRate : 1;
      return rate === 1 ? `s("${sound}")` : `s("${sound}").fast(${rate})`;
    }

    case BLOCK_TYPES.SPEED_MODIFIER: {
      const rawSpeed = Number(block.getFieldValue('SPEED') ?? 2);
      const requested = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
      const clampedTotal = clampSpeedMultiplier(ctx.speedMultiplier * requested);
      const effectiveFactor = clampedTotal / ctx.speedMultiplier;
      const inner = formatStatementStack(block, 'BODY', {
        speedMultiplier: clampedTotal,
      });
      if (inner === 'silence' || effectiveFactor === 1) {
        return inner;
      }
      if (effectiveFactor > 1) {
        return `${inner}.fast(${formatNumber(effectiveFactor)})`;
      }
      return `${inner}.slow(${formatNumber(1 / effectiveFactor)})`;
    }

    case BLOCK_TYPES.REVERSE_MODIFIER: {
      const inner = formatStatementStack(block, 'BODY', ctx);
      return inner === 'silence' ? 'silence' : `${inner}.rev()`;
    }

    case BLOCK_TYPES.EVERY_MODIFIER: {
      const rawCycles = Number(block.getFieldValue('CYCLES') ?? 2);
      const cycles = rawCycles === 4 ? 4 : 2;
      const effect = String(block.getFieldValue('EFFECT') ?? 'rev');
      const inner = formatStatementStack(block, 'BODY', ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      const method = formatEveryMethod(effect, ctx.speedMultiplier);
      return method ? `${inner}.every(${cycles}, x => x.${method})` : inner;
    }

    case BLOCK_TYPES.ROBOT_ECHO: {
      const size = String(block.getFieldValue('SIZE') ?? 'small');
      const inner = formatStatementStack(block, 'BODY', ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      return size === 'big'
        ? `${inner}.delay(0.45).room(0.6)`
        : `${inner}.delay(0.25).room(0.3)`;
    }

    case BLOCK_TYPES.COZY_FILTER: {
      const mode = String(block.getFieldValue('MODE') ?? 'normal');
      const inner = formatStatementStack(block, 'BODY', ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      if (mode === 'underwater') {
        return `${inner}.lpf(600)`;
      }
      if (mode === 'sparkly') {
        return `${inner}.hpf(800)`;
      }
      return inner;
    }

    case BLOCK_TYPES.VOLUME_KNOB: {
      const level = String(block.getFieldValue('LEVEL') ?? 'normal');
      const inner = formatStatementStack(block, 'BODY', ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      const gainLevel = level === 'whisper' ? 0.4 : level === 'loud' ? 1 : 0.8;
      return `${inner}.gain(${gainLevel})`;
    }

    default:
      return 'silence';
  }
}

/**
 * Generates clean, read-only Strudel code from connected `song_root` blocks
 * with 1-to-1 explicit rest (`~`) and hold (`_`) tokens and zero stepTicks telemetry.
 */
export function formatWorkspaceCode(
  workspace: Blockly.Workspace,
  options: FormatCodeOptions = {},
): string {
  const ctx: CodeContext = { speedMultiplier: 1 };
  const roots = workspace
    .getTopBlocks(true)
    .filter((block) => block.type === BLOCK_TYPES.SONG_ROOT && isBlockActive(block));

  const body =
    roots.length === 0
      ? 'silence'
      : formatCombinator(
          'stack',
          roots.map((root) => formatBlock(root, ctx)),
        );

  const headerParts: string[] = [];
  if (typeof options.bpm === 'number' && Number.isFinite(options.bpm) && options.includeTempoHeader !== false) {
    const roundedBpm = Math.round(options.bpm);
    headerParts.push(`// Tempo: ${roundedBpm} BPM`);
    headerParts.push(`setcps(${roundedBpm} / 60 / 4)`);
  }

  if (body === 'silence') {
    const idleComment = '// Snap blocks inside "When Play Pressed" to see Strudel code!';
    return headerParts.length > 0
      ? `${headerParts.join('\n')}\n\n${idleComment}\nsilence`
      : `${idleComment}\nsilence`;
  }

  return headerParts.length > 0 ? `${headerParts.join('\n')}\n\n${body}` : body;
}
