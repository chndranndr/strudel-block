import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { compileWorkspaceToPattern } from '../compiler/ast-to-pattern.ts';
import { BLOCK_TYPES, registerStudioBlocks } from '../workspace/blocks.ts';
import {
  PlayheadBus,
  type AudioClockLike,
  type DocumentVisibilityLike,
  type PlayheadTarget,
} from './playhead-bus.ts';

beforeAll(() => {
  registerStudioBlocks();
});

function createMockRaf() {
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  const requestFrame = vi.fn((cb: FrameRequestCallback) => {
    const id = nextId++;
    callbacks.set(id, cb);
    return id;
  });

  const cancelFrame = vi.fn((id: number) => {
    callbacks.delete(id);
  });

  const flushFrame = (timestamp = 0) => {
    const pending = Array.from(callbacks.entries());
    callbacks.clear();
    for (const [, cb] of pending) {
      cb(timestamp);
    }
  };

  return {
    requestFrame,
    cancelFrame,
    flushFrame,
    pendingCount: () => callbacks.size,
  };
}

function createMockDocument() {
  let hidden = false;
  const listeners = new Set<() => void>();

  const documentRef: DocumentVisibilityLike & { setHidden(next: boolean): void } = {
    get hidden() {
      return hidden;
    },
    addEventListener(type, listener) {
      if (type === 'visibilitychange') {
        listeners.add(listener);
      }
    },
    removeEventListener(type, listener) {
      if (type === 'visibilitychange') {
        listeners.delete(listener);
      }
    },
    setHidden(next: boolean) {
      hidden = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };

  return {
    documentRef,
    listenerCount: () => listeners.size,
  };
}

describe('Phase 2 PlayheadBus Sync Loop', () => {
  it('compensates visualNow for baseLatency + outputLatency', () => {
    const clock = {
      currentTime: 1.05,
      baseLatency: 0.02,
      outputLatency: 0.08,
    };

    const bus = new PlayheadBus({ documentRef: null });
    bus.attachAudioContext(clock as AudioClockLike);

    const setActiveStep = vi.fn();
    bus.registerTarget('b1', { setActiveStep });
    bus.enqueueTick({ blockId: 'b1', step: 3, targetTime: 1.0, endTime: 1.2 });

    // visualNow = 1.05 - (0.02 + 0.08) = 0.95 < 1.0 -> not due yet
    expect(bus.getVisualNow()).toBeCloseTo(0.95, 6);
    bus.drain();
    expect(setActiveStep).not.toHaveBeenCalled();

    // Advance clock to 1.10 -> visualNow = 1.00 >= 1.0 -> fires step 3
    clock.currentTime = 1.10;
    expect(bus.getVisualNow()).toBeCloseTo(1.0, 6);
    bus.drain();
    expect(setActiveStep).toHaveBeenCalledTimes(1);
    expect(setActiveStep).toHaveBeenCalledWith(3);

    bus.dispose();
  });

  it('deduplicates multiple due ticks per blockId and dirty-checks step updates', () => {
    const bus = new PlayheadBus({ documentRef: null });
    const setActiveStep = vi.fn();
    bus.registerTarget('b1', { setActiveStep });

    bus.enqueueTick({ blockId: 'b1', step: 0, targetTime: 0.5, endTime: 0.7 });
    bus.enqueueTick({ blockId: 'b1', step: 1, targetTime: 0.6, endTime: 0.8 });
    bus.enqueueTick({ blockId: 'b1', step: 2, targetTime: 0.7, endTime: 0.9 });

    // Only the latest due step (2) should be applied once
    bus.drain(0.75);
    expect(setActiveStep).toHaveBeenCalledTimes(1);
    expect(setActiveStep).toHaveBeenCalledWith(2);

    // Another tick with the same step 2 must not trigger redundant DOM/SVG work
    bus.enqueueTick({ blockId: 'b1', step: 2, targetTime: 0.8, endTime: 1.0 });
    bus.drain(0.85);
    expect(setActiveStep).toHaveBeenCalledTimes(1);

    bus.dispose();
  });

  it('drives 16 simultaneous blocks from one shared rAF loop', () => {
    const raf = createMockRaf();
    const clock = { currentTime: 1.0, baseLatency: 0, outputLatency: 0 };
    const bus = new PlayheadBus({
      requestFrame: raf.requestFrame,
      cancelFrame: raf.cancelFrame,
      documentRef: null,
    });
    bus.attachAudioContext(clock);

    const targets: Array<{ setActiveStep: ReturnType<typeof vi.fn> }> = [];
    for (let i = 0; i < 16; i++) {
      const target = { setActiveStep: vi.fn() };
      targets.push(target);
      bus.registerTarget(`block_${i}`, target as PlayheadTarget);
      bus.enqueueTick({
        blockId: `block_${i}`,
        step: i % 8,
        targetTime: 1.0,
        endTime: 1.25,
      });
    }

    bus.start();
    expect(raf.requestFrame).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(1);

    raf.flushFrame(16);
    expect(raf.requestFrame).toHaveBeenCalledTimes(2);
    expect(raf.pendingCount()).toBe(1);

    for (let i = 0; i < 16; i++) {
      expect(targets[i]!.setActiveStep).toHaveBeenCalledTimes(1);
      expect(targets[i]!.setActiveStep).toHaveBeenCalledWith(i % 8);
    }

    bus.stop();
    expect(raf.cancelFrame).toHaveBeenCalledTimes(1);
    expect(raf.pendingCount()).toBe(0);
    for (const target of targets) {
      expect(target.setActiveStep).toHaveBeenLastCalledWith(null);
    }

    bus.dispose();
  });

  it('expires inactive play_in_order blocks past endTime + grace', () => {
    const bus = new PlayheadBus({ documentRef: null, expiryGraceSeconds: 0.04 });
    const setActiveStep = vi.fn();
    bus.registerTarget('seq_part', { setActiveStep });

    bus.enqueueTick({ blockId: 'seq_part', step: 7, targetTime: 1.0, endTime: 1.25 });

    bus.drain(1.1);
    expect(setActiveStep).toHaveBeenCalledWith(7);

    // Within grace window (1.25 + 0.04 = 1.29): still held without flicker
    bus.drain(1.28);
    expect(setActiveStep).toHaveBeenCalledTimes(1);

    // Past endTime + grace: clears playhead cleanly
    bus.drain(1.35);
    expect(setActiveStep).toHaveBeenCalledTimes(2);
    expect(setActiveStep).toHaveBeenLastCalledWith(null);

    bus.dispose();
  });

  it('flushes on hot-swap and visibilitychange hidden, ignoring hidden ticks', () => {
    const { documentRef, listenerCount } = createMockDocument();
    const bus = new PlayheadBus({ documentRef });
    const setActiveStep = vi.fn();
    bus.registerTarget('b1', { setActiveStep });

    bus.enqueueTick({ blockId: 'b1', step: 4, targetTime: 1.0, endTime: 1.2 });
    bus.drain(1.05);
    expect(setActiveStep).toHaveBeenCalledWith(4);

    // Hot-swap flush clears active step & pending ticks
    bus.enqueueTick({ blockId: 'b1', step: 5, targetTime: 1.2, endTime: 1.4 });
    bus.flush();
    expect(bus.getPendingTicks()).toHaveLength(0);
    expect(setActiveStep).toHaveBeenLastCalledWith(null);

    // Re-activate step 1, then hide tab
    bus.enqueueTick({ blockId: 'b1', step: 1, targetTime: 2.0, endTime: 2.2 });
    bus.drain(2.05);
    expect(setActiveStep).toHaveBeenLastCalledWith(1);

    documentRef.setHidden(true);
    expect(setActiveStep).toHaveBeenLastCalledWith(null);
    expect(bus.getPendingTicks()).toHaveLength(0);

    // Ticks arriving while hidden must be dropped
    bus.enqueueTick({ blockId: 'b1', step: 2, targetTime: 2.2, endTime: 2.4 });
    expect(bus.getPendingTicks()).toHaveLength(0);

    bus.dispose();
    expect(listenerCount()).toBe(0);
  });

  it('keeps playhead synced through @strudel/core fast(2) and rev() transforms', () => {
    const ws = new Blockly.Workspace();
    const root = ws.newBlock(BLOCK_TYPES.SONG_ROOT);

    const speed = ws.newBlock(BLOCK_TYPES.SPEED_MODIFIER);
    speed.setFieldValue('2', 'SPEED');
    const fastDrums = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    speed.getInput('BODY')!.connection!.connect(fastDrums.previousConnection!);

    const rev = ws.newBlock(BLOCK_TYPES.REVERSE_MODIFIER);
    const revDrums = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    rev.getInput('BODY')!.connection!.connect(revDrums.previousConnection!);

    root.getInput('TRACKS')!.connection!.connect(speed.previousConnection!);
    speed.nextConnection!.connect(rev.previousConnection!);

    const pattern = compileWorkspaceToPattern(ws, { includeStepTicks: true });
    const haps = pattern
      .queryArc(0, 1)
      .filter((h) => h.hasOnset() && h.value._playhead)
      .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());

    const bus = new PlayheadBus({ documentRef: null });
    const fastSteps: number[] = [];
    const revSteps: number[] = [];

    bus.registerTarget(fastDrums.id, {
      setActiveStep(step) {
        if (step !== null) fastSteps.push(step);
      },
    });
    bus.registerTarget(revDrums.id, {
      setActiveStep(step) {
        if (step !== null) revSteps.push(step);
      },
    });

    for (const hap of haps) {
      const tick = hap.value._playhead!;
      const begin = hap.whole!.begin.valueOf();
      const duration = hap.duration.valueOf();
      bus.enqueueTick({
        blockId: tick.blockId,
        step: tick.step,
        targetTime: begin,
        endTime: begin + duration,
      });
    }

    // Step across 16 sixteenth-cycle slices so every step is drained individually
    for (let i = 0; i < 16; i++) {
      bus.drain(i / 16 + 0.001);
    }

    expect(fastSteps).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7]);
    expect(revSteps).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);

    bus.dispose();
  });
});
