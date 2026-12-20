// Numeric endpoints also bound modulation before it reaches the scheduler.
type Limits = Record<string, readonly [number, number]>;
const fmControls: Limits = {};
const oscillators = ['sine', 'triangle', 'square', 'sawtooth', 'white', 'pink', 'brown', 'crackle'];
const lfo = ['tri', 'sine', 'ramp', 'saw', 'square'];
export const settings: Record<string, (string | number)[]> = {
  vowel: 'a e i o u ae aa oe ue y uh un en an on'.split(' '),
  ftype: ['12db', 'ladder', '24db'],
  distorttype: 'scurve soft hard cubic diode asym fold sinefold chebyshev'.split(' '),
  lpshape: lfo, hpshape: lfo, bpshape: lfo, tremoloshape: lfo, wtshape: lfo, warpshape: lfo,
  warpmode: ('none asym mirror bendp bendm bendmp sync quant fold pwm orbit spin chaos primes binary ' +
    'brownian reciprocal wormhole logistic sigmoid fractal flip').split(' '),
  unit: ['c', 's'],
  ir: ['clap', 'bd', 'sd', 'hh', 'shaker', 'cowbell', 'dog', 'cat', 'bell', 'laser', 'pop'],
  bus: [0, 1, 2, 3, 4, 5, 6, 7],
};
for (let source = 1; source <= 8; source++) {
  const suffix = source === 1 ? '' : String(source);
  settings['fmwave' + suffix] = oscillators;
  settings['fmenv' + suffix] = ['exp', 'linear'];
  fmControls['fmdecay' + suffix] = [0, 5];
  fmControls['fmsustain' + suffix] = [0, 1];
  fmControls['fmrelease' + suffix] = [0, 8];
  if (source > 1) {
    fmControls['fmattack' + suffix] = [0, 5];
    fmControls['fmh' + suffix] = [0.1, 12];
    fmControls['fmi' + suffix] = [0, 12];
  }
  // SuperDough has eight modulators. Target 0 is the carrier.
  for (let target = 0; target <= 8; target++) fmControls['fmi' + source + target] = [0, 12];
}
const envelopes: Limits = {};
for (const prefix of ['lp', 'hp', 'bp', 'warp', 'wt']) {
  for (const [name, high] of Object.entries({ attack: 5, decay: 5, sustain: 1, release: 8,
    depth: 1, rate: 20, skew: 1, sync: 16 })) envelopes[prefix + name] = [0, high];
  envelopes[prefix + 'dc'] = [-1, 1];
}
export const effectLimits: Limits = {
  pan: [0, 1], gain: [0, 1], velocity: [0, 1], postgain: [0, 1],
  attack: [0, 5], decay: [0, 5], sustain: [0, 1], release: [0, 8],
  lpf: [20, 20000], hpf: [20, 20000], bpf: [20, 20000], lpq: [0, 20],
  lpenv: [-8, 8], delay: [0, 1], delaytime: [0, 2], delayfeedback: [0, 0.9],
  room: [0, 1], size: [0, 4], dry: [0, 1], distort: [0, 2], shape: [0, 0.95],
  crush: [1, 16], coarse: [1, 64], phaser: [0, 12], tremolo: [0, 20],
  fm: [0, 12], fmh: [0.1, 12], vib: [0, 12], vibmod: [0, 2], detune: [-100, 100],
  fmenv: [0, 12], fmattack: [0, 5], penv: [-24, 24], pdecay: [0, 5],
  tremolodepth: [0, 1], phasersweep: [0, 12], phaserdepth: [0, 1], chorus: [0, 1],
  spread: [0, 1], roomfade: [0.01, 8], duckdepth: [0, 1], duckattack: [0, 1],
  speed: [0.125, 4], begin: [0, 0.999], end: [0.001, 1], clip: [0.01, 4],
  early: [0, 1], late: [0, 1], degradeBy: [0, 1], transpose: [-36, 36],
  compressor: [-100, 0], compressorAttack: [0, 1], compressorRelease: [0, 1],
  compressorKnee: [0, 40], compressorRatio: [1, 20], bandq: [0, 20], hresonance: [0, 20],
  bpdepthfrequency: [0, 20000], lpdepthfrequency: [0, 20000], hpdepthfrequency: [0, 20000],
  hpenv: [-8, 8], bpenv: [-8, 8], roomdim: [20, 20000], roomlp: [20, 20000],
  delaysync: [0, 1], duckonset: [0, 1], djf: [0, 1], FXrelease: [0, 8],
  pattack: [0, 5], prelease: [0, 8], psustain: [0, 1], pcurve: [-8, 8],
  pw: [0.01, 0.99], pwrate: [0, 20], pwsweep: [0, 1], freq: [20, 16000],
  phasercenter: [20, 16000], tremolophase: [0, 1], tremoloskew: [0, 1], tremolosync: [0, 16],
  fshift: [-2000, 2000], fshiftnote: [-36, 36], fshiftphase: [0, 1],
  irbegin: [0, 0.999], irspeed: [0.25, 4], loopBegin: [0, 0.999], loopEnd: [0.001, 1],
  distortvol: [0, 1], drive: [0, 1], overgain: [0, 1], overshape: [0, 1],
  ring: [0, 1], ringf: [20, 16000], ringdf: [-1000, 1000], wt: [0, 1], wtphaserand: [0, 1],
  wtenv: [-1, 1], warp: [0, 1], warpenv: [-1, 1], panspan: [0, 1], panwidth: [0, 1],
  pansplay: [0, 1], panorient: [0, 1], accelerate: [-4, 4], harmonic: [1, 16],
  ctranspose: [-24, 24], mtranspose: [-24, 24], octer: [0, 1], octersub: [0, 1],
  octersubsub: [0, 1], waveloss: [0, 1], krush: [0, 1], squiz: [1, 16], triode: [0, 1],
  leslie: [0, 1], lrate: [0, 20], lsize: [0, 1], binshift: [-16, 16], freeze: [0, 1],
  smear: [0, 1], scram: [0, 1], comb: [0, 1], enhance: [0, 1], transient: [0, 1],
  cps: [0.25, 0.625], amp: [0, 1], busgain: [0, 1], fanchor: [0, 1], panchor: [0, 1], density: [0, 1],
  fadeInTime: [0, 2], fadeTime: [0, 2], stretch: [-3, 3], duration: [0.01, 4],
  noise: [0, 1], scut: [0, 32], octave: [1, 7], octaves: [1, 4], semitone: [-24, 24],
  slide: [-2, 2], deltaSlide: [-1, 1], pitchJump: [-12, 12], pitchJumpTime: [0, 1],
  zcrush: [0, 1], zdelay: [0, 1], zmod: [0, 10], znoise: [0, 1], zrand: [0, 1], curve: [0, 4],
  kcutoff: [20, 20000], hbrick: [0, 1], lbrick: [0, 1], xsdelay: [0, 1], tsdelay: [0, 1],
  real: [-1, 1], imag: [-1, 1], lock: [0, 1], hold: [0, 4], gate: [0, 1], nudge: [-0.5, 0.5],
  degree: [-36, 36], i: [0, 255], stepsPerOctave: [1, 96], octaveR: [1, 4], voice: [0, 16],
  ...envelopes, ...fmControls,
};

export const transforms = [
  'reverseSample', 'take', 'drop', 'extend', 'replicate', 'expand', 'contract', 'unison', 'duckorbit', 'slice', 'splice', 'chop', 'fit', 'palindrome', 'iter', 'shuffle',
  'scramble', 'ply', 'zoom', 'compress', 'echo', 'cut', 'loop', 'orbit', 'n',
  'echoWith', 'stut', 'plyForEach', 'seed', 'arp', 'always', 'never',
  'revv', 'brak', 'press', 'pressBy', 'fastGap', 'focus', 'iterBack', 'repeatCycles', 'swing',
  'striate', 'loopAt', 'linger', 'degrade', 'undegrade', 'undegradeBy', 'sometimesBy', 'someCycles',
  'someCyclesBy', 'almostAlways', 'almostNever', 'juxFlip', 'juxBy', 'juxFlipBy', 'firstOf', 'lastOf',
  'chunkBack', 'fastChunk', 'chunkInto', 'chunkBackInto', 'plyWith', 'within',
  'euclidRot', 'euclidLegato', 'euclidLegatoRot',
  'sometimes', 'often', 'rarely', 'jux', 'off', 'inside', 'outside', 'chunk',
] as const;

export const combiners = [
  'stackLeft', 'stackRight', 'stackCenter', 'stackRepeat', 'stepcat', 'polymeter',
  'polyrhythm', 'tour', 'stepalt', 'slowcatPrime', 'fastcat', 'chooseCycles', 'choose', 'randcat',
] as const;

export const unaryMath = ['floor', 'round', 'ceil', 'inv', 'fromBipolar', 'toBipolar'] as const;
export const mathOps = ['add', 'sub', 'mul', 'div', 'segment', 'mod', 'pow', 'eq', 'ne', 'gt', 'gte',
  'lt', 'lte', 'and', 'or', 'band', 'bor', 'bxor', 'blshift', 'brshift', ...unaryMath] as const;

export const pickers = ['pick', 'pickmod', 'pickOut', 'pickmodOut', 'pickReset', 'pickmodReset',
  'pickRestart', 'pickmodRestart', 'pickSqueeze', 'pickmodSqueeze'] as const;

export const generators = ['run', 'randrun', 'irand', 'brandBy', 'binary', 'binaryN', 'steady'] as const;

export const bipolarWaves = ['sine2', 'cosine2', 'tri2', 'itri2', 'saw2', 'isaw2', 'square2', 'isquare2', 'rand2'] as const;
