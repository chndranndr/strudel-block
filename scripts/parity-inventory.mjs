import { bipolarWaves, generators, pickers, combiners, effectLimits, mathOps, settings, transforms as transformNames } from '../src/workspace/operations.ts';
import fs from 'node:fs';
import * as core from '@strudel/core';
import * as tonal from '@strudel/tonal';
import * as pattern from '@strudel/pattern';
import * as webaudio from '@strudel/webaudio';
import * as mini from '@strudel/mini';

// Enumerating exports avoids mistaking the size of the toolbox for coverage.
// A shared function identity is only an alias candidate, not proof of equivalence.
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const versions = {};
for (const name of ['core', 'pattern', 'webaudio', 'tonal', 'mini']) {
  const id = '@strudel/' + name;
  const actual = JSON.parse(fs.readFileSync('node_modules/' + id + '/package.json', 'utf8'));
  const pin = pkg.dependencies[id] ?? pkg.devDependencies[id] ?? pkg.dependencies['@strudel/core'];
  if (pin !== actual.version) throw new Error('Unexpected version of ' + id);
  versions[id] = actual.version;
}
const controls = Object.keys(effectLimits);
const names = new Map();
for (const [module, surface] of Object.entries({ core, pattern, tonal, mini, webaudio, Pattern: core.Pattern.prototype })) {
  for (const name of Object.getOwnPropertyNames(surface).sort()) {
    if (name === 'constructor' || name.startsWith('_')) continue;
    const value = Object.getOwnPropertyDescriptor(surface, name).value;
    const key = typeof value === 'function' ? value : module + '.' + name;
    if (!names.has(key)) names.set(key, []);
    names.get(key).push(module + '.' + name);
  }
}
const operationsToCheck = [...controls, ...Object.keys(settings), ...transformNames.filter(n => n !== 'reverseSample')];
for (const name of operationsToCheck) {
  if (typeof core.Pattern.prototype[name] !== 'function') throw new Error('Missing operation ' + name);
}
// Keep individual exports visible even when the same function is re-exported.
// A mapped operation can have narrower parameter ranges than the upstream API.
const paths = {
  studio_chip: 'zzfx', studio_drums: 'bank swingBy',
  studio_lead: 'voicings', studio_harmony: 'scale scaleTranspose scaleTrans strans', studio_voicing: 'rootNotes chord dict dictionary anchor mode offset voicing',
  studio_signal: 'sine saw square tri rand perlin cosine itri isaw isquare range range2 rangex ' + bipolarWaves.join(' '), studio_math: mathOps.join(' '),
  studio_pick: [...pickers, 'inhabit', 'inhabitmod'].join(' '),
  studio_combine: [...combiners, 's_cat', 's_alt', 's_polymeter', 's_tour'].join(' '),
  studio_generator: generators.join(' '),
  studio_values: 'choose wchoose fastcat', studio_rhythm: 'mask struct',
  studio_euclid: 'euclid', studio_sequence: 'timeCat', studio_rest: 'silence',
  melody_piano: 'note s', play_together: 'stack', play_in_order: 'cat',
  speed_modifier: 'slow fast', reverse_modifier: 'rev', every_modifier: 'every',
  studio_choice: Object.keys(settings).join(' '),
  studio_effect: [...controls, 'trans'].join(' '), studio_transform: [...transformNames, 's_add', 's_sub', 's_extend', 's_expand', 's_contract'].join(' '),
};
const mapped = new Map(Object.entries(paths).flatMap(([block, list]) =>
  list.split(' ').map(name => [name, block])));
for (const [name, block] of [...mapped]) {
  if (core.isControlName(name)) mapped.set(core.getControlName(name), block);
}
const excluded = new Set(('evalScope evaluate repl strudelScope setStringParser code2hash hash2code ' +
  'mouseX mouseY mousex mousey keyDown whenKey getCurrentKeyboardState oschost oscport midibend midichan ' +
  'midicmd midimap midiport miditouch ccn ccv ctlNum progNum polyTouch nrpnn nrpv sysex sysexid sysexdata ' +
  'songPtr rawdsp worklet rawdspOutput fetchSampleMap webaudioRepl').split(' '));
const helpers = new Set(('ClockCollator Cyclist Fraction Hap Pattern State TimeSpan averageArray base64ToUnicode ' +
  'calculateSteps cleanupUi compose controls createClock createParam createParams curry errorLogger flatten ' +
  'fractionalArgs getAccidentalsOffset getClockTime getControlName getCps getEventOffsetMs getIsStarted ' +
  'getPattern getPerformanceTimeSeconds getSchedule getScheduleFunc getTime id isControlName isNote ' +
  'isNoteWithOctave isPattern lcm logKey logger mapArgs nanFallback numeralArgs objectMap packageName ' +
  'parseFractional parseNumeral pipe register registerControl registerMultiControl reify removeUndefineds ' +
  'reset_state reset_timelines setClockTime setCpsFunc setDefaultJoin setIsStarted setPattern setScheduleFunc ' +
  'setTime stringifyValues unicodeToBase64 uniq uniqsort uniqsortr zip zipWith queryArc firstCycle ' +
  'firstCycleValues defragmentHaps sortHapsByPart showFirstCycle log logValues onSchedule onTrigger ' +
  'onTriggerTime draw onPaint getPainters animate pianoroll punchcard wordfall spiral pitchwheel print ' +
  'fscope tscope scope spectrum backgroundImage drawLine').split(' '));

// Review non-control names explicitly. Fail on drift rather than silently excluding new APIs.
const families = {
  'pattern plumbing': 'appBoth appLeft appRight appWhole apply applyN as asNumber bind bindWhole collect constant ' +
    'discreteOnly filterHaps filterValues fmap func hasSteps innerBind innerJoin into join onsetsOnly outerBind ' +
    'outerJoin polyBind pure reify resetJoin restartJoin set setContext setSteps splitQueries squeezeBind squeezeJoin ' +
    'stepBind stepJoin stripContext unjoin withContext withHap withHapSpan withHapTime withHaps withLoc ' +
    'withQuerySpan withQuerySpanMaybe withQueryTime withState withSteps withValue',
  'display or utilities': 'angle base clamp close colour cycleToSeconds cyclesPer fill freqToMidi getFreq getFrequency ' +
    'getPlayableNoteValue getRandsAtTime getSoundIndex h hsl hsla keyAlias listRange midi2note midiToFreq moveXY ' +
    'noteToMidi open pairs r rescale secondsPer sol2note splitAt tag tokenizeNote valueToMidi w x y zoomIn',
  'arithmetic and logic': 'and band blshift bor brshift bxor ceil eq eqt floor gt gte log2 lt lte mod ne or pow round',
  'pitch and harmony': 'arp arpWith rootNotes scaleTrans scaleTranspose strans trans voicings',
  'randomness': 'almostAlways almostNever always berlin brand brandBy choose2 chooseCycles chooseIn chooseInWith ' +
    'chooseWith degrade degradeByWith irand never rand2 randL randcat randrun seed someCycles someCyclesBy ' +
    'sometimesBy undegrade undegradeBy useRNG wchooseCycles withSeed wrandcat',
  'signals and modulation': 'ad adsr ar bmod cosine cosine2 env fromBipolar isaw isaw2 isquare isquare2 itri itri2 ' +
    'lfo modulate morph range2 rangex saw2 signal sine2 smooth square2 steady time toBipolar tri2',
  'processing and routing': 'FX asym bypass chebyshev control cubic diode fold hard hurry hush loopAt loopAtCps ' +
    'loopat loopatcps net partials phases scrub sdbus sinefold soft speak striate xfade',
  'rhythm and timing': 'beat binary binaryL binaryN binaryNL bjork bjorklund brak compressSpan compressspan cpm ' +
    'cycleStruct cyclestruct eish euclidLegato euclidLegatoRot euclidRot euclidish euclidrot fastGap fastgap ' +
    'focus focusSpan focusspan gap linger maskAll pace per perCycle perx pm polymeter polyrhythm pr press pressBy ' +
    'ratio reset resetAll restart restartAll rotate seg sparsity sper steps structAll swing zoomArc zoomarc',
  'structure and transforms': 'arrange bite chunkBack chunkBackInto chunkInto chunkback chunkbackinto chunkinto ' +
    'contract drop echoWith echowith expand extend fastChunk fastchunk filter filterWhen firstOf flux fluxBy ' +
    'fluxby grow growlist in inhabit inhabitmod inv invert isobite iterBack iterback juxBy juxFlip juxFlipBy ' +
    'juxby juxflip juxflipby keep keepif lastOf layer mix nothing out parray pick pickF pickOut pickReset ' +
    'pickRestart pickSqueeze pickmod pickmodF pickmodOut pickmodReset pickmodRestart pickmodSqueeze plyForEach ' +
    'plyWith plyforeach plywith poly ref repeatCycles replicate revv rib ribbon run s_add s_alt s_cat s_contract ' +
    's_expand s_extend s_polymeter s_sub s_taper s_taperlist s_tour s_zip seq seqPLoop sequence sequenceP shrink ' +
    'shrinklist slowChunk slowcat slowcatPrime slowchunk squeeze squeezeout stackBy stackCenter stackCentre ' +
    'stackLeft stackRepeat stackRight stackcut stepalt stepcat stut stutWith stutwith superimpose take timecat ' +
    'timeline tour when within',
};
const familyByName = new Map(Object.entries(families).flatMap(([family, list]) =>
  list.split(' ').map(name => [name, family])));

function classify(symbol) {
  const [module, name] = symbol.split('.');
  if (module === 'mini') return { category: 'test parser' };
  if (excluded.has(name)) return { category: 'outside scope' };
  if (module === 'webaudio') return { category: 'audio engine' };
  if (helpers.has(name)) return { category: 'infrastructure or display' };
  const control = core.isControlName(name);
  const canonical = control ? core.getControlName(name) : name;
  const block = mapped.get(name) ?? mapped.get(canonical);
  if (block) {
    const evidence = ['studio_effect', 'studio_transform', 'studio_choice', 'studio_combine',
      'studio_pick', 'studio_generator', 'studio_signal'].includes(block) ? 'reference.test.ts'
      : block === 'studio_voicing' ? 'composition.test.ts' : 'visual mapping only';
    return { category: 'mapped', block, canonical, evidence };
  }
  if (control) return { category: 'unmapped control', canonical };
  if (module === 'tonal') return { category: 'unmapped tonal API' };
  const family = familyByName.get(name);
  if (!family) throw Error('Review new Strudel export ' + symbol);
  return { category: family };
}
const counts = {};
const inventory = [...names.values()].map(symbols => {
  const entries = symbols.map(symbol => {
    const entry = classify(symbol);
    counts[entry.category] = (counts[entry.category] ?? 0) + 1;
    return { symbol, ...entry };
  });
  return { symbols, entries };
});
const blocks = [...fs.readFileSync('src/workspace/blocks.ts', 'utf8')
  .split('export const BLOCK_TYPES = {')[1].split('} as const')[0].matchAll(/: '([^']+)'/g)].map(m => m[1]);
for (const block of Object.keys(paths)) {
  if (!blocks.includes(block)) throw Error('Missing visual path ' + block);
}
const unmappedControls = [...new Set(inventory.flatMap(group => group.entries)
  .filter(entry => entry.category === 'unmapped control').map(entry => entry.canonical))].sort();
// Preserve the raw unmapped list. These are review dispositions, never passing fixtures.
const dispositions = {
  'display and analysis': ['activeLabel', 'analyze', 'color', 'fft', 'label'],
  'MIDI, timecode or output routing': ['channel', 'channels', 'expression', 'frameRate', 'frames', 'hours',
    'minutes', 'seconds', 'sustainpedal', 'uid', 'val'],
  'dynamic source or worklet code': ['byteBeatExpression', 'byteBeatStartTime', 'source'],
  'FM source zero is not read by SuperDough applyFM': Array.from({ length: 9 }, (_, i) => 'fmi0' + i),
};
const reviewed = Object.values(dispositions).flat().sort();
if (JSON.stringify(reviewed) !== JSON.stringify(unmappedControls)) {
  throw Error('Review changes to unmapped controls: ' + unmappedControls.join(', '));
}
// Collect the unique unresolved names separately from re-export counts.
// An entry is a review candidate, not necessarily a distinct musical capability.
const reviewByFamily = {};
for (const category of [...Object.keys(families), 'unmapped tonal API']) {
  reviewByFamily[category] = [...new Set(inventory.flatMap(group => group.entries)
    .filter(entry => entry.category === category).map(entry => entry.symbol.split('.')[1]))].sort();
}
const report = { counts, reviewByFamily, dispositions, unmappedControls, versions, blocks, settings, controls, transformNames, inventory };
const file = '.harness/artifacts/strudel-inventory.json';
fs.mkdirSync('.harness/artifacts', { recursive: true });
fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
console.log({ versions, blocks: blocks.length, controls: controls.length, namedSettings: Object.keys(settings).length, transforms: transformNames.length,
  symbolGroups: inventory.length, unmappedControls: unmappedControls.length, counts, report: file });
