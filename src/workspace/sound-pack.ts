export type PackedSound = string | string[] | Record<string, string[]>;

export interface SoundPack {
  v: 1;
  id: string;
  version: number;
  license: 'CC0-1.0' | 'private';
  sounds: Record<string, PackedSound>;
}

export const MAX_PACK_BYTES = 8 * 1024 * 1024;
const validId = /^[a-z][a-z0-9]{0,23}$/;

export function soundName(pack: SoundPack, key: string) {
  return `pack_${pack.id}_v${pack.version}_${key}`;
}

export function wavBytes(encoded: string) {
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const tag = (i: number) => String.fromCharCode(...bytes.slice(i, i + 4));
  const word = (i: number) => view.getUint16(i, true);
  const size = (i: number) => view.getUint32(i, true);
  if (bytes.length <= 44 || tag(0) !== 'RIFF' || size(4) !== bytes.length - 8 ||
      tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || size(16) !== 16 || word(20) !== 1 ||
      ![1, 2].includes(word(22)) || size(24) < 8000 || size(24) > 96000 ||
      word(34) !== 16 || word(32) !== word(22) * 2 || size(28) !== size(24) * word(32) ||
      tag(36) !== 'data' || size(40) !== bytes.length - 44 || size(40) % word(32) ||
      size(40) > 30 * size(28)) throw new Error('Use PCM16 WAV clips up to 30 seconds.');
  return bytes;
}

export function parsePack(raw: unknown): SoundPack {
  const p = raw as SoundPack;
  const invalid = new Error('Invalid local sound pack.');
  if (!p || p.v !== 1 || typeof p.id !== 'string' || !validId.test(p.id) ||
      Object.keys(p).some(key => !['v', 'id', 'version', 'license', 'sounds'].includes(key)) ||
      !Number.isInteger(p.version) || p.version < 1 || p.version > 999999 ||
      !['CC0-1.0', 'private'].includes(p.license) || !p.sounds || typeof p.sounds !== 'object' ||
      Array.isArray(p.sounds)) throw invalid;
  const entries = Object.entries(p.sounds);
  if (!entries.length || entries.length > 64) throw invalid;
  let total = 0;
  let clips = 0;
  function validateList(list: unknown) {
    if (!Array.isArray(list) || !list.length) throw invalid;
    for (const clip of list) {
      if (typeof clip !== 'string' || ++clips > 64) throw invalid;
      total += clip.length;
      if (total > MAX_PACK_BYTES) throw invalid;
      wavBytes(clip);
    }
  }
  for (const [key, sound] of entries) {
    if (!validId.test(key)) throw invalid;
    if (typeof sound === 'string') validateList([sound]);
    else if (Array.isArray(sound)) validateList(sound);
    else {
      if (!sound || typeof sound !== 'object' || !Object.keys(sound).length) throw invalid;
      for (const [root, list] of Object.entries(sound)) {
        if (!/^[a-g][#b]?[0-8]$/.test(root)) throw invalid;
        validateList(list);
      }
    }
  }
  return p;
}

export function portablePacks(packs: SoundPack[], used: Set<string>) {
  return packs.filter(p => p.license === 'CC0-1.0').map(p => ({
    ...p,
    sounds: Object.fromEntries(Object.entries(p.sounds).filter(([key]) => used.has(soundName(p, key)))),
  })).filter(p => Object.keys(p.sounds).length > 0);
}

// Project packs shadow the entire matching version. Never merge licenses across sources.
export function activePacks(installed: SoundPack[], embedded: SoundPack[]) {
  const packs = new Map<string, SoundPack>();
  for (const pack of [...installed, ...embedded]) packs.set(pack.id + '@' + pack.version, pack);
  return [...packs.values()];
}
