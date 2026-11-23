#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function dirStats(dirPath) {
  let bytes = 0;
  let files = 0;
  if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        files += 1;
        bytes += fs.statSync(full).size;
      }
    }
  };
  walk(dirPath);
  return { bytes, files };
}

function scanWorkspaceCleanup(rootDir) {
  const candidates = [
    { path: 'dist', regenerateWith: 'npm run build' },
    { path: '.vite', regenerateWith: 'npm run dev' },
    { path: 'coverage', regenerateWith: 'npx vitest run --coverage' },
    { path: '.harness/tmp', regenerateWith: 'ephemeral check scratch' },
    { path: '.harness/sessions', regenerateWith: 'npm run session:start' },
    { path: '.harness/artifacts', regenerateWith: 'npm run legibility -- --screenshot <path>' },
  ];

  const found = [];
  for (const item of candidates) {
    const abs = path.join(rootDir, item.path);
    if (!fs.existsSync(abs)) continue;
    const stats = dirStats(abs);
    found.push({
      category: 'workspace_cleanup',
      target: item.path,
      bytes: stats.bytes,
      files: stats.files,
      recoverable: true,
      reproducible: true,
      regenerateWith: item.regenerateWith,
    });
  }
  return found;
}

function scanEntropyControl(rootDir) {
  const findings = [];
  const srcFiles = [];
  const walkSrc = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrc(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.css')) {
        srcFiles.push({
          rel: path.relative(rootDir, full).replace(/\\/g, '/'),
          content: fs.readFileSync(full, 'utf8'),
        });
      }
    }
  };
  walkSrc(path.join(rootDir, 'src'));

  // 1. Legacy Phase 0 compatibility symbols
  const legacySymbols = ['registerPhase0Blocks', 'createPhase0TestPattern', 'PHASE0_DEMO_BLOCK_ID'];
  for (const sym of legacySymbols) {
    const prodHits = [];
    const testHits = [];
    for (const f of srcFiles) {
      if (!f.rel.endsWith('.ts')) continue;
      const matches = (f.content.match(new RegExp(`\\b${sym}\\b`, 'g')) || []).length;
      if (matches === 0) continue;
      if (f.rel.endsWith('.test.ts')) testHits.push(`${f.rel} (${matches})`);
      else prodHits.push(`${f.rel} (${matches})`);
    }
    if (prodHits.length === 0 && testHits.length === 0) {
      continue;
    }
    findings.push({
      category: 'entropy_control',
      kind: 'legacy_compatibility_symbol',
      target: sym,
      evidence: `prod: [${prodHits.join(', ')}], test: [${testHits.join(', ')}]`,
      remediation: 'Retire after migrating remaining test/alias usage; tracked in docs/quality.md.',
      autoDeletable: false,
    });
  }

  // 2. Architecture debt edge: src/audio/samples.ts -> ../compiler/ast-to-pattern.ts
  const samplesFile = srcFiles.find((f) => f.rel === 'src/audio/samples.ts');
  if (samplesFile && samplesFile.content.includes('../compiler/ast-to-pattern.ts')) {
    findings.push({
      category: 'entropy_control',
      kind: 'tracked_architecture_debt',
      target: 'src/audio/samples.ts',
      evidence: 'Imports stepTicks from ../compiler/ast-to-pattern.ts solely for createPhase0TestPattern().',
      remediation: 'Move createPhase0TestPattern() to src/audio/engine.test.ts and tighten scripts/check-architecture.mjs.',
      autoDeletable: false,
    });
  }

  // 3. Compiler helper duplication check (ast-to-pattern.ts vs ast-to-code.ts)
  const patternTs = srcFiles.find((f) => f.rel === 'src/compiler/ast-to-pattern.ts')?.content ?? '';
  const codeTs = srcFiles.find((f) => f.rel === 'src/compiler/ast-to-code.ts')?.content ?? '';
  const duplicatedHelpers = ['isBlockActive', 'clampSpeedMultiplier'].filter(
    (fn) => patternTs.includes(`function ${fn}(`) && codeTs.includes(`function ${fn}(`),
  );
  if (duplicatedHelpers.length > 0) {
    findings.push({
      category: 'entropy_control',
      kind: 'helper_duplication',
      target: 'src/compiler/ast-to-pattern.ts & src/compiler/ast-to-code.ts',
      evidence: `Both files define local helpers: ${duplicatedHelpers.join(', ')}.`,
      remediation: 'Consolidate into src/compiler/ast-helpers.ts when next modifying compiler traversal.',
      autoDeletable: false,
    });
  }

  // 4. Documentation module inventory coverage
  const archDocPath = path.join(rootDir, 'docs', 'architecture.md');
  if (fs.existsSync(archDocPath)) {
    const archDoc = fs.readFileSync(archDocPath, 'utf8');
    const undocumented = srcFiles
      .filter((f) => !f.rel.endsWith('.test.ts') && !archDoc.includes(f.rel))
      .map((f) => f.rel);
    if (undocumented.length > 0) {
      findings.push({
        category: 'entropy_control',
        kind: 'undocumented_modules',
        target: 'docs/architecture.md',
        evidence: `Modules missing from inventory: ${undocumented.join(', ')}`,
        remediation: 'Update docs/architecture.md module inventory or run /kuskus reconcile.',
        autoDeletable: false,
      });
    }
  }

  // 5. CSS 16-step compact pad width exception check
  const dropdownCss = srcFiles.find((f) => f.rel === 'src/styles/dropdown-editors.css')?.content ?? '';
  if (dropdownCss.includes('.is-sixteenth')) {
    findings.push({
      category: 'entropy_control',
      kind: 'touch_target_exception_check',
      target: 'src/styles/dropdown-editors.css',
      evidence: '.is-sixteenth narrows pad/slot width to 34px/36px (height stays >= 44px); tracked as DEBT-03 in docs/quality.md.',
      remediation: 'Review during tablet playability QA.',
      autoDeletable: false,
    });
  }

  return findings;
}

function main() {
  const rootDir = process.cwd();
  const args = new Set(process.argv.slice(2));
  const applyCleanup = args.has('--apply-cleanup') && !args.has('--dry-run');

  const cleanupCandidates = scanWorkspaceCleanup(rootDir);
  const entropyFindings = scanEntropyControl(rootDir);

  const removed = [];
  if (applyCleanup) {
    for (const item of cleanupCandidates) {
      const abs = path.join(rootDir, item.target);
      fs.rmSync(abs, { recursive: true, force: true });
      removed.push(item.target);
    }
  }

  const report = {
    mode: applyCleanup ? 'apply-cleanup' : 'dry-run',
    workspace_cleanup: cleanupCandidates,
    removed,
    entropy_control: entropyFindings,
  };

  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
