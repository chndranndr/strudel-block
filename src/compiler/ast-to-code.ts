import { activeRows, segments, type Row } from '../workspace/field-rows.ts';
import { rhythmSteps, conditionalSpeed, harmony, voicing, choice, picker, combiner, chipParameters, drumVoice, euclidArgs, DRUM_VELOCITIES, effectCall, transformCall, workspaceToIR, type ParameterExpression, type PatternNode } from './pattern-ir.ts';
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
  const nonSilent = name === 'cat' ? items : items.filter(item => item !== 'silence');
  if (nonSilent.length === 0) {
    return 'silence';
  }
  if (nonSilent.length === 1) {
    return nonSilent[0]!;
  }
  const body = nonSilent.map((item) => indentBlock(item)).join(',\n');
  return `${name}(\n${body}\n)`;
}

function formatDrumGridCode(block: PatternNode): string {
  const grid = normalizeDrumGrid(block.fields.GRID);
  const layers: string[] = [];

  for (let r = 0; r < DRUM_ROW_SOUNDS.length; r++) {
    const row = grid[r];
    const soundName = DRUM_ROW_SOUNDS[r];
    if (!row || !soundName || !row.some((hit) => hit === 1)) {
      continue;
    }
    const tokens = row.map((hit) => (hit ? soundName : REST_TOKEN));
    layers.push(`s("${tokens.join(' ')}").velocity(${DRUM_VELOCITIES[r]})`);
  }

  return formatCombinator('stack', layers);
}

function formatMelodyPianoCode(block: PatternNode): string {
  const instrument = String(block.fields.INSTRUMENT ?? 'toy_piano');
  const notes = normalizeMelodyNotes(block.fields.NOTES);
  const hasPlayableNote = notes.some(
    (token) => token !== REST_TOKEN && token !== HOLD_TOKEN,
  );

  if (!hasPlayableNote) {
    return 'silence';
  }

  let hasStartedNote = false;
  const formattedTokens = notes.map((token) => {
    if (token === REST_TOKEN) {
      hasStartedNote = false;
      return REST_TOKEN;
    }
    if (token === HOLD_TOKEN) {
      if (!hasStartedNote) {
        return REST_TOKEN;
      }
      return '_';
    }
    hasStartedNote = true;
    return token;
  });

  const base = `note("${formattedTokens.join(' ')}").s("${instrument}")`;
  return `${base}.clip(1).velocity(0.85).release(0.08)`;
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

function formatStatementStack(
  block: PatternNode,
  ctx: CodeContext,
): string {
  const items = block.parts.map(part => formatBlock(part, ctx));
  return formatCombinator('stack', items);
}

function formatExpression(e: ParameterExpression): string {
  if (e.kind === 'wave') {
    const scale = e.exponential ? (e.bipolar ? 'fromBipolar().rangex' : 'rangex') : e.bipolar ? 'range2' : 'range';
    return `${e.wave}.${scale}(${e.min}, ${e.max}).slow(${e.period})`;
  }
  if (e.kind === 'generator') return e.op + '(' + e.args.join(', ') + ')';
  if (e.kind === 'weighted') return `wchoose([${e.first}, ${e.weight}], [${e.second}, ${100 - e.weight}])`;
  if (e.kind === 'pair') return `${e.mode}(${e.first}, ${e.second})`;
  return `${formatExpression(e.input)}.${e.op}(${e.arg ?? ''})`;
}

function formatBlock(block: PatternNode, ctx: CodeContext): string {
  switch (block.type) {
    case BLOCK_TYPES.REST:
      return 'silence';
    case BLOCK_TYPES.WEIGHT:
      return formatStatementStack(block, ctx);
    case BLOCK_TYPES.PICK: {
      if (!block.parts.length) return 'silence';
      const { op, mode, indices } = picker(block);
      return mode + '(' + indices.join(', ') + ').' + op + '([' + block.parts.map(p => formatBlock(p, ctx)).join(', ') + '])';
    }
    case BLOCK_TYPES.COMBINE:
      return block.parts.length
        ? `${combiner(block)}(${block.parts.map(part => formatBlock(part, ctx)).join(', ')})` : 'silence';
    case BLOCK_TYPES.SEQUENCE:
      return block.parts.length ? `timeCat(${block.parts.map(p =>
        `[${Number(p.fields.WEIGHT ?? 1)}, ${formatBlock(p, ctx)}]`).join(', ')})` : 'silence';
    case BLOCK_TYPES.EUCLID:
      return `${formatStatementStack(block, ctx)}.euclid(${euclidArgs(block).join(', ')})`;
    case BLOCK_TYPES.SHAPE:
      return 'silence';
    case BLOCK_TYPES.LEAD:
      return formatCombinator('cat', block.parts.map(part => formatBlock(part, ctx)));
    case BLOCK_TYPES.VOICING: {
      const { symbol, dictionary, anchor, mode, offset, instrument } = voicing(block);
      if (mode === 'bass') return `chord("${symbol}").rootNotes(${block.fields.OCT}).s("${instrument}")`;
      if (block.notes) return formatCombinator('stack', block.notes.map(pitch =>
        `note("${pitch}").s("${instrument}")`));
      return `chord("${symbol}").dict(${JSON.stringify(dictionary)}).anchor("${anchor}").mode("${mode}").offset(${offset}).voicing().s("${instrument}")`;
    }
    case BLOCK_TYPES.HARMONY: {
      const { degrees, shift, scale, instrument, play } = harmony(block);
      const voices = degrees.map((d, i) => `n(${d}).scale("${scale}")${shift ? `.scaleTranspose(${shift})` : ''}.s("${instrument}")` +
        (play === 'strum' ? `.late(${i / 64})` : ''));
      return `${play === 'arp' ? 'fastcat' : 'stack'}(${voices.join(', ')})`;
    }

    case BLOCK_TYPES.CHOICE: {
      const { op, value } = choice(block);
      return `${formatStatementStack(block, ctx)}.${op}(${JSON.stringify(value)})`;
    }
    case BLOCK_TYPES.EFFECT:
    case BLOCK_TYPES.CONTROL: {
      const inner = formatStatementStack(block, ctx);
      const { op, value, low, high } = effectCall(block);
      const param = typeof value === 'number' ? String(value) : formatExpression(value) +
        (value.kind === 'wave' ? '' : `.withValue(x => Math.max(${low}, Math.min(${high}, Number(x) || 0)))`);
      return `${inner}.${op}(${param})`;
    }
    case BLOCK_TYPES.TRANSFORM: {
      const { op, args, action } = transformCall(block);
      const params = args.map(String);
      if (action) params.push('x => x.' + formatEveryMethod(action, ctx.speedMultiplier));
      return `${formatStatementStack(block, ctx)}.${op}(${params.join(', ')})`;
    }

    case BLOCK_TYPES.MATH:
    case BLOCK_TYPES.GENERATOR:
    case BLOCK_TYPES.VALUES:
      return 'silence';
    case BLOCK_TYPES.DEFINE:
    case BLOCK_TYPES.TRACK:
    case BLOCK_TYPES.SECTION:
      return formatStatementStack(block, ctx);
    case BLOCK_TYPES.USE:
      return `${formatStatementStack(block, ctx)}.gain(${Number(block.fields.LEVEL)})`;
    case BLOCK_TYPES.FUNCTION:
    case BLOCK_TYPES.INPUT:
      return formatStatementStack(block, ctx);
    case BLOCK_TYPES.APPLY: {
      const modified = formatStatementStack(block, ctx);
      if (!block.original) return modified;
      return `${formatStatementStack(block.original, ctx)}.every(${block.fields.CYCLES}, () => ${modified})`;
    }
    case BLOCK_TYPES.CHIP:
      return `s("zzfx").zzfx(${JSON.stringify(chipParameters(block))})`;
    case BLOCK_TYPES.SYNTH: {
      const f = block.fields;
      return `${formatStatementStack(block, ctx)}.s("${f.VOICE}").attack(${f.ATTACK}).decay(${f.DECAY}).sustain(${f.SUSTAIN}).release(${f.RELEASE})`;
    }
    case BLOCK_TYPES.RHYTHM: {
      if (block.fields.OP === 'binary') {
        return `${formatStatementStack(block, ctx)}.struct(binaryN(${block.fields.NUMBER}, ${block.fields.BITS}))`;
      }
      const method = block.fields.OP === 'mask' ? 'mask' : 'struct';
      return `${formatStatementStack(block, ctx)}.${method}(fastcat(${rhythmSteps(block).join(', ')}))`;
    }
    case BLOCK_TYPES.SONG_ROOT:
    case BLOCK_TYPES.PLAY_TOGETHER:
      return formatStatementStack(block, ctx);

    case BLOCK_TYPES.PLAY_IN_ORDER: {
      const parts = block.parts.map(part => formatBlock(part, ctx));
      return formatCombinator('cat', parts);
    }

    case BLOCK_TYPES.DRUM_MACHINE:
    case BLOCK_TYPES.PIANO_ROLL: {
      const rows = activeRows(block.fields.ROWS as Row[]);
      const result = formatCombinator('stack', rows.map(row => {
        const parts = segments(row).map(({ weight, hit }) => {
          if (!hit) return `[${weight}, silence]`;
          const drum = drumVoice(row.sound);
          const voice = block.type === BLOCK_TYPES.PIANO_ROLL
            ? `note("${row.sound}").s("${block.fields.INSTRUMENT}").clip(1)`
            : `s("${drum.sound}")` + (drum.bank ? `.bank("${drum.bank}")` : '');
          const chance = hit.chance === 1 ? '' : `.degradeBy(${1 - hit.chance})`;
          return `[${weight}, ${voice}.velocity(${hit.velocity})${chance}]`;
        });
        return `timeCat(${parts.join(', ')})`;
      }));
      return block.fields.SWING ? `${result}.swingBy(${Number(block.fields.SWING) / 100}, 4)` : result;
    }

    case BLOCK_TYPES.DRUM_GRID:
      return formatDrumGridCode(block);

    case BLOCK_TYPES.MELODY_PIANO:
      return formatMelodyPianoCode(block);

    case BLOCK_TYPES.SOUND_FX: {
      const sound = String(block.fields.SOUND ?? 'pop');
      const rawRate = Number(block.fields.RATE ?? '1');
      const rate =
        rawRate === 2 || rawRate === 4 || rawRate === 8 || rawRate === 16 ? rawRate : 1;
      return rate === 1 ? `s("${sound}").velocity(0.9)` : `s("${sound}").velocity(0.9).fast(${rate})`;
    }

    case BLOCK_TYPES.SPEED_MODIFIER: {
      const rawSpeed = Number(block.fields.SPEED ?? 2);
      const requested = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
      const clampedTotal = clampSpeedMultiplier(ctx.speedMultiplier * requested);
      const effectiveFactor = clampedTotal / ctx.speedMultiplier;
      const inner = formatStatementStack(block, {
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
      const inner = formatStatementStack(block, ctx);
      return inner === 'silence' ? 'silence' : `${inner}.rev()`;
    }

    case BLOCK_TYPES.EVERY_MODIFIER: {
      const rawCycles = Number(block.fields.CYCLES ?? 2);
      const cycles = rawCycles === 4 ? 4 : 2;
      const effect = String(block.fields.EFFECT ?? 'rev');
      const speed = conditionalSpeed(block, ctx.speedMultiplier, MIN_SPEED_MULTIPLIER, MAX_SPEED_MULTIPLIER);
      const inner = formatStatementStack(block, ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      const method = formatEveryMethod(effect, speed);
      return method ? `${inner}.every(${cycles}, x => x.${method})` : inner;
    }

    case BLOCK_TYPES.ROBOT_ECHO: {
      const size = String(block.fields.SIZE ?? 'small');
      const inner = formatStatementStack(block, ctx);
      if (inner === 'silence') {
        return 'silence';
      }
      return size === 'big'
        ? `${inner}.delay(0.45).room(0.6)`
        : `${inner}.delay(0.25).room(0.3)`;
    }

    case BLOCK_TYPES.SIGNAL:
      return 'silence';
    case BLOCK_TYPES.COZY_FILTER: {
      const mode = String(block.fields.MODE ?? 'normal');
      const inner = formatStatementStack(block, ctx);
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
      const level = String(block.fields.LEVEL ?? 'normal');
      const inner = formatStatementStack(block, ctx);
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
  workspace: Blockly.Workspace | PatternNode[],
  options: FormatCodeOptions = {},
): string {
  const ctx: CodeContext = { speedMultiplier: 1 };
  const roots = Array.isArray(workspace) ? workspace : workspaceToIR(workspace);

  const body =
    roots.length === 0
      ? 'silence'
      : formatCombinator(
          'stack',
          roots.map((root) => formatBlock(root, ctx)),
        );

  const headerParts: string[] = [];
  const local = new Set(body.match(/\b(?:pack_[a-z0-9]+_v[0-9]+_[a-z0-9]+|bank_[A-Za-z0-9_]+)\b/g));
  if (local.size) headerParts.push('// Requires local samples: ' + [...local].join(', '));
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
