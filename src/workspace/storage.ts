import { validateRows } from './field-rows.ts';
import * as Blockly from 'blockly';
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import { DEFAULT_BPM } from '../audio/engine.ts';
import {
  type DraggableWorkspaceLike,
  shouldRecompileForEvent,
} from '../compiler/ast-to-pattern.ts';
import { BLOCK_TYPES, CORE_BLOCK_TYPES } from './blocks.ts';
import { VALID_MISSION_IDS, type MissionId } from './missions.ts';

export const STORAGE_KEY = 'strudel-block-studio:workspace:v1';
export const MISSIONS_STORAGE_KEY = 'strudel-block-studio:missions:v1';
export const LATENCY_OFFSET_STORAGE_KEY = 'strudel-block-studio:latency-offset-ms:v1';
export const MIN_LATENCY_OFFSET_MS = -50;
export const MAX_LATENCY_OFFSET_MS = 250;
export const URL_HASH_PREFIX = '#s=';
export const MIN_STUDIO_BPM = 60;
export const MAX_STUDIO_BPM = 150;
export const MAX_ENCODED_HASH_LENGTH = 16_384;
export const MAX_DECOMPRESSED_JSON_BYTES = 200_000;
export const MAX_BLOCK_NESTING_DEPTH = 64;
export const AUTOSAVE_DEBOUNCE_MS = 500;

const VALID_BLOCK_TYPES = new Set<string>(CORE_BLOCK_TYPES);

export interface StoredSongState {
  v: 1 | 2;
  bpm: number;
  workspace: Record<string, unknown>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function clampStudioBpm(bpm: unknown): number {
  if (typeof bpm !== 'number' || !Number.isFinite(bpm)) {
    return DEFAULT_BPM;
  }
  return Math.max(MIN_STUDIO_BPM, Math.min(MAX_STUDIO_BPM, Math.round(bpm)));
}

export function clampLatencyOffsetMs(offsetMs: unknown): number {
  if (typeof offsetMs !== 'number' || !Number.isFinite(offsetMs)) {
    return 0;
  }
  return Math.max(
    MIN_LATENCY_OFFSET_MS,
    Math.min(MAX_LATENCY_OFFSET_MS, Math.round(offsetMs)),
  );
}

function isValidBlockNode(node: unknown, depth: number): boolean {
  if (depth > MAX_BLOCK_NESTING_DEPTH || !isPlainObject(node)) {
    return false;
  }

  if (typeof node.type !== 'string' || !VALID_BLOCK_TYPES.has(node.type)) {
    return false;
  }

  if (node.fields !== undefined && !isPlainObject(node.fields)) {
    return false;
  }

  if (isPlainObject(node.fields) && 'ROWS' in node.fields &&
      !validateRows(node.fields.ROWS, node.type === BLOCK_TYPES.PIANO_ROLL)) return false;

  if (node.inputs !== undefined) {
    if (!isPlainObject(node.inputs)) {
      return false;
    }
    for (const inputVal of Object.values(node.inputs)) {
      if (!isPlainObject(inputVal)) {
        return false;
      }
      if (inputVal.block !== undefined && !isValidBlockNode(inputVal.block, depth + 1)) {
        return false;
      }
      if (inputVal.shadow !== undefined && !isValidBlockNode(inputVal.shadow, depth + 1)) {
        return false;
      }
    }
  }

  if (node.next !== undefined) {
    if (!isPlainObject(node.next)) {
      return false;
    }
    if (node.next.block !== undefined && !isValidBlockNode(node.next.block, depth + 1)) {
      return false;
    }
    if (node.next.shadow !== undefined && !isValidBlockNode(node.next.shadow, depth + 1)) {
      return false;
    }
  }

  return true;
}

export function validateStoredSongState(raw: unknown): StoredSongState | null {
  if (!isPlainObject(raw)) {
    return null;
  }

  let candidateWorkspace: unknown;
  let candidateBpm: unknown = DEFAULT_BPM;

  if ((raw.v === 1 || raw.v === 2) && 'workspace' in raw) {
    candidateWorkspace = raw.workspace;
    candidateBpm = raw.bpm;
  } else if ('blocks' in raw && !('v' in raw)) {
    candidateWorkspace = raw;
  } else {
    return null;
  }

  if (!isPlainObject(candidateWorkspace)) {
    return null;
  }

  if ('blocks' in candidateWorkspace) {
    const blocksEnvelope = candidateWorkspace.blocks;
    if (!isPlainObject(blocksEnvelope)) {
      return null;
    }
    if (blocksEnvelope.blocks !== undefined) {
      if (!Array.isArray(blocksEnvelope.blocks)) {
        return null;
      }
      for (const topBlock of blocksEnvelope.blocks) {
        if (!isValidBlockNode(topBlock, 0)) {
          return null;
        }
      }
    }
  }

  return {
    v: 2,
    bpm: clampStudioBpm(candidateBpm),
    workspace: candidateWorkspace,
  };
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUint8(encoded: string): Uint8Array | null {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  const standard = encoded.replace(/-/g, '+').replace(/_/g, '/');
  if (standard.length % 4 === 1) {
    return null;
  }
  const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function encodeSongToHash(state: StoredSongState): string {
  const validated = validateStoredSongState(state);
  if (!validated) {
    throw new Error('Cannot encode invalid song state');
  }
  const json = JSON.stringify(validated);
  const bytes = strToU8(json);
  if (bytes.length > MAX_DECOMPRESSED_JSON_BYTES) throw new Error('Song exceeds share size limit');
  const hash = URL_HASH_PREFIX + uint8ToBase64Url(deflateSync(bytes, { level: 9 }));
  if (hash.length > MAX_ENCODED_HASH_LENGTH) throw new Error('Song exceeds link size limit');
  return hash;
}

export function decodeSongFromHash(hash: string): StoredSongState | null {
  if (typeof hash !== 'string' || hash.length === 0 || hash.length > MAX_ENCODED_HASH_LENGTH) {
    return null;
  }

  let payload: string | null = null;
  if (hash.startsWith(URL_HASH_PREFIX)) {
    payload = hash.slice(URL_HASH_PREFIX.length);
  } else if (hash.startsWith('s=')) {
    payload = hash.slice(2);
  }

  if (!payload) {
    return null;
  }

  const compressed = base64UrlToUint8(payload);
  if (!compressed) {
    return null;
  }

  try {
    const inflated = inflateSync(compressed, { out: new Uint8Array(MAX_DECOMPRESSED_JSON_BYTES + 1) });
    if (inflated.byteLength > MAX_DECOMPRESSED_JSON_BYTES) {
      return null;
    }
    const parsed: unknown = JSON.parse(strFromU8(inflated));
    return validateStoredSongState(parsed);
  } catch {
    return null;
  }
}

export function buildShareUrl(state: StoredSongState, currentHref: string): string {
  const hash = encodeSongToHash(state);
  const hashIndex = currentHref.indexOf('#');
  const base = hashIndex === -1 ? currentHref : currentHref.slice(0, hashIndex);
  return `${base}${hash}`;
}

function resolveDefaultStorage(storage?: StorageLike): StorageLike | null {
  if (storage) {
    return storage;
  }
  if (typeof globalThis === 'undefined') {
    return null;
  }
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function saveSongToLocalStorage(
  state: StoredSongState,
  storage?: StorageLike,
): boolean {
  const target = resolveDefaultStorage(storage);
  const validated = validateStoredSongState(state);
  if (!target || !validated) {
    return false;
  }
  try {
    target.setItem(STORAGE_KEY, JSON.stringify(validated));
    return true;
  } catch {
    return false;
  }
}

export function loadSongFromLocalStorage(storage?: StorageLike): StoredSongState | null {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return null;
  }
  try {
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return validateStoredSongState(parsed);
  } catch {
    return null;
  }
}

export function clearSavedSong(storage?: StorageLike): void {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return;
  }
  try {
    target.removeItem?.(STORAGE_KEY);
  } catch {
    // Ignore storage access errors in locked-down browsers
  }
}

export function saveLatencyOffsetMs(
  offsetMs: number,
  storage?: StorageLike,
): boolean {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return false;
  }
  try {
    target.setItem(LATENCY_OFFSET_STORAGE_KEY, String(clampLatencyOffsetMs(offsetMs)));
    return true;
  } catch {
    return false;
  }
}

export function loadLatencyOffsetMs(storage?: StorageLike): number {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return 0;
  }
  try {
    const raw = target.getItem(LATENCY_OFFSET_STORAGE_KEY);
    if (!raw) {
      return 0;
    }
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampLatencyOffsetMs(parsed) : 0;
  } catch {
    return 0;
  }
}

export function loadCompletedMissionIds(storage?: StorageLike): Set<MissionId> {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return new Set();
  }
  try {
    const raw = target.getItem(MISSIONS_STORAGE_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    const result = new Set<MissionId>();
    for (const entry of parsed) {
      if (typeof entry === 'string' && VALID_MISSION_IDS.has(entry as MissionId)) {
        result.add(entry as MissionId);
      }
    }
    return result;
  } catch {
    return new Set();
  }
}

export function saveCompletedMissionIds(
  ids: Iterable<string>,
  storage?: StorageLike,
): boolean {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return false;
  }
  const filtered: MissionId[] = [];
  const seen = new Set<MissionId>();
  for (const id of ids) {
    if (VALID_MISSION_IDS.has(id as MissionId) && !seen.has(id as MissionId)) {
      const validId = id as MissionId;
      seen.add(validId);
      filtered.push(validId);
    }
  }
  try {
    target.setItem(MISSIONS_STORAGE_KEY, JSON.stringify(filtered));
    return true;
  } catch {
    return false;
  }
}

export function clearCompletedMissionIds(storage?: StorageLike): void {
  const target = resolveDefaultStorage(storage);
  if (!target) {
    return;
  }
  try {
    target.removeItem?.(MISSIONS_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in locked-down browsers
  }
}

export function captureWorkspaceSongState(
  workspace: Blockly.Workspace,
  bpm: number,
): StoredSongState {
  const serialized = Blockly.serialization.workspaces.save(workspace) as Record<
    string,
    unknown
  >;
  return {
    v: 2,
    bpm: clampStudioBpm(bpm),
    workspace: serialized,
  };
}

export interface WorkspaceAutosaverOptions {
  debounceMs?: number;
  storage?: StorageLike;
  getBpm: () => number;
  onSaved?: (state: StoredSongState) => void;
  onSaveFailed?: () => void;
}

/**
 * Listens for structural/field workspace changes (ignoring UI & active drag events)
 * and persists serialized workspace JSON + BPM to localStorage on idle.
 */
export class WorkspaceAutosaver {
  private readonly workspace: Blockly.Workspace;
  private readonly debounceMs: number;
  private readonly storage?: StorageLike;
  private readonly getBpm: () => number;
  private readonly onSaved?: (state: StoredSongState) => void;
  private readonly onSaveFailed?: () => void;
  private readonly listener: (event: Blockly.Events.Abstract) => void;
  private timerId: ReturnType<typeof setTimeout> | null = null;

  constructor(workspace: Blockly.Workspace, options: WorkspaceAutosaverOptions) {
    this.workspace = workspace;
    this.debounceMs = options.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
    this.storage = options.storage;
    this.getBpm = options.getBpm;
    this.onSaved = options.onSaved;
    this.onSaveFailed = options.onSaveFailed;

    this.listener = (event) => {
      const draggable = this.workspace as unknown as DraggableWorkspaceLike;
      if (!shouldRecompileForEvent(event, draggable)) {
        return;
      }
      this.scheduleSave();
    };
    this.workspace.addChangeListener(this.listener);
  }

  scheduleSave(): void {
    this.clearPendingTimer();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      this.saveNow();
    }, this.debounceMs);
  }

  saveNow(): StoredSongState | null {
    this.clearPendingTimer();
    const state = captureWorkspaceSongState(this.workspace, this.getBpm());
    if (!saveSongToLocalStorage(state, this.storage)) {
      this.onSaveFailed?.();
      return null;
    }
    this.onSaved?.(state);
    return state;
  }

  dispose(): void {
    this.clearPendingTimer();
    this.workspace.removeChangeListener(this.listener);
  }

  private clearPendingTimer(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }
}
