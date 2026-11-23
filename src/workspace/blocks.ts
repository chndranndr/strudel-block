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
  SONG_ROOT: 'song_root',
  PLAY_TOGETHER: 'play_together',
  PLAY_IN_ORDER: 'play_in_order',
  DRUM_GRID: 'drum_grid',
  MELODY_PIANO: 'melody_piano',
  SOUND_FX: 'sound_fx',
  SPEED_MODIFIER: 'speed_modifier',
  REVERSE_MODIFIER: 'reverse_modifier',
  EVERY_MODIFIER: 'every_modifier',
  ROBOT_ECHO: 'robot_echo',
  COZY_FILTER: 'cozy_filter',
  VOLUME_KNOB: 'volume_knob',
} as const;

export const SONG_ROOT_BLOCK_TYPE = BLOCK_TYPES.SONG_ROOT;

export const CORE_BLOCK_TYPES = Object.values(BLOCK_TYPES);

let registered = false;

const STUDIO_BLOCK_DEFINITIONS = [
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
      {
        type: 'field_dropdown',
        name: 'INSTRUMENT',
        options: [
          ['Toy Piano', 'toy_piano'],
          ['Marimba', 'marimba'],
          ['Chiptune', 'chiptune'],
          ['Kalimba', 'kalimba'],
        ],
      },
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
      ],
    },
    {
      kind: 'category',
      name: 'Effects',
      categorystyle: 'effects_category',
      contents: [
        { kind: 'block', type: BLOCK_TYPES.ROBOT_ECHO },
        { kind: 'block', type: BLOCK_TYPES.COZY_FILTER },
        { kind: 'block', type: BLOCK_TYPES.VOLUME_KNOB },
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
