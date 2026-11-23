import {
  fastcat,
  note,
  s,
  silence,
  stack,
  type Pattern,
  type StrudelHapValue,
} from '@strudel/core';
import {
  loadBuffer,
  registerSynthSounds,
  samples,
  type SampleMap,
} from '@strudel/webaudio';
import { stepTicks } from '../compiler/ast-to-pattern.ts';

export const PHASE0_DEMO_BLOCK_ID = 'phase0_demo';

export type AuditionHandler = (hapValue: StrudelHapValue) => void;

let samplesRegistered = false;
let auditionHandler: AuditionHandler | null = null;

export function setAuditionHandler(handler: AuditionHandler | null): void {
  auditionHandler = handler;
}

export function auditionSound(soundName: string, velocity = 0.85): void {
  auditionHandler?.({ s: soundName, velocity });
}

export function auditionNote(
  noteName: string,
  instrument = 'toy_piano',
  velocity = 0.85,
): void {
  if (!noteName || noteName === '~') {
    return;
  }
  auditionHandler?.({ note: noteName, s: instrument, velocity });
}

function collectSampleUrls(manifest: SampleMap, baseUrl: string): string[] {
  const urls: string[] = [];
  for (const [key, entry] of Object.entries(manifest)) {
    if (key.startsWith('_')) {
      continue;
    }
    if (typeof entry === 'string') {
      urls.push(baseUrl + entry);
    } else if (Array.isArray(entry)) {
      for (const file of entry) {
        urls.push(baseUrl + file);
      }
    } else if (entry && typeof entry === 'object') {
      for (const nested of Object.values(entry)) {
        const list = typeof nested === 'string' ? [nested] : nested;
        for (const file of list) {
          urls.push(baseUrl + file);
        }
      }
    }
  }
  return urls;
}

export function resolveSamplesBaseUrl(baseUri?: string): string {
  const candidate =
    baseUri ??
    (typeof document !== 'undefined' && typeof document.baseURI === 'string'
      ? document.baseURI
      : undefined);

  if (candidate) {
    try {
      return new URL('samples/', candidate).pathname;
    } catch {
      // Fall through to build-time BASE_URL
    }
  }

  const rawBase =
    (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
  const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return `${normalizedBase}samples/`;
}

/**
 * Registers built-in Web Audio synths, loads local `/samples/manifest.json`,
 * and pre-warms decoded buffers into AudioContext when available.
 */
export async function loadLocalSamples(ctx?: AudioContext): Promise<void> {
  if (!samplesRegistered) {
    registerSynthSounds();

    if (typeof fetch === 'function') {
      const samplesBase = resolveSamplesBaseUrl();
      const response = await fetch(`${samplesBase}manifest.json`);
      if (!response.ok) {
        throw new Error(`Failed to load ${samplesBase}manifest.json (${response.status})`);
      }
      const manifest = (await response.json()) as SampleMap;
      await samples(manifest, samplesBase);

      if (ctx) {
        const urls = collectSampleUrls(manifest, samplesBase);
        await Promise.allSettled(urls.map((url) => loadBuffer(url, ctx)));
      }
    }

    samplesRegistered = true;
  }
}

export interface Phase0PatternOptions {
  stressTest10x?: boolean;
}

/**
 * Builds the Phase 0 verification pattern using pure @strudel/core combinators
 * (no eval or mini-notation parsing), combining local WAV drums, pentatonic
 * Web Audio synths, and silent `_playhead` ticks.
 */
export function createPhase0TestPattern(
  options: Phase0PatternOptions = {},
): Pattern<StrudelHapValue> {
  const kickSnare = fastcat(
    s('bd'),
    silence,
    s('sd'),
    silence,
    s('bd'),
    s('bd'),
    s('sd'),
    silence,
  ).gain(0.75);

  const hiHats = fastcat(
    s('hh'),
    s('hh'),
    s('hh'),
    s('hh'),
    s('hh'),
    s('hh'),
    s('hh'),
    s('hh'),
  ).gain(0.35);

  const melody = fastcat(
    note('c4'),
    note('e4'),
    note('g4'),
    note('a4'),
    note('g4'),
    note('e4'),
    note('d4'),
    silence,
  )
    .s('triangle')
    .gain(0.32)
    .attack(0.01)
    .release(0.14);

  const bass = fastcat(note('c3'), silence, note('g2'), silence)
    .s('sine')
    .gain(0.35)
    .attack(0.01)
    .release(0.2);

  const ticks = stepTicks(PHASE0_DEMO_BLOCK_ID, 8);

  if (!options.stressTest10x) {
    return stack(kickSnare, hiHats, melody, bass, ticks);
  }

  // Stress-test mode: stack 10 loud simultaneous synth/drum layers to verify
  // the master DynamicsCompressorNode + 0.8 ceiling prevents output clipping.
  const stressNotes = ['c4', 'e4', 'g4', 'a4', 'c5', 'e5', 'g5', 'a5'] as const;
  const stackedLoudVoices = stressNotes.map((pitch) =>
    fastcat(note(pitch), note(pitch), note(pitch), note(pitch))
      .s('sawtooth')
      .lpf(1800)
      .gain(1.4)
      .postgain(1.0),
  );

  return stack(
    kickSnare.gain(1.5),
    hiHats.gain(1.2),
    ...stackedLoudVoices,
    ticks,
  );
}
