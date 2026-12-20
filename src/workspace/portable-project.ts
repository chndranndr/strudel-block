import { validateStoredSongState, type StoredSongState } from './storage.ts';
import { parsePack, portablePacks, type SoundPack } from './sound-pack.ts';

export const PROJECT_LIMIT = 24 * 1024 * 1024;

export function readProject(raw: unknown) {
  const p = raw as { format: string; song: unknown; packs: unknown[] };
  const song = validateStoredSongState(p?.song);
  if (!song || p.format !== 'studio-1' || !Array.isArray(p.packs) || p.packs.length > 32 ||
      JSON.stringify(p).length > PROJECT_LIMIT) throw new Error('Invalid Studio project');
  const packs = p.packs.map(parsePack);
  if (new Set(packs.map(packKey)).size !== packs.length) throw new Error('Duplicate pack version');
  return { song, packs };
}

export function packKey(p: SoundPack) {
  return p.id + '@' + p.version;
}

export function writeProject(song: StoredSongState, packs: SoundPack[]) {
  const used = new Set<string>();
  JSON.stringify(song.workspace, (_key, value) => {
    if (typeof value === 'string' && (value.startsWith('pack_') || value.startsWith('bank_'))) used.add(value);
    return value;
  });
  const selected = portablePacks(packs, used);
  const data = { format: 'studio-1', song, packs: selected };
  readProject(data);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  if (blob.size > PROJECT_LIMIT) throw new Error('Project exceeds 24 MiB');
  return { blob, missing: used.size > selected.reduce((n, p) => n + Object.keys(p.sounds).length, 0) };
}

export async function accessPacks(update?: SoundPack | string): Promise<SoundPack[]> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('studio-sounds', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('packs');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<SoundPack[]>((resolve, reject) => {
      const tx = db.transaction('packs', update ? 'readwrite' : 'readonly');
      const store = tx.objectStore('packs');
      if (typeof update === 'string') store.delete(update);
      else if (update) store.add(update, packKey(update));
      const request = store.getAll();
      let result: SoundPack[] = [];
      request.onsuccess = () => {
        try {
          if (request.result.length > 32 || JSON.stringify(request.result).length > PROJECT_LIMIT) {
            throw new Error('Pack library is full');
          }
          result = request.result.map(parsePack);
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error('Pack storage unavailable'));
    });
  } finally {
    db.close();
  }
}
