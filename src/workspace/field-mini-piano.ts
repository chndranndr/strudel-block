import { resolveSound } from './sound-library.ts';
import * as Blockly from 'blockly';
import {
  registerPlayheadField,
  unregisterPlayheadField,
  type PlayheadTarget,
} from '../audio/playhead-bus.ts';
import { auditionNote } from '../audio/samples.ts';
import {
  clampDropDownInWorkspace,
  getStepRulerLabels,
  isValidStepCount,
  STEP_RESOLUTION_OPTIONS,
  VALID_STEP_COUNTS,
  type StepCount,
} from './field-drum-grid.ts';

export { VALID_STEP_COUNTS, STEP_RESOLUTION_OPTIONS, type StepCount };

export const MINI_PIANO_FIELD_TYPE = 'field_mini_piano';
export const MELODY_STEPS = 8;
export const REST_TOKEN = '~';
export const HOLD_TOKEN = '-';

export const PENTATONIC_NOTES = ['c4', 'd4', 'e4', 'g4', 'a4', 'c5'] as const;
export const CHROMATIC_NOTES = [
  'c4',
  'c#4',
  'd4',
  'd#4',
  'e4',
  'f4',
  'f#4',
  'g4',
  'g#4',
  'a4',
  'a#4',
  'b4',
  'c5',
] as const;

const VALID_NOTE_SET = new Set<string>(CHROMATIC_NOTES);

export const NOTE_COLORS: Record<string, string> = {
  c4: '#FF595E',
  'c#4': '#FF7A45',
  d4: '#FF924C',
  'd#4': '#FFB636',
  e4: '#FFCA3A',
  f4: '#8AC926',
  'f#4': '#3FC380',
  g4: '#1982C4',
  'g#4': '#4267AC',
  a4: '#6A4C93',
  'a#4': '#9B5DE5',
  b4: '#F15BB5',
  c5: '#FF595E',
};

export type MelodyNotesValue = string[];

const DEFAULT_MELODY: readonly string[] = [
  'c4',
  'e4',
  'g4',
  'a4',
  'g4',
  'e4',
  'd4',
  '~',
];

const SVG_WIDTH = 152;
const SVG_HEIGHT = 48;
const LEFT_BAND_START = 8;
const RIGHT_BAND_START = 80;
const BAND_SPAN = 64;

export function getMelodyStepCount(notes: MelodyNotesValue): StepCount {
  return isValidStepCount(notes.length) ? notes.length : MELODY_STEPS;
}

export function createDefaultMelody(steps: StepCount = MELODY_STEPS): MelodyNotesValue {
  const base = [...DEFAULT_MELODY];
  return steps === MELODY_STEPS ? base : resampleMelodyNotes(base, steps);
}

/**
 * Normalizes untrusted melody arrays to 2, 4, 8, or 16 valid tokens (notes, '~', or '-').
 * Defaults to 8 steps unless targetSteps is provided or input length matches a valid step count.
 */
export function normalizeMelodyNotes(
  input: unknown,
  targetSteps?: StepCount,
): MelodyNotesValue {
  const source = Array.isArray(input) ? input : [];
  const steps: StepCount = isValidStepCount(targetSteps)
    ? targetSteps
    : isValidStepCount(source.length)
      ? source.length
      : MELODY_STEPS;

  const normalized: MelodyNotesValue = [];
  for (let i = 0; i < steps; i++) {
    const raw = source[i];
    if (typeof raw === 'string') {
      const token = raw.trim().toLowerCase();
      if (
        token === HOLD_TOKEN ||
        token === REST_TOKEN ||
        VALID_NOTE_SET.has(token)
      ) {
        normalized.push(token);
        continue;
      }
    }
    normalized.push(REST_TOKEN);
  }
  return normalized;
}

/**
 * Resamples melody steps between 2, 4, 8, and 16 while preserving note durations via Hold ('-').
 */
export function resampleMelodyNotes(
  notes: MelodyNotesValue,
  targetSteps: StepCount,
): MelodyNotesValue {
  const src = normalizeMelodyNotes(notes);
  const srcSteps = getMelodyStepCount(src);
  if (srcSteps === targetSteps) {
    return [...src];
  }

  const out: MelodyNotesValue = [];
  if (targetSteps > srcSteps) {
    const factor = targetSteps / srcSteps;
    for (let i = 0; i < srcSteps; i++) {
      const token = src[i] ?? REST_TOKEN;
      const tail = token === REST_TOKEN ? REST_TOKEN : HOLD_TOKEN;
      out.push(token);
      for (let k = 1; k < factor; k++) {
        out.push(tail);
      }
    }
    return out;
  }

  const factor = srcSteps / targetSteps;
  for (let j = 0; j < targetSteps; j++) {
    const slice = src.slice(j * factor, (j + 1) * factor);
    const firstNote = slice.find((token) => VALID_NOTE_SET.has(token));
    if (firstNote) {
      out.push(firstNote);
    } else if (slice[0] === HOLD_TOKEN) {
      out.push(HOLD_TOKEN);
    } else {
      out.push(REST_TOKEN);
    }
  }
  return out;
}

export function formatNoteLabel(noteToken: string): string {
  if (noteToken === HOLD_TOKEN) {
    return '—';
  }
  if (!noteToken || noteToken === REST_TOKEN) {
    return '~';
  }
  const upper = noteToken.toUpperCase();
  return upper.endsWith('4') ? upper.slice(0, -1) : upper;
}

export interface PianoStepSvgMetrics {
  stepCount: StepCount;
  stepsPerHalf: number;
  slotWidth: number;
  pillWidth: number;
  playheadWidth: number;
  centerX(step: number): number;
  pillX(step: number): number;
  playheadX(step: number): number;
}

export function getPianoStepMetrics(stepCount: StepCount): PianoStepSvgMetrics {
  const stepsPerHalf = stepCount / 2;
  const slotWidth = BAND_SPAN / stepsPerHalf;
  const pillWidth =
    stepCount === 2 ? 54 : stepCount === 4 ? 26 : stepCount === 8 ? 13 : 6.4;
  const playheadWidth =
    stepCount === 2 ? 58 : stepCount === 4 ? 28 : stepCount === 8 ? 14.5 : 7.4;

  const centerX = (step: number): number => {
    const halfStart = step < stepsPerHalf ? LEFT_BAND_START : RIGHT_BAND_START;
    const colInHalf = step < stepsPerHalf ? step : step - stepsPerHalf;
    return Math.round((halfStart + (colInHalf + 0.5) * slotWidth) * 10) / 10;
  };

  const pillX = (step: number): number =>
    Math.round((centerX(step) - pillWidth / 2) * 10) / 10;

  const playheadX = (step: number): number =>
    Math.round((centerX(step) - playheadWidth / 2) * 10) / 10;

  return {
    stepCount,
    stepsPerHalf,
    slotWidth,
    pillWidth,
    playheadWidth,
    centerX,
    pillX,
    playheadX,
  };
}

export function getPianoPlayheadTranslateX(
  step: number,
  stepCount: StepCount = MELODY_STEPS,
): number {
  return getPianoStepMetrics(stepCount).playheadX(step);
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

export interface FieldMiniPianoConfig extends Blockly.FieldConfig {
  notes?: MelodyNotesValue;
}

let miniPianoRegistered = false;

export class FieldMiniPiano
  extends Blockly.Field<MelodyNotesValue>
  implements PlayheadTarget
{
  private contentGroup: SVGGElement | null = null;
  private renderedStepCount: StepCount | null = null;
  private svgPills: SVGRectElement[] = [];
  private playheadRect: SVGRectElement | null = null;
  private openSlotButtons: HTMLButtonElement[] | null = null;
  private activeStep = 0;
  private showChromatic = false;
  private lastActiveStep: number | null = null;
  private registeredBlockId: string | null = null;

  constructor(
    value?: MelodyNotesValue | typeof Blockly.Field.SKIP_SETUP,
    validator?: Blockly.FieldValidator<MelodyNotesValue> | null,
    config?: FieldMiniPianoConfig,
  ) {
    super(Blockly.Field.SKIP_SETUP, validator, config);
    this.SERIALIZABLE = true;
    this.EDITABLE = true;

    if (config) {
      this.configure_(config);
    }

    const initialValue =
      value === Blockly.Field.SKIP_SETUP || value === undefined
        ? (config?.notes ?? createDefaultMelody())
        : value;
    this.setValue(initialValue, false);
  }

  static override fromJson(options: FieldMiniPianoConfig): FieldMiniPiano {
    return new FieldMiniPiano(options.notes ?? createDefaultMelody(), undefined, options);
  }

  override saveState(): MelodyNotesValue {
    return [...this.getValueOrDefault()];
  }

  override loadState(state: unknown): void {
    this.setValue(normalizeMelodyNotes(state), false);
  }

  /**
   * Zero-reflow playhead update invoked by PlayheadBus at rAF cadence.
   */
  setActiveStep(step: number | null): void {
    const isLive = this.isLiveWorkspaceBlock();
    const steps = getMelodyStepCount(this.getValueOrDefault());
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
        const metrics = getPianoStepMetrics(steps);
        const tx = metrics.playheadX(normalized);
        this.playheadRect.setAttribute('width', String(metrics.playheadWidth));
        this.playheadRect.setAttribute('transform', `translate(${tx}, 0)`);
        this.playheadRect.setAttribute('opacity', '1');
      }
    }

    if (this.openSlotButtons) {
      if (prevStep !== null) {
        this.openSlotButtons[prevStep]?.classList.remove('is-playing-step');
      }
      if (normalized !== null) {
        this.openSlotButtons[normalized]?.classList.add('is-playing-step');
      }
    }
  }

  getActiveStep(): number | null {
    return this.lastActiveStep;
  }

  protected override doClassValidation_(newValue?: unknown): MelodyNotesValue | null {
    if (!Array.isArray(newValue)) {
      return null;
    }
    return normalizeMelodyNotes(newValue);
  }

  protected override doValueUpdate_(newValue: MelodyNotesValue): void {
    super.doValueUpdate_([...newValue]);
    this.renderSvgPills();
    this.syncOpenSlots();
  }

  protected override getText_(): string {
    return `melody (${this.getValueOrDefault().join(' ')})`;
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

    const steps = getMelodyStepCount(this.getValueOrDefault());
    this.rebuildSvgContent(steps);

    // Keep playheadRect last directly under fieldGroup_ for top layering and consistent child indexing.
    this.playheadRect = Blockly.utils.dom.createSvgElement<SVGRectElement>(
      'rect',
      {
        x: 0,
        y: 4,
        width: getPianoStepMetrics(steps).playheadWidth,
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
    this.renderSvgPills();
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
    editor.className = 'mini-piano-editor';

    const header = document.createElement('div');
    header.className = 'dropdown-editor-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'dropdown-editor-title-group';
    const title = document.createElement('span');
    title.className = 'dropdown-editor-title';
    title.textContent = 'Melody Maker';
    const subtitle = document.createElement('span');
    subtitle.className = 'dropdown-editor-subtitle';
    subtitle.textContent = 'Pick a slot, then tap a note';
    titleWrap.append(title, subtitle);

    const resolutionPicker = document.createElement('div');
    resolutionPicker.className = 'resolution-picker';
    resolutionPicker.setAttribute('role', 'group');
    resolutionPicker.setAttribute('aria-label', 'Step resolution');

    const slotsHost = document.createElement('div');
    slotsHost.className = 'piano-slots-grid';

    const renderSlots = () => {
      slotsHost.innerHTML = '';
      const notes = this.getValueOrDefault();
      const steps = getMelodyStepCount(notes);
      editor.classList.toggle('is-sixteenth', steps === 16);
      this.activeStep = Math.min(this.activeStep, steps - 1);

      const slotButtons = new Array<HTMLButtonElement>(steps);
      const groupSize = steps <= 4 ? 1 : steps === 8 ? 2 : 4;
      const groupCount = steps / groupSize;
      const rulerLabels = getStepRulerLabels(steps);

      const rulerRow = document.createElement('div');
      rulerRow.className = 'piano-ruler-row';
      for (let g = 0; g < groupCount; g++) {
        const beatGroup = document.createElement('div');
        beatGroup.className = 'piano-beat-group';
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
        rulerRow.appendChild(beatGroup);
      }
      slotsHost.appendChild(rulerRow);

      const slotsRow = document.createElement('div');
      slotsRow.className = 'piano-slots-row';
      for (let g = 0; g < groupCount; g++) {
        const beatGroup = document.createElement('div');
        beatGroup.className = 'piano-beat-group';
        beatGroup.classList.toggle('is-alt-beat', g % 2 === 1);
        for (let k = 0; k < groupSize; k++) {
          const i = g * groupSize + k;
          const slotBtn = document.createElement('button');
          slotBtn.type = 'button';
          slotBtn.className = 'piano-slot-btn';
          slotBtn.setAttribute('aria-label', `Melody step ${i + 1}`);
          slotBtn.addEventListener('click', () => {
            this.activeStep = i;
            this.syncOpenSlots();
            const currentNotes = this.getValueOrDefault();
            const targetNote = this.resolveAuditionNoteAt(currentNotes, i);
            if (targetNote) {
              auditionNote(targetNote, this.getInstrument());
            }
          });

          slotButtons[i] = slotBtn;
          beatGroup.appendChild(slotBtn);
        }
        slotsRow.appendChild(beatGroup);
      }
      slotsHost.appendChild(slotsRow);

      this.openSlotButtons = slotButtons;
      this.syncOpenSlots();
      if (this.lastActiveStep !== null && this.lastActiveStep < steps) {
        slotButtons[this.lastActiveStep]?.classList.add('is-playing-step');
      }
    };

    const resolutionButtons: Array<{ steps: StepCount; btn: HTMLButtonElement }> = [];
    const syncResolutionButtons = () => {
      const currentSteps = getMelodyStepCount(this.getValueOrDefault());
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
        if (getMelodyStepCount(current) === option.steps) {
          return;
        }
        this.setActiveStep(null);
        this.activeStep = Math.min(this.activeStep, option.steps - 1);
        this.setValue(resampleMelodyNotes(current, option.steps));
        syncResolutionButtons();
        renderSlots();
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

    renderSlots();
    editor.appendChild(slotsHost);

    const keysHost = document.createElement('div');
    keysHost.className = 'piano-keys-host';
    editor.appendChild(keysHost);

    const footer = document.createElement('div');
    footer.className = 'dropdown-editor-footer';

    const restBtn = document.createElement('button');
    restBtn.type = 'button';
    restBtn.className = 'dropdown-btn dropdown-btn-secondary';
    restBtn.textContent = 'Rest (~)';
    restBtn.addEventListener('click', () => {
      this.writeStepAndAdvance(REST_TOKEN, false);
    });

    const holdBtn = document.createElement('button');
    holdBtn.type = 'button';
    holdBtn.className = 'dropdown-btn dropdown-btn-secondary';
    holdBtn.textContent = 'Hold (—)';
    holdBtn.setAttribute('aria-label', 'Hold previous note');
    holdBtn.addEventListener('click', () => {
      this.writeStepAndAdvance(HOLD_TOKEN, false);
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'dropdown-btn dropdown-btn-secondary';
    clearBtn.textContent = 'Clear';
    clearBtn.addEventListener('click', () => {
      const steps = getMelodyStepCount(this.getValueOrDefault());
      this.activeStep = 0;
      this.setValue(Array.from({ length: steps }, () => REST_TOKEN));
    });

    const scaleToggleBtn = document.createElement('button');
    scaleToggleBtn.type = 'button';
    scaleToggleBtn.className = 'dropdown-btn dropdown-btn-secondary';

    const renderKeyboard = () => {
      keysHost.innerHTML = '';
      scaleToggleBtn.textContent = this.showChromatic ? 'Pentatonic' : 'All Keys';
      keysHost.classList.toggle('is-chromatic', this.showChromatic);

      if (!this.showChromatic) {
        const row = document.createElement('div');
        row.className = 'piano-pentatonic-row';
        for (const noteToken of PENTATONIC_NOTES) {
          row.appendChild(this.createKeyButton(noteToken, false));
        }
        keysHost.appendChild(row);
        return;
      }

      const sharps = CHROMATIC_NOTES.filter((n) => n.includes('#'));
      const naturals = CHROMATIC_NOTES.filter((n) => !n.includes('#'));

      const sharpRow = document.createElement('div');
      sharpRow.className = 'piano-chromatic-sharps';
      for (const noteToken of sharps) {
        sharpRow.appendChild(this.createKeyButton(noteToken, true));
      }

      const naturalRow = document.createElement('div');
      naturalRow.className = 'piano-chromatic-naturals';
      for (const noteToken of naturals) {
        naturalRow.appendChild(this.createKeyButton(noteToken, false));
      }

      keysHost.append(sharpRow, naturalRow);
    };

    scaleToggleBtn.addEventListener('click', () => {
      this.showChromatic = !this.showChromatic;
      renderKeyboard();
      if (Blockly.DropDownDiv.isVisible()) {
        Blockly.DropDownDiv.repositionForWindowResize();
        clampDropDownInWorkspace();
      }
    });

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'dropdown-btn dropdown-btn-primary';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', () => {
      Blockly.DropDownDiv.hideIfOwner(this as unknown as Blockly.Field);
    });

    renderKeyboard();
    footer.append(restBtn, holdBtn, clearBtn, scaleToggleBtn, doneBtn);
    editor.appendChild(footer);
    contentDiv.appendChild(editor);

    Blockly.DropDownDiv.showPositionedByField(
      this as unknown as Blockly.Field,
      () => {
        this.openSlotButtons = null;
      },
    );
    clampDropDownInWorkspace();
  }

  override dispose(): void {
    if (this.registeredBlockId) {
      unregisterPlayheadField(this.registeredBlockId, this);
      this.registeredBlockId = null;
    }
    this.openSlotButtons = null;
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

    const metrics = getPianoStepMetrics(steps);
    this.svgPills = [];
    for (let i = 0; i < steps; i++) {
      const pill = Blockly.utils.dom.createSvgElement<SVGRectElement>(
        'rect',
        {
          x: metrics.pillX(i),
          y: 34,
          width: metrics.pillWidth,
          height: 6,
          rx: 3,
          ry: 3,
          fill: '#C8D6DE',
        },
        this.contentGroup,
      );
      this.svgPills.push(pill);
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

  private resolveAuditionNoteAt(notes: MelodyNotesValue, step: number): string | null {
    for (let i = step; i >= 0; i--) {
      const token = notes[i];
      if (!token || token === REST_TOKEN) {
        return null;
      }
      if (token !== HOLD_TOKEN) {
        return token;
      }
    }
    return null;
  }

  private createKeyButton(noteToken: string, isSharp: boolean): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = isSharp ? 'piano-key piano-key-sharp' : 'piano-key';
    btn.textContent = formatNoteLabel(noteToken);
    btn.style.setProperty('--key-color', NOTE_COLORS[noteToken] ?? '#7EC8E3');
    btn.setAttribute('aria-label', `Note ${noteToken}`);
    btn.addEventListener('click', () => {
      this.writeStepAndAdvance(noteToken, true);
    });
    return btn;
  }

  private writeStepAndAdvance(noteToken: string, shouldAudition: boolean): void {
    const next = [...this.getValueOrDefault()];
    const steps = getMelodyStepCount(next);
    next[this.activeStep] = noteToken;
    this.activeStep = (this.activeStep + 1) % steps;
    this.setValue(next);
    if (shouldAudition) {
      auditionNote(noteToken, this.getInstrument());
    }
  }

  private getInstrument(): string {
    const raw = this.getSourceBlock()?.getFieldValue('INSTRUMENT');
    return typeof raw === 'string' && raw.length > 0 ? resolveSound(raw) : 'toy_piano';
  }

  private getValueOrDefault(): MelodyNotesValue {
    return this.getValue() ?? createDefaultMelody();
  }

  private renderSvgPills(): void {
    if (!this.contentGroup) {
      return;
    }
    const notes = this.getValueOrDefault();
    const steps = getMelodyStepCount(notes);
    if (this.renderedStepCount !== steps || this.svgPills.length === 0) {
      this.rebuildSvgContent(steps);
      this.playheadRect?.setAttribute(
        'width',
        String(getPianoStepMetrics(steps).playheadWidth),
      );
      if (this.lastActiveStep !== null && this.lastActiveStep >= steps) {
        this.setActiveStep(null);
      }
    }

    let heldToken: string | null = null;
    for (let i = 0; i < steps; i++) {
      const pill = this.svgPills[i];
      const token = notes[i] ?? REST_TOKEN;
      if (!pill) {
        continue;
      }

      if (token === HOLD_TOKEN && heldToken !== null) {
        const pitchIndex = CHROMATIC_NOTES.indexOf(
          heldToken as (typeof CHROMATIC_NOTES)[number],
        );
        const y = Math.round((32 - pitchIndex * 2.1 + 1) * 10) / 10;
        pill.setAttribute('y', String(y));
        pill.setAttribute('height', '8');
        pill.setAttribute('rx', '2');
        pill.setAttribute('fill', NOTE_COLORS[heldToken] ?? '#7EC8E3');
        pill.setAttribute('opacity', '0.52');
        continue;
      }

      const pitchIndex = CHROMATIC_NOTES.indexOf(
        token as (typeof CHROMATIC_NOTES)[number],
      );
      if (pitchIndex === -1) {
        if (token === REST_TOKEN) {
          heldToken = null;
        }
        pill.setAttribute('y', '36');
        pill.setAttribute('height', '4');
        pill.setAttribute('rx', '2');
        pill.setAttribute('fill', '#C8D6DE');
        pill.setAttribute('opacity', '1');
      } else {
        heldToken = token;
        const y = Math.round((32 - pitchIndex * 2.1) * 10) / 10;
        pill.setAttribute('y', String(y));
        pill.setAttribute('height', '10');
        pill.setAttribute('rx', '3');
        pill.setAttribute('fill', NOTE_COLORS[token] ?? '#7EC8E3');
        pill.setAttribute('opacity', '1');
      }
    }
  }

  private syncOpenSlots(): void {
    if (!this.openSlotButtons) {
      return;
    }
    const notes = this.getValueOrDefault();
    const steps = getMelodyStepCount(notes);
    let heldToken: string | null = null;

    for (let i = 0; i < steps; i++) {
      const btn = this.openSlotButtons[i];
      const token = notes[i] ?? REST_TOKEN;
      if (!btn) {
        continue;
      }

      const isHold = token === HOLD_TOKEN;
      const isRest = token === REST_TOKEN || (isHold && heldToken === null);
      if (!isHold && !isRest) {
        heldToken = token;
      } else if (token === REST_TOKEN) {
        heldToken = null;
      }

      const colorToken = isHold ? heldToken : token;
      btn.textContent = formatNoteLabel(token);
      btn.classList.toggle('is-cursor', i === this.activeStep);
      btn.classList.toggle('is-hold', isHold);
      btn.classList.toggle('is-rest', isRest);
      btn.style.setProperty(
        '--slot-color',
        isRest || !colorToken ? '#ECE7DF' : (NOTE_COLORS[colorToken] ?? '#7EC8E3'),
      );
      btn.setAttribute('aria-current', i === this.activeStep ? 'step' : 'false');
    }
  }
}

export function registerFieldMiniPiano(): void {
  if (miniPianoRegistered) {
    return;
  }
  Blockly.fieldRegistry.register(MINI_PIANO_FIELD_TYPE, FieldMiniPiano);
  miniPianoRegistered = true;
}
