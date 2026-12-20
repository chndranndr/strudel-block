import * as Blockly from 'blockly';
import { binaryN, cat, chord, fastcat, n, sine2, note, s, silence, stack } from '@strudel/core';
import {
  getSuperdoughAudioController, initAudio, resetGlobalEffects, setAudioContext,
  setSuperdoughAudioController, webaudioOutput,
} from '@strudel/webaudio';
import { createMasterSafetyBus, wireSuperdoughToSafetyBus } from '../src/audio/engine.ts';
import { encodePcm16Wav } from '../src/audio/recorder.ts';
import { readBankFolder } from '../src/workspace/bank-folder.ts';
import { getSampleInfo, getSound, samples } from '@strudel/webaudio';
import { setAvailableSounds } from '../src/workspace/sound-library.ts';
import { loadLocalSamples, registerLocalWaves } from '../src/audio/samples.ts';
import { registerStudioBlocks } from '../src/workspace/blocks.ts';
import { compileWorkspaceToPattern } from '../src/compiler/ast-to-pattern.ts';

const rate = 44100;
const hit = { velocity: 0.8, length: 1, chance: 1 };
function compile(block) {
  const ws = new Blockly.Workspace();
  try {
    const root = { type: 'song_root', inputs: { TRACKS: { block } } };
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [root] } }, ws);
    return compileWorkspaceToPattern(ws, { includeStepTicks: false });
  } finally {
    ws.dispose();
  }
}

// Use the studio's output path in a fresh offline graph for each side of the comparison.
async function render(pattern, cycles = 1) {
  // Replay the same pseudo-random sequence for DSP that uses Math.random in the page.
  const random = Math.random;
  let seed = 17;
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const ctx = new OfflineAudioContext(2, rate * cycles, rate);
  // The upstream room effect generates its impulse in another offline context.
  const convolvers = [];
  const createConvolver = ctx.createConvolver.bind(ctx);
  ctx.createConvolver = () => {
    const node = createConvolver();
    convolvers.push(node);
    return node;
  };
  setAudioContext(ctx);
  setSuperdoughAudioController(null);
  const bus = createMasterSafetyBus(ctx);
  wireSuperdoughToSafetyBus(getSuperdoughAudioController(), bus);
  try {
    await initAudio({ disableWorklets: false });
    const events = pattern.queryArc(0, cycles, { _cps: 1 }).filter(h => h.hasOnset());
    events.sort((a, b) => Number(a.whole.begin) - Number(b.whole.begin));
    for (const hap of events) await webaudioOutput(hap, Number(hap.whole.begin), 1);
    const deadline = performance.now() + 5000;
    while (convolvers.some(node => !node.buffer)) {
      if (performance.now() > deadline) throw Error('Reverb impulse was not ready');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const buffer = await ctx.startRendering();
    const wav = encodePcm16Wav(buffer.getChannelData(0), buffer.getChannelData(1), rate);
    return new Int16Array(wav.buffer, wav.byteOffset + 44);
  } finally {
    Math.random = random;
    bus.dispose();
    resetGlobalEffects();
  }
}

async function compare(name, block, reference, cycles = 1, hold = false) {
  const score = compile(block);
  const expected = await render(hold ? reference.slow(cycles) : reference, cycles);
  const actual = await render(hold ? score.slow(cycles) : score, cycles);
  if (expected.length !== rate * cycles * 2 || actual.length !== expected.length) throw Error(name + ' duration');
  let peak = 0, energy = 0, tail = 0, maxError = 0;
  for (let i = 0; i < actual.length; i++) {
    peak = Math.max(peak, Math.abs(actual[i]));
    energy += actual[i] ** 2;
    if (i >= rate * cycles) tail += actual[i] ** 2;
    maxError = Math.max(maxError, Math.abs(expected[i] - actual[i]));
  }
  const rms = Math.sqrt(energy / actual.length);
  const tailRms = Math.sqrt(tail / (rate * cycles));
  if (name === 'vocal filter') {
    // Chromium disconnects the five resonators on an asynchronous ended callback.
    // Compare active notes exactly and measure the post-release variation separately.
    const repeat = await render(reference, cycles);
    let activeError = 0, rmsError = 0, repeatError = 0;
    for (let i = 0; i < repeat.length; i++) {
      const error = expected[i] - actual[i];
      if ((i % (rate * 2)) < rate * 2 * 0.33) activeError = Math.max(activeError, Math.abs(error));
      rmsError += error ** 2;
      repeatError += (expected[i] - repeat[i]) ** 2;
    }
    return { name, cycles, peak, rms, tailRms, maxError, activeError,
      rmsError: Math.sqrt(rmsError / actual.length), repeatError: Math.sqrt(repeatError / actual.length) };
  }
  return { name, cycles, peak, rms, tailRms, maxError };
}

// SuperSaw chooses initial phases in the worklet, outside the page's random stream.
// Measure the C4 fundamental in the first 250 ms using Goertzel bins 4 Hz apart.
function fundamental(pcm) {
  let best = 0, frequency = 0;
  for (let hz = 180; hz <= 360; hz += 4) {
    const k = 2 * Math.cos(2 * Math.PI * hz / rate);
    let prev = 0, older = 0;
    for (let i = 0; i < rate / 2; i += 2) {
      const value = pcm[i] + k * prev - older;
      older = prev;
      prev = value;
    }
    const power = prev ** 2 + older ** 2 - k * prev * older;
    if (power > best) { best = power; frequency = hz; }
  }
  return frequency;
}

async function compareSuperSaw(block, reference) {
  const trials = 16;
  async function measure(pattern) {
    let peak = 0, rms = 0, tailRms = 0, hz = 0;
    for (let trial = 0; trial < trials; trial++) {
      const pcm = await render(pattern);
      let energy = 0, tail = 0;
      for (let i = 0; i < pcm.length; i++) {
        peak = Math.max(peak, Math.abs(pcm[i]));
        energy += pcm[i] ** 2;
        if (i >= rate) tail += pcm[i] ** 2;
      }
      if (!energy || !tail || peak >= 32767) throw Error('Silent or clipped SuperSaw');
      rms += Math.sqrt(energy / pcm.length) / trials;
      tailRms += Math.sqrt(tail / rate) / trials;
      hz += fundamental(pcm) / trials;
    }
    return { peak, rms, tailRms, hz };
  }
  const expected = await measure(reference);
  const actual = await measure(compile(block));
  if (Math.abs(actual.hz - 261.63) > 5 || Math.abs(actual.hz - expected.hz) > 4 ||
      Math.abs(actual.rms / expected.rms - 1) > 0.2 || Math.abs(actual.tailRms / expected.tailRms - 1) > 0.25) {
    throw Error('SuperSaw distribution mismatch ' + JSON.stringify({ actual, expected }));
  }
  return { name: 'synth supersaw', ...actual, trials, expected };
}

async function run() {
  registerStudioBlocks();
  await loadLocalSamples();
  const results = [];
  const drum = sound => ({ type: 'studio_drums', fields: { ROWS: [{ sound, steps: [hit, null, null, null] }] } });
  const beat = sound => fastcat(s(sound).velocity(0.8), silence, silence, silence);
  const melody = INSTRUMENT => ({ type: 'melody_piano', fields: { INSTRUMENT, NOTES: ['c4', '~', '~', '~'] } });
  const tone = sound => fastcat(note('c4').s(sound).velocity(0.85).clip(1).release(0.08), silence, silence, silence);
  results.push(await compare('delay', { type: 'studio_effect', fields: { OP: 'delay', AMOUNT: 0.6 },
    inputs: { BODY: { block: melody('sawtooth') } } }, tone('sawtooth').delay(0.6)));
  for (const sound of ['bd', 'sd', 'hh', 'clap', 'shaker', 'cowbell', 'bell', 'laser', 'dog', 'cat', 'pop']) {
    results.push(await compare(sound, drum(sound), beat(sound)));
  }
  for (const sound of ['toy_piano', 'kalimba', 'chiptune', 'marimba', 'sine', 'triangle', 'square', 'sawtooth']) {
    results.push(await compare(sound, melody(sound), tone(sound)));
  }
  const wrap = (type, fields, block) => ({ type, fields, inputs: { BODY: { block } } });
  for (const VOICE of ['sine', 'triangle', 'sawtooth', 'square', 'supersaw', 'pulse', 'white', 'pink', 'brown', 'crackle',
    'z_sine', 'z_triangle', 'z_square', 'z_sawtooth', 'z_tan', 'z_noise']) {
    const block = wrap('studio_synth', { VOICE }, melody('sine'));
    const reference = tone('sine').s(VOICE).attack(0.01).decay(0.2).sustain(0.6).release(0.3);
    results.push(VOICE === 'supersaw' ? await compareSuperSaw(block, reference)
      : await compare('synth ' + VOICE, block, reference));
  }
  for (const sound of ['sbd', 'goabd']) results.push(await compare(sound, drum(sound), beat(sound)));
  const effects = {
    pan: 0.2, gain: 0.2, velocity: 0.5, postgain: 0.3, lpf: 500, hpf: 1000, bpf: 800,
    release: 1, attack: 0.1, decay: 0.2, sustain: 0.3, crush: 5, coarse: 4, shape: 0.3,
    distort: 0.4, tremolo: 8, fm: 2, vib: 6, detune: 25, penv: 6, clip: 0.5, late: 0.1,
    transpose: 7, dry: 0.5, room: 0.2, phaser: 2,
  };
  for (const [OP, AMOUNT] of Object.entries(effects)) {
    results.push(await compare(OP, wrap('studio_effect', { OP, AMOUNT }, melody('sawtooth')),
      tone('sawtooth')[OP](AMOUNT)));
  }
  for (const [OP, ref] of [['reverseSample', beat('clap').speed(-1)], ['slice', beat('clap').slice(4, 0)]]) {
    results.push(await compare(OP, wrap('studio_transform', { OP }, drum('clap')), ref));
  }
  // Distinct recordings make a wrong root or index audible even if both paths use the same renderer.
  const clip = async name => new Uint8Array(await (await fetch('/samples/' + name + '.wav')).arrayBuffer());
  const keys = 'pack_test_v1_keys';
  const kit = 'pack_test_v1_kit';
  const banks = new Map([
    [keys, { c3: [await clip('marimba_c4')], c4: [await clip('kalimba_c4'), await clip('toy_piano_c4')] }],
    [kit, [await clip('bd'), await clip('sd')]],
  ]);
  await registerLocalWaves(banks);
  setAvailableSounds([...banks.keys()]);
  const second = block => wrap('studio_transform', { OP: 'n', A: 2, B: 1 }, block);
  results.push(await compare('pitched root', melody(keys), tone('kalimba')));
  results.push(await compare('pitched variant', second(melody(keys)), tone('toy_piano')));
  results.push(await compare('drum variant', second(drum(kit)), beat('sd')));
  results.push(await compare('Dm7', { type: 'studio_voicing', fields: {
    ROOT: 'D', SHAPE: 'lefthand:m7', INSTRUMENT: 'sine',
  } }, chord('Dm7').dict('lefthand').anchor('A4').mode('below').offset(0).voicing().s('sine')));
  const series = (...blocks) => blocks.reduceRight((next, block) => next ? { ...block, next: { block: next } } : block, null);
  const effect = (OP, AMOUNT, block) => wrap('studio_effect', { OP, AMOUNT }, block);
  const dog = { type: 'sound_fx', fields: { SOUND: 'dog', RATE: '1' } };
  const bark = s('dog').velocity(0.9);
  results.push(await compare('binary rhythm', wrap('studio_rhythm', { OP: 'binary', NUMBER: 170, BITS: 8 }, dog),
    bark.struct(binaryN(170, 8)), 2));
  results.push(await compare('bass root', { type: 'studio_voicing', fields: {
    MODE: 'bass', ROOT: 'D', OCT: 2, INSTRUMENT: 'triangle' } }, note('D2').s('triangle')));
  results.push(await compare('scale progression', { type: 'studio_harmony', fields: {
    SHIFT: -1, PLAY: 'arp', INSTRUMENT: 'sine' } },
    fastcat(...[0, 2, 4].map(i => n(i).scale('C4:major').scaleTranspose(-1).s('sine'))), 2));
  results.push(await compare('indexed squeeze', wrap('studio_pick', { OP: 'pickSqueeze' },
    series(dog, { type: 'sound_fx', fields: { SOUND: 'cat' } })),
    fastcat(0, 1, 0, 1).pickSqueeze([bark, s('cat').velocity(0.9)]), 2));
  results.push(await compare('bipolar filter', { type: 'studio_effect', fields: { OP: 'lpf' },
    inputs: { VALUE: { block: { type: 'studio_signal', fields: { WAVE: 'sine2' } } },
      BODY: { block: { type: 'sound_fx', fields: { SOUND: 'dog', RATE: '4' } } } } },
    bark.fast(4).lpf(sine2.range2(300, 3000).slow(4)), 4));
  const progression = ['C', 'F', 'G'].map(ROOT => ({ type: 'studio_voicing', fields: { ROOT, INSTRUMENT: 'triangle' } }));
  const triad = (...pitches) => stack(...pitches.map(pitch => note(pitch).s('triangle')));
  results.push(await compare('chip', { type: 'studio_chip', fields: { WAVE: 'square', FREQ: 880 } },
    s('zzfx').zzfx([0.25, 0, 880, 0.01, 0.2, 0.1, 0, 0, 0, 0, 0, 0])));
  results.push(await compare('voice leading', wrap('studio_lead', {}, series(...progression)),
    cat(triad('C4', 'E4', 'G4'), triad('A3', 'C4', 'F4'), triad('B3', 'D4', 'G4')), 6));
  const layers = series(drum('bd'), effect('pan', 0.7, melody('triangle')));
  const together = { type: 'play_together', inputs: { TRACKS: { block: layers } } };
  const section = { type: 'play_in_order', inputs: {
    PARTS: { block: series(together, { type: 'studio_rest' }, drum('clap')) },
  } };
  const ref = cat(stack(beat('bd'), tone('triangle').pan(0.7)), silence, beat('clap'));
  results.push(await compare('arrangement', effect('delay', 0.3, effect('lpf', 1200, section)), ref.lpf(1200).delay(0.3), 6));
  results.push(await compare('compressor', effect('compressorRatio', 8, effect('compressor', -25, melody('sawtooth'))),
    tone('sawtooth').compressor(-25).compressorRatio(8), 2));
  results.push(await compare('FM chain', effect('fmh2', 2, effect('fmi2', 2, effect('fm', 3, melody('sine')))),
    tone('sine').fm(3).fmi2(2).fmh2(2), 2));
  results.push(await compare('stretch', effect('stretch', 1, drum('bell')), beat('bell').stretch(1), 2));
  results.push(await compare('vocal filter', wrap('studio_choice', { SETTING: 'vowel:ae' }, melody('sawtooth')),
    tone('sawtooth').vowel('ae'), 2));
  const tail = effect('room', 0.35, effect('release', 3, melody('triangle')));
  results.push(await compare('long tail', { type: 'play_in_order', inputs: { PARTS: { block:
    series(tail, { type: 'studio_rest' }, { type: 'studio_rest' }, { type: 'studio_rest' }),
  } } }, cat(tone('triangle').release(3).room(0.35), silence, silence, silence), 4));
  return results;
}

window.compareAudio = run;

// The optional external-bank run stays offline and never decodes the entire library into memory at once.
window.verifyBankFolder = async () => {
  const files = Array.from(document.querySelector('#banks').files);
  const banks = await readBankFolder(files);
  const blobs = new Map();
  const original = URL.createObjectURL;
  try {
    URL.createObjectURL = file => {
      const url = original.call(URL, file);
      blobs.set(url, file.name);
      return url;
    };
    await registerLocalWaves(banks);
  } finally {
    URL.createObjectURL = original;
  }
  setAvailableSounds([...banks.keys()]);
  let variants = 0;
  const unique = new Set();
  for (const [name, bank] of banks) {
    const registered = getSound(name).data.samples;
    const roots = Array.isArray(bank) ? [['c3', bank]] : Object.entries(bank);
    for (const [pitch, clips] of roots) {
      for (const [n, clip] of clips.entries()) {
        const { url, playbackRate } = getSampleInfo({ s: name, note: pitch, n }, registered);
        if (blobs.get(url) !== clip.name || (!Array.isArray(bank) && playbackRate !== 1)) {
          throw Error('Wrong file or tuning for ' + [name, pitch, n].join(' '));
        }
        variants++;
        unique.add(clip);
      }
    }
  }
  const state = window.bankProgress = { sounds: banks.size, variants, files: unique.size, decoded: 0, failed: [] };
  const queue = [...unique];
  const decoder = new OfflineAudioContext(2, 1, rate);
  async function worker() {
    while (queue.length) {
      const file = queue.pop();
      try {
        const buffer = await decoder.decodeAudioData(await file.arrayBuffer());
        if (!buffer.length || !buffer.numberOfChannels) throw Error('empty audio');
        state.decoded++;
      } catch (e) {
        state.failed.push([file.name, String(e)]);
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  // Re-register a single source file independently of the Studio map for each collection.
  state.renders = [];
  for (const id of ['bank_tidaldrummachines_RolandTR808_bd', 'bank_EmuSP12_sd', 'bank_piano_piano',
    'bank_DirtSamples_casio', 'bank_vcsl_bongo', 'bank_mridangam_ka']) {
    const bank = banks.get(id);
    const pitched = !Array.isArray(bank);
    const clips = pitched ? bank.c4 : bank;
    const n = clips.length - 1;
    const url = URL.createObjectURL(clips[n]);
    try {
      await samples({ independent: pitched ? { c4: [url] } : [url] }, '');
      const row = { sound: id, steps: [hit, null, null, null] };
      const block = pitched ? { type: 'melody_piano', fields: { INSTRUMENT: id, NOTES: ['c4', '~', '~', '~'] } }
        : { type: 'studio_drums', fields: { ROWS: [row] } };
      const ref = pitched ? note('c4').s('independent').velocity(0.85).clip(1).release(0.08) : s('independent').velocity(0.8);
      state.renders.push(await compare(id, { type: 'studio_transform', fields: { OP: 'n', B: n },
        inputs: { BODY: { block } } }, fastcat(ref, silence, silence, silence)));
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  state.complete = true;
};

// Fresh pages bound the sampler's decoded-buffer cache during full-library comparisons.
window.prepareBatch = async (start, size) => {
  registerStudioBlocks();
  const files = Array.from(document.querySelector('#banks').files);
  const banks = await readBankFolder(files);
  const entries = [];
  for (const [id, bank] of banks) {
    for (const [pitch, clips] of Array.isArray(bank) ? [['', bank]] : Object.entries(bank)) {
      clips.forEach((clip, n) => entries.push({ id, pitch, clip, n }));
    }
  }
  const batch = entries.slice(start, start + size);
  const selected = new Map(batch.map(({ id }) => [id, banks.get(id)]));
  await registerLocalWaves(selected);
  setAvailableSounds([...selected.keys()]);
  const decoder = new OfflineAudioContext(2, 1, rate);
  window.renderSlice = async (offset, length) => {
    const results = [];
    for (const { id, pitch, clip, n } of batch.slice(offset, offset + length)) {
      const name = [id, pitch, n].join(':');
      const url = URL.createObjectURL(clip);
      try {
        const map = pitch ? { [pitch]: [url] } : [url];
        await samples({ independent: map }, '');
        const fields = { ROWS: [{ sound: pitch || id, steps: [hit] }] };
        if (pitch) fields.INSTRUMENT = id;
        const block = { type: pitch ? 'studio_roll' : 'studio_drums', fields };
        const ref = pitch ? note(pitch).s('independent').clip(1) : s('independent');
        // Stretch the event span on both sides without changing sample playback speed.
        const sourceFrames = (await decoder.decodeAudioData(await clip.arrayBuffer())).length;
        const cycles = Math.ceil(sourceFrames / rate);
        const result = await compare(name, { type: 'studio_transform', fields: { OP: 'n', B: n },
          inputs: { BODY: { block } } }, ref.velocity(hit.velocity), cycles, true);
        results.push({ ...result, sourceFrames });
      } catch (error) {
        results.push({ name, error: String(error) });
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    return results;
  };
  return entries.length;
};
