import { isPackSound } from './sound-library.ts';

export type FolderBank = File[] | Record<string, File[]>;

// Only File objects selected in the picker can be registered. Never resolve a path or a URL.
export async function readBankFolder(files: File[]) {
  const invalid = new Error('Choose the complete verified Strudel banks folder.');
  const index = new Map(files.map(file => [file.name, file]));
  const manifest = index.get('studio-banks.json');
  if (!manifest || manifest.size > 1024 * 1024 || files.length > 6000 || index.size !== files.length) throw invalid;
  const data = JSON.parse(await manifest.text());
  const object = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;
  if (data?.version !== 1 || !object(data.sounds) || Object.keys(data.sounds).length > 1000) throw invalid;
  let clips = 0;
  const list = (value: unknown) => {
    if (!Array.isArray(value) || !value.length || value.length > 256) throw invalid;
    return value.map(name => {
      if (typeof name !== 'string' || !/^[a-f0-9]{40}\.(wav|mp3|ogg)$/.test(name)) throw invalid;
      const file = index.get(name);
      if (!file || !file.size || file.size > 128 * 1024 * 1024 || ++clips > 6000) throw invalid;
      return file;
    });
  };
  const banks = new Map<string, FolderBank>();
  for (const [name, value] of Object.entries(data.sounds)) {
    if (!isPackSound(name) || !name.startsWith('bank_')) throw invalid;
    if (Array.isArray(value)) banks.set(name, list(value));
    else {
      if (!object(value)) throw invalid;
      banks.set(name, Object.fromEntries(Object.entries(value).map(([pitch, entries]) => {
        if (!/^[a-g][#b]?[0-9]$/.test(pitch)) throw invalid;
        return [pitch, list(entries)];
      })));
    }
  }
  return banks;
}
