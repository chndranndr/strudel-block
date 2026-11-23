#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CODE_EXTS = new Set(['.ts', '.js', '.mjs', '.css', '.html', '.json', '.md', '.yml', '.yaml']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '.vite', '.git']);

function collectFiles(rootDir) {
  const files = [];
  const walkDir = (dir) => {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        if (rel === '.harness/tmp' || rel === '.harness/sessions' || rel === '.harness/artifacts') {
          continue;
        }
        walkDir(full);
      } else if (CODE_EXTS.has(path.extname(entry.name))) {
        files.push(rel);
      }
    }
  };

  for (const dir of ['src', 'scripts', 'docs', '.github']) {
    walkDir(path.join(rootDir, dir));
  }

  for (const rootFile of [
    'AGENTS.md',
    'index.html',
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
    'public/samples/manifest.json',
    '.harness/manifest.json',
  ]) {
    if (fs.existsSync(path.join(rootDir, rootFile))) {
      files.push(rootFile);
    }
  }

  return Array.from(new Set(files)).sort();
}

export function checkFormatting(rootDir = process.cwd()) {
  const violations = [];
  const files = collectFiles(rootDir);

  for (const rel of files) {
    const fullPath = path.join(rootDir, rel);
    const raw = fs.readFileSync(fullPath, 'utf8');

    if (raw.charCodeAt(0) === 0xfeff) {
      violations.push({
        file: rel,
        line: 1,
        rule: 'no-utf8-bom',
        message: 'Remove UTF-8 BOM.',
      });
    }

    if (raw.includes('\r\n')) {
      violations.push({
        file: rel,
        line: 1,
        rule: 'lf-line-endings',
        message: 'Convert CRLF (\\r\\n) line endings to LF (\\n).',
      });
    }

    if (raw.length === 0 || !raw.endsWith('\n')) {
      violations.push({
        file: rel,
        line: Math.max(1, raw.split('\n').length),
        rule: 'trailing-newline',
        message: 'Add a single trailing LF newline at EOF.',
      });
    }

    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      if (/^\t/.test(lineText)) {
        violations.push({
          file: rel,
          line: i + 1,
          rule: 'space-indentation',
          message: 'Replace leading tab indentation with spaces.',
        });
      }
      if (/[ \t]+$/.test(lineText)) {
        violations.push({
          file: rel,
          line: i + 1,
          rule: 'no-trailing-whitespace',
          message: 'Remove trailing whitespace.',
        });
      }
    }

    if (rel.endsWith('.json')) {
      try {
        JSON.parse(raw);
      } catch (err) {
        violations.push({
          file: rel,
          line: 1,
          rule: 'valid-json',
          message: `Fix invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  }

  return { checkedCount: files.length, violations };
}

function main() {
  const result = checkFormatting(process.cwd());
  if (result.violations.length > 0) {
    for (const v of result.violations) {
      console.error(`[FORMAT] ${v.file}:${v.line} (${v.rule}) — Remediation: ${v.message}`);
    }
    process.exit(1);
  }
  console.log(`[FORMAT] OK (${result.checkedCount} files checked)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
