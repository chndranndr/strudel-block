import * as Blockly from 'blockly';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BLOCK_TYPES, registerStudioBlocks } from '../workspace/blocks.ts';
import {
  COMPILER_DEBOUNCE_MS,
  LivePatternCompiler,
  compileWorkspaceToPattern,
  shouldRecompileForEvent,
} from './ast-to-pattern.ts';

beforeAll(() => {
  registerStudioBlocks();
});

afterEach(() => {
  vi.useRealTimers();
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

describe('AST-to-Pattern Compiler (All 12 Core Blocks)', () => {
  it('ignores disconnected floating blocks completely', () => {
    const ws = new Blockly.Workspace();
    ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
    ws.newBlock(BLOCK_TYPES.SOUND_FX);

    const pattern = compileWorkspaceToPattern(ws);
    expect(pattern.queryArc(0, 1)).toEqual([]);
  });

  it('compiles drum_grid, melody_piano, sound_fx, and stepTicks accurately', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const drums = w.newBlock(BLOCK_TYPES.DRUM_GRID);
      drums.setFieldValue(
        [
          [1, 0, 0, 0, 0, 0, 0, 0],
          [0, 0, 1, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 1, 0, 0, 0],
        ],
        'GRID',
      );
      const melody = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      melody.setFieldValue('kalimba', 'INSTRUMENT');
      melody.setFieldValue(['c4', '~', 'e4', '~', 'g4', '~', 'a4', '~'], 'NOTES');
      const fx = w.newBlock(BLOCK_TYPES.SOUND_FX);
      fx.setFieldValue('laser', 'SOUND');

      attachNext(drums, melody);
      attachNext(melody, fx);
      return drums;
    });

    const haps = compileWorkspaceToPattern(ws)
      .queryArc(0, 1)
      .filter((h) => h.hasOnset());

    const audioHaps = haps.filter((h) => !h.value._playhead);
    const playheadHaps = haps.filter((h) => Boolean(h.value._playhead));

    expect(audioHaps.find((h) => h.value.s === 'bd')?.value.velocity).toBe(0.95);
    expect(audioHaps.find((h) => h.value.s === 'sd')?.value.velocity).toBe(0.85);
    expect(audioHaps.find((h) => h.value.s === 'hh')?.value.velocity).toBe(0.5);
    expect(audioHaps.find((h) => h.value.s === 'laser')?.value.velocity).toBe(0.9);

    const melodyNotes = audioHaps
      .filter((h) => h.value.s === 'kalimba')
      .map((h) => h.value.note);
    expect(melodyNotes).toEqual(['c4', 'e4', 'g4', 'a4']);

    // Both drum_grid and melody_piano inject 8 stepTicks
    expect(playheadHaps).toHaveLength(16);

    // Empty drum_grid + all-rest melody_piano compile cleanly to silence
    const emptyWs = new Blockly.Workspace();
    createRootWith(emptyWs, (w) => {
      const emptyDrums = w.newBlock(BLOCK_TYPES.DRUM_GRID);
      emptyDrums.setFieldValue(
        [
          [0, 0, 0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0, 0, 0],
          [0, 0, 0, 0, 0, 0, 0, 0],
        ],
        'GRID',
      );
      const emptyMelody = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      emptyMelody.setFieldValue(['~', '~', '~', '~', '~', '~', '~', '~'], 'NOTES');
      attachNext(emptyDrums, emptyMelody);
      return emptyDrums;
    });
    expect(compileWorkspaceToPattern(emptyWs).queryArc(0, 1)).toEqual([]);
  });

  it('compiles play_together (stack) and play_in_order (cat across cycles)', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const together = w.newBlock(BLOCK_TYPES.PLAY_TOGETHER);
      const pop = w.newBlock(BLOCK_TYPES.SOUND_FX);
      pop.setFieldValue('pop', 'SOUND');

      const inOrder = w.newBlock(BLOCK_TYPES.PLAY_IN_ORDER);
      const dog = w.newBlock(BLOCK_TYPES.SOUND_FX);
      dog.setFieldValue('dog', 'SOUND');
      const catSfx = w.newBlock(BLOCK_TYPES.SOUND_FX);
      catSfx.setFieldValue('cat', 'SOUND');
      attachNext(dog, catSfx);
      attachBody(inOrder, 'PARTS', dog);

      attachNext(pop, inOrder);
      attachBody(together, 'TRACKS', pop);
      return together;
    });

    const pattern = compileWorkspaceToPattern(ws, { includeStepTicks: false });
    const cycle0 = pattern
      .queryArc(0, 1)
      .filter((h) => h.hasOnset())
      .map((h) => h.value.s);
    const cycle1 = pattern
      .queryArc(1, 2)
      .filter((h) => h.hasOnset())
      .map((h) => h.value.s);

    expect(cycle0.sort()).toEqual(['dog', 'pop']);
    expect(cycle1.sort()).toEqual(['cat', 'pop']);
  });

  it('compiles speed_modifier, reverse_modifier, every_modifier, and all 3 effects blocks', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const vol = w.newBlock(BLOCK_TYPES.VOLUME_KNOB);
      vol.setFieldValue('whisper', 'LEVEL');

      const filter = w.newBlock(BLOCK_TYPES.COZY_FILTER);
      filter.setFieldValue('underwater', 'MODE');

      const echo = w.newBlock(BLOCK_TYPES.ROBOT_ECHO);
      echo.setFieldValue('big', 'SIZE');

      const rev = w.newBlock(BLOCK_TYPES.REVERSE_MODIFIER);

      const melody = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      melody.setFieldValue('chiptune', 'INSTRUMENT');
      melody.setFieldValue(['c4', 'd4', 'e4', 'g4', 'a4', 'c5', '~', '~'], 'NOTES');

      attachBody(rev, 'BODY', melody);
      attachBody(echo, 'BODY', rev);
      attachBody(filter, 'BODY', echo);
      attachBody(vol, 'BODY', filter);
      return vol;
    });

    const pattern = compileWorkspaceToPattern(ws, { includeStepTicks: false });
    const haps = pattern
      .queryArc(0, 1)
      .filter((h) => h.hasOnset())
      .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());

    // Reversed ['c4','d4','e4','g4','a4','c5','~','~'] -> rests at 0,1 then c5,a4,g4,e4,d4,c4
    expect(haps.map((h) => h.value.note)).toEqual(['c5', 'a4', 'g4', 'e4', 'd4', 'c4']);
    expect(haps[0]?.value).toMatchObject({
      s: 'chiptune',
      gain: 0.4,
      cutoff: 600,
      delay: 0.45,
      room: 0.6,
    });

    // Also verify every_modifier + sparkly + loud + 2x slower
    const everyWs = new Blockly.Workspace();
    createRootWith(everyWs, (w) => {
      const everyBlock = w.newBlock(BLOCK_TYPES.EVERY_MODIFIER);
      everyBlock.setFieldValue('2', 'CYCLES');
      everyBlock.setFieldValue('sparkly', 'EFFECT');

      const loud = w.newBlock(BLOCK_TYPES.VOLUME_KNOB);
      loud.setFieldValue('loud', 'LEVEL');

      const bell = w.newBlock(BLOCK_TYPES.SOUND_FX);
      bell.setFieldValue('bell', 'SOUND');

      attachBody(loud, 'BODY', bell);
      attachBody(everyBlock, 'BODY', loud);
      return everyBlock;
    });

    const everyPat = compileWorkspaceToPattern(everyWs, { includeStepTicks: false });
    const c0 = everyPat.queryArc(0, 1).filter((h) => h.hasOnset());
    const c1 = everyPat.queryArc(1, 2).filter((h) => h.hasOnset());
    expect(c0[0]?.value).toMatchObject({ s: 'bell', gain: 1.0, hcutoff: 800 });
    expect(c1[0]?.value.hcutoff).toBeUndefined();
    expect(c1[0]?.value).toMatchObject({ s: 'bell', gain: 1.0 });
  });

  it('clamps nested speed_modifier multipliers between 0.25x and 8x', () => {
    // 6 nested 2x Faster blocks => 64x requested, clamped strictly to 8x
    const fastWs = new Blockly.Workspace();
    createRootWith(fastWs, (w) => {
      const wrappers = Array.from({ length: 6 }, () => {
        const b = w.newBlock(BLOCK_TYPES.SPEED_MODIFIER);
        b.setFieldValue('2', 'SPEED');
        return b;
      });
      const leaf = w.newBlock(BLOCK_TYPES.SOUND_FX);
      leaf.setFieldValue('pop', 'SOUND');
      for (let i = 0; i < wrappers.length - 1; i++) {
        attachBody(wrappers[i]!, 'BODY', wrappers[i + 1]!);
      }
      attachBody(wrappers[wrappers.length - 1]!, 'BODY', leaf);
      return wrappers[0]!;
    });

    const fastHaps = compileWorkspaceToPattern(fastWs, { includeStepTicks: false })
      .queryArc(0, 1)
      .filter((h) => h.hasOnset());
    expect(fastHaps).toHaveLength(8);

    // 4 nested 2x Slower blocks => 0.0625x requested, clamped strictly to 0.25x
    const slowWs = new Blockly.Workspace();
    createRootWith(slowWs, (w) => {
      const wrappers = Array.from({ length: 4 }, () => {
        const b = w.newBlock(BLOCK_TYPES.SPEED_MODIFIER);
        b.setFieldValue('0.5', 'SPEED');
        return b;
      });
      const leaf = w.newBlock(BLOCK_TYPES.SOUND_FX);
      leaf.setFieldValue('pop', 'SOUND');
      for (let i = 0; i < wrappers.length - 1; i++) {
        attachBody(wrappers[i]!, 'BODY', wrappers[i + 1]!);
      }
      attachBody(wrappers[wrappers.length - 1]!, 'BODY', leaf);
      return wrappers[0]!;
    });

    const slowHaps = compileWorkspaceToPattern(slowWs, { includeStepTicks: false })
      .queryArc(0, 4)
      .filter((h) => h.hasOnset());
    expect(slowHaps).toHaveLength(1);
    expect(slowHaps[0]?.whole?.duration.valueOf()).toBe(4);
  });

  it('filters UI/drag events, debounces 150ms, and keeps last valid pattern on errors', async () => {
    // Flush any queued Blockly events from earlier synchronous tests before enabling fake timers.
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const fx = w.newBlock(BLOCK_TYPES.SOUND_FX);
      fx.setFieldValue('bell', 'SOUND');
      return fx;
    });
    vi.advanceTimersByTime(0);

    const onPattern = vi.fn();
    const onError = vi.fn();
    let shouldThrow = false;

    const compiler = new LivePatternCompiler(ws, onPattern, {
      debounceMs: COMPILER_DEBOUNCE_MS,
      compileFn: (targetWs) => {
        if (shouldThrow) {
          throw new Error('simulated transient compile error');
        }
        return compileWorkspaceToPattern(targetWs, { includeStepTicks: false });
      },
      onError,
    });

    const initialPattern = compiler.compileNow();
    expect(initialPattern.queryArc(0, 1)[0]?.value.s).toBe('bell');

    const fxBlock = ws.getBlocksByType(BLOCK_TYPES.SOUND_FX)[0]!;

    // UI event must be ignored
    const uiEvent = new Blockly.Events.ViewportChange(0, 0, 1, ws.id);
    expect(shouldRecompileForEvent(uiEvent, { isDragging: () => false })).toBe(false);

    // Dragging workspace must suppress compilation
    const changeEvent = new Blockly.Events.BlockChange(
      fxBlock,
      'field',
      'SOUND',
      'bell',
      'dog',
    );
    expect(shouldRecompileForEvent(changeEvent, { isDragging: () => true })).toBe(false);
    expect(shouldRecompileForEvent(changeEvent, { isDragging: () => false })).toBe(true);

    // Trigger real workspace block edit -> flush Blockly's 0ms queue, then test 150ms debounce
    fxBlock.setFieldValue('dog', 'SOUND');
    vi.advanceTimersByTime(0);
    expect(onPattern).not.toHaveBeenCalled();

    vi.advanceTimersByTime(149);
    expect(onPattern).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onPattern).toHaveBeenCalledTimes(1);
    expect(compiler.getLastValidPattern().queryArc(0, 1)[0]?.value.s).toBe('dog');

    // Transient error preserves last valid Pattern ('dog')
    shouldThrow = true;
    fxBlock.setFieldValue('cat', 'SOUND');
    vi.advanceTimersByTime(0);
    vi.advanceTimersByTime(150);

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onPattern).toHaveBeenCalledTimes(2);
    expect(compiler.getLastValidPattern().queryArc(0, 1)[0]?.value.s).toBe('dog');

    compiler.dispose();
  });

  it('compiles 1/2, 1/4, 1/8, 1/16 drum_grid resolutions with matching stepTicks', () => {
    for (const stepCount of [2, 4, 8, 16] as const) {
      const ws = new Blockly.Workspace();
      createRootWith(ws, (w) => {
        const drums = w.newBlock(BLOCK_TYPES.DRUM_GRID);
        const kickRow = Array.from({ length: stepCount }, (_, i) =>
          i === 0 || i === stepCount - 1 ? 1 : 0,
        );
        const emptyRow = Array.from({ length: stepCount }, () => 0);
        drums.setFieldValue([kickRow, emptyRow, emptyRow], 'GRID');
        return drums;
      });

      const haps = compileWorkspaceToPattern(ws)
        .queryArc(0, 1)
        .filter((h) => h.hasOnset());
      const kicks = haps
        .filter((h) => h.value.s === 'bd')
        .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());
      const ticks = haps
        .filter((h) => Boolean(h.value._playhead))
        .map((h) => h.value._playhead!.step)
        .sort((a, b) => a - b);

      expect(kicks).toHaveLength(2);
      expect(kicks[0]?.whole?.begin.valueOf()).toBe(0);
      expect(kicks[1]?.whole?.begin.valueOf()).toBeCloseTo((stepCount - 1) / stepCount, 6);
      expect(ticks).toEqual(Array.from({ length: stepCount }, (_, i) => i));
    }
  });

  it('compiles melody_piano Hold (-) spans via timeCat and sustained clip/release', () => {
    const ws = new Blockly.Workspace();
    createRootWith(ws, (w) => {
      const melody = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      melody.setFieldValue('marimba', 'INSTRUMENT');
      melody.setFieldValue(['c4', '-', 'e4', '~'], 'NOTES');
      return melody;
    });

    const haps = compileWorkspaceToPattern(ws)
      .queryArc(0, 1)
      .filter((h) => h.hasOnset())
      .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());

    const notes = haps.filter((h) => !h.value._playhead);
    const ticks = haps.filter((h) => Boolean(h.value._playhead));

    expect(notes).toHaveLength(2);
    expect(notes[0]?.value).toMatchObject({
      note: 'c4',
      s: 'marimba',
      clip: 1,
      release: 0.08,
    });
    expect(notes[0]?.whole?.begin.valueOf()).toBeCloseTo(0, 6);
    expect(notes[0]?.whole?.duration.valueOf()).toBeCloseTo(0.5, 6);
    expect(notes[1]?.value.note).toBe('e4');
    expect(notes[1]?.whole?.begin.valueOf()).toBeCloseTo(0.5, 6);
    expect(notes[1]?.whole?.duration.valueOf()).toBeCloseTo(0.25, 6);
    expect(ticks.map((h) => h.value._playhead!.step)).toEqual([0, 1, 2, 3]);

    // Leading orphaned holds behave as silence; all-hold melody emits silence
    const orphanWs = new Blockly.Workspace();
    createRootWith(orphanWs, (w) => {
      const m = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      m.setFieldValue(['-', '-', 'g4', '-'], 'NOTES');
      return m;
    });
    const orphanNotes = compileWorkspaceToPattern(orphanWs, { includeStepTicks: false })
      .queryArc(0, 1)
      .filter((h) => h.hasOnset());
    expect(orphanNotes).toHaveLength(1);
    expect(orphanNotes[0]?.whole?.begin.valueOf()).toBeCloseTo(0.5, 6);
    expect(orphanNotes[0]?.whole?.duration.valueOf()).toBeCloseTo(0.5, 6);

    const allHoldWs = new Blockly.Workspace();
    createRootWith(allHoldWs, (w) => {
      const m = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      m.setFieldValue(['-', '-', '-', '-'], 'NOTES');
      return m;
    });
    expect(compileWorkspaceToPattern(allHoldWs).queryArc(0, 1)).toEqual([]);

    // 16-step melody with holds emits exact subdivision timing + 16 stepTicks
    const sixteenWs = new Blockly.Workspace();
    createRootWith(sixteenWs, (w) => {
      const m = w.newBlock(BLOCK_TYPES.MELODY_PIANO);
      m.setFieldValue(
        ['c4', '-', '-', '-', 'd4', 'e4', '-', '-', 'g4', '-', '-', '-', 'c5', '~', '~', '~'],
        'NOTES',
      );
      return m;
    });
    const sixteenHaps = compileWorkspaceToPattern(sixteenWs)
      .queryArc(0, 1)
      .filter((h) => h.hasOnset());
    const sixteenNotes = sixteenHaps
      .filter((h) => !h.value._playhead)
      .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());
    const sixteenTicks = sixteenHaps.filter((h) => Boolean(h.value._playhead));

    expect(sixteenNotes.map((h) => h.value.note)).toEqual(['c4', 'd4', 'e4', 'g4', 'c5']);
    expect(sixteenNotes[0]?.whole?.duration.valueOf()).toBeCloseTo(0.25, 6);
    expect(sixteenNotes[1]?.whole?.begin.valueOf()).toBeCloseTo(0.25, 6);
    expect(sixteenNotes[1]?.whole?.duration.valueOf()).toBeCloseTo(1 / 16, 6);
    expect(sixteenNotes[2]?.whole?.begin.valueOf()).toBeCloseTo(5 / 16, 6);
    expect(sixteenNotes[2]?.whole?.duration.valueOf()).toBeCloseTo(3 / 16, 6);
    expect(sixteenTicks).toHaveLength(16);
  });

  it('compiles sound_fx RATE options (1x, 1/2, 1/4, 1/8, 1/16)', () => {
    for (const rateStr of ['1', '2', '4', '8', '16'] as const) {
      const ws = new Blockly.Workspace();
      createRootWith(ws, (w) => {
        const fx = w.newBlock(BLOCK_TYPES.SOUND_FX);
        fx.setFieldValue('pop', 'SOUND');
        fx.setFieldValue(rateStr, 'RATE');
        return fx;
      });
      const haps = compileWorkspaceToPattern(ws, { includeStepTicks: false })
        .queryArc(0, 1)
        .filter((h) => h.hasOnset());
      expect(haps).toHaveLength(Number(rateStr));
      expect(haps[0]?.value).toMatchObject({ s: 'pop', velocity: 0.9 });
    }
  });
});
