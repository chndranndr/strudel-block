import * as Blockly from 'blockly';
import { deflateSync, strToU8 } from 'fflate';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BPM } from '../audio/engine.ts';
import { BLOCK_TYPES, registerStudioBlocks } from './blocks.ts';
import { SONG_PRESETS } from './presets.ts';
import {
  AUTOSAVE_DEBOUNCE_MS,
  LATENCY_OFFSET_STORAGE_KEY,
  MAX_LATENCY_OFFSET_MS,
  MIN_LATENCY_OFFSET_MS,
  MISSIONS_STORAGE_KEY,
  STORAGE_KEY,
  URL_HASH_PREFIX,
  WorkspaceAutosaver,
  buildShareUrl,
  captureWorkspaceSongState,
  clampLatencyOffsetMs,
  clampStudioBpm,
  clearCompletedMissionIds,
  decodeSongFromHash,
  encodeSongToHash,
  loadCompletedMissionIds,
  loadLatencyOffsetMs,
  loadSongFromLocalStorage,
  saveCompletedMissionIds,
  saveLatencyOffsetMs,
  saveSongToLocalStorage,
  validateStoredSongState,
  type StorageLike,
  type StoredSongState,
} from './storage.ts';

beforeAll(() => {
  registerStudioBlocks();
});

afterEach(() => {
  vi.useRealTimers();
});

function createMemoryStorage(): StorageLike & { store: Map<string, string> } {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe('Persistence & URL Hash Sharing', () => {
  it('encodes and decodes full workspaces (including 16-step grids & holds) via compressed URL hash', () => {
    const ws = new Blockly.Workspace();
    const root = ws.newBlock(BLOCK_TYPES.SONG_ROOT);
    const drums = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    const sixteenGrid = [
      [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0],
      [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1],
      [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    ];
    drums.setFieldValue(sixteenGrid, 'GRID');

    const melody = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
    melody.setFieldValue('kalimba', 'INSTRUMENT');
    melody.setFieldValue(['c4', '-', 'e4', '-', 'g4', '-', '~', 'a4'], 'NOTES');

    root.getInput('TRACKS')!.connection!.connect(drums.previousConnection!);
    drums.nextConnection!.connect(melody.previousConnection!);

    const state = captureWorkspaceSongState(ws, 132);
    const hash = encodeSongToHash(state);
    expect(hash.startsWith(URL_HASH_PREFIX)).toBe(true);

    const decoded = decodeSongFromHash(hash);
    expect(decoded).not.toBeNull();
    expect(decoded?.bpm).toBe(132);
    expect(decoded?.v).toBe(2);

    const restoredWs = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(decoded!.workspace, restoredWs);
    expect(
      restoredWs.getBlocksByType(BLOCK_TYPES.DRUM_GRID)[0]?.getFieldValue('GRID'),
    ).toEqual(sixteenGrid);
    expect(
      restoredWs.getBlocksByType(BLOCK_TYPES.MELODY_PIANO)[0]?.getFieldValue('NOTES'),
    ).toEqual(['c4', '-', 'e4', '-', 'g4', '-', '~', 'a4']);
    expect(
      buildShareUrl(state, 'https://example.com/studio/#s=old'),
    ).toBe(`https://example.com/studio/${hash}`);
  });

  it('rejects malformed, corrupt, oversized, unknown-block, and deeply nested hashes safely', () => {
    expect(decodeSongFromHash('')).toBeNull();
    expect(decodeSongFromHash('#other=123')).toBeNull();
    expect(decodeSongFromHash('#s=!!!not-base64!!!')).toBeNull();
    expect(decodeSongFromHash('#s=eJz_corrupt_bytes')).toBeNull();
    expect(decodeSongFromHash('#s=' + 'a'.repeat(20_000))).toBeNull();

    // Valid compressed JSON with unknown block type
    const malicious = {
      v: 1,
      bpm: 120,
      workspace: {
        blocks: {
          languageVersion: 0,
          blocks: [{ type: 'evil_script_block' }],
        },
      },
    };
    expect(() => encodeSongToHash(malicious as unknown as StoredSongState)).toThrow();

    // Also test direct hash payload bypassing encodeSongToHash
    expect(
      decodeSongFromHash(
        buildRawHash({
          v: 1,
          bpm: 120,
          workspace: { blocks: { blocks: [{ type: 'unknown_block' }] } },
        }),
      ),
    ).toBeNull();

    // Deeply nested chain > MAX_BLOCK_NESTING_DEPTH
    let node: Record<string, unknown> = { type: BLOCK_TYPES.SOUND_FX };
    for (let i = 0; i < 70; i++) {
      node = {
        type: BLOCK_TYPES.REVERSE_MODIFIER,
        inputs: { BODY: { block: node } },
      };
    }
    expect(
      decodeSongFromHash(
        buildRawHash({
          v: 1,
          bpm: 120,
          workspace: { blocks: { blocks: [node] } },
        }),
      ),
    ).toBeNull();
  });

  it('clamps BPM cleanly and handles localStorage round-trips and quota/corruption failures', () => {
    expect(clampStudioBpm(10)).toBe(60);
    expect(clampStudioBpm(500)).toBe(150);
    expect(clampStudioBpm(Number.NaN)).toBe(DEFAULT_BPM);
    expect(clampStudioBpm(108.6)).toBe(109);

    const mem = createMemoryStorage();
    const preset = SONG_PRESETS[1]!;
    const ok = saveSongToLocalStorage(
      { v: 1, bpm: preset.bpm, workspace: preset.workspace },
      mem,
    );
    expect(ok).toBe(true);

    const loaded = loadSongFromLocalStorage(mem);
    expect(loaded).toEqual({ v: 2, bpm: preset.bpm, workspace: preset.workspace });

    // Corrupt localStorage value returns null
    mem.store.set(STORAGE_KEY, '{corrupt json');
    expect(loadSongFromLocalStorage(mem)).toBeNull();

    // QuotaExceededError returns false instead of throwing
    const throwingStorage: StorageLike = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(
      saveSongToLocalStorage(
        { v: 1, bpm: 120, workspace: preset.workspace },
        throwingStorage,
      ),
    ).toBe(false);
  });

  it.each(['QuotaExceededError', 'SecurityError'])(
    'reports failed %s saves without losing the last good state or current edits',
    (errorName) => {
      const ws = new Blockly.Workspace();
      const fx = ws.newBlock(BLOCK_TYPES.SOUND_FX);
      const storage = createMemoryStorage();
      const onSaved = vi.fn();
      const onSaveFailed = vi.fn();
      let bpm = 80;
      const saver = new WorkspaceAutosaver(ws, {
        storage, getBpm: () => bpm, onSaved, onSaveFailed,
      });
      try {
        expect(saver.saveNow()?.bpm).toBe(80);
        const previous = storage.getItem(STORAGE_KEY);
        bpm = 120;
        fx.setFieldValue('cat', 'SOUND');
        vi.spyOn(storage, 'setItem').mockImplementationOnce(() => {
          throw new DOMException('Write refused', errorName);
        });
        expect(saver.saveNow()).toBeNull();
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(onSaveFailed).toHaveBeenCalledOnce();
        expect(storage.getItem(STORAGE_KEY)).toBe(previous);
        expect(fx.getFieldValue('SOUND')).toBe('cat');

        // Retry captures what is on screen now, not a stale failed snapshot.
        bpm = 126;
        const latest = captureWorkspaceSongState(ws, bpm);
        expect(saver.saveNow()).toEqual(latest);
        expect(onSaved).toHaveBeenCalledTimes(2);
        expect(onSaved).toHaveBeenLastCalledWith(latest);
        expect(loadSongFromLocalStorage(storage)).toEqual(latest);
      } finally {
        saver.dispose();
        ws.dispose();
      }
    },
  );

  it('debounces WorkspaceAutosaver writes and ignores UI/drag events', async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const ws = new Blockly.Workspace();
    const mem = createMemoryStorage();
    let bpm = 124;

    const fx = ws.newBlock(BLOCK_TYPES.SOUND_FX);
    vi.advanceTimersByTime(0);

    const autosaver = new WorkspaceAutosaver(ws, {
      storage: mem,
      getBpm: () => bpm,
    });

    // Editing a block field triggers debounced autosave after 500ms
    fx.setFieldValue('cat', 'SOUND');
    vi.advanceTimersByTime(0);
    expect(mem.getItem(STORAGE_KEY)).toBeNull();

    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS - 1);
    expect(mem.getItem(STORAGE_KEY)).toBeNull();

    vi.advanceTimersByTime(1);
    const saved = loadSongFromLocalStorage(mem);
    expect(saved?.bpm).toBe(124);

    // UI event must not wipe or re-trigger after save
    bpm = 140;
    ws.fireChangeListener(new Blockly.Events.ViewportChange(0, 0, 1, ws.id));
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS + 50);
    expect(loadSongFromLocalStorage(mem)?.bpm).toBe(124);

    autosaver.dispose();
  });

  it('clamps and persists Bluetooth latency offset safely across storage errors', () => {
    expect(MIN_LATENCY_OFFSET_MS).toBe(-50);
    expect(MAX_LATENCY_OFFSET_MS).toBe(250);
    expect(clampLatencyOffsetMs(-200)).toBe(-50);
    expect(clampLatencyOffsetMs(500)).toBe(250);
    expect(clampLatencyOffsetMs(Number.NaN)).toBe(0);
    expect(clampLatencyOffsetMs(37.4)).toBe(37);

    const mem = createMemoryStorage();
    expect(loadLatencyOffsetMs(mem)).toBe(0);

    expect(saveLatencyOffsetMs(90, mem)).toBe(true);
    expect(mem.getItem(LATENCY_OFFSET_STORAGE_KEY)).toBe('90');
    expect(loadLatencyOffsetMs(mem)).toBe(90);

    // Clamps out-of-range inputs when saving or restoring corrupted entries
    expect(saveLatencyOffsetMs(400, mem)).toBe(true);
    expect(loadLatencyOffsetMs(mem)).toBe(250);

    mem.store.set(LATENCY_OFFSET_STORAGE_KEY, 'not-a-number');
    expect(loadLatencyOffsetMs(mem)).toBe(0);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(saveLatencyOffsetMs(40, throwingStorage)).toBe(false);
    expect(loadLatencyOffsetMs(throwingStorage)).toBe(0);
  });

  it('persists and allowlists completed mission IDs safely across corrupt or failing storage', () => {
    const mem = createMemoryStorage();
    expect(Array.from(loadCompletedMissionIds(mem))).toEqual([]);

    expect(
      saveCompletedMissionIds(['beat-maker', 'unknown-id', 'beat-maker', 'speed-wizard'], mem),
    ).toBe(true);
    expect(JSON.parse(mem.getItem(MISSIONS_STORAGE_KEY) ?? '[]')).toEqual([
      'beat-maker',
      'speed-wizard',
    ]);

    const loaded = loadCompletedMissionIds(mem);
    expect(loaded.has('beat-maker')).toBe(true);
    expect(loaded.has('speed-wizard')).toBe(true);
    expect(loaded.size).toBe(2);

    mem.store.set(MISSIONS_STORAGE_KEY, JSON.stringify(['bogus', 123, 'storyteller']));
    expect(Array.from(loadCompletedMissionIds(mem))).toEqual(['storyteller']);

    mem.store.set(MISSIONS_STORAGE_KEY, '{invalid json');
    expect(Array.from(loadCompletedMissionIds(mem))).toEqual([]);

    clearCompletedMissionIds(mem);
    expect(mem.getItem(MISSIONS_STORAGE_KEY)).toBeNull();

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(saveCompletedMissionIds(['beat-maker'], throwingStorage)).toBe(false);
    expect(Array.from(loadCompletedMissionIds(throwingStorage))).toEqual([]);
    expect(() => clearCompletedMissionIds(throwingStorage)).not.toThrow();
  });
});

function buildRawHash(payload: unknown): string {
  const deflated = deflateSync(strToU8(JSON.stringify(payload)), { level: 9 });
  let binary = '';
  for (let i = 0; i < deflated.length; i++) {
    binary += String.fromCharCode(deflated[i]!);
  }
  const b64url = btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `#s=${b64url}`;
}

it('never emits a link whose song exceeds the decoder size limit', () => {
  const workspace = { ...SONG_PRESETS[0]!.workspace, extra: 'a'.repeat(200_001) };
  expect(() => encodeSongToHash({ v: 1, bpm: 120, workspace })).toThrow();
});

it('rejects invalid row state before Blockly can substitute a default rhythm', () => {
  const blocks = [{ type: 'studio_drums', fields: { ROWS: [{ sound: 'unknown', steps: [null] }] } }];
  expect(validateStoredSongState({ blocks: { blocks } })).toBeNull();
  expect(validateStoredSongState({ blocks: { blocks: [] } })?.v).toBe(2);
});
