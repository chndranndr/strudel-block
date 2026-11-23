#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function runCheck(label, command, args) {
  const started = Date.now();
  const res = spawnSync(command, args, {
    cwd: process.cwd(),
    stdio: 'inherit',
    shell: false,
  });
  return {
    label,
    command: [command, ...args].join(' '),
    status: res.status === 0 ? 'pass' : 'fail',
    exitCode: res.status ?? 1,
    durationMs: Date.now() - started,
  };
}

function main() {
  const rootDir = process.cwd();
  const vitestCli = path.resolve(rootDir, 'node_modules', 'vitest', 'vitest.mjs');
  const results = [];

  const steps = [
    ['manifest_and_docs', process.execPath, ['scripts/check-docs.mjs']],
    ['static_checks', process.execPath, ['scripts/run-checks.mjs']],
    ['unit_tests', process.execPath, [vitestCli, 'run']],
  ];

  for (const [label, cmd, args] of steps) {
    const outcome = runCheck(label, cmd, args);
    results.push(outcome);
    if (outcome.status !== 'pass') {
      console.error(`\n[DOCTOR] Stopped early at ${label} (fail-fast, read-only).`);
      console.log(JSON.stringify({ status: 'fail', results }, null, 2));
      process.exit(outcome.exitCode);
    }
  }

  const distBuilt = fs.existsSync(path.join(rootDir, 'dist', 'index.html'));
  const ciConfigured = fs.existsSync(path.join(rootDir, '.github', 'workflows', 'ci.yml'));
  const unexercised = [
    distBuilt
      ? 'Live browser E2E journeys (`npm run eval`) and `npm run legibility` are not run automatically inside fast `doctor`; invoke `npm run eval` explicitly.'
      : 'Production build (`npm run build`) and live browser journeys (`npm run eval`) were not run.',
    'Physical tablet touch QA, iOS Safari AudioContext hardware unlock, and Bluetooth headset latency variance require manual device verification.',
    ciConfigured
      ? 'GitHub Actions workflows (.github/workflows/ci.yml & maintenance.yml) are validated statically locally and awaiting first hosted run after push.'
      : 'Hosted CI pipeline is deferred (no .git or CI provider present).',
  ];

  console.log('\n[DOCTOR] Summary (read-only):');
  console.log(JSON.stringify({ status: 'pass', results, unexercised }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
