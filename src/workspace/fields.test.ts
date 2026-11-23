import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PlayheadBus, setActivePlayheadBus } from '../audio/playhead-bus.ts';
import {
  BLOCK_TYPES,
  CORE_BLOCK_TYPES,
  INITIAL_WORKSPACE_STATE,
  registerStudioBlocks,
} from './blocks.ts';
import {
  DRUM_ROWS,
  DRUM_STEPS,
  FieldDrumGrid,
  clampDropDownInWorkspace,
  createDefaultDrumGrid,
  getDrumPlayheadTranslateX,
  getDrumStepMetrics,
  normalizeDrumGrid,
  resampleDrumGrid,
} from './field-drum-grid.ts';
import {
  FieldMiniPiano,
  HOLD_TOKEN,
  MELODY_STEPS,
  REST_TOKEN,
  createDefaultMelody,
  formatNoteLabel,
  getPianoPlayheadTranslateX,
  getPianoStepMetrics,
  normalizeMelodyNotes,
  resampleMelodyNotes,
} from './field-mini-piano.ts';

beforeAll(() => {
  registerStudioBlocks();
});

describe('Custom Blockly Fields & 12 Core Blocks', () => {
  it('validates, clones, and serializes FieldDrumGrid cleanly', () => {
    const field = new FieldDrumGrid();
    expect(field.SERIALIZABLE).toBe(true);
    expect(field.getValue()).toEqual(createDefaultDrumGrid());

    const normalized = normalizeDrumGrid([
      [1, 0, 'yes', 0],
      [0, 1],
    ]);
    expect(normalized).toHaveLength(DRUM_ROWS);
    expect(normalized[0]).toEqual([1, 0, 1, 0, 0, 0, 0, 0]);
    expect(normalized[1]).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
    expect(normalized[2]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);

    const inputGrid = [
      [1, 1, 0, 0, 0, 0, 0, 0],
      [0, 0, 1, 1, 0, 0, 0, 0],
      [1, 0, 1, 0, 1, 0, 1, 0],
    ];
    field.setValue(inputGrid, false);
    inputGrid[0]![0] = 0; // Mutate original input; field value must remain isolated
    expect(field.getValue()![0]![0]).toBe(1);

    const saved = field.saveState();
    expect(saved).toHaveLength(DRUM_ROWS);
    expect(saved[0]).toHaveLength(DRUM_STEPS);
    saved[0]![0] = 0;
    expect(field.getValue()![0]![0]).toBe(1);

    const restored = new FieldDrumGrid();
    restored.loadState([
      [0, 0, 0, 0, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 0, 0],
      [0, 1, 0, 1, 0, 1, 0, 1],
    ]);
    expect(restored.getValue()).toEqual([
      [0, 0, 0, 0, 1, 1, 1, 1],
      [1, 0, 0, 0, 0, 0, 0, 0],
      [0, 1, 0, 1, 0, 1, 0, 1],
    ]);
  });

  it('validates, normalizes, and serializes FieldMiniPiano cleanly', () => {
    const field = new FieldMiniPiano();
    expect(field.SERIALIZABLE).toBe(true);
    expect(field.getValue()).toEqual(createDefaultMelody());

    expect(
      normalizeMelodyNotes(['C4', 'f#4', 'INVALID', 'c5', 'a#4', '~']),
    ).toEqual(['c4', 'f#4', '~', 'c5', 'a#4', '~', '~', '~']);

    const notes = ['d4', 'e4', 'g4', 'a4', 'c5', '~', 'g4', 'e4'];
    field.setValue(notes, false);
    notes[0] = '~';
    expect(field.getValue()![0]).toBe('d4');

    const saved = field.saveState();
    expect(saved).toHaveLength(MELODY_STEPS);
    saved[1] = '~';
    expect(field.getValue()![1]).toBe('e4');

    const restored = new FieldMiniPiano();
    restored.loadState(['e4', 'g4', 'a4', 'c5', '~', 'a4', 'g4', 'e4']);
    expect(restored.getValue()).toEqual([
      'e4',
      'g4',
      'a4',
      'c5',
      '~',
      'a4',
      'g4',
      'e4',
    ]);
  });

  it('round-trips starter workspace and all 12 core blocks via Blockly JSON serialization', () => {
    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(INITIAL_WORKSPACE_STATE, ws);

    const topBlocks = ws.getTopBlocks(true);
    expect(topBlocks).toHaveLength(1);
    expect(topBlocks[0]?.type).toBe(BLOCK_TYPES.SONG_ROOT);

    const firstDrum = topBlocks[0]?.getInputTargetBlock('TRACKS');
    expect(firstDrum?.type).toBe(BLOCK_TYPES.DRUM_GRID);
    const customGrid = [
      [1, 0, 0, 1, 0, 0, 1, 0],
      [0, 0, 1, 0, 0, 0, 1, 0],
      [1, 1, 1, 1, 1, 1, 1, 1],
    ];
    firstDrum?.setFieldValue(customGrid, 'GRID');

    const melodyBlock = firstDrum?.getNextBlock();
    expect(melodyBlock?.type).toBe(BLOCK_TYPES.MELODY_PIANO);
    melodyBlock?.setFieldValue('marimba', 'INSTRUMENT');
    melodyBlock?.setFieldValue(
      ['c4', 'd4', 'e4', 'g4', 'a4', 'c5', 'a4', 'g4'],
      'NOTES',
    );

    // Instantiate every single one of the 12 core blocks in the workspace
    for (const blockType of CORE_BLOCK_TYPES) {
      const b = ws.newBlock(blockType);
      expect(b.type).toBe(blockType);
    }

    const serialized = Blockly.serialization.workspaces.save(ws);
    ws.clear();
    Blockly.serialization.workspaces.load(serialized, ws);

    const reloadedRoot = ws.getBlockById('starter_root');
    const reloadedDrums = reloadedRoot?.getInputTargetBlock('TRACKS');
    const reloadedMelody = reloadedDrums?.getNextBlock();

    expect(reloadedDrums?.getFieldValue('GRID')).toEqual(customGrid);
    expect(reloadedMelody?.getFieldValue('INSTRUMENT')).toBe('marimba');
    expect(reloadedMelody?.getFieldValue('NOTES')).toEqual([
      'c4',
      'd4',
      'e4',
      'g4',
      'a4',
      'c5',
      'a4',
      'g4',
    ]);
    expect(ws.getAllBlocks(false).map((b) => b.type)).toEqual(
      expect.arrayContaining([...CORE_BLOCK_TYPES]),
    );
  });

  it('updates SVG playhead transform/opacity with dirty-checking and excludes flyout/marker blocks', () => {
    interface MockSvgElement {
      tagName: string;
      attributes: Record<string, string>;
      children: MockSvgElement[];
      classes: Set<string>;
      classList: {
        contains(name: string): boolean;
        add(...names: string[]): void;
      };
      setAttribute: ReturnType<typeof vi.fn>;
      getAttribute(name: string): string | null;
      appendChild(child: MockSvgElement): MockSvgElement;
    }

    const createMockSvgEl = (tagName: string): MockSvgElement => {
      const classes = new Set<string>();
      const attributes: Record<string, string> = {};
      const children: MockSvgElement[] = [];
      return {
        tagName,
        attributes,
        children,
        classes,
        classList: {
          contains: (name) => classes.has(name),
          add: (...names) => {
            for (const n of names) classes.add(n);
          },
        },
        setAttribute: vi.fn((name: string, val: string) => {
          attributes[name] = String(val);
        }),
        getAttribute: (name: string) => attributes[name] ?? null,
        appendChild: (child) => {
          children.push(child);
          return child;
        },
      };
    };

    const previousDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElementNS: (_ns: string, tag: string) => createMockSvgEl(tag),
    };

    const bus = new PlayheadBus({ documentRef: null });
    setActivePlayheadBus(bus);

    try {
      const ws = new Blockly.Workspace();
      const drumBlock = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
      const melodyBlock = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
      const flyoutBlock = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
      flyoutBlock.isInFlyout = true;
      const markerBlock = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
      markerBlock.setInsertionMarker(true);

      const drumField = drumBlock.getField('GRID') as FieldDrumGrid;
      const melodyField = melodyBlock.getField('NOTES') as FieldMiniPiano;
      const flyoutField = flyoutBlock.getField('GRID') as FieldDrumGrid;
      const markerField = markerBlock.getField('NOTES') as FieldMiniPiano;

      // Headless safety before initView()
      drumField.setActiveStep(2);
      expect(drumField.getActiveStep()).toBe(2);
      drumField.setActiveStep(null);

      // Attach mock SVGGElement roots and run initView()
      const drumGroup = createMockSvgEl('g');
      const melodyGroup = createMockSvgEl('g');
      const flyoutGroup = createMockSvgEl('g');
      const markerGroup = createMockSvgEl('g');

      (drumField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        drumGroup;
      (drumField as unknown as { initView(): void }).initView();

      (melodyField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        melodyGroup;
      (melodyField as unknown as { initView(): void }).initView();

      (flyoutField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        flyoutGroup;
      (flyoutField as unknown as { initView(): void }).initView();

      (markerField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        markerGroup;
      (markerField as unknown as { initView(): void }).initView();

      const drumPlayhead = drumGroup.children[drumGroup.children.length - 1]!;
      const melodyPlayhead = melodyGroup.children[melodyGroup.children.length - 1]!;
      const flyoutPlayhead = flyoutGroup.children[flyoutGroup.children.length - 1]!;
      const markerPlayhead = markerGroup.children[markerGroup.children.length - 1]!;

      // Live workspace blocks are driven by PlayheadBus ticks
      bus.enqueueTick({ blockId: drumBlock.id, step: 0, targetTime: 1.0, endTime: 1.5 });
      bus.enqueueTick({ blockId: melodyBlock.id, step: 4, targetTime: 1.0, endTime: 1.5 });
      bus.enqueueTick({ blockId: flyoutBlock.id, step: 3, targetTime: 1.0, endTime: 1.5 });
      bus.enqueueTick({ blockId: markerBlock.id, step: 5, targetTime: 1.0, endTime: 1.5 });
      bus.drain(1.0);

      expect(drumPlayhead.attributes.transform).toBe(
        `translate(${getDrumPlayheadTranslateX(0)}, 0)`,
      );
      expect(drumPlayhead.attributes.opacity).toBe('1');
      expect(melodyPlayhead.attributes.transform).toBe(
        `translate(${getPianoPlayheadTranslateX(4)}, 0)`,
      );
      expect(melodyPlayhead.attributes.opacity).toBe('1');

      // Flyout & insertion marker blocks remain unregistered / inactive
      expect(flyoutField.getActiveStep()).toBeNull();
      expect(flyoutPlayhead.attributes.opacity).toBe('0');
      expect(markerField.getActiveStep()).toBeNull();
      expect(markerPlayhead.attributes.opacity).toBe('0');

      // Dirty-check: repeating the same step does not re-mutate SVG attributes
      drumPlayhead.setAttribute.mockClear();
      drumField.setActiveStep(0);
      expect(drumPlayhead.setAttribute).not.toHaveBeenCalled();

      // Step 7 translation & out-of-range clamping to null
      drumField.setActiveStep(7);
      expect(drumPlayhead.attributes.transform).toBe(
        `translate(${getDrumPlayheadTranslateX(7)}, 0)`,
      );
      expect(drumPlayhead.attributes.opacity).toBe('1');

      drumField.setActiveStep(99);
      expect(drumField.getActiveStep()).toBeNull();
      expect(drumPlayhead.attributes.opacity).toBe('0');

      melodyField.setActiveStep(-1);
      expect(melodyField.getActiveStep()).toBeNull();
      expect(melodyPlayhead.attributes.opacity).toBe('0');

      // Clear mock fieldGroup_ before headless block disposal so Blockly Tooltip DOM unbind isn't invoked
      (drumField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;
      (melodyField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;
      (flyoutField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;
      (markerField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;

      drumBlock.dispose(false);
      melodyBlock.dispose(false);

      // Disposing unregisters live block targets from PlayheadBus
      bus.enqueueTick({ blockId: drumBlock.id, step: 2, targetTime: 2.0, endTime: 2.5 });
      bus.drain(2.0);
      expect(drumField.getActiveStep()).toBeNull();
    } finally {
      bus.dispose();
      setActivePlayheadBus(null);
      if (previousDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = previousDoc;
      }
    }
  });

  it('supports 1/2, 1/4, 1/8, 1/16 step resolutions, Hold (-), and resampling round-trips', () => {
    expect(formatNoteLabel(HOLD_TOKEN)).toBe('—');
    expect(formatNoteLabel(REST_TOKEN)).toBe('~');

    // Uniform 2, 4, and 16 step drum grids normalize cleanly without padding to 8
    const quarterGrid = [
      [1, 0, 1, 0],
      [0, 1, 0, 1],
      [1, 1, 1, 1],
    ];
    expect(normalizeDrumGrid(quarterGrid)).toEqual(quarterGrid);

    const sixteenGrid = resampleDrumGrid(quarterGrid, 16);
    expect(sixteenGrid[0]).toHaveLength(16);
    expect(sixteenGrid[0]).toEqual([
      1, 0, 0, 0,
      0, 0, 0, 0,
      1, 0, 0, 0,
      0, 0, 0, 0,
    ]);
    expect(resampleDrumGrid(sixteenGrid, 4)).toEqual(quarterGrid);
    expect(resampleDrumGrid(quarterGrid, 2)).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
    ]);

    // Melody normalization & upsampling converts notes into trailing Hold ('-') tokens
    const halfMelody = ['c4', 'e4'];
    expect(normalizeMelodyNotes(halfMelody)).toEqual(['c4', 'e4']);
    const quarterMelody = resampleMelodyNotes(halfMelody, 4);
    expect(quarterMelody).toEqual(['c4', '-', 'e4', '-']);
    const eighthMelody = resampleMelodyNotes(quarterMelody, 8);
    expect(eighthMelody).toEqual(['c4', '-', '-', '-', 'e4', '-', '-', '-']);
    expect(resampleMelodyNotes(eighthMelody, 2)).toEqual(['c4', 'e4']);

    const sixteenWithRests = resampleMelodyNotes(['c4', '-', '~', 'g4'], 16);
    expect(sixteenWithRests).toHaveLength(16);
    expect(sixteenWithRests.slice(0, 12)).toEqual([
      'c4', '-', '-', '-',
      '-', '-', '-', '-',
      '~', '~', '~', '~',
    ]);
    expect(resampleMelodyNotes(sixteenWithRests, 4)).toEqual(['c4', '-', '~', 'g4']);

    // Serialize & restore 16-step drum_grid, 4-step melody with holds, and sound_fx RATE
    const ws = new Blockly.Workspace();
    const drumBlock = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    drumBlock.setFieldValue(sixteenGrid, 'GRID');

    const melodyBlock = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
    melodyBlock.setFieldValue(['d4', '-', 'a4', '~'], 'NOTES');

    const fxBlock = ws.newBlock(BLOCK_TYPES.SOUND_FX);
    fxBlock.setFieldValue('pop', 'SOUND');
    fxBlock.setFieldValue('16', 'RATE');

    const saved = Blockly.serialization.workspaces.save(ws);
    ws.clear();
    Blockly.serialization.workspaces.load(saved, ws);

    expect(ws.getBlocksByType(BLOCK_TYPES.DRUM_GRID)[0]?.getFieldValue('GRID')).toEqual(
      sixteenGrid,
    );
    expect(ws.getBlocksByType(BLOCK_TYPES.MELODY_PIANO)[0]?.getFieldValue('NOTES')).toEqual([
      'd4',
      '-',
      'a4',
      '~',
    ]);
    expect(ws.getBlocksByType(BLOCK_TYPES.SOUND_FX)[0]?.getFieldValue('RATE')).toBe('16');
  });

  it('rebuilds SVG elements cleanly on step-resolution change and tracks 16-step playhead', () => {
    interface MockSvgElement {
      tagName: string;
      attributes: Record<string, string>;
      children: MockSvgElement[];
      classList: { contains(n: string): boolean; add(...n: string[]): void };
      setAttribute: ReturnType<typeof vi.fn>;
      getAttribute(n: string): string | null;
      appendChild(child: MockSvgElement): MockSvgElement;
      replaceChildren(): void;
    }

    const createMockSvgEl = (tagName: string): MockSvgElement => {
      const classes = new Set<string>();
      const attributes: Record<string, string> = {};
      const children: MockSvgElement[] = [];
      return {
        tagName,
        attributes,
        children,
        classList: {
          contains: (name) => classes.has(name),
          add: (...names) => {
            for (const n of names) classes.add(n);
          },
        },
        setAttribute: vi.fn((name: string, val: string) => {
          attributes[name] = String(val);
        }),
        getAttribute: (name: string) => attributes[name] ?? null,
        appendChild: (child) => {
          children.push(child);
          return child;
        },
        replaceChildren: () => {
          children.length = 0;
        },
      };
    };

    const previousDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElementNS: (_ns: string, tag: string) => createMockSvgEl(tag),
    };

    const bus = new PlayheadBus({ documentRef: null });
    setActivePlayheadBus(bus);

    try {
      const ws = new Blockly.Workspace();
      const drumBlock = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
      const melodyBlock = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
      const drumField = drumBlock.getField('GRID') as FieldDrumGrid;
      const melodyField = melodyBlock.getField('NOTES') as FieldMiniPiano;

      const drumGroup = createMockSvgEl('g');
      const melodyGroup = createMockSvgEl('g');
      (drumField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        drumGroup;
      (drumField as unknown as { initView(): void }).initView();
      (melodyField as unknown as { fieldGroup_: unknown; initView(): void }).fieldGroup_ =
        melodyGroup;
      (melodyField as unknown as { initView(): void }).initView();

      const sixteenGrid = resampleDrumGrid(createDefaultDrumGrid(), 16);
      drumField.setValue(sixteenGrid, false);

      const sixteenNotes = [
        'c4', '-', 'd4', '-', 'e4', '-', 'g4', '-',
        'a4', '-', 'c5', '-', 'g4', '-', '~', '~',
      ];
      melodyField.setValue(sixteenNotes, false);

      // Content group now contains 16*3 = 48 circles (+ 3 dividers = 51) for drums, 16 pills (+ 3 dividers = 19) for melody
      const drumContentGroup = drumGroup.children[1]!;
      expect(drumContentGroup.children.filter((c) => c.tagName === 'circle')).toHaveLength(
        48,
      );
      const melodyContentGroup = melodyGroup.children[1]!;
      expect(melodyContentGroup.children.filter((c) => c.tagName === 'rect')).toHaveLength(
        16,
      );

      // Playhead moves cleanly to step 15 on both 16-step fields
      bus.enqueueTick({ blockId: drumBlock.id, step: 15, targetTime: 1.0, endTime: 1.125 });
      bus.enqueueTick({ blockId: melodyBlock.id, step: 15, targetTime: 1.0, endTime: 1.125 });
      bus.drain(1.0);

      const drumPlayhead = drumGroup.children[drumGroup.children.length - 1]!;
      const melodyPlayhead = melodyGroup.children[melodyGroup.children.length - 1]!;
      expect(drumPlayhead.attributes.width).toBe(
        String(getDrumStepMetrics(16).playheadWidth),
      );
      expect(drumPlayhead.attributes.transform).toBe(
        `translate(${getDrumPlayheadTranslateX(15, 16)}, 0)`,
      );
      expect(melodyPlayhead.attributes.width).toBe(
        String(getPianoStepMetrics(16).playheadWidth),
      );
      expect(melodyPlayhead.attributes.transform).toBe(
        `translate(${getPianoPlayheadTranslateX(15, 16)}, 0)`,
      );

      // Switching down to 2 steps clamps invalid old step cleanly
      drumField.setValue(resampleDrumGrid(sixteenGrid, 2), false);
      expect(drumField.getActiveStep()).toBeNull();
      expect(drumContentGroup.children.filter((c) => c.tagName === 'circle')).toHaveLength(
        6,
      );

      (drumField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;
      (melodyField as unknown as { fieldGroup_: unknown }).fieldGroup_ = null;
      drumBlock.dispose(false);
      melodyBlock.dispose(false);
    } finally {
      bus.dispose();
      setActivePlayheadBus(null);
      if (previousDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = previousDoc;
      }
    }
  });

  it('clamps Blockly DropDownDiv below #blockly-container top and hides detached arrow when overflowing', () => {
    const previousDoc = (globalThis as { document?: unknown }).document;
    const arrow = { style: { display: '' } };
    let ddTopRect = 0;
    const dropDownDiv = {
      style: { top: '-134px' },
      parentElement: null as unknown,
      getBoundingClientRect: () => ({ top: ddTopRect }),
      querySelector: (selector: string) =>
        selector === '.blocklyDropDownArrow' ? arrow : null,
    };
    const boundsEl = {
      getBoundingClientRect: () => ({ top: 134 }),
    };
    dropDownDiv.parentElement = boundsEl;

    const getContentDivSpy = vi
      .spyOn(Blockly.DropDownDiv, 'getContentDiv')
      .mockReturnValue({ parentElement: dropDownDiv } as unknown as HTMLDivElement);
    (globalThis as { document?: unknown }).document = {
      getElementById: (id: string) => (id === 'blockly-container' ? boundsEl : null),
    };

    try {
      // Case 1: overflowing into toolbar area -> shift down to container.top + padding (8px) & hide arrow
      clampDropDownInWorkspace(8);
      expect(dropDownDiv.style.top).toBe('8px');
      expect(arrow.style.display).toBe('none');

      // Case 2: already inside workspace bounds -> leave style.top and arrow untouched
      ddTopRect = 180;
      dropDownDiv.style.top = '46px';
      arrow.style.display = 'block';
      clampDropDownInWorkspace(8);
      expect(dropDownDiv.style.top).toBe('46px');
      expect(arrow.style.display).toBe('block');
    } finally {
      getContentDivSpy.mockRestore();
      if (previousDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = previousDoc;
      }
    }
  });
});
