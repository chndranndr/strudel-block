import { names as scaleNames } from '@tonaljs/scale-type';
import { bipolarWaves, generators, pickers, combiners, effectLimits, mathOps, settings, transforms } from './operations.ts';
import { registerRows } from './field-rows.ts';
import { registerInstrumentField } from './sound-library.ts';
import { registerParameterEditor } from './field-parameter.ts';
import * as Blockly from 'blockly';
import {
  createDefaultDrumGrid,
  DRUM_GRID_FIELD_TYPE,
  registerFieldDrumGrid,
} from './field-drum-grid.ts';
import {
  createDefaultMelody,
  MINI_PIANO_FIELD_TYPE,
  registerFieldMiniPiano,
} from './field-mini-piano.ts';

export const BLOCK_TYPES = {
  PICK: 'studio_pick',
  COMBINE: 'studio_combine',
  CHIP: 'studio_chip',
  SYNTH: 'studio_synth',
  RHYTHM: 'studio_rhythm',

  FUNCTION: 'studio_function',
  INPUT: 'studio_input',
  APPLY: 'studio_apply',

  DEFINE: 'studio_define',
  USE: 'studio_use',
  TRACK: 'studio_track',
  SECTION: 'studio_section',
  MATH: 'studio_math',
  GENERATOR: 'studio_generator',
  VALUES: 'studio_values',
  EFFECT: 'studio_effect',
  TRANSFORM: 'studio_transform',
  SEQUENCE: 'studio_sequence',
  WEIGHT: 'studio_weight',
  REST: 'studio_rest',
  EUCLID: 'studio_euclid',
  CHOICE: 'studio_choice',
  SHAPE: 'studio_shape',
  LEAD: 'studio_lead',
  VOICING: 'studio_voicing',
  HARMONY: 'studio_harmony',
  SONG_ROOT: 'song_root',
  PLAY_TOGETHER: 'play_together',
  PLAY_IN_ORDER: 'play_in_order',
  DRUM_MACHINE: 'studio_drums',
  PIANO_ROLL: 'studio_roll',
  DRUM_GRID: 'drum_grid',
  MELODY_PIANO: 'melody_piano',
  SOUND_FX: 'sound_fx',
  SPEED_MODIFIER: 'speed_modifier',
  REVERSE_MODIFIER: 'reverse_modifier',
  EVERY_MODIFIER: 'every_modifier',
  ROBOT_ECHO: 'robot_echo',
  CONTROL: 'studio_control',
  SIGNAL: 'studio_signal',
  COZY_FILTER: 'cozy_filter',
  VOLUME_KNOB: 'volume_knob',
} as const;

export const SONG_ROOT_BLOCK_TYPE = BLOCK_TYPES.SONG_ROOT;

export const CORE_BLOCK_TYPES = Object.values(BLOCK_TYPES);

let registered = false;

export const INSTRUMENT_FIELD = {
  type: 'studio_instrument',
  name: 'INSTRUMENT',
  options: [
    ['Toy Piano', 'toy_piano'],
    ['Marimba', 'marimba'],
    ['Chiptune', 'chiptune'],
    ['Kalimba', 'kalimba'],
    ['Sine', 'sine'],
    ['Triangle', 'triangle'],
    ['Square', 'square'],
    ['Sawtooth', 'sawtooth'],
    ['Super Saw', 'supersaw'],
  ],
};

const body = { type: 'input_statement', name: 'BODY' };
const statement = { previousStatement: null, nextStatement: null, style: 'magic_blocks' };
const numberField = (name: string, value: number, min: number, max: number, precision = 1) =>
  ({ type: 'field_number', name, value, min, max, precision });
const menu = (name: string, values: string[]) =>
  ({ type: 'field_dropdown', name, options: values.map(value => [value, value]) });

const pitchClasses = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
// Keep the workspace independent of the audio runtime. The composition test checks every key.
const triads = ['', 'M', 'm', 'o', 'aug'];
const leftHand = '7 69 m7 ^7 m7b5 7b9 7b13 o7 7#11 7#9 mM7 m6'.split(' ');
const ireal = ['', ...('M m M7 m7 2 5 6 7 9 11 13 69 add9 + o h sus ^ - ^7 -7 7sus h7 o7 ^9 ^13 ^7#11 ^9#11 ' +
  '^7#5 -6 -69 -^7 -^9 -9 -add9 -11 -7b5 h9 -b6 -#5 7b9 7#9 7#11 7b5 7#5 9#11 9b5 9#5 7b13 7#9#5 ' +
  '7#9b5 7#9#11 7b9#11 7b9b5 7b9#5 7b9#9 7b9b13 7alt 13#11 13b9 13#9 7b9sus 7susadd3 9sus 13sus ' +
  '7b13sus aug M9 M13 M7#11 M9#11 M7#5 m6 m69 m^7 -M7 m^9 -M9 m9 madd9 m11 m7b5 mb6 m#5').split(' ')];
const slots = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const shapes = Object.entries({
  triads, lefthand: leftHand, guidetones: [...leftHand, '6', 'm9', '^9'],
  legacy: [...triads, ...leftHand], ireal, 'ireal-ext': ireal,
}).flatMap(([dict, symbols]) => symbols.map(symbol => [dict + ' · ' + (symbol || 'major'), dict + ':' + symbol]));

for (const slot of slots) shapes.push(['Custom ' + slot, 'custom:' + slot]);
const choices = Object.entries(settings).flatMap(([op, values]) =>
  values.map(value => [op + ' · ' + value, op + ':' + value]));

const motif = menu('SLOT', ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'Intro', 'Verse', 'Chorus', 'Bridge', 'Outro']);

const STUDIO_BLOCK_DEFINITIONS = [
  {
    ...statement, type: BLOCK_TYPES.CHIP, style: 'beats_blocks',
    message0: 'Chip sound %1 Hz %2 slide %3',
    args0: [menu('WAVE', ['sine', 'triangle', 'sawtooth', 'square', 'tan', 'noise']),
      numberField('FREQ', 440, 20, 8000), numberField('SLIDE', 0, -2, 2, 0.01)],
    message1: 'Attack %1 hold %2 release %3',
    args1: [numberField('ATTACK', 0.01, 0, 0.5, 0.01), numberField('HOLD', 0.2, 0.01, 1, 0.01),
      numberField('RELEASE', 0.1, 0, 1, 0.01)],
    message2: 'Jump %1 Hz after %2 seconds',
    args2: [numberField('JUMP', 0, -1000, 1000), numberField('WHEN', 0, 0, 1, 0.01)],
  },
  {
    ...statement, type: BLOCK_TYPES.SYNTH, style: 'beats_blocks',
    message0: 'Synth %1 attack %2 decay %3',
    args0: [menu('VOICE', ['sine', 'triangle', 'sawtooth', 'square', 'supersaw', 'pulse', 'white', 'pink', 'brown', 'crackle',
      'z_sine', 'z_triangle', 'z_square', 'z_sawtooth', 'z_tan', 'z_noise']),
      numberField('ATTACK', 0.01, 0, 5, 0.001), numberField('DECAY', 0.2, 0, 5, 0.001)],
    message1: 'Sustain %1 release %2 %3',
    args1: [numberField('SUSTAIN', 0.6, 0, 1, 0.01), numberField('RELEASE', 0.3, 0, 8, 0.001), body],
  },
  {
    ...statement, type: BLOCK_TYPES.RHYTHM, style: 'beats_blocks',
    message0: 'Rhythm %1 %2 binary %3 bits %4 %5',
    args0: [menu('OP', ['struct', 'mask', 'binary']), { type: 'studio_rows', name: 'ROWS', rhythm: true },
      numberField('NUMBER', 170, 0, 65535), numberField('BITS', 8, 1, 16), body],
    tooltip: 'Struct sets new onsets. Mask keeps existing onsets in selected steps. Binary uses the number and bit count instead of the grid.',
  },

  {
    type: BLOCK_TYPES.FUNCTION, message0: 'Define effect %1 %2', args0: [motif, body],
    style: 'magic_blocks', tooltip: 'Wrap an Input music block in effects, then use Apply effect.',
  },
  {
    ...statement, type: BLOCK_TYPES.INPUT, message0: 'Input music',
    tooltip: 'The music inside Apply effect goes here.',
  },
  {
    ...statement, type: BLOCK_TYPES.APPLY, message0: 'Apply effect %1 every %2 cycles %3',
    args0: [motif, numberField('CYCLES', 1, 1, 32), body],
  },

  {
    type: BLOCK_TYPES.DEFINE, message0: 'Define %1 %2', args0: [motif, body],
    style: 'song_blocks', tooltip: 'Keep this beside your song. Connect Use to play it.',
  },
  {
    ...statement, type: BLOCK_TYPES.USE, style: 'song_blocks', message0: 'Use %1 volume %2',
    args0: [motif, numberField('LEVEL', 1, 0, 1, 0.01)],
  },
  {
    ...statement, type: BLOCK_TYPES.TRACK, style: 'song_blocks', message0: 'Track %1 %2',
    args0: [menu('MODE', ['play', 'mute', 'solo']), body],
  },
  {
    ...statement, type: BLOCK_TYPES.SECTION, style: 'song_blocks', message0: 'Section %1 cycles %2',
    args0: [numberField('COUNT', 2, 1, 32), body],
    tooltip: 'Inside Play One After Another, reserve this many cycles for the section.',
  },

  {
    type: BLOCK_TYPES.GENERATOR, message0: '%1 steps %2 value %3',
    args0: [menu('OP', [...generators]), numberField('STEPS', 8, 1, 32), numberField('NUMBER', 50, 0, 65535)],
    output: 'Signal', style: 'magic_blocks',
    tooltip: 'Run and random integers use steps. BinaryN uses both fields. BrandBy treats value as a percentage.',
  },
  {
    type: BLOCK_TYPES.VALUES, message0: '%1 values %2 %3 first weight %4 %%',
    args0: [menu('MODE', ['sequence', 'alternate', 'choose', 'weighted']),
      numberField('FIRST', 0, -20000, 20000, 0.001), numberField('SECOND', 1, -20000, 20000, 0.001), numberField('WEIGHT', 50, 0, 100)],
    output: 'Signal', style: 'magic_blocks',
  },
  {
    type: BLOCK_TYPES.MATH, message0: '%1 %2 %3',
    args0: [{ type: 'input_value', name: 'VALUE', check: 'Signal' },
      menu('OP', [...mathOps]), numberField('ARG', 1, -100, 100, 0.001)],
    output: 'Signal', style: 'magic_blocks',
  },

  {
    ...statement, type: BLOCK_TYPES.EFFECT, style: 'effects_blocks', extensions: ['studio_wave_editor'],
    message0: '%1 %2 or %3 %4',
    args0: [menu('OP', Object.keys(effectLimits)), numberField('AMOUNT', 0.5, -20000, 20000, 0.001),
      { type: 'input_value', name: 'VALUE', check: 'Signal' }, body],
    tooltip: 'Use a number or connect a wave. The value stays in the control’s supported range.',
  },
  {
    ...statement, type: BLOCK_TYPES.TRANSFORM,
    message0: '%1 parts %2 index %3 rotate %4 apply %5 %6',
    args0: [menu('OP', [...transforms]), numberField('A', 4, 1, 32), numberField('B', 0, 0, 255), numberField('ROTATE', 0, -32, 32),
      menu('ACTION', ['rev', 'echo', 'underwater', 'sparkly']), body],
    tooltip: 'Use n for recording 0–255. Slice, splice, zoom and compress use a zero-based index within Parts. Chance uses (index + 1) / parts. Euclidean rhythm uses index + 1 hits.',
  },

  {
    ...statement, type: BLOCK_TYPES.PICK, message0: '%1 by %2 %3 %4 %5 %6 %7',
    args0: [menu('OP', [...pickers]), menu('MODE', ['fastcat', 'cat']),
      ...[0, 1, 0, 1].map((v, i) => numberField('I' + i, v, 0, 255)), body],
    tooltip: 'Number the patterns inside from zero. Use fastcat for four picks per cycle or cat for one per cycle.',
  },
  {
    ...statement, type: BLOCK_TYPES.COMBINE, message0: 'Combine %1 %2',
    args0: [menu('COMBINE', [...combiners]), body],
    tooltip: 'Align, sequence, or choose from the patterns inside this block.',
  },
  { ...statement, type: BLOCK_TYPES.SEQUENCE, message0: 'Fit into one cycle %1', args0: [body] },
  { ...statement, type: BLOCK_TYPES.WEIGHT, message0: 'Hold for %1 parts %2', args0: [numberField('WEIGHT', 2, 1, 32), body] },
  { ...statement, type: BLOCK_TYPES.REST, message0: 'Rest' },
  {
    ...statement, type: BLOCK_TYPES.EUCLID, message0: 'Spread %1 hits over %2 steps %3',
    args0: [numberField('HITS', 3, 1, 32), numberField('SLOTS', 8, 1, 32), body],
  },
  {
    ...statement, type: BLOCK_TYPES.CHOICE, style: 'effects_blocks',
    message0: 'Tone %1 %2', args0: [{ type: 'field_dropdown', name: 'SETTING', options: choices }, body],
  },
  {
    type: BLOCK_TYPES.SHAPE, style: 'magic_blocks',
    message0: 'Define chord %1 with %2 notes', args0: [menu('SLOT', slots), numberField('COUNT', 4, 1, 6)],
    message1: 'Semitones %1 %2 %3 %4 %5 %6',
    args1: ['FIRST', 'THIRD', 'FIFTH', 'SEVENTH', 'NINTH', 'LAST'].map((key, i) =>
      numberField(key, [0, 4, 7, 10, 14, 17][i]!, 0, 36)),
    tooltip: 'Place beside your song. Repeat a letter to add another voicing. Use Custom in Chord.',
  },
  {
    ...statement, type: BLOCK_TYPES.LEAD, message0: 'Voice lead from %1 to %2 %3',
    args0: [menu('LOW', ['D3', 'C2', 'C3', 'F3']), menu('HIGH', ['A4', 'C5', 'G5', 'C6']), body],
    tooltip: 'Add Chord blocks. Picks the nearest top note in range each cycle instead of a fixed anchor.',
  },
  {
    ...statement, type: BLOCK_TYPES.VOICING,
    message0: 'Chord %1 %2 %3',
    args0: [menu('ROOT', pitchClasses), { type: 'field_dropdown', name: 'SHAPE', options: shapes }, INSTRUMENT_FIELD],
    message1: '%1 anchor %2 %3 offset %4',
    args1: [menu('MODE', ['below', 'above', 'duck', 'root', 'oldabove', 'oldroot', 'bass']),
      menu('ANCHOR', ['A', ...pitchClasses.filter(n => n !== 'A')]), numberField('OCT', 4, 2, 6),
      numberField('OFFSET', 0, -4, 4)],
  },
  {
    ...statement, type: BLOCK_TYPES.HARMONY,
    message0: '%1 %2 octave %3 %4',
    args0: [INSTRUMENT_FIELD, menu('ROOT', pitchClasses),
      numberField('OCT', 4, 1, 7), menu('SCALE', [...new Set(['major', 'minor', 'blues', ...scaleNames()])])],
    message1: 'Degree %1 voices %2 inversion %3 %4 shift %5',
    args1: [numberField('DEGREE', 1, 1, 14), numberField('VOICES', 3, 1, 5),
      numberField('INVERT', 0, 0, 4), menu('PLAY', ['chord', 'arp', 'strum']), numberField('SHIFT', 0, -14, 14)],
  },

  {
    type: BLOCK_TYPES.DRUM_MACHINE,
    message0: 'Drum machine %1 Swing %2 %%',
    args0: [
      { type: 'studio_rows', name: 'ROWS' },
      { type: 'field_number', name: 'SWING', value: 0, min: 0, max: 75 },
    ],
    previousStatement: null, nextStatement: null, style: 'beats_blocks',
  },
  {
    type: BLOCK_TYPES.PIANO_ROLL,
    message0: 'Piano roll %1 %2',
    args0: [
      INSTRUMENT_FIELD,
      { type: 'studio_rows', name: 'ROWS', melodic: true },
    ],
    previousStatement: null, nextStatement: null, style: 'beats_blocks',
  },
  {
    type: BLOCK_TYPES.CONTROL,
    extensions: ['studio_wave_editor'],
    message0: 'Low pass %1 Hz or %2 %3',
    args0: [
      { type: 'field_number', name: 'HZ', value: 800, min: 20, max: 20000 },
      { type: 'input_value', name: 'VALUE', check: 'Signal' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'effects_blocks',
    tooltip: 'Plug in a wave to move the filter instead of using a fixed frequency.',
  },
  {
    type: BLOCK_TYPES.SIGNAL,
    message0: '%1 from %2 to %3 over %4 cycles %5',
    args0: [
      { type: 'field_dropdown', name: 'WAVE', options: [['Sine', 'sine'], ['Triangle', 'tri'], ['Saw', 'saw'], ['Square', 'square'], ['Random', 'rand'], ['Smooth random', 'perlin'],
        ['Cosine', 'cosine'], ['Inverse triangle', 'itri'], ['Inverse saw', 'isaw'], ['Inverse square', 'isquare'],
        ...bipolarWaves.map(name => [name, name])] },
      { type: 'field_number', name: 'MIN', value: 300, min: -20000, max: 20000 },
      { type: 'field_number', name: 'MAX', value: 3000, min: -20000, max: 20000 },
      { type: 'field_number', name: 'PERIOD', value: 4, min: 0.25, max: 64 },
      menu('CURVE', ['linear', 'exponential']),
    ],
    output: 'Signal',
    style: 'magic_blocks',
  },
  {
    type: BLOCK_TYPES.SONG_ROOT,
    message0: 'When Play Pressed %1 %2',
    args0: [
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'TRACKS' },
    ],
    style: 'song_blocks',
    tooltip: 'Everything attached inside plays when you press Play.',
  },
  {
    type: BLOCK_TYPES.PLAY_TOGETHER,
    message0: 'Play Together %1 %2',
    args0: [
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'TRACKS' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'song_blocks',
    tooltip: 'Layers all inner blocks so they play at the same time.',
  },
  {
    type: BLOCK_TYPES.PLAY_IN_ORDER,
    message0: 'Play One After Another %1 %2',
    args0: [
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'PARTS' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'song_blocks',
    tooltip: 'Plays inner blocks one loop after another in order.',
  },
  {
    type: BLOCK_TYPES.DRUM_GRID,
    message0: 'Drum Beat %1',
    args0: [
      {
        type: DRUM_GRID_FIELD_TYPE,
        name: 'GRID',
      },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'beats_blocks',
    tooltip: 'Tap to open the 3x8 Kick, Snare, and Hi-Hat beat grid.',
  },
  {
    type: BLOCK_TYPES.MELODY_PIANO,
    message0: 'Melody %1 %2',
    args0: [
      INSTRUMENT_FIELD,
      {
        type: MINI_PIANO_FIELD_TYPE,
        name: 'NOTES',
      },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'beats_blocks',
    tooltip: 'Pick an instrument and tap rainbow keys to make an 8-step melody.',
  },
  {
    type: BLOCK_TYPES.SOUND_FX,
    message0: 'Fun Sound %1 %2',
    args0: [
      {
        type: 'field_dropdown',
        name: 'SOUND',
        options: [
          ['Dog', 'dog'],
          ['Cat', 'cat'],
          ['Laser', 'laser'],
          ['Pop', 'pop'],
          ['Bell', 'bell'],
        ],
      },
      {
        type: 'field_dropdown',
        name: 'RATE',
        options: [
          ['1x', '1'],
          ['1/2', '2'],
          ['1/4', '4'],
          ['1/8', '8'],
          ['1/16', '16'],
        ],
      },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'beats_blocks',
    tooltip: 'Plays a fun sound effect at 1x, 1/2, 1/4, 1/8, or 1/16 speed.',
  },
  {
    type: BLOCK_TYPES.SPEED_MODIFIER,
    message0: 'Speed %1 %2 %3',
    args0: [
      {
        type: 'field_dropdown',
        name: 'SPEED',
        options: [
          ['2x Faster', '2'],
          ['2x Slower', '0.5'],
        ],
      },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'magic_blocks',
    tooltip: 'Makes inner blocks play twice as fast or twice as slow.',
  },
  {
    type: BLOCK_TYPES.REVERSE_MODIFIER,
    message0: 'Play Backwards %1 %2',
    args0: [
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'magic_blocks',
    tooltip: 'Flips inner beats and melodies backwards.',
  },
  {
    type: BLOCK_TYPES.EVERY_MODIFIER,
    message0: 'Every %1 do %2 %3 %4',
    args0: [
      {
        type: 'field_dropdown',
        name: 'CYCLES',
        options: [
          ['2 Loops', '2'],
          ['4 Loops', '4'],
        ],
      },
      {
        type: 'field_dropdown',
        name: 'EFFECT',
        options: [
          ['2x Faster', 'fast2'],
          ['2x Slower', 'slow2'],
          ['Play Backwards', 'rev'],
          ['Space Echo', 'echo'],
          ['Underwater', 'underwater'],
          ['Sparkly', 'sparkly'],
        ],
      },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'magic_blocks',
    tooltip: 'Applies a surprise musical twist every 2 or 4 loops.',
  },
  {
    type: BLOCK_TYPES.ROBOT_ECHO,
    message0: 'Space Echo %1 %2 %3',
    args0: [
      {
        type: 'field_dropdown',
        name: 'SIZE',
        options: [
          ['Small', 'small'],
          ['Big', 'big'],
        ],
      },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'effects_blocks',
    tooltip: 'Adds bouncy space echo and reverb to inner blocks.',
  },
  {
    type: BLOCK_TYPES.COZY_FILTER,
    message0: 'Sound Filter %1 %2 %3',
    args0: [
      {
        type: 'field_dropdown',
        name: 'MODE',
        options: [
          ['Underwater', 'underwater'],
          ['Normal', 'normal'],
          ['Sparkly', 'sparkly'],
        ],
      },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'effects_blocks',
    tooltip: 'Makes inner sounds muffled like underwater or crisp and sparkly.',
  },
  {
    type: BLOCK_TYPES.VOLUME_KNOB,
    message0: 'Volume %1 %2 %3',
    args0: [
      {
        type: 'field_dropdown',
        name: 'LEVEL',
        options: [
          ['Whisper', 'whisper'],
          ['Normal', 'normal'],
          ['Loud', 'loud'],
        ],
      },
      { type: 'input_dummy' },
      { type: 'input_statement', name: 'BODY' },
    ],
    previousStatement: null,
    nextStatement: null,
    style: 'effects_blocks',
    tooltip: 'Changes how quiet or loud the inner blocks play.',
  },
];

export const STUDIO_TOOLBOX: Blockly.utils.toolbox.ToolboxDefinition = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'Song',
      categorystyle: 'song_category',
      contents: [
        { kind: 'block', type: BLOCK_TYPES.SONG_ROOT },
        { kind: 'block', type: BLOCK_TYPES.PLAY_TOGETHER },
        { kind: 'block', type: BLOCK_TYPES.PLAY_IN_ORDER },
        { kind: 'block', type: BLOCK_TYPES.DEFINE },
        { kind: 'block', type: BLOCK_TYPES.USE },
        { kind: 'block', type: BLOCK_TYPES.TRACK },
        { kind: 'block', type: BLOCK_TYPES.SECTION },
      ],
    },
    {
      kind: 'category',
      name: 'Beats & Sounds',
      categorystyle: 'beats_category',
      contents: [
        { kind: 'block', type: BLOCK_TYPES.DRUM_GRID },
        { kind: 'block', type: BLOCK_TYPES.MELODY_PIANO },
        { kind: 'block', type: BLOCK_TYPES.SOUND_FX },
        { kind: 'block', type: BLOCK_TYPES.DRUM_MACHINE },
        { kind: 'block', type: BLOCK_TYPES.PIANO_ROLL },
        { kind: 'block', type: BLOCK_TYPES.SYNTH },
        { kind: 'block', type: BLOCK_TYPES.CHIP },
        { kind: 'block', type: BLOCK_TYPES.RHYTHM },
      ],
    },
    {
      kind: 'category',
      name: 'Music Magic',
      categorystyle: 'magic_category',
      contents: [
        { kind: 'block', type: BLOCK_TYPES.SPEED_MODIFIER },
        { kind: 'block', type: BLOCK_TYPES.REVERSE_MODIFIER },
        { kind: 'block', type: BLOCK_TYPES.EVERY_MODIFIER },
        { kind: 'block', type: BLOCK_TYPES.SEQUENCE },
        { kind: 'block', type: BLOCK_TYPES.PICK },
        { kind: 'block', type: BLOCK_TYPES.COMBINE },
        { kind: 'block', type: BLOCK_TYPES.WEIGHT },
        { kind: 'block', type: BLOCK_TYPES.REST },
        { kind: 'block', type: BLOCK_TYPES.EUCLID },
        { kind: 'block', type: BLOCK_TYPES.HARMONY },
        { kind: 'block', type: BLOCK_TYPES.VOICING },
        { kind: 'block', type: BLOCK_TYPES.SHAPE },
        { kind: 'block', type: BLOCK_TYPES.LEAD },
        { kind: 'block', type: BLOCK_TYPES.MATH },
        { kind: 'block', type: BLOCK_TYPES.GENERATOR },
        { kind: 'block', type: BLOCK_TYPES.VALUES },
        { kind: 'block', type: BLOCK_TYPES.FUNCTION },
        { kind: 'block', type: BLOCK_TYPES.INPUT },
        { kind: 'block', type: BLOCK_TYPES.APPLY },
      ],
    },
    {
      kind: 'category',
      name: 'Effects',
      categorystyle: 'effects_category',
      contents: [
        { kind: 'block', type: BLOCK_TYPES.ROBOT_ECHO },
        { kind: 'block', type: BLOCK_TYPES.COZY_FILTER },
        { kind: 'block', type: BLOCK_TYPES.CONTROL },
        { kind: 'block', type: BLOCK_TYPES.SIGNAL },
        { kind: 'block', type: BLOCK_TYPES.VOLUME_KNOB },
        { kind: 'block', type: BLOCK_TYPES.EFFECT },
        { kind: 'block', type: BLOCK_TYPES.CHOICE },
        { kind: 'block', type: BLOCK_TYPES.TRANSFORM },
      ],
    },
  ],
};

export const INITIAL_WORKSPACE_STATE = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: BLOCK_TYPES.SONG_ROOT,
        id: 'starter_root',
        x: 48,
        y: 48,
        inputs: {
          TRACKS: {
            block: {
              type: BLOCK_TYPES.DRUM_GRID,
              id: 'starter_drums',
              fields: {
                GRID: createDefaultDrumGrid(),
              },
              next: {
                block: {
                  type: BLOCK_TYPES.MELODY_PIANO,
                  id: 'starter_melody',
                  fields: {
                    INSTRUMENT: 'toy_piano',
                    NOTES: createDefaultMelody(),
                  },
                },
              },
            },
          },
        },
      },
    ],
  },
};

export function registerStudioBlocks(): void {
  if (registered) {
    return;
  }
  registerRows();
  registerInstrumentField();
  registerParameterEditor();
  registerFieldDrumGrid();
  registerFieldMiniPiano();
  Blockly.defineBlocksWithJsonArray(STUDIO_BLOCK_DEFINITIONS);
  registered = true;
}

/**
 * Alias retained from Phase 0.
 */
export function registerPhase0Blocks(): void {
  registerStudioBlocks();
}
