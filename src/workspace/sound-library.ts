import * as Blockly from 'blockly';

const available = new Set<string>();
const packed = /^(?:bank_(?:tidaldrummachines|piano|DirtSamples|EmuSP12|vcsl|mridangam)_[A-Za-z0-9_]{1,64}|pack_[a-z][a-z0-9]{0,23}_v[1-9][0-9]{0,5}_[a-z][a-z0-9]{0,23})$/;

export function setAvailableSounds(names: string[]) {
  available.clear();
  for (const name of names) if (packed.test(name)) available.add(name);
}

export function isPackSound(name: unknown): name is string {
  return typeof name === 'string' && packed.test(name);
}

export function installedNames() { return [...available]; }

export function resolveSound(name: string, fallback = 'marimba'): string {
  return packed.test(name) && !available.has(name) ? fallback : name;
}

class InstrumentDropdown extends Blockly.FieldDropdown {
  private pending?: string;

  static override fromJson(config: Parameters<typeof Blockly.FieldDropdown.fromJson>[0]) {
    return new InstrumentDropdown(config.options as [string, string][]);
  }

  constructor(options: [string, string][]) {
    super(function () {
      const items = options.slice();
      for (const id of available) items.push([id.slice(5).replaceAll('_', ' '), id]);
      const value = (this as InstrumentDropdown).pending ?? this.getValue();
      if (value && packed.test(value) && !available.has(value)) items.push(['Missing → Marimba', value]);
      return items;
    });
  }

  refreshLabel() {
    const value = this.getValue();
    if (!value) return;
    this.pending = value;
    this.getOptions(false);
    this.doValueUpdate_(value);
    this.forceRerender();
  }

  protected override doClassValidation_(value = ''): string | null {
    if (packed.test(value)) {
      this.pending = value;
      this.getOptions(false);
    }
    return super.doClassValidation_(value) ?? null;
  }
}

export function registerInstrumentField() {
  Blockly.fieldRegistry.register('studio_instrument', InstrumentDropdown);
}

export function refreshInstrumentLabels(workspace: Blockly.Workspace) {
  for (const block of workspace.getAllBlocks(false)) {
    const field = block.getField('INSTRUMENT');
    if (field instanceof InstrumentDropdown) field.refreshLabel();
  }
}

export function matchKit(sound: string, kit: string[]) {
  const aliases: Record<string, string> = { clap: 'cp', cowbell: 'cb', shaker: 'sh' };
  function role(key: string) {
    const part = key.slice(key.lastIndexOf('_') + 1);
    return aliases[part] ?? part;
  }
  return kit.find(candidate => role(candidate) === role(sound)) ?? sound;
}
