import type * as Blockly from 'blockly';
import { BLOCK_TYPES } from './blocks.ts';

export function isActive(block: Blockly.Block) {
  return !block.isDisposed() && block.isEnabled() && !block.isInsertionMarker();
}

export function statementChain(first: Blockly.Block | null) {
  const parts: Blockly.Block[] = [];
  for (let part = first; part; part = part.getNextBlock()) {
    if (isActive(part)) parts.push(part);
  }
  const solo = parts.some(p => p.type === BLOCK_TYPES.TRACK && p.getFieldValue('MODE') === 'solo');
  return parts.map(block => {
    const mode = block.getFieldValue('MODE');
    const muted = block.type === BLOCK_TYPES.TRACK && (mode === 'mute' || (solo && mode !== 'solo'));
    return { block, muted };
  });
}

export function definitionResolver(workspace: Blockly.Workspace) {
  const definitions = new Map<string, Blockly.Block | null>();
  for (const block of workspace.getTopBlocks(true)) {
    if ((block.type !== BLOCK_TYPES.DEFINE && block.type !== BLOCK_TYPES.FUNCTION) || !isActive(block)) continue;
    const key = block.type + ':' + block.getFieldValue('SLOT');
    definitions.set(key, definitions.has(key) ? null : block);
  }
  return (block: Blockly.Block) => {
    const type = block.type === BLOCK_TYPES.APPLY ? BLOCK_TYPES.FUNCTION : BLOCK_TYPES.DEFINE;
    return definitions.get(type + ':' + block.getFieldValue('SLOT'));
  };
}
