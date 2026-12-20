import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it } from 'vitest';
import { BLOCK_TYPES, registerStudioBlocks } from '../workspace/blocks.ts';
import { SONG_PRESETS } from '../workspace/presets.ts';
import { formatWorkspaceCode } from './ast-to-code.ts';
import { compileWorkspaceToPattern } from './ast-to-pattern.ts';

beforeAll(() => {
  registerStudioBlocks();
});

function createRootWith(
  ws: Blockly.Workspace,
  buildTracks: (ws: Blockly.Workspace) => Blockly.Block,
): Blockly.Block {
  const root = ws.newBlock(BLOCK_TYPES.SONG_ROOT);
  const firstTrack = buildTracks(ws);
  root.getInput('TRACKS')!.connection!.connect(firstTrack.previousConnection!);
  return root;
}

function attachNext(first: Blockly.Block, next: Blockly.Block): void {
  first.nextConnection!.connect(next.previousConnection!);
}

function attachBody(wrapper: Blockly.Block, inputName: string, child: Blockly.Block): void {
  wrapper.getInput(inputName)!.connection!.connect(child.previousConnection!);
}

describe('AST-to-Code Formatter (Peek at Code)', () => {
  it('ignores disconnected floating blocks and formats empty roots cleanly', () => {
    const ws = new Blockly.Workspace();
    ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
    ws.newBlock(BLOCK_TYPES.SOUND_FX);

    const code = formatWorkspaceCode(ws, { bpm: 120 });
    expect(code).toContain('// Tempo: 120 BPM');
    expect(code).toContain('setcps(120 / 60 / 4)');
    expect(code).toContain('silence');
    expect(code).not.toContain('stepTicks');
    expect(code).not.toContain('_playhead');
  });

  it('emits 1-to-1 explicit rest (~) and hold (_) tokens across subdivisions without stepTicks', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const drums = w.newBlock(BLOCK_TYPES.DRUM_GRID);
      drums.setFieldValue(
        [
          [1, 0, 1, 0],
          [0, 1, 0, 1],
          [0, 0, 0, 0],
        ],
        'GRID',
      );

      const melody = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      melody.setFieldValue('marimba', 'INSTRUMENT');
      melody.setFieldValue(['-', 'c4', '-', '~', 'e4', '-', 'g4', '-'], 'NOTES');

      const fx = w.newBlock(BLOCK_TYPES.SOUND_FX);
      fx.setFieldValue('laser', 'SOUND');
      fx.setFieldValue('4', 'RATE');

      attachNext(drums, melody);
      attachNext(melody, fx);
      return drums;
    });

    const code = formatWorkspaceCode(ws, { includeTempoHeader: false });
    expect(code).toContain('s("bd ~ bd ~").velocity(0.95)');
    expect(code).toContain('s("~ sd ~ sd")');
    // Leading orphaned '-' maps to '~', holds after notes map to '_' and trigger .clip(1)
    expect(code).toContain('note("~ c4 _ ~ e4 _ g4 _").s("marimba").clip(1).velocity(0.85).release(0.08)');
    expect(code).toContain('s("laser").velocity(0.9).fast(4)');
    expect(code).not.toContain('stepTicks');
    expect(code).not.toContain('_playhead');
  });

  it('formats all structure, time-magic (with speed clamping), and effects blocks', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const together = w.newBlock(BLOCK_TYPES.PLAY_TOGETHER);

      const inOrder = w.newBlock(BLOCK_TYPES.PLAY_IN_ORDER);
      const dog = w.newBlock(BLOCK_TYPES.SOUND_FX);
      dog.setFieldValue('dog', 'SOUND');
      dog.setFieldValue('1', 'RATE');
      const cat = w.newBlock(BLOCK_TYPES.SOUND_FX);
      cat.setFieldValue('cat', 'SOUND');
      cat.setFieldValue('2', 'RATE');
      attachNext(dog, cat);
      attachBody(inOrder, 'PARTS', dog);

      const vol = w.newBlock(BLOCK_TYPES.VOLUME_KNOB);
      vol.setFieldValue('whisper', 'LEVEL');
      const filter = w.newBlock(BLOCK_TYPES.COZY_FILTER);
      filter.setFieldValue('underwater', 'MODE');
      const echo = w.newBlock(BLOCK_TYPES.ROBOT_ECHO);
      echo.setFieldValue('big', 'SIZE');
      const every = w.newBlock(BLOCK_TYPES.EVERY_MODIFIER);
      every.setFieldValue('4', 'CYCLES');
      every.setFieldValue('sparkly', 'EFFECT');
      const rev = w.newBlock(BLOCK_TYPES.REVERSE_MODIFIER);

      // 4 nested 2x Faster blocks => clamped at 8x total
      const speeds = Array.from({ length: 4 }, () => {
        const s = w.newBlock(BLOCK_TYPES.SPEED_MODIFIER);
        s.setFieldValue('2', 'SPEED');
        return s;
      });
      const bell = w.newBlock(BLOCK_TYPES.SOUND_FX);
      bell.setFieldValue('bell', 'SOUND');
      bell.setFieldValue('1', 'RATE');

      for (let i = 0; i < speeds.length - 1; i++) {
        attachBody(speeds[i]!, 'BODY', speeds[i + 1]!);
      }
      attachBody(speeds[speeds.length - 1]!, 'BODY', bell);
      attachBody(rev, 'BODY', speeds[0]!);
      attachBody(every, 'BODY', rev);
      attachBody(echo, 'BODY', every);
      attachBody(filter, 'BODY', echo);
      attachBody(vol, 'BODY', filter);

      attachNext(inOrder, vol);
      attachBody(together, 'TRACKS', inOrder);
      return together;
    });

    const code = formatWorkspaceCode(ws, { includeTempoHeader: false });
    expect(code).toContain('cat(');
    expect(code).toContain('s("dog")');
    expect(code).toContain('s("cat").velocity(0.9).fast(2)');
    expect(code).toContain(
      's("bell").velocity(0.9).fast(2).fast(2).fast(2).rev().every(4, x => x.hpf(800)).delay(0.45).room(0.6).lpf(600).gain(0.4)',
    );
    // Fourth fast(2) omitted because speed clamped cleanly at 8x
    expect(code).not.toContain('.fast(2).fast(2).fast(2).fast(2)');
  });

  it('loads all 4 curated presets cleanly, generating valid code and live audio haps', () => {
    expect(SONG_PRESETS).toHaveLength(4);
    for (const preset of SONG_PRESETS) {
      const ws = new Blockly.Workspace();
      Blockly.serialization.workspaces.load(preset.workspace, ws);

      const code = formatWorkspaceCode(ws, { bpm: preset.bpm });
      expect(code).toContain(`// Tempo: ${preset.bpm} BPM`);
      expect(code).not.toContain('stepTicks');
      expect(code).not.toContain('_playhead');
      expect(code.trim().endsWith('silence')).toBe(false);

      const audioHaps = compileWorkspaceToPattern(ws, { includeStepTicks: false })
        .queryArc(0, 1)
        .filter((h) => h.hasOnset());
      expect(audioHaps.length).toBeGreaterThan(0);
    }
  });
});

it('keeps active silent cycles in cat while ignoring disabled parts', () => {
  const ws = new Blockly.Workspace();
  const seq = createRootWith(ws, w => w.newBlock(BLOCK_TYPES.PLAY_IN_ORDER)).getInputTargetBlock('TRACKS')!;
  const dog = ws.newBlock(BLOCK_TYPES.SOUND_FX);
  const blank = ws.newBlock(BLOCK_TYPES.PLAY_TOGETHER);
  const bell = ws.newBlock(BLOCK_TYPES.SOUND_FX);
  bell.setFieldValue('bell', 'SOUND');
  attachBody(seq, 'PARTS', dog);
  attachNext(dog, blank);
  attachNext(blank, bell);
  const events = compileWorkspaceToPattern(ws).queryArc(0, 4);
  expect(events.map(h => [Number(h.whole!.begin), h.value.s])).toEqual([[0, 'dog'], [2, 'bell'], [3, 'dog']]);
  expect(formatWorkspaceCode(ws)).toMatch(/dog[^]*silence[^]*bell/);
  blank.setDisabledReason(true, 'test');
  expect(formatWorkspaceCode(ws)).not.toContain('silence');
  ws.dispose();
});

it('round trips a typed filter signal and follows its range over four cycles', () => {
  const ws = new Blockly.Workspace();
  const filter = createRootWith(ws, w => w.newBlock('studio_control')).getInputTargetBlock('TRACKS')!;
  attachBody(filter, 'BODY', ws.newBlock(BLOCK_TYPES.SOUND_FX));
  const signal = ws.newBlock('studio_signal');
  filter.getInput('VALUE')!.connection!.connect(signal.outputConnection!);
  const copy = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(ws), copy);
  expect(formatWorkspaceCode(copy)).toContain('.lpf(sine.range(300, 3000).slow(4))');
  const events = compileWorkspaceToPattern(copy).queryArc(0, 4);
  expect(events.map(h => Math.round(Number(h.value.cutoff)))).toEqual([1650, 3000, 1650, 300]);
  ws.dispose();
  copy.dispose();
});

it('keeps the same signal connection when editing a collapsed filter', async () => {
  const { setFilterSignal } = await import('../workspace/field-parameter.ts');
  const ws = new Blockly.Workspace();
  const filter = createRootWith(ws, w => w.newBlock('studio_control')).getInputTargetBlock('TRACKS')!;
  attachBody(filter, 'BODY', ws.newBlock(BLOCK_TYPES.SOUND_FX));
  setFilterSignal(filter, 'sine', 100, 900, 2);
  const source = filter.getInputTargetBlock('VALUE');
  filter.setCollapsed(true);
  setFilterSignal(filter, 'tri', 200, 800, 4);
  expect(filter.getInputTargetBlock('VALUE')).toBe(source);
  expect(formatWorkspaceCode(ws)).toContain('.lpf(tri.range(200, 800).slow(4))');
  ws.dispose();
});
