import * as Blockly from 'blockly';

export const pastelZelosTheme = Blockly.Theme.defineTheme('pastelZelos', {
  name: 'pastelZelos',
  base: Blockly.Themes.Zelos,
  startHats: true,
  blockStyles: {
    song_blocks: {
      colourPrimary: '#FFB86C',
      colourSecondary: '#FFA347',
      colourTertiary: '#E5862A',
      hat: 'cap',
    },
    beats_blocks: {
      colourPrimary: '#7EC8E3',
      colourSecondary: '#5DB7D8',
      colourTertiary: '#3D9BC0',
    },
    magic_blocks: {
      colourPrimary: '#B39DDB',
      colourSecondary: '#9B7FD1',
      colourTertiary: '#7E5FC0',
    },
    effects_blocks: {
      colourPrimary: '#81C784',
      colourSecondary: '#66BB6A',
      colourTertiary: '#4CAF50',
    },
  },
  categoryStyles: {
    song_category: { colour: '#FFB86C' },
    beats_category: { colour: '#7EC8E3' },
    magic_category: { colour: '#B39DDB' },
    effects_category: { colour: '#81C784' },
  },
  componentStyles: {
    workspaceBackgroundColour: '#FBF8F3',
    toolboxBackgroundColour: '#FFFDF9',
    toolboxForegroundColour: '#2D2A32',
    flyoutBackgroundColour: '#F6F1E9',
    flyoutForegroundColour: '#2D2A32',
    flyoutOpacity: 0.96,
    scrollbarColour: '#D9D0C3',
    scrollbarOpacity: 0.7,
    insertionMarkerColour: '#7E57C2',
    insertionMarkerOpacity: 0.35,
  },
  fontStyle: {
    family: 'Nunito, Quicksand, Segoe UI, system-ui, sans-serif',
    weight: '700',
    size: 13,
  },
});
