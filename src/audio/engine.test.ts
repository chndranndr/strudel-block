import { describe, expect, it, vi } from 'vitest';
import { pure, s, type Cyclist, type CyclistOptions, type Hap } from '@strudel/core';
import {
  AudioEngine,
  MASTER_LIMITER_CONFIG,
  METRONOME_PLAYHEAD_ID,
  bpmToCps,
  createMasterSafetyBus,
  createMetronomePattern,
  scheduleCelebrationChime,
  scheduleMetronomeClick,
} from './engine.ts';
import { PlayheadBus } from './playhead-bus.ts';
import {
  PHASE0_DEMO_BLOCK_ID,
  createPhase0TestPattern,
  resolveSamplesBaseUrl,
  parseLocalManifest,
} from './samples.ts';

interface MockAudioNode {
  connections: unknown[];
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

function createMockNode(): MockAudioNode {
  const connections: unknown[] = [];
  return {
    connections,
    connect: vi.fn((dest: unknown) => {
      connections.push(dest);
      return dest;
    }),
    disconnect: vi.fn(() => {
      connections.length = 0;
    }),
  };
}

function createMockAudioContext(initialState: AudioContextState = 'suspended') {
  const destination = { maxChannelCount: 2, channelCount: 2 };
  const compressorNode = {
    ...createMockNode(),
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 0 },
    attack: { value: 0 },
    release: { value: 0 },
  };
  const gainNode = {
    ...createMockNode(),
    gain: { value: 1 },
  };

  let state: AudioContextState = initialState;
  const resume = vi.fn(async () => {
    state = 'running';
  });
  const close = vi.fn(async () => {
    state = 'closed';
  });

  const ctx = {
    get state() {
      return state;
    },
    currentTime: 1.25,
    destination,
    resume,
    close,
    createDynamicsCompressor: vi.fn(() => compressorNode),
    createGain: vi.fn(() => gainNode),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    compressorNode,
    gainNode,
    destination,
    resume,
  };
}

describe('Phase 0 Audio Core', () => {
  it('wires MasterSafetyBus with exact PRD limiter parameters into ctx.destination', () => {
    const { ctx, compressorNode, gainNode, destination } = createMockAudioContext('running');

    const bus = createMasterSafetyBus(ctx);

    expect(compressorNode.threshold.value).toBe(MASTER_LIMITER_CONFIG.threshold);
    expect(compressorNode.knee.value).toBe(MASTER_LIMITER_CONFIG.knee);
    expect(compressorNode.ratio.value).toBe(MASTER_LIMITER_CONFIG.ratio);
    expect(compressorNode.attack.value).toBe(MASTER_LIMITER_CONFIG.attack);
    expect(compressorNode.release.value).toBe(MASTER_LIMITER_CONFIG.release);
    expect(gainNode.gain.value).toBe(MASTER_LIMITER_CONFIG.masterGain);

    expect(bus.input).toBe(compressorNode);
    expect(compressorNode.connect).toHaveBeenCalledWith(gainNode);
    expect(gainNode.connect).toHaveBeenCalledWith(destination);

    bus.dispose();
    expect(compressorNode.disconnect).toHaveBeenCalledTimes(1);
    expect(gainNode.disconnect).toHaveBeenCalledTimes(1);
  });

  it('keeps AudioContext lazy until start(), then creates and resumes it', async () => {
    const mock = createMockAudioContext('suspended');
    const createAudioContext = vi.fn(() => mock.ctx);
    const initStrudelAudio = vi.fn(async () => {});

    const fakeCyclist = {
      started: false,
      cps: 0.5,
      latency: 0.1,
      pattern: undefined,
      now: vi.fn(() => 0),
      start: vi.fn(async () => {
        fakeCyclist.started = true;
      }),
      pause: vi.fn(),
      stop: vi.fn(() => {
        fakeCyclist.started = false;
      }),
      setPattern: vi.fn(async (pat) => {
        fakeCyclist.pattern = pat;
      }),
      setCps: vi.fn((cps = 0.5) => {
        fakeCyclist.cps = cps;
      }),
    };

    const engine = new AudioEngine({
      createAudioContext,
      initStrudelAudio,
      createCyclist: () => fakeCyclist as unknown as Cyclist,
    });

    expect(createAudioContext).not.toHaveBeenCalled();
    expect(engine.getAudioContext()).toBeNull();
    expect(engine.getState().audioState).toBe('uninitialized');

    const pattern = createPhase0TestPattern();
    await engine.start(pattern);

    expect(createAudioContext).toHaveBeenCalledTimes(1);
    expect(mock.resume).toHaveBeenCalled();
    expect(initStrudelAudio).toHaveBeenCalledWith(mock.ctx, engine.getSafetyBus());
    expect(fakeCyclist.setCps).toHaveBeenCalledWith(bpmToCps(120));
    expect(fakeCyclist.setPattern).toHaveBeenCalledWith(pattern, false);
    expect(fakeCyclist.start).toHaveBeenCalledTimes(1);
    expect(engine.isPlaying()).toBe(true);

    // A pattern's cps event can change Cyclist's clock without touching the toolbar.
    fakeCyclist.cps = 0.25;
    await engine.setPattern(s('sd'));
    expect(fakeCyclist.cps).toBe(bpmToCps(120));
    engine.stop();
    expect(fakeCyclist.stop).toHaveBeenCalledTimes(1);
    expect(engine.isPlaying()).toBe(false);
  });

  it('routes _playhead haps solely to PlayheadBus and audio haps solely to webaudioOutput', async () => {
    const mock = createMockAudioContext('running');
    const playheadBus = new PlayheadBus({ documentRef: null });
    const setActiveStep = vi.fn();
    playheadBus.registerTarget('block_1', { setActiveStep });

    const audioOutput = vi.fn();
    let capturedOnSchedule: CyclistOptions['onSchedule'];

    const fakeCyclist = {
      started: false,
      cps: 0.5,
      latency: 0.1,
      pattern: undefined,
      now: vi.fn(() => 0),
      start: vi.fn(async () => {}),
      pause: vi.fn(),
      stop: vi.fn(),
      setPattern: vi.fn(async () => {}),
      setCps: vi.fn(),
    };

    const engine = new AudioEngine({
      playheadBus,
      audioOutput,
      createAudioContext: () => mock.ctx,
      initStrudelAudio: async () => {},
      createCyclist: (opts) => {
        capturedOnSchedule = opts.onSchedule;
        return fakeCyclist as unknown as Cyclist;
      },
    });

    await engine.start(createPhase0TestPattern());
    expect(capturedOnSchedule).toBeDefined();
    expect(playheadBus.isRunning()).toBe(true);

    const playheadHap = pure({ _playhead: { blockId: 'block_1', step: 5 } }).fast(8).queryArc(
      0,
      1,
    )[0] as Hap;
    const soundHap = s('bd').queryArc(0, 1)[0] as Hap;

    capturedOnSchedule!(playheadHap, 2.5, 0.5);
    expect(audioOutput).not.toHaveBeenCalled();
    expect(playheadBus.getPendingTicks()).toEqual([
      { blockId: 'block_1', step: 5, targetTime: 2.5, endTime: 2.75 },
    ]);

    // Buffered until visualNow reaches targetTime
    expect(setActiveStep).not.toHaveBeenCalled();
    playheadBus.drain(2.5);
    expect(setActiveStep).toHaveBeenCalledWith(5);
    expect(playheadBus.getLatestStep('block_1')).toBe(5);

    capturedOnSchedule!(soundHap, 2.75, 0.5);
    expect(audioOutput).toHaveBeenCalledTimes(1);
    expect(audioOutput).toHaveBeenCalledWith(soundHap, 2.75, 0.5);

    engine.stop();
    expect(playheadBus.isRunning()).toBe(false);
    expect(playheadBus.getPendingTicks()).toHaveLength(0);
    expect(playheadBus.getLatestStep('block_1')).toBeUndefined();
    expect(setActiveStep).toHaveBeenLastCalledWith(null);
  });

  it('compiles Phase 0 test pattern and 10x limiter stress pattern via @strudel/core', () => {
    const normalPattern = createPhase0TestPattern({ stressTest10x: false });
    const haps = normalPattern.queryArc(0, 1).filter((hap) => hap.hasOnset());

    const sounds = haps.map((hap) => hap.value.s).filter(Boolean);
    expect(sounds).toContain('bd');
    expect(sounds).toContain('sd');
    expect(sounds).toContain('hh');
    expect(sounds).toContain('triangle');
    expect(sounds).toContain('sine');

    const notes = haps.map((hap) => hap.value.note).filter(Boolean);
    expect(notes).toEqual(
      expect.arrayContaining(['c4', 'e4', 'g4', 'a4', 'd4', 'c3', 'g2']),
    );

    const tickSteps = haps
      .map((hap) => hap.value._playhead)
      .filter((tick): tick is { blockId: string; step: number } => Boolean(tick))
      .map((tick) => {
        expect(tick.blockId).toBe(PHASE0_DEMO_BLOCK_ID);
        return tick.step;
      });
    expect(tickSteps).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    const stressPattern = createPhase0TestPattern({ stressTest10x: true });
    const stressHaps = stressPattern.queryArc(0, 1).filter((hap) => hap.hasOnset());
    const sawVoices = stressHaps.filter((hap) => hap.value.s === 'sawtooth');
    expect(sawVoices.length).toBeGreaterThanOrEqual(32);
    expect(sawVoices.every((hap) => hap.value.gain === 1.4)).toBe(true);
  });

  it('auditions one-shot pad/key hits lazily through the safety bus', async () => {
    const mock = createMockAudioContext('suspended');
    const audioOutput = vi.fn();

    const engine = new AudioEngine({
      audioOutput,
      createAudioContext: () => mock.ctx,
      initStrudelAudio: async () => {},
      createCyclist: () =>
        ({
          started: false,
          cps: 0.5,
          latency: 0.1,
          pattern: undefined,
          now: () => 0,
          start: async () => {},
          pause: () => {},
          stop: () => {},
          setPattern: async () => {},
          setCps: () => {},
        }) as unknown as Cyclist,
    });

    await engine.audition({ s: 'toy_piano', note: 'e4', velocity: 0.85 });

    expect(mock.resume).toHaveBeenCalled();
    expect(engine.getSafetyBus()).not.toBeNull();
    expect(audioOutput).toHaveBeenCalledTimes(1);
    const [hap, targetTime, cps] = audioOutput.mock.calls[0]!;
    expect(hap.value).toEqual({ s: 'toy_piano', note: 'e4', velocity: 0.85 });
    expect(Number(hap.duration) / cps).toBeCloseTo(0.35);
    expect(cps).toBe(bpmToCps(120));
    expect(targetTime).toBeCloseTo(1.265, 5);
  });

  it('builds a 4-beat per cycle metronome pattern with accented beat 1', () => {
    const haps = createMetronomePattern()
      .queryArc(0, 1)
      .filter((h) => h.hasOnset())
      .sort((a, b) => a.whole!.begin.valueOf() - b.whole!.begin.valueOf());

    expect(haps).toHaveLength(4);
    expect(haps.map((h) => h.whole!.begin.valueOf())).toEqual([0, 0.25, 0.5, 0.75]);
    expect(haps.map((h) => h.value._metronome)).toEqual([
      { beat: 0, accent: true },
      { beat: 1, accent: false },
      { beat: 2, accent: false },
      { beat: 3, accent: false },
    ]);
  });

  it('toggles clock-locked metronome on/off and routes clicks & beats without hitting webaudioOutput', async () => {
    const mock = createMockAudioContext('running');
    const playheadBus = new PlayheadBus({ documentRef: null });
    const audioOutput = vi.fn();
    const playMetronomeClick = vi.fn();
    let capturedOnSchedule: CyclistOptions['onSchedule'];

    const fakeCyclist = {
      started: false,
      cps: 0.5,
      latency: 0.1,
      pattern: undefined as unknown,
      now: vi.fn(() => 0),
      start: vi.fn(async () => {}),
      pause: vi.fn(),
      stop: vi.fn(),
      setPattern: vi.fn(async (pat: unknown) => {
        fakeCyclist.pattern = pat;
      }),
      setCps: vi.fn(),
    };

    const engine = new AudioEngine({
      playheadBus,
      audioOutput,
      playMetronomeClick,
      createAudioContext: () => mock.ctx,
      initStrudelAudio: async () => {},
      createCyclist: (opts) => {
        capturedOnSchedule = opts.onSchedule;
        return fakeCyclist as unknown as Cyclist;
      },
    });

    expect(engine.isMetronomeEnabled()).toBe(false);
    expect(engine.getState().metronome).toBe(false);

    // Enable metronome before starting -> plays solo metronome clicks
    expect(await engine.toggleMetronome()).toBe(true);
    expect(engine.getState().metronome).toBe(true);

    await engine.start();
    const soloMetronomePat = fakeCyclist.pattern as ReturnType<typeof createMetronomePattern>;
    expect(
      soloMetronomePat
        .queryArc(0, 1)
        .filter((h) => h.hasOnset())
        .map((h) => h.value._metronome?.beat),
    ).toEqual([0, 1, 2, 3]);

    // Triggering _metronome hap invokes playMetronomeClick & PlayheadBus, never audioOutput
    const beat0Hap = createMetronomePattern().queryArc(0, 0.25)[0] as Hap;
    capturedOnSchedule!(beat0Hap, 2.0, 0.5);
    expect(audioOutput).not.toHaveBeenCalled();
    expect(playMetronomeClick).toHaveBeenCalledTimes(1);
    expect(playMetronomeClick).toHaveBeenCalledWith(
      mock.ctx,
      engine.getSafetyBus(),
      2.0,
      true,
    );

    playheadBus.drain(2.0);
    expect(playheadBus.getLatestStep(METRONOME_PLAYHEAD_ID)).toBe(0);

    // Stacking user pattern preserves both user pattern and metronome while enabled
    const userPat = createPhase0TestPattern();
    await engine.setPattern(userPat);
    const stackedHaps = (fakeCyclist.pattern as typeof userPat)
      .queryArc(0, 1)
      .filter((h) => h.hasOnset());
    expect(stackedHaps.some((h) => Boolean(h.value._metronome))).toBe(true);
    expect(stackedHaps.some((h) => h.value.s === 'bd')).toBe(true);

    // Turning metronome off restores the exact userPattern reference
    await engine.setMetronomeEnabled(false);
    expect(engine.getState().metronome).toBe(false);
    expect(fakeCyclist.pattern).toBe(userPat);
  });

  it('schedules synthesized metronome click oscillators into MasterSafetyBus with accent differentiation', () => {
    const mock = createMockAudioContext('running');
    const makeParam = () => ({
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const oscs: Array<{
      type: string;
      frequency: ReturnType<typeof makeParam>;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
      onended: (() => void) | null;
    }> = [];
    const gains: Array<{
      gain: ReturnType<typeof makeParam>;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    const safetyBus = createMasterSafetyBus(mock.ctx);

    const ctxWithOsc = mock.ctx as unknown as {
      createOscillator: ReturnType<typeof vi.fn>;
      createGain: ReturnType<typeof vi.fn>;
    };
    ctxWithOsc.createOscillator = vi.fn(() => {
      const osc = {
        ...createMockNode(),
        type: 'sine',
        frequency: makeParam(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      oscs.push(osc);
      return osc;
    });
    ctxWithOsc.createGain = vi.fn(() => {
      const g = {
        ...createMockNode(),
        gain: makeParam(),
      };
      gains.push(g);
      return g;
    });

    scheduleMetronomeClick(mock.ctx, safetyBus, 2.5, true);
    scheduleMetronomeClick(mock.ctx, safetyBus, 3.0, false);

    expect(oscs).toHaveLength(2);
    expect(oscs[0]!.connect).toHaveBeenCalledWith(gains[0]);
    expect(gains[0]!.connect).toHaveBeenCalledWith(safetyBus.input);
    expect(oscs[0]!.frequency.setValueAtTime).toHaveBeenCalledWith(1320, 2.5);
    expect(gains[0]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.42, 2.502);
    expect(oscs[0]!.start).toHaveBeenCalledWith(2.5);

    expect(oscs[1]!.frequency.setValueAtTime).toHaveBeenCalledWith(880, 3.0);
    expect(gains[1]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0.25, 3.002);
    expect(oscs[1]!.start).toHaveBeenCalledWith(3.0);

    oscs[0]!.onended?.();
    expect(oscs[0]!.disconnect).toHaveBeenCalled();
    expect(gains[0]!.disconnect).toHaveBeenCalled();
  });

  it('resolves samples base URL across root and subpath deployments', () => {
    expect(resolveSamplesBaseUrl('http://127.0.0.1:4173/')).toBe('/samples/');
    expect(
      resolveSamplesBaseUrl('https://chndranndr.github.io/strudel-block/'),
    ).toBe('/strudel-block/samples/');
    expect(
      resolveSamplesBaseUrl('https://chndranndr.github.io/strudel-block/index.html#s=abc'),
    ).toBe('/strudel-block/samples/');
    expect(resolveSamplesBaseUrl()).toBe('/samples/');
  });

  it('schedules a 4-note ascending celebration chime through MasterSafetyBus', () => {
    const mock = createMockAudioContext('running');
    const safetyBus = createMasterSafetyBus(mock.ctx);
    const makeParam = () => ({
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    });
    const oscs: Array<{
      type: string;
      frequency: ReturnType<typeof makeParam>;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
      onended: (() => void) | null;
    }> = [];
    const gains: Array<{
      gain: ReturnType<typeof makeParam>;
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
    }> = [];

    const ctxWithOsc = mock.ctx as unknown as {
      createOscillator: ReturnType<typeof vi.fn>;
      createGain: ReturnType<typeof vi.fn>;
    };
    ctxWithOsc.createOscillator = vi.fn(() => {
      const osc = {
        ...createMockNode(),
        type: 'sine',
        frequency: makeParam(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      oscs.push(osc);
      return osc;
    });
    ctxWithOsc.createGain = vi.fn(() => {
      const g = {
        ...createMockNode(),
        gain: makeParam(),
      };
      gains.push(g);
      return g;
    });

    scheduleCelebrationChime(mock.ctx, safetyBus);

    expect(oscs).toHaveLength(4);
    expect(oscs.map((o) => o.frequency.setValueAtTime.mock.calls[0]?.[0])).toEqual([
      523.25, 659.25, 783.99, 1046.5,
    ]);
    for (let i = 0; i < 4; i++) {
      expect(oscs[i]!.connect).toHaveBeenCalledWith(gains[i]);
      expect(gains[i]!.connect).toHaveBeenCalledWith(safetyBus.input);
    }
    oscs[0]!.onended?.();
    expect(oscs[0]!.disconnect).toHaveBeenCalled();
    expect(gains[0]!.disconnect).toHaveBeenCalled();
  });
});

it('rejects foreign paths and base overrides before registration or preloading', () => {
  const manifest = { bd: ['bd.wav'], piano: { c4: ['piano_c4.wav'] } };
  expect(parseLocalManifest(manifest)).toEqual(manifest);
  for (const raw of [null, [], { _base: 'remote' }, { bd: ['../bd.wav'] },
    { bd: ['//host/bd.wav'] }, { piano: { _base: 'other' } }, { invalid: { c4: [42] } }]) {
    expect(() => parseLocalManifest(raw)).toThrow();
  }
});
