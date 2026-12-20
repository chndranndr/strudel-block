import * as Blockly from 'blockly';
import { beforeAll, expect, it } from 'vitest';
import { BLOCK_TYPES, registerStudioBlocks } from './blocks.ts';
import { formatWorkspaceCode } from '../compiler/ast-to-code.ts';
import { compileWorkspaceToPattern } from '../compiler/ast-to-pattern.ts';
import { encodePcm16Wav } from '../audio/recorder.ts';
import { parsePack, portablePacks } from './sound-pack.ts';
import { setAvailableSounds } from './sound-library.ts';

beforeAll(registerStudioBlocks);

it('preserves a missing sound through save and re-share while exporting what plays', () => {
  const ws = new Blockly.Workspace();
  const root = ws.newBlock(BLOCK_TYPES.SONG_ROOT);
  const piano = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
  root.getInput('TRACKS')!.connection!.connect(piano.previousConnection!);
  const sound = 'pack_bells_v1_gong';
  for (const synth of ['sine', 'sawtooth', 'square', 'triangle']) {
    piano.setFieldValue(synth, 'INSTRUMENT');
    expect(compileWorkspaceToPattern(ws, { includeStepTicks: false }).queryArc(0, 1)[0]?.value.s).toBe(synth);
  }
  piano.setFieldValue(sound, 'INSTRUMENT');
  const copy = new Blockly.Workspace();
  Blockly.serialization.workspaces.load(Blockly.serialization.workspaces.save(ws), copy);
  expect(copy.getBlocksByType('melody_piano')[0]?.getFieldValue('INSTRUMENT')).toBe(sound);
  expect(formatWorkspaceCode(copy)).toContain('marimba');
  expect(compileWorkspaceToPattern(copy, { includeStepTicks: false }).queryArc(0, 1)[0]?.value.s).toBe('marimba');
  setAvailableSounds([sound]);
  expect(formatWorkspaceCode(copy)).toContain(sound);
  expect(formatWorkspaceCode(copy)).toContain('// Requires local samples: ' + sound);
  setAvailableSounds([]);
  copy.dispose();
  ws.dispose();
});

it('accepts local PCM and excludes private samples from portable projects', () => {
  const pcm = new Float32Array(32);
  const wav = btoa(String.fromCharCode(...new Uint8Array(encodePcm16Wav(pcm, pcm, 44100))));
  const pack = { v: 1, id: 'bells', version: 1, license: 'CC0-1.0', sounds: { gong: wav } };
  expect(parsePack(pack)).toEqual(pack);
  expect(portablePacks([parsePack(pack)], new Set(['pack_bells_v1_gong']))).toEqual([pack]);
  expect(portablePacks([parsePack({ ...pack, license: 'private' })], new Set(['pack_bells_v1_gong']))).toEqual([]);
  for (const bad of [{ _base: 'remote' }, { id: '../x' }, { sounds: { gong: 'AAAA' } }, { version: -1 }]) {
    expect(() => parsePack({ ...pack, ...bad })).toThrow();
  }
});

it('rejects duplicate IDs, foreign projects and oversized catalogs before playback', async () => {
  const { readProject } = await import('./portable-project.ts');
  const song = { v: 2, bpm: 120, workspace: {} };
  expect(readProject({ format: 'studio-1', song, packs: [] }).song).toEqual(song);
  expect(() => readProject({ format: 'studio-1', song, packs: Array(100).fill({}) })).toThrow();
  expect(() => readProject({ format: 'studio-1', song: { v: 20 }, packs: [] })).toThrow();
  expect(() => readProject({ format: 'other', song, packs: [] })).toThrow();
});

it('uses a percussion fallback in a drum row and restores its pack without editing the row', () => {
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const drum = ws.newBlock('studio_drums');
  root.getInput('TRACKS')!.connection!.connect(drum.previousConnection!);
  const sound = 'pack_house_v2_kick';
  drum.setFieldValue([{ sound, steps: [{ velocity: 1, chance: 1, length: 1 }] }], 'ROWS');
  expect(formatWorkspaceCode(ws)).toContain('s("bd")');
  expect(formatWorkspaceCode(ws)).not.toContain('s("hh")');
  setAvailableSounds([sound]);
  expect(formatWorkspaceCode(ws)).toContain(sound);
  setAvailableSounds([]);
  ws.dispose();
});

it('embeds only the referenced redistributable samples in a portable project', async () => {
  const { writeProject, readProject } = await import('./portable-project.ts');
  const pcm = new Float32Array(32);
  const wav = btoa(String.fromCharCode(...encodePcm16Wav(pcm, pcm, 44100)));
  const pack = parsePack({ v: 1, id: 'bells', version: 1, license: 'CC0-1.0', sounds: { gong: wav, bell: wav } });
  const block = { type: 'studio_roll', fields: { INSTRUMENT: 'pack_bells_v1_gong' } };
  const song = { v: 2 as const, bpm: 120, workspace: { blocks: { blocks: [block] } } };
  const result = writeProject(song, [pack]);
  const project = readProject(JSON.parse(await result.blob.text()));
  expect(Object.keys(project.packs[0]!.sounds)).toEqual(['gong']);
  expect(result.missing).toBe(false);
  expect(writeProject(song, []).missing).toBe(true);
  expect(() => readProject({ format: 'studio-1', song, packs: [pack, pack] })).toThrow();
});

it('keeps multisample roots and ordered variants together and rejects invalid nested clips', () => {
  const pcm = new Float32Array(32);
  const wav = btoa(String.fromCharCode(...encodePcm16Wav(pcm, pcm, 44100)));
  const sounds = { keys: { c3: [wav, wav], 'f#4': [wav] }, kick: [wav, wav] };
  const pack = { v: 1, id: 'band', version: 2, license: 'CC0-1.0', sounds };
  expect(portablePacks([parsePack(pack)], new Set(['pack_band_v2_keys']))[0]?.sounds)
    .toEqual({ keys: sounds.keys });
  for (const keys of [[], {}, { c4: [] }, { c4: [wav, 'bad'] }, { remote: [wav] },
    { c4: Array(65).fill(wav) }, [wav, ['bad']], { c4: wav }]) {
    expect(() => parsePack({ ...pack, sounds: { keys } })).toThrow();
  }
});

it('does not relicense private sounds when a project embeds the same pack version', async () => {
  const { activePacks } = await import('./sound-pack.ts');
  const pack = { v: 1, id: 'kit', version: 1, license: 'private', sounds: { bd: 'private', sd: 'original' } } as const;
  const project = { ...pack, license: 'CC0-1.0', sounds: { sd: 'embedded' } } as const;
  const used = new Set(['pack_kit_v1_bd', 'pack_kit_v1_sd']);
  expect(portablePacks(activePacks([pack], [project]), used)).toEqual([project]);
});

it('resolves bank recordings by local filename in manifest order and rejects missing or foreign resources', async () => {
  const { readBankFolder } = await import('./bank-folder.ts');
  const a = new File(['a'], 'a'.repeat(40) + '.wav');
  const b = new File(['b'], 'b'.repeat(40) + '.mp3');
  const id = 'bank_tidaldrummachines_RolandTR808_bd';
  const parse = (value: unknown) => readBankFolder([a, b, new File([
    JSON.stringify({ version: 1, sounds: { [id]: value } }),
  ], 'studio-banks.json')]);
  expect((await parse([b.name, a.name])).get(id)).toEqual([b, a]);
  expect((await parse({ c4: [a.name] })).get(id)).toEqual({ c4: [a] });
  for (const bad of [[], [a.name, '../bad.wav'], ['remote.wav'], { _base: [a.name] }]) {
    await expect(parse(bad)).rejects.toThrow();
  }
  const unsuffixed = 'bank_tidaldrummachines_OberheimDMX_';
  setAvailableSounds([id, unsuffixed]);
  const ws = new Blockly.Workspace();
  const root = ws.newBlock('song_root');
  const drums = ws.newBlock('studio_drums');
  root.getInput('TRACKS')!.connection!.connect(drums.previousConnection!);
  drums.setFieldValue([{ sound: id, steps: [{ velocity: 1, chance: 1, length: 1 }] }], 'ROWS');
  expect(formatWorkspaceCode(ws)).toContain('s("bd").bank("bank_tidaldrummachines_RolandTR808")');
  expect(compileWorkspaceToPattern(ws, { includeStepTicks: false }).queryArc(0, 1)[0]?.value)
    .toMatchObject({ s: 'bd', bank: 'bank_tidaldrummachines_RolandTR808' });
  drums.setFieldValue([{ sound: unsuffixed, steps: [{ velocity: 1, chance: 1, length: 1 }] }], 'ROWS');
  expect(compileWorkspaceToPattern(ws, { includeStepTicks: false }).queryArc(0, 1)[0]?.value.s).toBe(unsuffixed);
  expect(formatWorkspaceCode(ws)).toContain('s("' + unsuffixed + '")');
  setAvailableSounds([]);
  expect(formatWorkspaceCode(ws)).toContain('s("bd")');
  ws.dispose();
});

it('changes drum banks by instrument role even when the sample order differs', async () => {
  const { matchKit } = await import('./sound-library.ts');
  const kit = ['bank_tidaldrummachines_X_hh', 'bank_tidaldrummachines_X_cp', 'bank_tidaldrummachines_X_bd'];
  expect(matchKit('bd', kit)).toBe(kit[2]);
  expect(matchKit('clap', kit)).toBe(kit[1]);
  expect(matchKit('bank_tidaldrummachines_Y_hh', kit)).toBe(kit[0]);
  expect(matchKit('sd', kit)).toBe('sd');
});
