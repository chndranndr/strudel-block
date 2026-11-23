import * as Blockly from 'blockly';
import {
  registerPlayheadField,
  unregisterPlayheadField,
  type PlayheadTarget,
} from '../audio/playhead-bus.ts';
import { auditionSound } from '../audio/samples.ts';

export const DRUM_GRID_FIELD_TYPE = 'field_drum_grid';
export const DRUM_ROWS = 3;
export const DRUM_STEPS = 8;

export const VALID_STEP_COUNTS = [2, 4, 8, 16] as const;
export type StepCount = (typeof VALID_STEP_COUNTS)[number];

export interface StepResolutionOption {
  steps: StepCount;
  label: string;
  ariaLabel: string;
}

export const STEP_RESOLUTION_OPTIONS: readonly StepResolutionOption[] = [
  { steps: 2, label: '1/2', ariaLabel: '2 steps (half beats)' },
  { steps: 4, label: '1/4', ariaLabel: '4 steps (quarter beats)' },
  { steps: 8, label: '1/8', ariaLabel: '8 steps (eighth notes)' },
  { steps: 16, label: '1/16', ariaLabel: '16 steps (sixteenth notes)' },
];

export const DRUM_ROW_SOUNDS = ['bd', 'sd', 'hh'] as const;
export type DrumRowSound = (typeof DRUM_ROW_SOUNDS)[number];

export type DrumGridValue = number[][];

const DRUM_ROW_LABELS = ['Kick', 'Snare', 'Hi-Hat'] as const;
const DRUM_ROW_COLORS = ['#FF7B7B', '#FFB84D', '#4DC0B5'] as const;
const INACTIVE_DOT_COLOR = '#D9E6EC';

const DEFAULT_DRUM_MATRIX: readonly (readonly number[])[] = [
  [1, 0, 0, 0, 1, 0, 0, 0],
  [0, 0, 1, 0, 0, 0, 1, 0],
  [1, 0, 1, 0, 1, 0, 1, 0],
];

const SVG_WIDTH = 148;
const SVG_HEIGHT = 48;
const LEFT_BAND_START = 8;
const RIGHT_BAND_START = 78;
const BAND_SPAN = 62;

export function isValidStepCount(value: unknown): value is StepCount {
  return value === 2 || value === 4 || value === 8 || value === 16;
}

export function getDrumStepCount(grid: DrumGridValue): StepCount {
  const firstLen = grid[0]?.length;
  return isValidStepCount(firstLen) ? firstLen : DRUM_STEPS;
}

export function createDefaultDrumGrid(steps: StepCount = DRUM_STEPS): DrumGridValue {
  const base = DEFAULT_DRUM_MATRIX.map((row) => [...row]);
  return steps === DRUM_STEPS ? base : resampleDrumGrid(base, steps);
}

/**
 * Normalizes untrusted grid values to 3 rows of uniform step count (2, 4, 8, or 16).
 * Falls back to 8 steps unless targetSteps is given or all 3 input rows share a valid count.
 */
export function normalizeDrumGrid(
  input: unknown,
  targetSteps?: StepCount,
): DrumGridValue {
  const source = Array.isArray(input) ? input : [];
  let steps: StepCount = DRUM_STEPS;

  if (isValidStepCount(targetSteps)) {
    steps = targetSteps;
  } else if (source.length >= DRUM_ROWS) {
    const r0 = source[0];
    const r1 = source[1];
    const r2 = source[2];
    if (
      Array.isArray(r0) &&
      Array.isArray(r1) &&
      Array.isArray(r2) &&
      r0.length === r1.length &&
      r1.length === r2.length &&
      isValidStepCount(r0.length)
    ) {
      steps = r0.length;
    }
  }

  const normalized: DrumGridValue = [];
  for (let r = 0; r < DRUM_ROWS; r++) {
    const rawRow = Array.isArray(source[r]) ? (source[r] as unknown[]) : [];
    const row: number[] = [];
    for (let c = 0; c < steps; c++) {
      row.push(rawRow[c] ? 1 : 0);
    }
    normalized.push(row);
  }
  return normalized;
}

/**
 * Resamples a drum grid between 2, 4, 8, and 16 steps while preserving groove timing.
 */
export function resampleDrumGrid(
  grid: DrumGridValue,
  targetSteps: StepCount,
): DrumGridValue {
  const src = normalizeDrumGrid(grid);
  const srcSteps = getDrumStepCount(src);
  if (srcSteps === targetSteps) {
    return cloneDrumGrid(src);
  }

  const out: DrumGridValue = [];
  for (let r = 0; r < DRUM_ROWS; r++) {
    const srcRow = src[r] ?? [];
    const nextRow = Array.from({ length: targetSteps }, () => 0);

    if (targetSteps > srcSteps) {
      const factor = targetSteps / srcSteps;
      for (let i = 0; i < srcSteps; i++) {
        nextRow[i * factor] = srcRow[i] ? 1 : 0;
      }
    } else {
      const factor = srcSteps / targetSteps;
      for (let j = 0; j < targetSteps; j++) {
        const start = j * factor;
        const end = start + factor;
        let hasHit = false;
        for (let k = start; k < end; k++) {
          if (srcRow[k]) {
            hasHit = true;
            break;
          }
        }
        nextRow[j] = hasHit ? 1 : 0;
      }
    }

    out.push(nextRow);
  }
  return out;
}

function cloneDrumGrid(grid: DrumGridValue): DrumGridValue {
  return grid.map((row) => [...row]);
}

export interface DrumStepSvgMetrics {
  stepCount: StepCount;
  stepsPerHalf: number;
  slotWidth: number;
  dotRadius: number;
  playheadWidth: number;
  centerX(step: number): number;
  playheadX(step: number): number;
}

export function getDrumStepMetrics(stepCount: StepCount): DrumStepSvgMetrics {
  const stepsPerHalf = stepCount / 2;
  const slotWidth = BAND_SPAN / stepsPerHalf;
  const dotRadius = stepCount <= 4 ? 4.8 : stepCount === 8 ? 4.2 : 2.8;
  const playheadWidth =
    stepCount === 2 ? 54 : stepCount === 4 ? 26 : stepCount === 8 ? 13 : 7.2;

  const centerX = (step: number): number => {
    const halfStart = step < stepsPerHalf ? LEFT_BAND_START : RIGHT_BAND_START;
    const colInHalf = step < stepsPerHalf ? step : step - stepsPerHalf;
    return Math.round((halfStart + (colInHalf + 0.5) * slotWidth) * 10) / 10;
  };

  const playheadX = (step: number): number =>
    Math.round((centerX(step) - playheadWidth / 2) * 10) / 10;

  return {
    stepCount,
    stepsPerHalf,
    slotWidth,
    dotRadius,
    playheadWidth,
    centerX,
    playheadX,
  };
}

export function getDrumPlayheadTranslateX(
  step: number,
  stepCount: StepCount = DRUM_STEPS,
): number {
  return getDrumStepMetrics(stepCount).playheadX(step);
}

export interface StepRulerEntry {
  label: string;
  isDownbeat: boolean;
}

const RULER_16_SUBDIVISIONS = ['e', '&', 'a'] as const;

export function getStepRulerLabels(steps: StepCount): StepRulerEntry[] {
  if (steps === 2) {
    return [
      { label: '1', isDownbeat: true },
      { label: '3', isDownbeat: true },
    ];
  }
  if (steps === 4) {
    return ['1', '2', '3', '4'].map((label) => ({ label, isDownbeat: true }));
  }
  if (steps === 8) {
    return Array.from({ length: 8 }, (_, i) => ({
      label: i % 2 === 0 ? String(i / 2 + 1) : '&',
      isDownbeat: i % 2 === 0,
    }));
  }
  return Array.from({ length: 16 }, (_, i) => {
    const sub = i % 4;
    if (sub === 0) {
      return { label: String(i / 4 + 1), isDownbeat: true };
    }
    return { label: RULER_16_SUBDIVISIONS[sub - 1] ?? '', isDownbeat: false };
  });
}

function clearSvgGroup(group: SVGGElement): void {
  if (typeof group.replaceChildren === 'function') {
    group.replaceChildren();
    return;
  }
  while (group.firstChild) {
    group.removeChild(group.firstChild);
  }
  const maybeChildren = (group as unknown as { children?: unknown[] }).children;
  if (Array.isArray(maybeChildren)) {
    maybeChildren.length = 0;
  }
}

export interface FieldDrumGridConfig extends Blockly.FieldConfig {
  grid?: DrumGridValue;
}

let drumGridRegistered = false;

export class FieldDrumGrid
  extends Blockly.Field<DrumGridValue>
  implements PlayheadTarget
{
  private contentGroup: SVGGElement | null = null;
  private renderedStepCount: StepCount | null = null;
  private svgDots: SVGCircleElement[][] = [];
  private playheadRect: SVGRectElement | null = null;
  private openPadButtons: HTMLButtonElement[][] | null = null;
  private pointerCleanup: (() => void) | null = null;
  private lastActiveStep: number | null = null;
  private registeredBlockId: string | null = null;

  constructor(
    value?: DrumGridValue | typeof Blockly.Field.SKIP_SETUP,
    validator?: Blockly.FieldValidator<DrumGridValue> | null,
    config?: FieldDrumGridConfig,
  ) {
    super(Blockly.Field.SKIP_SETUP, validator, config);
    this.SERIALIZABLE = true;
    this.EDITABLE = true;

    if (config) {
      this.configure_(config);
    }

    const initialValue =
      value === Blockly.Field.SKIP_SETUP || value === undefined
        ? (config?.grid ?? createDefaultDrumGrid())
        : value;
    this.setValue(initialValue, false);
  }

  static override fromJson(options: FieldDrumGridConfig): FieldDrumGrid {
    return new FieldDrumGrid(options.grid ?? createDefaultDrumGrid(), undefined, options);
  }

  override saveState(): DrumGridValue {
    return cloneDrumGrid(this.getValueOrDefault());
  }

  override loadState(state: unknown): void {
    this.setValue(normalizeDrumGrid(state), false);
  }

  /**
   * Zero-reflow playhead update invoked by PlayheadBus at rAF cadence.
   */
  setActiveStep(step: number | null): void {
    const isLive = this.isLiveWorkspaceBlock();
    const steps = getDrumStepCount(this.getValueOrDefault());
    const normalized =
      isLive && step !== null && Number.isInteger(step) && step >= 0 && step < steps
        ? step
        : null;

    if (normalized === this.lastActiveStep) {
      return;
    }

    const prevStep = this.lastActiveStep;
    this.lastActiveStep = normalized;

    if (this.playheadRect) {
      if (normalized === null) {
        this.playheadRect.setAttribute('opacity', '0');
      } else {
        const metrics = getDrumStepMetrics(steps);
        const tx = metrics.playheadX(normalized);
        this.playheadRect.setAttribute('width', String(metrics.playheadWidth));
        this.playheadRect.setAttribute('transform', `translate(${tx}, 0)`);
        this.playheadRect.setAttribute('opacity', '1');
      }
    }

    if (this.openPadButtons) {
      if (prevStep !== null) {
        this.toggleEditorColumnHighlight(prevStep, false);
      }
      if (normalized !== null) {
        this.toggleEditorColumnHighlight(normalized, true);
      }
    }
  }

  getActiveStep(): number | null {
    return this.lastActiveStep;
  }

  protected override doClassValidation_(newValue?: unknown): DrumGridValue | null {
    if (!Array.isArray(newValue)) {
      return null;
    }
    return normalizeDrumGrid(newValue);
  }

  protected override doValueUpdate_(newValue: DrumGridValue): void {
    super.doValueUpdate_(cloneDrumGrid(newValue));
    this.renderSvgDots();
    this.syncOpenEditorPads();
  }

  protected override getText_(): string {
    const grid = this.getValueOrDefault();
    const steps = getDrumStepCount(grid);
    const activeCount = grid.reduce(
      (sum, row) => sum + row.reduce((rowSum, cell) => rowSum + (cell ? 1 : 0), 0),
      0,
    );
    return `drum beat (${steps} steps, ${activeCount} hits)`;
  }

  override getAriaValue(): string | null {
    return this.getText_();
  }

  protected override initView(): void {
    if (!this.fieldGroup_) {
      return;
    }
    Blockly.utils.dom.addClass(this.fieldGroup_, 'blocklyField');

    Blockly.utils.dom.createSvgElement(
      'rect',
      {
        x: 0,
        y: 0,
        width: SVG_WIDTH,
        height: SVG_HEIGHT,
        rx: 10,
        ry: 10,
        fill: 'rgba(255, 255, 255, 0.9)',
        stroke: 'rgba(61, 155, 192, 0.5)',
        'stroke-width': 1.5,
      },
      this.fieldGroup_,
    );

    this.contentGroup = Blockly.utils.dom.createSvgElement<SVGGElement>(
      'g',
      {},
      this.fieldGroup_,
    );

    const steps = getDrumStepCount(this.getValueOrDefault());
    this.rebuildSvgContent(steps);

    // Keep playheadRect last directly under fieldGroup_ for top layering and consistent child indexing.
    this.playheadRect = Blockly.utils.dom.createSvgElement<SVGRectElement>(
      'rect',
      {
        x: 0,
        y: 4,
        width: getDrumStepMetrics(steps).playheadWidth,
        height: SVG_HEIGHT - 8,
        rx: 4,
        ry: 4,
        fill: 'rgba(126, 87, 194, 0.25)',
        stroke: '#7E57C2',
        'stroke-width': 1.5,
        opacity: 0,
        'pointer-events': 'none',
      },
      this.fieldGroup_,
    );

    if (this.isLiveWorkspaceBlock()) {
      const block = this.getSourceBlock();
      if (block) {
        this.registeredBlockId = block.id;
        registerPlayheadField(block.id, this);
      }
    }

    this.size_ = new Blockly.utils.Size(SVG_WIDTH, SVG_HEIGHT);
  }

  protected override render_(): void {
    this.size_ = new Blockly.utils.Size(SVG_WIDTH, SVG_HEIGHT);
    this.renderSvgDots();
  }

  protected override showEditor_(): void {
    const sourceBlock = this.getSourceBlock();
    if (!sourceBlock) {
      return;
    }

    Blockly.DropDownDiv.clearContent();
    const borderColour =
      sourceBlock instanceof Blockly.BlockSvg
        ? sourceBlock.style.colourTertiary || sourceBlock.getColour()
        : sourceBlock.getColour() || '#3D9BC0';
    Blockly.DropDownDiv.setColour('#FFFDF9', borderColour);

    const contentDiv = Blockly.DropDownDiv.getContentDiv();
    const editor = document.createElement('div');
    editor.className = 'drum-grid-editor';

    const header = document.createElement('div');
    header.className = 'dropdown-editor-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'dropdown-editor-title-group';
    const title = document.createElement('span');
    title.className = 'dropdown-editor-title';
    title.textContent = 'Drum Beat';
    const subtitle = document.createElement('span');
    subtitle.className = 'dropdown-editor-subtitle';
    subtitle.textContent = 'Tap or swipe pads';
    titleWrap.append(title, subtitle);

    const resolutionPicker = document.createElement('div');
    resolutionPicker.className = 'resolution-picker';
    resolutionPicker.setAttribute('role', 'group');
    resolutionPicker.setAttribute('aria-label', 'Step resolution');

    const matrix = document.createElement('div');
    matrix.className = 'drum-grid-matrix';

    let activePointerId: number | null = null;
    let paintTarget = 1;
    let lastPaintedKey: string | null = null;

    const stopPainting = (event?: PointerEvent) => {
      if (
        event &&
        activePointerId !== null &&
        event.pointerId !== activePointerId
      ) {
        return;
      }
      activePointerId = null;
      lastPaintedKey = null;
    };

    const handleMatrixPointerMove = (event: PointerEvent) => {
      if (activePointerId === null || event.pointerId !== activePointerId) {
        return;
      }
      const hitEl =
        typeof document.elementFromPoint === 'function'
          ? (document.elementFromPoint(event.clientX, event.clientY) ??
            (event.target instanceof Element ? event.target : null))
          : event.target instanceof Element
            ? event.target
            : null;
      const padEl = hitEl?.closest<HTMLButtonElement>('.drum-pad');
      if (!padEl || !matrix.contains(padEl)) {
        return;
      }
      const row = Number(padEl.dataset.row);
      const col = Number(padEl.dataset.col);
      const key = `${row}:${col}`;
      if (!Number.isInteger(row) || !Number.isInteger(col) || key === lastPaintedKey) {
        return;
      }
      lastPaintedKey = key;
      this.setPadState(row, col, paintTarget);
    };

    matrix.addEventListener('pointermove', handleMatrixPointerMove);
    window.addEventListener('pointerup', stopPainting);
    window.addEventListener('pointercancel', stopPainting);
    this.pointerCleanup = () => {
      matrix.removeEventListener('pointermove', handleMatrixPointerMove);
      window.removeEventListener('pointerup', stopPainting);
      window.removeEventListener('pointercancel', stopPainting);
      this.pointerCleanup = null;
    };

    const createPadButton = (r: number, c: number): HTMLButtonElement => {
      const pad = document.createElement('button');
      pad.type = 'button';
      pad.className = 'drum-pad';
      pad.dataset.row = String(r);
      pad.dataset.col = String(c);
      pad.style.setProperty('--row-color', DRUM_ROW_COLORS[r] ?? '#7EC8E3');
      pad.setAttribute('aria-label', `${DRUM_ROW_LABELS[r] ?? 'Drum'} step ${c + 1}`);

      pad.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        if (pad.hasPointerCapture?.(event.pointerId)) {
          pad.releasePointerCapture(event.pointerId);
        }
        const current = this.getValueOrDefault();
        const currentCell = current[r]?.[c] ? 1 : 0;
        paintTarget = currentCell === 1 ? 0 : 1;
        activePointerId = event.pointerId;
        lastPaintedKey = `${r}:${c}`;
        this.setPadState(r, c, paintTarget);
      });

      pad.addEventListener('pointerenter', () => {
        const key = `${r}:${c}`;
        if (activePointerId !== null && lastPaintedKey !== key) {
          lastPaintedKey = key;
          this.setPadState(r, c, paintTarget);
        }
      });

      pad.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          const current = this.getValueOrDefault();
          const nextVal = current[r]?.[c] ? 0 : 1;
          this.setPadState(r, c, nextVal);
        }
      });

      return pad;
    };

    const renderMatrix = () => {
      matrix.innerHTML = '';
      const steps = getDrumStepCount(this.getValueOrDefault());
      editor.classList.toggle('is-sixteenth', steps === 16);

      const padButtons: HTMLButtonElement[][] = Array.from(
        { length: DRUM_ROWS },
        () => new Array<HTMLButtonElement>(steps),
      );
      const groupSize = steps <= 4 ? 1 : steps === 8 ? 2 : 4;
      const groupCount = steps / groupSize;
      const rulerLabels = getStepRulerLabels(steps);

      const rulerRow = document.createElement('div');
      rulerRow.className = 'drum-ruler-row';
      const spacer = document.createElement('span');
      spacer.className = 'drum-row-label drum-ruler-spacer';
      spacer.setAttribute('aria-hidden', 'true');
      const rulerSteps = document.createElement('div');
      rulerSteps.className = 'drum-row-steps';

      for (let g = 0; g < groupCount; g++) {
        const beatGroup = document.createElement('div');
        beatGroup.className = 'drum-beat-group';
        for (let k = 0; k < groupSize; k++) {
          const stepIndex = g * groupSize + k;
          const entry = rulerLabels[stepIndex];
          const cell = document.createElement('span');
          cell.className = 'step-ruler-cell';
          if (entry?.isDownbeat) {
            cell.classList.add('is-downbeat');
          }
          cell.textContent = entry?.label ?? '';
          beatGroup.appendChild(cell);
        }
        rulerSteps.appendChild(beatGroup);
      }
      rulerRow.append(spacer, rulerSteps);
      matrix.appendChild(rulerRow);

      for (let r = 0; r < DRUM_ROWS; r++) {
        const rowEl = document.createElement('div');
        rowEl.className = 'drum-grid-row';
        rowEl.dataset.row = String(r);

        const labelEl = document.createElement('span');
        labelEl.className = 'drum-row-label';
        labelEl.textContent = DRUM_ROW_LABELS[r] ?? '';
        labelEl.style.setProperty('--row-color', DRUM_ROW_COLORS[r] ?? '#7EC8E3');
        rowEl.appendChild(labelEl);

        const stepsEl = document.createElement('div');
        stepsEl.className = 'drum-row-steps';

        for (let g = 0; g < groupCount; g++) {
          const beatGroup = document.createElement('div');
          beatGroup.className = 'drum-beat-group';
          beatGroup.classList.toggle('is-alt-beat', g % 2 === 1);
          for (let k = 0; k < groupSize; k++) {
            const c = g * groupSize + k;
            const pad = createPadButton(r, c);
            padButtons[r]![c] = pad;
            beatGroup.appendChild(pad);
          }
          stepsEl.appendChild(beatGroup);
        }

        rowEl.appendChild(stepsEl);
        matrix.appendChild(rowEl);
      }

      this.openPadButtons = padButtons;
      this.syncOpenEditorPads();
      if (this.lastActiveStep !== null && this.lastActiveStep < steps) {
        this.toggleEditorColumnHighlight(this.lastActiveStep, true);
      }
    };

    const resolutionButtons: Array<{ steps: StepCount; btn: HTMLButtonElement }> = [];
    const syncResolutionButtons = () => {
      const currentSteps = getDrumStepCount(this.getValueOrDefault());
      for (const entry of resolutionButtons) {
        const selected = entry.steps === currentSteps;
        entry.btn.classList.toggle('is-selected', selected);
        entry.btn.setAttribute('aria-pressed', String(selected));
      }
    };

    for (const option of STEP_RESOLUTION_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'resolution-btn';
      btn.textContent = option.label;
      btn.setAttribute('aria-label', option.ariaLabel);
      btn.addEventListener('click', () => {
        const current = this.getValueOrDefault();
        if (getDrumStepCount(current) === option.steps) {
          return;
        }
        this.setActiveStep(null);
        this.setValue(resampleDrumGrid(current, option.steps));
        syncResolutionButtons();
        renderMatrix();
        if (Blockly.DropDownDiv.isVisible()) {
          Blockly.DropDownDiv.repositionForWindowResize();
          clampDropDownInWorkspace();
        }
      });
      resolutionButtons.push({ steps: option.steps, btn });
      resolutionPicker.appendChild(btn);
    }

    syncResolutionButtons();
    header.append(titleWrap, resolutionPicker);
    editor.appendChild(header);

    renderMatrix();
    editor.appendChild(matrix);

    const footer = document.createElement('div');
    footer.className = 'dropdown-editor-footer';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dropdown-btn dropdown-btn-secondary';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      const currentSteps = getDrumStepCount(this.getValueOrDefault());
      const empty = Array.from({ length: DRUM_ROWS }, () =>
        Array.from({ length: currentSteps }, () => 0),
      );
      this.setValue(empty);
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'dropdown-btn dropdown-btn-primary';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', () => {
      Blockly.DropDownDiv.hideIfOwner(this as unknown as Blockly.Field);
    });

    footer.append(clearBtn, doneBtn);
    editor.appendChild(footer);
    contentDiv.appendChild(editor);

    Blockly.DropDownDiv.showPositionedByField(
      this as unknown as Blockly.Field,
      () => {
        this.pointerCleanup?.();
        this.openPadButtons = null;
      },
    );
    clampDropDownInWorkspace();
  }

  override dispose(): void {
    if (this.registeredBlockId) {
      unregisterPlayheadField(this.registeredBlockId, this);
      this.registeredBlockId = null;
    }
    this.pointerCleanup?.();
    this.openPadButtons = null;
    this.contentGroup = null;
    this.renderedStepCount = null;
    this.playheadRect = null;
    this.lastActiveStep = null;
    Blockly.DropDownDiv.hideIfOwner(this as unknown as Blockly.Field, true);
    super.dispose();
  }

  private rebuildSvgContent(steps: StepCount): void {
    if (!this.contentGroup) {
      return;
    }
    clearSvgGroup(this.contentGroup);

    Blockly.utils.dom.createSvgElement(
      'line',
      {
        x1: SVG_WIDTH / 2,
        y1: 6,
        x2: SVG_WIDTH / 2,
        y2: SVG_HEIGHT - 6,
        stroke: 'rgba(61, 155, 192, 0.35)',
        'stroke-width': 1.2,
      },
      this.contentGroup,
    );

    if (steps >= 8) {
      for (const quarterX of [LEFT_BAND_START + BAND_SPAN / 2, RIGHT_BAND_START + BAND_SPAN / 2]) {
        Blockly.utils.dom.createSvgElement(
          'line',
          {
            x1: quarterX,
            y1: 8,
            x2: quarterX,
            y2: SVG_HEIGHT - 8,
            stroke: 'rgba(61, 155, 192, 0.18)',
            'stroke-width': 1,
          },
          this.contentGroup,
        );
      }
    }

    const metrics = getDrumStepMetrics(steps);
    this.svgDots = [];
    for (let r = 0; r < DRUM_ROWS; r++) {
      const rowDots: SVGCircleElement[] = [];
      const cy = 11 + r * 13;
      for (let c = 0; c < steps; c++) {
        const dot = Blockly.utils.dom.createSvgElement<SVGCircleElement>(
          'circle',
          {
            cx: metrics.centerX(c),
            cy,
            r: metrics.dotRadius,
            fill: INACTIVE_DOT_COLOR,
          },
          this.contentGroup,
        );
        rowDots.push(dot);
      }
      this.svgDots.push(rowDots);
    }

    this.renderedStepCount = steps;
  }

  private isLiveWorkspaceBlock(): boolean {
    const block = this.getSourceBlock();
    if (!block) {
      return false;
    }
    return (
      !block.isInFlyout &&
      !block.workspace?.isFlyout &&
      !block.isInsertionMarker() &&
      !block.isDisposed()
    );
  }

  private toggleEditorColumnHighlight(step: number, active: boolean): void {
    if (!this.openPadButtons) {
      return;
    }
    for (let r = 0; r < DRUM_ROWS; r++) {
      this.openPadButtons[r]?.[step]?.classList.toggle('is-playing-step', active);
    }
  }

  private getValueOrDefault(): DrumGridValue {
    return this.getValue() ?? createDefaultDrumGrid();
  }

  private setPadState(row: number, col: number, target: number): void {
    const next = cloneDrumGrid(this.getValueOrDefault());
    const rowArr = next[row];
    if (!rowArr || rowArr[col] === target) {
      return;
    }
    rowArr[col] = target;
    this.setValue(next);
    if (target === 1) {
      const sound = DRUM_ROW_SOUNDS[row];
      if (sound) {
        auditionSound(sound);
      }
    }
  }

  private renderSvgDots(): void {
    if (!this.contentGroup) {
      return;
    }
    const grid = this.getValueOrDefault();
    const steps = getDrumStepCount(grid);
    if (this.renderedStepCount !== steps || this.svgDots.length === 0) {
      this.rebuildSvgContent(steps);
      this.playheadRect?.setAttribute(
        'width',
        String(getDrumStepMetrics(steps).playheadWidth),
      );
      if (this.lastActiveStep !== null && this.lastActiveStep >= steps) {
        this.setActiveStep(null);
      }
    }

    for (let r = 0; r < DRUM_ROWS; r++) {
      const dotRow = this.svgDots[r];
      const gridRow = grid[r];
      const activeColor = DRUM_ROW_COLORS[r] ?? '#7EC8E3';
      if (!dotRow || !gridRow) {
        continue;
      }
      for (let c = 0; c < steps; c++) {
        const dot = dotRow[c];
        if (!dot) {
          continue;
        }
        dot.setAttribute('fill', gridRow[c] ? activeColor : INACTIVE_DOT_COLOR);
      }
    }
  }

  private syncOpenEditorPads(): void {
    if (!this.openPadButtons) {
      return;
    }
    const grid = this.getValueOrDefault();
    const steps = getDrumStepCount(grid);
    for (let r = 0; r < DRUM_ROWS; r++) {
      const btnRow = this.openPadButtons[r];
      const gridRow = grid[r];
      if (!btnRow || !gridRow) {
        continue;
      }
      for (let c = 0; c < steps; c++) {
        const btn = btnRow[c];
        if (!btn) {
          continue;
        }
        const active = Boolean(gridRow[c]);
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }
  }
}

export function registerFieldDrumGrid(): void {
  if (drumGridRegistered) {
    return;
  }
  Blockly.fieldRegistry.register(DRUM_GRID_FIELD_TYPE, FieldDrumGrid);
  drumGridRegistered = true;
}

/**
 * Ensures an open Blockly DropDownDiv never extends above `#blockly-container`
 * (for example under a multi-row toolbar) when Blockly's fallback positions it at viewport top.
 */
export function clampDropDownInWorkspace(padding = 8): void {
  if (typeof document === 'undefined') {
    return;
  }
  const contentDiv = Blockly.DropDownDiv.getContentDiv();
  const dropDownDiv = contentDiv?.parentElement;
  if (!dropDownDiv) {
    return;
  }
  const boundsEl = document.getElementById('blockly-container') ?? dropDownDiv.parentElement;
  if (!boundsEl) {
    return;
  }

  const ddRect = dropDownDiv.getBoundingClientRect();
  const minTop = boundsEl.getBoundingClientRect().top + padding;
  if (ddRect.top >= minTop) {
    return;
  }

  const parsedTop = Number.parseFloat(dropDownDiv.style.top);
  const baseTop = Number.isFinite(parsedTop) ? parsedTop : 0;
  dropDownDiv.style.top = `${Math.round(baseTop + (minTop - ddRect.top))}px`;

  const arrow = dropDownDiv.querySelector('.blocklyDropDownArrow') as {
    style?: { display?: string };
  } | null;
  if (arrow?.style) {
    arrow.style.display = 'none';
  }
}
