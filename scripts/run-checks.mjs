#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function runStep(label, command, args) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: false,
  });
  const ok = result.status === 0;
  if (!ok) {
    console.error(`[CHECK] FAILED at ${label} (exit ${result.status ?? 'error'})`);
    process.exit(result.status || 1);
  }
}

function main() {
  const tscEntry = path.resolve('node_modules', 'typescript', 'bin', 'tsc');
  runStep('tsc --noEmit', process.execPath, [tscEntry, '--noEmit']);
  runStep('format:check', process.execPath, ['scripts/check-format.mjs']);
  runStep('check:docs', process.execPath, ['scripts/check-docs.mjs']);
  runStep('check:arch', process.execPath, ['scripts/check-architecture.mjs']);
  runStep('check:invariants', process.execPath, ['scripts/check-invariants.mjs']);
  console.log('[CHECK] All static checks passed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
