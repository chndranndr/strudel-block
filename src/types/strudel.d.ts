declare module '@strudel/tonal';
declare module '@strudel/core' {
  export function chord(symbol: string): Pattern<StrudelHapValue>;
  export function n(value: number): Pattern<StrudelHapValue>;
  export const rand: Pattern<number>;
  export const perlin: Pattern<number>;
  export function wchoose(...pairs: [number, number][]): Pattern<number>;
  export const stackLeft: typeof cat;
  export const stackRight: typeof cat;
  export const stackCenter: typeof cat;
  export const stackRepeat: typeof cat;
  export const tour: typeof cat;
  export const stepcat: typeof cat;
  export const polymeter: typeof cat;
  export const polyrhythm: typeof cat;
  export const stepalt: typeof cat;
  export const slowcatPrime: typeof cat;
  export const chooseCycles: typeof cat;
  export const randcat: typeof cat;
  export const choose: typeof cat;
  export function run(n: number, bits?: number): Pattern<number>;
  export function randrun(n: number, bits?: number): Pattern<number>;
  export function irand(n: number, bits?: number): Pattern<number>;
  export function brandBy(n: number, bits?: number): Pattern<number>;
  export function binary(n: number, bits?: number): Pattern<number>;
  export function binaryN(n: number, bits?: number): Pattern<number>;
  export function steady(n: number, bits?: number): Pattern<number>;
  export const sine2: Pattern<number>;
  export const cosine2: Pattern<number>;
  export const tri2: Pattern<number>;
  export const itri2: Pattern<number>;
  export const saw2: Pattern<number>;
  export const isaw2: Pattern<number>;
  export const square2: Pattern<number>;
  export const isquare2: Pattern<number>;
  export const rand2: Pattern<number>;
  export const cosine: Pattern<number>;
  export const itri: Pattern<number>;
  export const isaw: Pattern<number>;
  export const isquare: Pattern<number>;
  export const sine: Pattern<number>;
  export const saw: Pattern<number>;
  export const square: Pattern<number>;
  export const tri: Pattern<number>;
  export interface Fraction {
    valueOf(): number;
    toFraction(): string;
    add(other: Fraction | number): Fraction;
    sub(other: Fraction | number): Fraction;
    mul(other: Fraction | number): Fraction;
    div(other: Fraction | number): Fraction;
    eq(other: Fraction | number): boolean;
  }

  export interface TimeSpan {
    begin: Fraction;
    end: Fraction;
    duration: Fraction;
    cycleArc(): TimeSpan;
    equals(other: TimeSpan): boolean;
  }

  export interface HapContext {
    onTrigger?: (
      hap: Hap,
      deadline: number,
      duration: number,
      cps: number,
      targetTime: number,
    ) => void | Promise<void>;
    dominantTrigger?: boolean;
    locations?: Array<{ start: number; end: number }>;
    tags?: string[];
    [key: string]: unknown;
  }

  export interface PlayheadTickPayload {
    blockId: string;
    step: number;
  }

  export interface MetronomeTickPayload {
    beat: number;
    accent: boolean;
  }

  export interface StrudelHapValue {
    s?: string;
    sound?: string;
    note?: string | number;
    n?: number;
    gain?: number;
    postgain?: number;
    lpf?: number;
    cutoff?: number;
    hpf?: number;
    hcutoff?: number;
    delay?: number;
    room?: number;
    attack?: number;
    decay?: number;
    sustain?: number;
    release?: number;
    pan?: number;
    speed?: number;
    cut?: number;
    clip?: number;
    orbit?: number;
    cps?: number;
    velocity?: number;
    _playhead?: PlayheadTickPayload;
    _metronome?: MetronomeTickPayload;
    [key: string]: unknown;
  }

  export class Hap<T = StrudelHapValue> {
    whole: TimeSpan | undefined;
    part: TimeSpan;
    value: T;
    context: HapContext;
    duration: Fraction;
    constructor(
      whole: TimeSpan | undefined,
      part: TimeSpan,
      value: T,
      context?: HapContext,
    );
    hasOnset(): boolean;
    ensureObjectValue(): void;
    wholeOrPart(): TimeSpan;
    showWhole(showPart?: boolean): string;
  }

  export class State {
    span: TimeSpan;
    controls: Record<string, unknown>;
    constructor(span: TimeSpan, controls?: Record<string, unknown>);
  }

  export class Pattern<T = StrudelHapValue> {
    readonly _Pattern: boolean;
    query: (state: State) => Array<Hap<T>>;
    constructor(query: (state: State) => Array<Hap<T>>, steps?: Fraction | number);
    queryArc(
      begin: number | Fraction,
      end: number | Fraction,
      controls?: Record<string, unknown>,
    ): Array<Hap<T>>;
    firstCycle(withContext?: boolean): Array<Hap<T>>;
    onsetsOnly(): Pattern<T>;
    discreteOnly(): Pattern<T>;
    withValue<U>(fn: (value: T) => U): Pattern<U>;
    fmap<U>(fn: (value: T) => U): Pattern<U>;
    add(num: number): Pattern<T>;
    sub(num: number): Pattern<T>;
    mul(num: number): Pattern<T>;
    div(num: number): Pattern<T>;
    segment(num: number): Pattern<T>;
    fromBipolar(): Pattern<number>;
    rangex(min: number, max: number): Pattern<number>;
    range2(min: number, max: number): Pattern<number>;
    range(min: number, max: number): Pattern<number>;
    fast(factor: number | Pattern<number>): Pattern<T>;
    slow(factor: number | Pattern<number>): Pattern<T>;
    swingBy(amount: number, n: number): Pattern<T>;
    degradeBy(amount: number): Pattern<T>;
    bank(name: string): Pattern<T>;
    zzfx(parameters: number[]): Pattern<T>;
    dict(name: string | Record<string, number[][]>): Pattern<T>;
    anchor(note: string): Pattern<T>;
    mode(mode: string): Pattern<T>;
    offset(value: number): Pattern<T>;
    rootNotes(octave: number): Pattern<T>;
    scaleTranspose(steps: number): Pattern<T>;
    voicing(): Pattern<T>;
    scale(key: string): Pattern<T>;
    late(amount: number): Pattern<T>;
    euclid(hits: number, slots: number): Pattern<T>;
    mask(steps: Pattern<number>): Pattern<T>;
    struct(steps: Pattern<number>): Pattern<T>;
    rev(): Pattern<T>;
    every(cycles: number | Pattern<number>, fn: (pat: Pattern<T>) => Pattern<T>): Pattern<T>;
    stack(...others: Array<Pattern<T>>): Pattern<T>;
    cat(...others: Array<Pattern<T>>): Pattern<T>;
    fastcat(...others: Array<Pattern<T>>): Pattern<T>;
    slowcat(...others: Array<Pattern<T>>): Pattern<T>;
    s(soundName: string | Pattern<string>): Pattern<StrudelHapValue>;
    sound(soundName: string | Pattern<string>): Pattern<StrudelHapValue>;
    note(noteValue: string | number | Pattern<string | number>): Pattern<StrudelHapValue>;
    n(index: number | Pattern<number>): Pattern<StrudelHapValue>;
    gain(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
    postgain(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
    lpf(freq: number | Pattern<number>): Pattern<StrudelHapValue>;
    hpf(freq: number | Pattern<number>): Pattern<StrudelHapValue>;
    delay(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
    room(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
    attack(seconds: number | Pattern<number>): Pattern<StrudelHapValue>;
    decay(seconds: number | Pattern<number>): Pattern<StrudelHapValue>;
    sustain(level: number | Pattern<number>): Pattern<StrudelHapValue>;
    release(seconds: number | Pattern<number>): Pattern<StrudelHapValue>;
    pan(pos: number | Pattern<number>): Pattern<StrudelHapValue>;
    speed(rate: number | Pattern<number>): Pattern<StrudelHapValue>;
    cut(group: number | Pattern<number>): Pattern<StrudelHapValue>;
    clip(factor: number | Pattern<number>): Pattern<StrudelHapValue>;
    orbit(index: number | Pattern<number>): Pattern<StrudelHapValue>;
    velocity(level: number | Pattern<number>): Pattern<StrudelHapValue>;
    set(other: Pattern<Record<string, unknown>> | Record<string, unknown>): Pattern<StrudelHapValue>;
    log(): Pattern<T>;
  }

  export type OnScheduleCallback = (
    hap: Hap,
    targetTime: number,
    cps: number,
  ) => void | Promise<void>;

  export interface CyclistOptions {
    interval?: number;
    onSchedule?: OnScheduleCallback;
    onToggle?: (started: boolean) => void;
    onError?: (error: unknown) => void;
    getTime: () => number;
    latency?: number;
    setInterval?: typeof globalThis.setInterval;
    clearInterval?: typeof globalThis.clearInterval;
    beforeStart?: () => void | Promise<void>;
  }

  export class Cyclist {
    started: boolean;
    cps: number;
    latency: number;
    pattern: Pattern | undefined;
    constructor(options: CyclistOptions);
    now(): number;
    start(): Promise<void>;
    pause(): void;
    stop(): void;
    setPattern(pattern: Pattern, autostart?: boolean): Promise<void>;
    setCps(cps?: number): void;
  }

  export const silence: Pattern<never>;
  export function pure<T>(value: T): Pattern<T>;
  export function reify<T>(value: T | Pattern<T>): Pattern<T>;
  export function stack<T = StrudelHapValue>(...patterns: Array<Pattern<T>>): Pattern<T>;
  export function cat<T = StrudelHapValue>(...patterns: Array<Pattern<T>>): Pattern<T>;
  export function fastcat<T = StrudelHapValue>(...patterns: Array<Pattern<T>>): Pattern<T>;
  export function slowcat<T = StrudelHapValue>(...patterns: Array<Pattern<T>>): Pattern<T>;
  export function timeCat<T = StrudelHapValue>(...entries: Array<[number, Pattern<T>]>): Pattern<T>;
  export function s(soundName: string | Pattern<string>): Pattern<StrudelHapValue>;
  export function sound(soundName: string | Pattern<string>): Pattern<StrudelHapValue>;
  export function note(noteValue: string | number | Pattern<string | number>): Pattern<StrudelHapValue>;
  export function gain(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
  export function lpf(freq: number | Pattern<number>): Pattern<StrudelHapValue>;
  export function hpf(freq: number | Pattern<number>): Pattern<StrudelHapValue>;
  export function delay(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
  export function room(amount: number | Pattern<number>): Pattern<StrudelHapValue>;
}

declare module '@strudel/webaudio' {
  import type { Hap } from '@strudel/core';

  export interface SuperdoughOutputController {
    audioContext: AudioContext;
    channelMerger: ChannelMergerNode | null;
    destinationGain: GainNode | null;
    initializeAudio(): void;
    reset(): void;
    disconnect(): void;
    connectToDestination(node: AudioNode, channels?: number[]): void;
  }

  export interface SuperdoughAudioController {
    audioContext: AudioContext;
    output: SuperdoughOutputController;
    reset(): void;
    getBus(id: number | string): GainNode;
  }

  export interface InitAudioOptions {
    disableWorklets?: boolean;
    maxPolyphony?: number;
    audioDeviceName?: string;
    multiChannelOrbits?: boolean;
  }

  export type SampleMap = Record<string, string | string[] | Record<string, string | string[]>>;

  export function webaudioOutput(
    hap: Hap,
    targetTime: number,
    cps: number,
  ): Promise<void> | void;

  export function initAudio(options?: InitAudioOptions): Promise<void>;
  export function getAudioContext(): AudioContext;
  export function setAudioContext(context: AudioContext): AudioContext;
  export function registerZZFXSounds(): void;
  export function registerSynthSounds(): void;
  export function samples(
    mapOrUrl: SampleMap | string,
    baseUrl?: string,
    options?: { prebake?: boolean; tag?: string },
  ): Promise<void>;
  export function loadBuffer(
    url: string,
    ctx: AudioContext,
    name?: string,
    index?: number,
  ): Promise<AudioBuffer>;
  export function getSuperdoughAudioController(): SuperdoughAudioController;
  export function setSuperdoughAudioController(
    controller: SuperdoughAudioController,
  ): SuperdoughAudioController;
  export function resetGlobalEffects(): void;
}

declare module '@strudel/mini' {
  export function mini(code: string): import('@strudel/core').Pattern<string>;
}

declare module 'chord-voicings' {
  interface Tools {
    minTopNoteDiff: (candidates: string[][], last?: string[]) => string[];
    dictionaryVoicing(options: {
      chord: string;
      range: [string, string];
      dictionary: Record<string, string[]>;
      picker: Tools['minTopNoteDiff'];
      lastVoicing?: string[];
    }): string[];
  }
  const tools: Tools & { default?: Tools };
  export default tools;
}
