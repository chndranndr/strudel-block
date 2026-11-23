import * as Blockly from 'blockly';
import { BLOCK_TYPES } from './blocks.ts';
import { normalizeDrumGrid } from './field-drum-grid.ts';
import {
  HOLD_TOKEN,
  REST_TOKEN,
  normalizeMelodyNotes,
} from './field-mini-piano.ts';

export type MissionId =
  | 'beat-maker'
  | 'speed-wizard'
  | 'storyteller'
  | 'rhythm-pro'
  | 'surprise-twist'
  | 'studio-producer';

export interface MissionDefinition {
  id: MissionId;
  badge: string;
  title: string;
  goal: string;
  hint: string;
}

export interface MissionStatus {
  definition: MissionDefinition;
  matchedNow: boolean;
  completed: boolean;
}

export const STUDIO_MISSIONS: readonly MissionDefinition[] = [
  {
    id: 'beat-maker',
    badge: '🥁',
    title: 'Beat Maker',
    goal: 'Layer a Drum Beat and a Melody inside When Play Pressed.',
    hint: 'Drag a Drum Beat and a Melody block under When Play Pressed.',
  },
  {
    id: 'speed-wizard',
    badge: '⚡',
    title: 'Speed Wizard',
    goal: 'Wrap a beat, melody, or sound inside a Speed block.',
    hint: 'Find Speed 2x Faster / Slower in Music Magic.',
  },
  {
    id: 'storyteller',
    badge: '📖',
    title: 'Storyteller',
    goal: 'Put 2 or more parts inside Play One After Another.',
    hint: 'Snap at least two Melody or Fun Sound blocks inside Play One After Another.',
  },
  {
    id: 'rhythm-pro',
    badge: '⏱️',
    title: 'Rhythm Pro',
    goal: 'Use 1/16 steps or sustain a note with Hold (—).',
    hint: 'Tap 1/16 on a grid header, or tap Hold (—) in the Melody Maker.',
  },
  {
    id: 'surprise-twist',
    badge: '🌀',
    title: 'Surprise Twist',
    goal: 'Transform a track with Every Loops or Play Backwards.',
    hint: 'Wrap any active beat or melody with a block from Music Magic.',
  },
  {
    id: 'studio-producer',
    badge: '🎛️',
    title: 'Studio Producer',
    goal: 'Shape an active sound with an Effect block plus a Fun Sound.',
    hint: 'Combine Space Echo, Sound Filter, or Volume with a Fun Sound block.',
  },
];

export const VALID_MISSION_IDS = new Set<MissionId>(
  STUDIO_MISSIONS.map((mission) => mission.id),
);

function isBlockActive(block: Blockly.Block): boolean {
  return block.isEnabled() && !block.isInsertionMarker() && !block.isDisposed();
}

/**
 * Walks all enabled blocks connected directly or recursively under `song_root` roots.
 */
export function collectConnectedBlocks(workspace: Blockly.Workspace): Blockly.Block[] {
  const roots = workspace
    .getTopBlocks(true)
    .filter((block) => block.type === BLOCK_TYPES.SONG_ROOT && isBlockActive(block));

  const collected: Blockly.Block[] = [];
  const visited = new Set<string>();
  const queue: Blockly.Block[] = [...roots];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id) || !isBlockActive(current)) {
      continue;
    }
    visited.add(current.id);
    collected.push(current);

    for (const input of current.inputList) {
      const target = input.connection?.targetBlock() ?? null;
      if (target && isBlockActive(target)) {
        queue.push(target);
      }
    }

    const next = current.getNextBlock();
    if (next && isBlockActive(next)) {
      queue.push(next);
    }
  }

  return collected;
}

function hasActiveDrumHits(block: Blockly.Block): boolean {
  if (block.type !== BLOCK_TYPES.DRUM_GRID) {
    return false;
  }
  const grid = normalizeDrumGrid(block.getFieldValue('GRID'));
  return grid.some((row) => row.some((hit) => hit === 1));
}

function hasActiveMelodyNotes(block: Blockly.Block): boolean {
  if (block.type !== BLOCK_TYPES.MELODY_PIANO) {
    return false;
  }
  const notes = normalizeMelodyNotes(block.getFieldValue('NOTES'));
  return notes.some((token) => token !== REST_TOKEN && token !== HOLD_TOKEN);
}

function hasSustainedHold(block: Blockly.Block): boolean {
  if (block.type !== BLOCK_TYPES.MELODY_PIANO) {
    return false;
  }
  const notes = normalizeMelodyNotes(block.getFieldValue('NOTES'));
  let hasNoteSinceRest = false;
  for (const token of notes) {
    if (token === REST_TOKEN) {
      hasNoteSinceRest = false;
      continue;
    }
    if (token === HOLD_TOKEN) {
      if (hasNoteSinceRest) {
        return true;
      }
      continue;
    }
    hasNoteSinceRest = true;
  }
  return false;
}

function hasPlayableLeaf(block: Blockly.Block): boolean {
  return (
    hasActiveDrumHits(block) ||
    hasActiveMelodyNotes(block) ||
    block.type === BLOCK_TYPES.SOUND_FX
  );
}

function subtreeHasPlayableLeaf(root: Blockly.Block | null): boolean {
  if (!root || !isBlockActive(root)) {
    return false;
  }
  const visited = new Set<string>();
  const queue: Blockly.Block[] = [root];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || visited.has(current.id) || !isBlockActive(current)) {
      continue;
    }
    visited.add(current.id);
    if (hasPlayableLeaf(current)) {
      return true;
    }
    for (const input of current.inputList) {
      const target = input.connection?.targetBlock() ?? null;
      if (target && isBlockActive(target)) {
        queue.push(target);
      }
    }
    const next = current.getNextBlock();
    if (next && isBlockActive(next)) {
      queue.push(next);
    }
  }
  return false;
}

function hasActiveBodyChild(wrapper: Blockly.Block, inputName: string): boolean {
  return subtreeHasPlayableLeaf(wrapper.getInputTargetBlock(inputName));
}

function countActiveStatementParts(firstBlock: Blockly.Block | null): number {
  let count = 0;
  let cursor = firstBlock;
  while (cursor) {
    if (isBlockActive(cursor)) {
      count += 1;
    }
    cursor = cursor.getNextBlock();
  }
  return count;
}

function matchesMission(
  id: MissionId,
  connectedBlocks: ReadonlyArray<Blockly.Block>,
): boolean {
  switch (id) {
    case 'beat-maker':
      return (
        connectedBlocks.some(hasActiveDrumHits) &&
        connectedBlocks.some(hasActiveMelodyNotes)
      );

    case 'speed-wizard':
      return connectedBlocks.some(
        (b) => b.type === BLOCK_TYPES.SPEED_MODIFIER && hasActiveBodyChild(b, 'BODY'),
      );

    case 'storyteller':
      return connectedBlocks.some(
        (b) =>
          b.type === BLOCK_TYPES.PLAY_IN_ORDER &&
          countActiveStatementParts(b.getInputTargetBlock('PARTS')) >= 2,
      );

    case 'rhythm-pro':
      return connectedBlocks.some((b) => {
        if (hasActiveDrumHits(b)) {
          const grid = normalizeDrumGrid(b.getFieldValue('GRID'));
          if ((grid[0]?.length ?? 8) === 16) {
            return true;
          }
        }
        if (hasActiveMelodyNotes(b)) {
          const notes = normalizeMelodyNotes(b.getFieldValue('NOTES'));
          if (notes.length === 16) {
            return true;
          }
        }
        return hasSustainedHold(b);
      });

    case 'surprise-twist':
      return connectedBlocks.some(
        (b) =>
          (b.type === BLOCK_TYPES.EVERY_MODIFIER ||
            b.type === BLOCK_TYPES.REVERSE_MODIFIER) &&
          hasActiveBodyChild(b, 'BODY'),
      );

    case 'studio-producer':
      return (
        connectedBlocks.some(
          (b) =>
            (b.type === BLOCK_TYPES.ROBOT_ECHO ||
              b.type === BLOCK_TYPES.COZY_FILTER ||
              b.type === BLOCK_TYPES.VOLUME_KNOB) &&
            hasActiveBodyChild(b, 'BODY'),
        ) && connectedBlocks.some((b) => b.type === BLOCK_TYPES.SOUND_FX)
      );
  }
}

export function evaluateMissions(
  workspace: Blockly.Workspace,
  previouslyCompleted?: ReadonlySet<MissionId>,
): MissionStatus[] {
  const connectedBlocks = collectConnectedBlocks(workspace);
  return STUDIO_MISSIONS.map((definition) => {
    const matchedNow = matchesMission(definition.id, connectedBlocks);
    const completed = matchedNow || Boolean(previouslyCompleted?.has(definition.id));
    return {
      definition,
      matchedNow,
      completed,
    };
  });
}
