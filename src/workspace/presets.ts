import { BLOCK_TYPES } from './blocks.ts';

export interface SongPreset {
  id: string;
  name: string;
  description: string;
  bpm: number;
  workspace: Record<string, unknown>;
}

export const SONG_PRESETS: readonly SongPreset[] = [
  {
    id: 'happy-pop',
    name: 'Happy Pop Beat',
    description: 'Bouncy four-on-the-floor beat with a cheerful toy piano melody.',
    bpm: 120,
    workspace: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: BLOCK_TYPES.SONG_ROOT,
            id: 'preset_happy_root',
            x: 48,
            y: 48,
            inputs: {
              TRACKS: {
                block: {
                  type: BLOCK_TYPES.DRUM_GRID,
                  id: 'preset_happy_drums',
                  fields: {
                    GRID: [
                      [1, 0, 0, 0, 1, 0, 0, 0],
                      [0, 0, 1, 0, 0, 0, 1, 0],
                      [1, 0, 1, 0, 1, 0, 1, 0],
                    ],
                  },
                  next: {
                    block: {
                      type: BLOCK_TYPES.MELODY_PIANO,
                      id: 'preset_happy_melody',
                      fields: {
                        INSTRUMENT: 'toy_piano',
                        NOTES: ['c4', 'e4', 'g4', 'a4', 'g4', 'e4', 'd4', '~'],
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
  {
    id: 'sleepy-lullaby',
    name: 'Sleepy Lullaby',
    description: 'Warm underwater kalimba & marimba lullaby with gentle space echo.',
    bpm: 84,
    workspace: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: BLOCK_TYPES.SONG_ROOT,
            id: 'preset_lullaby_root',
            x: 48,
            y: 48,
            inputs: {
              TRACKS: {
                block: {
                  type: BLOCK_TYPES.ROBOT_ECHO,
                  id: 'preset_lullaby_echo',
                  fields: {
                    SIZE: 'big',
                  },
                  inputs: {
                    BODY: {
                      block: {
                        type: BLOCK_TYPES.COZY_FILTER,
                        id: 'preset_lullaby_filter',
                        fields: {
                          MODE: 'underwater',
                        },
                        inputs: {
                          BODY: {
                            block: {
                              type: BLOCK_TYPES.MELODY_PIANO,
                              id: 'preset_lullaby_kalimba',
                              fields: {
                                INSTRUMENT: 'kalimba',
                                NOTES: ['e4', '-', 'g4', '-', 'c5', '-', 'a4', '-'],
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  next: {
                    block: {
                      type: BLOCK_TYPES.VOLUME_KNOB,
                      id: 'preset_lullaby_vol',
                      fields: {
                        LEVEL: 'whisper',
                      },
                      inputs: {
                        BODY: {
                          block: {
                            type: BLOCK_TYPES.MELODY_PIANO,
                            id: 'preset_lullaby_bass',
                            fields: {
                              INSTRUMENT: 'marimba',
                              NOTES: ['c4', '-', 'g4', '-'],
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
  {
    id: '8bit-adventure',
    name: '8-Bit Adventure',
    description: 'Chiptune hero tune in 1/16 arcade drums with alternating verses.',
    bpm: 136,
    workspace: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: BLOCK_TYPES.SONG_ROOT,
            id: 'preset_8bit_root',
            x: 48,
            y: 48,
            inputs: {
              TRACKS: {
                block: {
                  type: BLOCK_TYPES.EVERY_MODIFIER,
                  id: 'preset_8bit_every',
                  fields: {
                    CYCLES: '4',
                    EFFECT: 'fast2',
                  },
                  inputs: {
                    BODY: {
                      block: {
                        type: BLOCK_TYPES.DRUM_GRID,
                        id: 'preset_8bit_drums',
                        fields: {
                          GRID: [
                            [1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0],
                            [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0],
                            [1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0],
                          ],
                        },
                      },
                    },
                  },
                  next: {
                    block: {
                      type: BLOCK_TYPES.PLAY_IN_ORDER,
                      id: 'preset_8bit_order',
                      inputs: {
                        PARTS: {
                          block: {
                            type: BLOCK_TYPES.MELODY_PIANO,
                            id: 'preset_8bit_part_a',
                            fields: {
                              INSTRUMENT: 'chiptune',
                              NOTES: ['c4', 'e4', 'g4', 'c5', 'a4', 'g4', 'e4', 'g4'],
                            },
                            next: {
                              block: {
                                type: BLOCK_TYPES.MELODY_PIANO,
                                id: 'preset_8bit_part_b',
                                fields: {
                                  INSTRUMENT: 'chiptune',
                                  NOTES: ['a4', 'g4', 'e4', 'd4', 'c4', 'd4', 'e4', '~'],
                                },
                              },
                            },
                          },
                        },
                      },
                      next: {
                        block: {
                          type: BLOCK_TYPES.VOLUME_KNOB,
                          id: 'preset_8bit_fx_vol',
                          fields: {
                            LEVEL: 'whisper',
                          },
                          inputs: {
                            BODY: {
                              block: {
                                type: BLOCK_TYPES.SOUND_FX,
                                id: 'preset_8bit_laser',
                                fields: {
                                  SOUND: 'laser',
                                  RATE: '2',
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
  {
    id: 'silly-jungle',
    name: 'Silly Jungle',
    description: 'Bouncy jungle beat layered with marimba and echoing animal friends.',
    bpm: 112,
    workspace: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: BLOCK_TYPES.SONG_ROOT,
            id: 'preset_jungle_root',
            x: 48,
            y: 48,
            inputs: {
              TRACKS: {
                block: {
                  type: BLOCK_TYPES.DRUM_GRID,
                  id: 'preset_jungle_drums',
                  fields: {
                    GRID: [
                      [1, 0, 0, 1, 0, 0, 1, 0],
                      [0, 0, 1, 0, 0, 1, 0, 0],
                      [1, 1, 0, 1, 1, 0, 1, 1],
                    ],
                  },
                  next: {
                    block: {
                      type: BLOCK_TYPES.PLAY_TOGETHER,
                      id: 'preset_jungle_layer',
                      inputs: {
                        TRACKS: {
                          block: {
                            type: BLOCK_TYPES.MELODY_PIANO,
                            id: 'preset_jungle_melody',
                            fields: {
                              INSTRUMENT: 'marimba',
                              NOTES: ['c4', 'd4', 'g4', 'e4', 'a4', 'g4', 'd4', '~'],
                            },
                            next: {
                              block: {
                                type: BLOCK_TYPES.EVERY_MODIFIER,
                                id: 'preset_jungle_every',
                                fields: {
                                  CYCLES: '2',
                                  EFFECT: 'rev',
                                },
                                inputs: {
                                  BODY: {
                                    block: {
                                      type: BLOCK_TYPES.ROBOT_ECHO,
                                      id: 'preset_jungle_echo',
                                      fields: {
                                        SIZE: 'small',
                                      },
                                      inputs: {
                                        BODY: {
                                          block: {
                                            type: BLOCK_TYPES.PLAY_IN_ORDER,
                                            id: 'preset_jungle_animals',
                                            inputs: {
                                              PARTS: {
                                                block: {
                                                  type: BLOCK_TYPES.SOUND_FX,
                                                  id: 'preset_jungle_dog',
                                                  fields: {
                                                    SOUND: 'dog',
                                                    RATE: '2',
                                                  },
                                                  next: {
                                                    block: {
                                                      type: BLOCK_TYPES.SOUND_FX,
                                                      id: 'preset_jungle_cat',
                                                      fields: {
                                                        SOUND: 'cat',
                                                        RATE: '2',
                                                      },
                                                    },
                                                  },
                                                },
                                              },
                                            },
                                          },
                                        },
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
];

export function getPresetById(id: string): SongPreset | undefined {
  return SONG_PRESETS.find((preset) => preset.id === id);
}
