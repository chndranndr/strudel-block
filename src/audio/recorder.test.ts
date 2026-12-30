import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMasterSafetyBus } from './engine.ts';
import {
  AudioClipRecorder,
  DEFAULT_EXPORT_LOOPS,
  MAX_RECORDING_SECONDS,
  computeLoopDurationSeconds,
  encodePcm16Wav,
  encodeWavBlob,
} from './recorder.ts';

afterEach(() => {
  vi.useRealTimers();
});

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

describe('Offline WAV Audio Recorder', () => {
  it('computes BPM-locked loop durations clamped cleanly up to MAX_RECORDING_SECONDS', () => {
    expect(DEFAULT_EXPORT_LOOPS).toBe(2);
    expect(MAX_RECORDING_SECONDS).toBe(30);
    expect(computeLoopDurationSeconds(120, 2)).toBeCloseTo(4.0, 5);
    expect(computeLoopDurationSeconds(60, 2)).toBeCloseTo(8.0, 5);
    expect(computeLoopDurationSeconds(20, 4)).toBe(MAX_RECORDING_SECONDS);
    expect(computeLoopDurationSeconds(Number.NaN, 2)).toBeCloseTo(4.0, 5);
  });

  it('encodes stereo 16-bit PCM WAV headers and clamps sample amplitudes accurately', async () => {
    const left = new Float32Array([0, 0.5, 1.5, -1.5]);
    const right = new Float32Array([0, -0.5, -1.0]);
    const wavBytes = encodePcm16Wav(left, right, 44100);
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);

    expect(wavBytes.byteLength).toBe(44 + 4 * 4);
    expect(readAscii(wavBytes, 0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + 16);
    expect(readAscii(wavBytes, 8, 4)).toBe('WAVE');
    expect(readAscii(wavBytes, 12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(28, true)).toBe(44100 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(view.getUint16(34, true)).toBe(16);
    expect(readAscii(wavBytes, 36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(16);

    // Frame 0: (0, 0)
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(0);
    // Frame 2: (+1.5 clamped -> +32767, -1.0 -> -32767/-32768)
    expect(view.getInt16(52, true)).toBe(32767);
    expect(view.getInt16(54, true)).toBeLessThanOrEqual(-32767);
    // Frame 3: (-1.5 clamped -> -32768, missing right -> 0)
    expect(view.getInt16(56, true)).toBe(-32768);
    expect(view.getInt16(58, true)).toBe(0);

    const blob = encodeWavBlob(new Float32Array(0), new Float32Array(0), 48000);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(44);
    const padded = encodePcm16Wav(new Float32Array(0), new Float32Array([0.5]), 48000);
    const paddedView = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
    expect(paddedView.getInt16(44, true)).toBe(0);
    expect(paddedView.getInt16(46, true)).toBe(16384);
  });

  it('taps MasterSafetyBus without disrupting destination routing and auto-stops cleanly', async () => {
    vi.useFakeTimers();

    const makeMockNode = () => ({
      connect: vi.fn((dest: unknown) => dest),
      disconnect: vi.fn(),
    });

    const destination = { maxChannelCount: 2, channelCount: 2 };
    const compressorNode = {
      ...makeMockNode(),
      threshold: { value: 0 },
      knee: { value: 0 },
      ratio: { value: 0 },
      attack: { value: 0 },
      release: { value: 0 },
    };

    const gainNodes: Array<{
      connect: ReturnType<typeof vi.fn>;
      disconnect: ReturnType<typeof vi.fn>;
      gain: { value: number };
    }> = [];

    let capturedProcess:
      | ((event: { inputBuffer: { numberOfChannels?: number; getChannelData(ch: number): Float32Array } }) => void)
      | null = null;
    const processorNode = {
      ...makeMockNode(),
      onaudioprocess: null as
        | ((event: { inputBuffer: { numberOfChannels?: number; getChannelData(ch: number): Float32Array } }) => void)
        | null,
    };

    const mockCtx = {
      state: 'running' as AudioContextState,
      sampleRate: 48000,
      currentTime: 0,
      destination,
      createDynamicsCompressor: vi.fn(() => compressorNode),
      createGain: vi.fn(() => {
        const node = { ...makeMockNode(), gain: { value: 1 } };
        gainNodes.push(node);
        return node;
      }),
      createScriptProcessor: vi.fn(() => processorNode),
    };

    const ctx = mockCtx as unknown as AudioContext;
    const safetyBus = createMasterSafetyBus(ctx);
    const recorder = new AudioClipRecorder();

    const onAutoComplete = vi.fn();
    await recorder.start({
      ctx,
      safetyBus,
      bpm: 120,
      loops: 2,
      onAutoComplete,
    });

    expect(recorder.isRecording()).toBe(true);
    expect(safetyBus.masterGain.connect).toHaveBeenCalledWith(processorNode);
    expect(processorNode.connect).toHaveBeenCalledWith(gainNodes[1]);
    expect(gainNodes[1]!.gain.value).toBe(0);
    expect(gainNodes[1]!.connect).toHaveBeenCalledWith(destination);

    capturedProcess = processorNode.onaudioprocess;
    expect(capturedProcess).not.toBeNull();
    capturedProcess!({
      inputBuffer: {
        getChannelData: (ch: number) =>
          ch === 0 ? new Float32Array([0.25, -0.25]) : new Float32Array([0.1, -0.1]),
      },
    });

    const secondLeft = new Float32Array([1.5, -1.5, Number.NaN]);
    const secondRight = new Float32Array([-0.75, -0.5, 0.125]);
    capturedProcess!({
      inputBuffer: {
        numberOfChannels: 2,
        getChannelData: (ch: number) => ch === 0 ? secondLeft : secondRight,
      },
    });

    // Advancing 4000ms (2 loops at 120 BPM) triggers auto-stop cleanly
    await vi.advanceTimersByTimeAsync(4000);
    expect(onAutoComplete).toHaveBeenCalledTimes(1);
    expect(recorder.isRecording()).toBe(false);

    const clip = onAutoComplete.mock.calls[0]![0];
    expect(clip.blob.type).toBe('audio/wav');
    expect(clip.frameCount).toBe(5);
    const bytes = new Uint8Array(await clip.blob.arrayBuffer());
    expect(bytes).toEqual(encodePcm16Wav(
      new Float32Array([0.25, -0.25, ...secondLeft]),
      new Float32Array([0.25, -0.25, ...secondRight]),
      48000,
    ));
    expect(clip.sampleRate).toBe(48000);
    expect(clip.filename).toBe('strudel-song-120bpm.wav');
    expect(safetyBus.masterGain.disconnect).toHaveBeenCalledWith(processorNode);
    expect(processorNode.disconnect).toHaveBeenCalled();
  });
});
