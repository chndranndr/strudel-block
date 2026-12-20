import { effectLimits } from './operations.ts';
import * as Blockly from 'blockly';

export function setFilterSignal(block: Blockly.Block, wave: string, min: number, max: number, period: number) {
  const previous = Blockly.Events.getGroup();
  Blockly.Events.setGroup(previous || true);
  try {
    let source = block.getInputTargetBlock('VALUE');
    if (source && source.type !== 'studio_signal') return;
    if (!source) {
      source = block.workspace.newBlock('studio_signal');
      if (source instanceof Blockly.BlockSvg) source.initSvg();
      block.getInput('VALUE')!.connection!.connect(source.outputConnection!);
    }
    source.setFieldValue(wave, 'WAVE');
    source.setFieldValue(min, 'MIN');
    source.setFieldValue(max, 'MAX');
    source.setFieldValue(period, 'PERIOD');
    if (source instanceof Blockly.BlockSvg) source.render();
  } finally {
    Blockly.Events.setGroup(previous);
  }
}

function editFilter(block: Blockly.Block) {
  if (block.isInFlyout) return;
  const source = block.getInputTargetBlock('VALUE');
  if (source && (source.type !== 'studio_signal' || source.getFieldValue('CURVE') === 'exponential' ||
    !['sine', 'tri', 'saw', 'square'].includes(source.getFieldValue('WAVE')))) {
    block.setCollapsed(false);
    if (source instanceof Blockly.BlockSvg) source.select();
    return;
  }
  const op = (block.getFieldValue('OP') ?? 'lpf') as keyof typeof effectLimits;
  const [low, high] = effectLimits[op]!;
  const initial = op === 'lpf' ? [300, 3000, 4] : [low, high, 4];
  const dialog = document.createElement('dialog');
  dialog.className = 'sound-dialog';
  dialog.innerHTML = `<form method="dialog"><h2>${op.toUpperCase()} movement</h2>
    <canvas width="320" height="96" aria-label="One cycle of the selected wave"></canvas>
    <label>Shape <select><option value="sine">Sine</option><option value="tri">Triangle</option>
      <option value="saw">Saw</option><option value="square">Square</option></select></label>
    <label>From <input type="number" min="${low}" max="${high}" step="any" required></label>
    <label>To <input type="number" min="${low}" max="${high}" step="any" required></label>
    <label>Cycles <input type="number" min="0.25" max="64" step="any" required></label>
    <button value="cancel" formnovalidate>Cancel</button> <button value="apply">Apply wave</button></form>`;
  const shape = dialog.querySelector('select')!;
  shape.value = source?.getFieldValue('WAVE') ?? 'sine';
  const inputs = Array.from(dialog.querySelectorAll('input'));
  ['MIN', 'MAX', 'PERIOD'].forEach((key, i) => {
    inputs[i]!.value = String(source?.getFieldValue(key) ?? initial[i]);
  });
  const ctx = dialog.querySelector('canvas')!.getContext('2d')!;
  const draw = () => {
    ctx.clearRect(0, 0, 320, 96);
    ctx.strokeStyle = '#5441ab';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = 0; x <= 320; x++) {
      const t = x / 320;
      const y = shape.value === 'saw' ? t : shape.value === 'tri' ? 1 - Math.abs(t * 2 - 1)
        : shape.value === 'square' ? Number(t >= 0.5) : (1 + Math.sin(t * Math.PI * 2)) / 2;
      ctx.lineTo(x, 88 - 80 * (inputs[0]!.valueAsNumber > inputs[1]!.valueAsNumber ? 1 - y : y));
    }
    ctx.stroke();
  };
  dialog.oninput = draw;
  dialog.onclose = () => {
    if (dialog.returnValue === 'apply') {
      setFilterSignal(block, shape.value, inputs[0]!.valueAsNumber, inputs[1]!.valueAsNumber, inputs[2]!.valueAsNumber);
    }
    dialog.remove();
  };
  document.body.append(dialog);
  draw();
  dialog.showModal();
}

export function registerParameterEditor() {
  Blockly.Extensions.register('studio_wave_editor', function () {
    this.getInput('VALUE')!.appendField(new Blockly.FieldImage(
      'wave.svg',
      44, 44, 'Edit wave', () => editFilter(this),
    ));
  });
}
