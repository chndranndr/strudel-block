#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkArchitecture, loadRepoFilesForArch } from './check-architecture.mjs';
import {
  COMMAND_SLOTS,
  REQUIRED_CAPABILITIES,
  validateAgentsContract,
  validateManifest,
  validateMarkdownLinks,
  validateWorkflows,
} from './check-docs.mjs';
import {
  checkDomainInvariants,
  checkTasteInvariants,
  runAllInvariants,
} from './check-invariants.mjs';

function makeValidManifest() {
  const capabilities = {};
  for (const cap of REQUIRED_CAPABILITIES) {
    capabilities[cap] = {
      status: cap === 'ci' ? 'deferred' : 'implemented',
      artifacts: cap === 'ci' ? [] : ['AGENTS.md'],
      verify: cap === 'ci' ? ['inspect: links resolve'] : ['npm run check'],
    };
  }
  const commands = {};
  for (const slot of COMMAND_SLOTS) {
    commands[slot] = slot === 'check' ? 'npm run check' : null;
  }
  return {
    schema_version: 2,
    profile: 'full',
    project: { kind: 'web-app', stacks: ['node', 'typescript'] },
    capabilities,
    managed_artifacts: ['AGENTS.md'],
    commands,
    deferred: [
      {
        capability: 'ci',
        reason: 'No CI provider.',
        next_step: 'Add CI.',
      },
    ],
    evidence_gaps: [],
  };
}

function main() {
  const root = process.cwd();
  const results = [];

  // 1. Architecture negative & positive controls
  const cleanArchFiles = loadRepoFilesForArch(root);
  assert.equal(checkArchitecture(cleanArchFiles).length, 0, 'Live codebase architecture must pass');

  const brokenAudioArch = {
    ...cleanArchFiles,
    'src/audio/engine.ts': `import * as Blockly from 'blockly';\n${cleanArchFiles['src/audio/engine.ts']}`,
  };
  assert.ok(
    checkArchitecture(brokenAudioArch).some((v) => v.rule === 'audio-no-workspace-or-blockly'),
    'Negative control: audio importing blockly must fail',
  );

  const brokenCodeArch = {
    ...cleanArchFiles,
    'src/compiler/ast-to-code.ts': `import { pure } from '@strudel/core';\n${cleanArchFiles['src/compiler/ast-to-code.ts']}`,
  };
  assert.ok(
    checkArchitecture(brokenCodeArch).some((v) => v.rule === 'ast-to-code-pure-formatter'),
    'Negative control: ast-to-code importing @strudel/core must fail',
  );
  results.push('architecture: positive + 2 negative controls OK');

  // 2. Taste & domain invariant negative & positive controls
  const liveInv = runAllInvariants(root);
  assert.equal(liveInv.tasteViolations.length, 0, 'Live taste invariants must pass');
  assert.equal(liveInv.domainViolations.length, 0, 'Live domain invariants must pass');

  const evalTaste = checkTasteInvariants({
    ...cleanArchFiles,
    'src/compiler/ast-to-pattern.ts': `${cleanArchFiles['src/compiler/ast-to-pattern.ts']}\nconst x = eval('1');\n`,
  });
  assert.ok(
    evalTaste.some((v) => v.rule === 'no-eval'),
    'Negative control: eval() in src/ must fail',
  );

  const rawConsoleTaste = checkTasteInvariants({
    ...cleanArchFiles,
    'src/main.ts': `${cleanArchFiles['src/main.ts']}\nconsole.log('leak');\n`,
  });
  assert.ok(
    rawConsoleTaste.some((v) => v.rule === 'structured-telemetry-only'),
    'Negative control: raw console.log in src/main.ts must fail',
  );

  const manifestJson = JSON.parse(fs.readFileSync(path.join(root, 'public/samples/manifest.json'), 'utf8'));
  const domainMissingSample = checkDomainInvariants({
    manifestJson,
    sampleSizes: { 'bd.wav': 0 },
    blocksSource: cleanArchFiles['src/workspace/blocks.ts'],
    drumGridSource: cleanArchFiles['src/workspace/field-drum-grid.ts'],
    astToPatternSource: cleanArchFiles['src/compiler/ast-to-pattern.ts'],
    astToCodeSource: cleanArchFiles['src/compiler/ast-to-code.ts'],
    engineSource: cleanArchFiles['src/audio/engine.ts'],
    samplesTotalBytes: 1000,
    distTotalBytes: 1000,
  });
  assert.ok(
    domainMissingSample.some((v) => v.rule === 'sample-file-exists'),
    'Negative control: missing/empty sample file must fail',
  );

  for (const [name, valid] of [['sine', true], ['not_in_catalog', false]]) {
    const result = checkDomainInvariants({
      manifestJson,
      blocksSource: cleanArchFiles['src/workspace/blocks.ts'].replaceAll("['Sine', 'sine']", `['Sine', '${name}']`),
    });
    assert.equal(result.some(v => v.rule === 'sound-in-manifest'), !valid);
  }

  const unsafeLimiter = checkDomainInvariants({
    manifestJson,
    sampleSizes: Object.fromEntries(Object.keys(manifestJson).map((k) => [`${k}.wav`, 100])),
    blocksSource: cleanArchFiles['src/workspace/blocks.ts'],
    drumGridSource: cleanArchFiles['src/workspace/field-drum-grid.ts'],
    astToPatternSource: cleanArchFiles['src/compiler/ast-to-pattern.ts'],
    astToCodeSource: cleanArchFiles['src/compiler/ast-to-code.ts'],
    engineSource: cleanArchFiles['src/audio/engine.ts'].replace('masterGain: 0.8', 'masterGain: 1.5'),
    samplesTotalBytes: 1000,
    distTotalBytes: 1000,
  });
  assert.ok(
    unsafeLimiter.some((v) => v.rule === 'master-limiter-gain'),
    'Negative control: unsafe limiter gain > 0.85 must fail',
  );
  results.push('invariants: positive + 4 negative controls OK');

  // 3. Docs & manifest controls
  const validManifest = makeValidManifest();
  assert.equal(
    validateManifest(validManifest, root, { requireArtifactsExist: false }).length,
    0,
    'Positive control: valid v2 manifest must pass',
  );

  const badVerifyManifest = makeValidManifest();
  badVerifyManifest.capabilities.agent_workflow.verify = ['npm run nonexistent && rm -rf /'];
  assert.ok(
    validateManifest(badVerifyManifest, root, { requireArtifactsExist: false }).length > 0,
    'Negative control: shell operator / unresolved verify entry must fail',
  );

  const missingMarkerErrors = validateAgentsContract('# AGENTS\nNo markers here.');
  assert.ok(missingMarkerErrors.length > 0, 'Negative control: missing AGENTS markers must fail');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuskus-doc-ctrl-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'test.md'), '[broken](does-not-exist.md)\n', 'utf8');
    const linkErrors = validateMarkdownLinks(tmpDir, ['test.md']);
    assert.ok(linkErrors.length > 0, 'Negative control: broken markdown link must fail');

    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ scripts: { doctor: 'node scripts/doctor.mjs' } }),
      'utf8',
    );
    fs.mkdirSync(path.join(tmpDir, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, '.github', 'workflows', 'bad.yml'),
      'name: Bad\non: push\npermissions:\n\tcontents: read\njobs:\n  test:\n    steps:\n      - run: npm run nonexistent_script\n',
      'utf8',
    );
    const wfErrors = validateWorkflows(tmpDir);
    assert.ok(
      wfErrors.some((e) => e.includes('tab indentation')) &&
        wfErrors.some((e) => e.includes('nonexistent_script')),
      'Negative control: tab-indented or broken-script workflow must fail',
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  assert.equal(validateWorkflows(root).length, 0, 'Positive control: live GitHub workflows must pass');
  results.push('docs/manifest/ci: positive + 5 negative controls OK');

  console.log('[GUARDRAILS] All negative and positive controls verified:');
  for (const r of results) {
    console.log(`  - ${r}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
