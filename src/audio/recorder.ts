import {
  BEATS_PER_CYCLE,
  DEFAULT_BPM,
  type MasterSafetyBus,
} from './engine.ts';

export const DEFAULT_EXPORT_LOOPS = 2;
export const MAX_RECORDING_SECONDS = 30;
export const CAPTURE_PROCESSOR_NAME = 'studio-pcm-capture';

const WORKLET_SOURCE = `
class StudioPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] && input[0].length > 0) {
      const left = new Float32Array(input[0]);
      const right = new Float32Array(input[1] || input[0]);
      this.port.postMessage({ left, right }, [left.buffer, right.buffer]);
    }
    return true;
  }
}
registerProcessor('${CAPTURE_PROCESSOR_NAME}', StudioPcmCaptureProcessor);
`;

const registeredWorkletContexts = new WeakSet<AudioContext>();

export interface RecordedAudioClip {
  blob: Blob;
  durationSeconds: number;
  sampleRate: number;
  frameCount: number;
  filename: string;
}

export interface StartClipRecordingOptions {
  ctx: AudioContext;
  safetyBus: MasterSafetyBus;
  bpm: number;
  loops?: number;
  onAutoComplete?: (clip: RecordedAudioClip) => void;
}

export function computeLoopDurationSeconds(
  bpm: number,
  loops = DEFAULT_EXPORT_LOOPS,
): number {
  const safeBpm =
    typeof bpm === 'number' && Number.isFinite(bpm)
      ? Math.max(20, Math.min(300, bpm))
      : DEFAULT_BPM;
  const safeLoops =
    typeof loops === 'number' && Number.isFinite(loops) && loops > 0
      ? loops
      : DEFAULT_EXPORT_LOOPS;
  const rawSeconds = safeLoops * ((BEATS_PER_CYCLE * 60) / safeBpm);
  return Math.min(MAX_RECORDING_SECONDS, rawSeconds);
}

function createWavBuffer(
  frameCount: number,
  sampleRate: number,
): ArrayBuffer {
  const safeRate =
    typeof sampleRate === 'number' && Number.isFinite(sampleRate) && sampleRate > 0
      ? Math.round(sampleRate)
      : 44100;
  const numChannels = 2;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const byteRate = safeRate * blockAlign;
  const dataBytes = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  // RIFF header
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeAscii(view, 8, 'WAVE');

  // fmt chunk (PCM)
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, safeRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bytesPerSample * 8, true);

  // data chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  return buffer;
}

function writeStereo(
  view: DataView, offset: number, left: Float32Array, right: Float32Array, frames: number,
): number {
  for (let i = 0; i < frames; i++) {
    view.setInt16(offset, floatToInt16(clampSample(left[i] ?? 0)), true);
    view.setInt16(offset + 2, floatToInt16(clampSample(right[i] ?? 0)), true);
    offset += 4;
  }
  return offset;
}

export function encodePcm16Wav(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): Uint8Array<ArrayBuffer> {
  const frames = Math.max(left.length, right.length);
  const buffer = createWavBuffer(frames, sampleRate);
  writeStereo(new DataView(buffer), 44, left, right, frames);
  return new Uint8Array(buffer);
}

export function encodeWavBlob(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): Blob {
  return new Blob([encodePcm16Wav(left, right, sampleRate)], { type: 'audio/wav' });
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function clampSample(sample: number): number {
  if (!Number.isFinite(sample)) {
    return 0;
  }
  return Math.max(-1, Math.min(1, sample));
}

function floatToInt16(sample: number): number {
  return sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
}

interface ActiveCaptureSession {
  ctx: AudioContext;
  safetyBus: MasterSafetyBus;
  captureNode: AudioNode;
  silentGain: GainNode;
  leftChunks: Float32Array[];
  rightChunks: Float32Array[];
  frameCount: number;
  filename: string;
  timerId: ReturnType<typeof setTimeout> | null;
  cleanup: () => void;
}

/**
 * Captures stereo post-limiter audio directly from `MasterSafetyBus.masterGain`
 * and encodes a downloadable PCM16 WAV clip without network calls.
 */
export class AudioClipRecorder {
  private activeSession: ActiveCaptureSession | null = null;

  isRecording(): boolean {
    return this.activeSession !== null;
  }

  async start(options: StartClipRecordingOptions): Promise<void> {
    if (this.activeSession) {
      throw new Error('Recording is already in progress');
    }

    const { ctx, safetyBus, bpm, loops = DEFAULT_EXPORT_LOOPS, onAutoComplete } = options;
    const leftChunks: Float32Array[] = [];
    const rightChunks: Float32Array[] = [];
    let sessionRef: ActiveCaptureSession | null = null;

    const appendStereoChunk = (left: Float32Array, right: Float32Array) => {
      if (!sessionRef || this.activeSession !== sessionRef) {
        return;
      }
      leftChunks.push(left);
      rightChunks.push(right);
      sessionRef.frameCount += left.length;
    };

    const { captureNode, cleanupNode } = await this.createCaptureNode(
      ctx,
      appendStereoChunk,
    );

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    safetyBus.masterGain.connect(captureNode);
    captureNode.connect(silentGain);
    silentGain.connect(ctx.destination);

    const roundedBpm = Number.isFinite(bpm) ? Math.round(bpm) : DEFAULT_BPM;
    const filename = `strudel-song-${roundedBpm}bpm.wav`;
    const durationSeconds = computeLoopDurationSeconds(bpm, loops);

    sessionRef = {
      ctx,
      safetyBus,
      captureNode,
      silentGain,
      leftChunks,
      rightChunks,
      frameCount: 0,
      filename,
      timerId: null,
      cleanup: cleanupNode,
    };

    sessionRef.timerId = setTimeout(() => {
      if (this.activeSession !== sessionRef) {
        return;
      }
      const clip = this.stop();
      onAutoComplete?.(clip);
    }, Math.round(durationSeconds * 1000));

    this.activeSession = sessionRef;
  }

  stop(): RecordedAudioClip {
    const session = this.activeSession;
    if (!session) {
      throw new Error('No active recording session');
    }
    this.activeSession = null;

    if (session.timerId !== null) {
      clearTimeout(session.timerId);
    }

    session.cleanup();
    try {
      session.safetyBus.masterGain.disconnect(session.captureNode);
    } catch {
      // Some mock/legacy AudioNode implementations only expose zero-arg disconnect
    }
    try {
      session.captureNode.disconnect();
    } catch {
      // Ignore disconnect cleanup error
    }
    try {
      session.silentGain.disconnect();
    } catch {
      // Ignore disconnect cleanup error
    }

    const sampleRate = session.ctx.sampleRate || 44100;
    const wav = createWavBuffer(session.frameCount, sampleRate);
    const view = new DataView(wav);
    let offset = 44;
    // Both capture backends deliver equal-length stereo pairs per audio block.
    for (let i = 0; i < session.leftChunks.length; i++) {
      const left = session.leftChunks[i]!;
      offset = writeStereo(view, offset, left, session.rightChunks[i]!, left.length);
    }
    const blob = new Blob([wav], { type: 'audio/wav' });
    const durationSeconds = session.frameCount / sampleRate;

    return {
      blob,
      durationSeconds,
      sampleRate,
      frameCount: session.frameCount,
      filename: session.filename,
    };
  }

  cancel(): void {
    if (!this.activeSession) {
      return;
    }
    this.stop();
  }

  private async createCaptureNode(
    ctx: AudioContext,
    onChunk: (left: Float32Array, right: Float32Array) => void,
  ): Promise<{ captureNode: AudioNode; cleanupNode: () => void }> {
    const canTryWorklet =
      typeof AudioWorkletNode !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function' &&
      Boolean(ctx.audioWorklet) &&
      typeof ctx.audioWorklet.addModule === 'function';

    if (canTryWorklet) {
      try {
        if (!registeredWorkletContexts.has(ctx)) {
          const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
          const blobUrl = URL.createObjectURL(blob);
          try {
            await ctx.audioWorklet.addModule(blobUrl);
            registeredWorkletContexts.add(ctx);
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
        }

        const workletNode = new AudioWorkletNode(ctx, CAPTURE_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
        });
        workletNode.port.onmessage = (event: MessageEvent<{ left?: Float32Array; right?: Float32Array }>) => {
          const { left, right } = event.data ?? {};
          if (left && right) {
            onChunk(left, right);
          }
        };
        return {
          captureNode: workletNode,
          cleanupNode: () => {
            workletNode.port.onmessage = null;
          },
        };
      } catch {
        // Fall through cleanly to ScriptProcessorNode if worklet registration is blocked
      }
    }

    const legacyCtx = ctx as AudioContext & {
      createScriptProcessor?: (
        bufferSize?: number,
        numberOfInputChannels?: number,
        numberOfOutputChannels?: number,
      ) => ScriptProcessorNode;
    };
    if (typeof legacyCtx.createScriptProcessor !== 'function') {
      throw new Error('Web Audio capture nodes are unavailable in this browser');
    }

    const processor = legacyCtx.createScriptProcessor(4096, 2, 2);
    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      const left = new Float32Array(event.inputBuffer.getChannelData(0));
      const right = new Float32Array(
        event.inputBuffer.numberOfChannels > 1
          ? event.inputBuffer.getChannelData(1)
          : left,
      );
      onChunk(left, right);
    };

    return {
      captureNode: processor,
      cleanupNode: () => {
        processor.onaudioprocess = null;
      },
    };
  }
}
