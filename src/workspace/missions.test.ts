import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it } from 'vitest';
import { BLOCK_TYPES, registerStudioBlocks } from './blocks.ts';
import {
  STUDIO_MISSIONS,
  collectConnectedBlocks,
  evaluateMissions,
  type MissionId,
} from './missions.ts';

beforeAll(() => {
  registerStudioBlocks();
});

function createRoot(ws: Blockly.Workspace): Blockly.Block {
  return ws.newBlock(BLOCK_TYPES.SONG_ROOT);
}

function attachNext(first: Blockly.Block, next: Blockly.Block): void {
  first.nextConnection!.connect(next.previousConnection!);
}

function attachInput(parent: Blockly.Block, inputName: string, child: Blockly.Block): void {
  parent.getInput(inputName)!.connection!.connect(child.previousConnection!);
}

function createActiveDrums(ws: Blockly.Workspace, steps: 8 | 16 = 8): Blockly.Block {
  const drums = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
  const kick = Array.from({ length: steps }, (_, i) => (i === 0 ? 1 : 0));
  const empty = Array.from({ length: steps }, () => 0);
  drums.setFieldValue([kick, empty, empty], 'GRID');
  return drums;
}

function createActiveMelody(
  ws: Blockly.Workspace,
  notes: string[] = ['c4', 'e4', 'g4', 'a4', 'g4', 'e4', 'd4', '~'],
): Blockly.Block {
  const melody = ws.newBlock(BLOCK_TYPES.MELODY_PIANO);
  melody.setFieldValue(notes, 'NOTES');
  return melody;
}

describe('Phase 4 Guided Missions Evaluator', () => {
  it('defines 6 unique missions and ignores disconnected, disabled, or empty blocks', () => {
    expect(STUDIO_MISSIONS).toHaveLength(6);

    const ws = new Blockly.Workspace();
    // Floating blocks disconnected from song_root
    attachInput(ws.newBlock(BLOCK_TYPES.SPEED_MODIFIER), 'BODY', createActiveDrums(ws));
    createActiveMelody(ws);

    // Connected song_root containing only an empty drum grid, empty melody, and disabled effect
    const root = createRoot(ws);
    const emptyDrums = ws.newBlock(BLOCK_TYPES.DRUM_GRID);
    emptyDrums.setFieldValue(
      [
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
      ],
      'GRID',
    );
    const emptyMelody = createActiveMelody(ws, ['-', '-', '~', '~', '~', '~', '~', '~']);
    const disabledEcho = ws.newBlock(BLOCK_TYPES.ROBOT_ECHO);
    disabledEcho.setDisabledReason(true, 'manual');
    const fx = ws.newBlock(BLOCK_TYPES.SOUND_FX);
    attachInput(disabledEcho, 'BODY', fx);

    attachInput(root, 'TRACKS', emptyDrums);
    attachNext(emptyDrums, emptyMelody);
    attachNext(emptyMelody, disabledEcho);

    const statuses = evaluateMissions(ws);
    expect(statuses.every((s) => !s.matchedNow && !s.completed)).toBe(true);
    expect(collectConnectedBlocks(ws).map((b) => b.type)).not.toContain(
      BLOCK_TYPES.ROBOT_ECHO,
    );
  });

  it('evaluates Beat Maker, Speed Wizard, and Storyteller missions accurately', () => {
    const ws = new Blockly.Workspace();
    const root = createRoot(ws);
    const speed = ws.newBlock(BLOCK_TYPES.SPEED_MODIFIER);
    const drums = createActiveDrums(ws, 8);
    attachInput(speed, 'BODY', drums);

    const order = ws.newBlock(BLOCK_TYPES.PLAY_IN_ORDER);
    const melodyA = createActiveMelody(ws);
    attachInput(order, 'PARTS', melodyA);

    attachInput(root, 'TRACKS', speed);
    attachNext(speed, order);

    // Play One After Another only has 1 part so far -> storyteller not yet matched
    const partial = evaluateMissions(ws);
    const findStatus = (list: typeof partial, id: MissionId) =>
      list.find((m) => m.definition.id === id)!;

    expect(findStatus(partial, 'beat-maker').matchedNow).toBe(true);
    expect(findStatus(partial, 'speed-wizard').matchedNow).toBe(true);
    expect(findStatus(partial, 'storyteller').matchedNow).toBe(false);

    // Add second part inside Play One After Another -> storyteller matches
    attachNext(melodyA, createActiveMelody(ws, ['g4', 'e4', 'c4', '~']));
    const full = evaluateMissions(ws);
    expect(findStatus(full, 'storyteller').matchedNow).toBe(true);
  });

  it('evaluates Rhythm Pro, Surprise Twist, and Studio Producer and retains prior badges', () => {
    // 1. Rhythm Pro via sustained Hold ('-') following a note
    const holdWs = new Blockly.Workspace();
    const root1 = createRoot(holdWs);
    attachInput(root1, 'TRACKS', createActiveMelody(holdWs, ['c4', '-', 'e4', '~']));
    const holdStatus = evaluateMissions(holdWs).find(
      (m) => m.definition.id === 'rhythm-pro',
    );
    expect(holdStatus?.matchedNow).toBe(true);

    // 2. Rhythm Pro via 1/16 drum grid + Surprise Twist + Studio Producer
    const ws2 = new Blockly.Workspace();
    const root2 = createRoot(ws2);
    const drums16 = createActiveDrums(ws2, 16);
    const reverse = ws2.newBlock(BLOCK_TYPES.REVERSE_MODIFIER);
    attachInput(reverse, 'BODY', drums16);

    const filter = ws2.newBlock(BLOCK_TYPES.COZY_FILTER);
    const fx = ws2.newBlock(BLOCK_TYPES.SOUND_FX);
    attachInput(filter, 'BODY', fx);

    attachInput(root2, 'TRACKS', reverse);
    attachNext(reverse, filter);

    const prior = new Set<MissionId>(['beat-maker']);
    const results = evaluateMissions(ws2, prior);
    const map = new Map(results.map((r) => [r.definition.id, r]));

    expect(map.get('beat-maker')?.matchedNow).toBe(false);
    expect(map.get('beat-maker')?.completed).toBe(true);
    expect(map.get('rhythm-pro')?.completed).toBe(true);
    expect(map.get('surprise-twist')?.completed).toBe(true);
    expect(map.get('studio-producer')?.completed).toBe(true);
    expect(map.get('speed-wizard')?.completed).toBe(false);
  });
});

it('recognizes the new editors while ignoring muted drum rows', () => {
  const ws = new Blockly.Workspace();
  const drums = ws.newBlock('studio_drums');
  const roll = ws.newBlock('studio_roll');
  attachInput(createRoot(ws), 'TRACKS', drums);
  attachNext(drums, roll);
  const matched = () => evaluateMissions(ws).find(m => m.definition.id === 'beat-maker')!.matchedNow;
  expect(matched()).toBe(true);
  drums.setFieldValue([{ sound: 'hh', mute: true, steps: [{ velocity: 1, chance: 1, length: 1 }] }], 'ROWS');
  expect(matched()).toBe(false);
  ws.dispose();
});

it('follows referenced motifs and ignores tracks muted by solo', () => {
  const ws = new Blockly.Workspace();
  const motif = ws.newBlock('studio_define');
  attachInput(motif, 'BODY', createActiveDrums(ws));
  const a = ws.newBlock('studio_track');
  const b = ws.newBlock('studio_track');
  attachInput(createRoot(ws), 'TRACKS', a);
  attachNext(a, b);
  attachInput(a, 'BODY', ws.newBlock('studio_use'));
  attachInput(b, 'BODY', createActiveMelody(ws));
  const matched = () => evaluateMissions(ws).find(m => m.definition.id === 'beat-maker')!.matchedNow;
  expect(matched()).toBe(true);
  b.setFieldValue('solo', 'MODE');
  expect(matched()).toBe(false);
  ws.dispose();
});
