#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Strips // and /* *\/ comments while keeping string literals and line numbers intact.
 */
export function stripCommentsPreservingLines(code) {
  let out = '';
  let i = 0;
  let state = 'code';

  while (i < code.length) {
    const ch = code[i];
    const next = code[i + 1];

    if (state === 'code') {
      if (ch === '/' && next === '/') {
        out += '  ';
        i += 2;
        state = 'line_comment';
        continue;
      }
      if (ch === '/' && next === '*') {
        out += '  ';
        i += 2;
        state = 'block_comment';
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        state = ch;
      }
      out += ch;
      i += 1;
    } else if (state === 'line_comment') {
      if (ch === '\n') {
        out += '\n';
        state = 'code';
      } else {
        out += ' ';
      }
      i += 1;
    } else if (state === 'block_comment') {
      if (ch === '*' && next === '/') {
        out += '  ';
        i += 2;
        state = 'code';
        continue;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
    } else {
      // inside string or template literal
      out += ch;
      if (ch === '\\' && i + 1 < code.length) {
        out += code[i + 1];
        i += 2;
        continue;
      }
      if (ch === state) {
        state = 'code';
      }
      i += 1;
    }
  }

  return out;
}

function getLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text[i] === '\n') {
      line += 1;
    }
  }
  return line;
}

export function extractImports(code) {
  const stripped = stripCommentsPreservingLines(code);
  const imports = [];
  const staticRegex = /\b(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;
  const dynamicRegex = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

  for (const regex of [staticRegex, dynamicRegex]) {
    let match;
    while ((match = regex.exec(stripped)) !== null) {
      imports.push({
        specifier: match[1],
        line: getLineNumber(stripped, match.index),
      });
    }
  }

  return imports;
}

function resolveImportTarget(fromFile, specifier) {
  if (!specifier.startsWith('.')) {
    return specifier;
  }
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
}

export function checkArchitecture(fileMap) {
  const violations = [];
  const files = Object.keys(fileMap).sort();

  for (const file of files) {
    const content = fileMap[file];

    if (file === 'index.html') {
      const externalTagRegex = /<(?:script|link)\b[^>]*(?:src|href)\s*=\s*['"]https?:\/\/[^'"]+['"][^>]*>/gi;
      let m;
      while ((m = externalTagRegex.exec(content)) !== null) {
        violations.push({
          file,
          line: getLineNumber(content, m.index),
          rule: 'offline-zero-external-url',
          message: 'Remove external HTTP/HTTPS asset reference from index.html to preserve COPPA offline guarantee.',
        });
      }
      continue;
    }

    if (!file.startsWith('src/') || !file.endsWith('.ts') || file.endsWith('.test.ts') || file.endsWith('.d.ts')) {
      continue;
    }

    const stripped = stripCommentsPreservingLines(content);
    const urlRegex = /['"]https?:\/\/[^'"]+['"]/g;
    let urlMatch;
    while ((urlMatch = urlRegex.exec(stripped)) !== null) {
      violations.push({
        file,
        line: getLineNumber(stripped, urlMatch.index),
        rule: 'offline-zero-external-url',
        message: `Remove external URL ${urlMatch[0]} from production code; all assets must be local.`,
      });
    }

    const imports = extractImports(content);
    for (const imp of imports) {
      const target = resolveImportTarget(file, imp.specifier);

      if (target.endsWith('.css') && file !== 'src/main.ts') {
        violations.push({
          file,
          line: imp.line,
          rule: 'css-only-in-main',
          message: `Move stylesheet import "${imp.specifier}" into src/main.ts.`,
        });
      }

      if (target === 'src/main.ts') {
        violations.push({
          file,
          line: imp.line,
          rule: 'no-import-main',
          message: `Remove import of main.ts ("${imp.specifier}"); keep src/main.ts as the top composition root.`,
        });
      }

      if (file.startsWith('src/telemetry/')) {
        if (
          target === 'blockly' ||
          target.startsWith('@strudel/') ||
          target.startsWith('src/audio/') ||
          target.startsWith('src/compiler/') ||
          target.startsWith('src/workspace/')
        ) {
          violations.push({
            file,
            line: imp.line,
            rule: 'telemetry-leaf-isolation',
            message: `Remove dependency "${imp.specifier}"; src/telemetry/ must stay a pure leaf module.`,
          });
        }
      } else if (file === 'src/audio/playhead-bus.ts') {
        if (target === 'blockly' || target.startsWith('@strudel/') || target.startsWith('src/')) {
          violations.push({
            file,
            line: imp.line,
            rule: 'playhead-bus-isolation',
            message: `Remove dependency "${imp.specifier}"; playhead-bus.ts must remain free of Blockly, Strudel, and sibling imports.`,
          });
        }
      } else if (file.startsWith('src/audio/')) {
        if (target === 'blockly' || target.startsWith('src/workspace/')) {
          violations.push({
            file,
            line: imp.line,
            rule: 'audio-no-workspace-or-blockly',
            message: `Remove "${imp.specifier}"; audio layer cannot depend on Blockly or src/workspace/.`,
          });
        }
        if (target.startsWith('src/compiler/')) {
          const isTrackedDebt =
            file === 'src/audio/samples.ts' && target === 'src/compiler/ast-to-pattern.ts';
          if (!isTrackedDebt) {
            violations.push({
              file,
              line: imp.line,
              rule: 'audio-no-compiler',
              message: `Remove "${imp.specifier}"; audio layer cannot depend on src/compiler/.`,
            });
          }
        }
      } else if (file.startsWith('src/compiler/')) {
        if (target === '@strudel/webaudio' || target.startsWith('src/audio/')) {
          violations.push({
            file,
            line: imp.line,
            rule: 'compiler-no-audio',
            message: `Remove "${imp.specifier}"; compiler layer cannot depend on WebAudio or src/audio/.`,
          });
        }
        if (file === 'src/compiler/ast-to-code.ts' && target.startsWith('@strudel/')) {
          violations.push({
            file,
            line: imp.line,
            rule: 'ast-to-code-pure-formatter',
            message: `Remove "${imp.specifier}"; ast-to-code.ts must remain a pure string emitter without @strudel/core.`,
          });
        }
      } else if (file.startsWith('src/workspace/')) {
        if (target.startsWith('@strudel/')) {
          violations.push({
            file,
            line: imp.line,
            rule: 'workspace-no-strudel',
            message: `Remove "${imp.specifier}"; workspace layer cannot depend directly on @strudel/* packages.`,
          });
        }
        if (
          ['src/workspace/blocks.ts', 'src/workspace/presets.ts', 'src/workspace/theme.ts'].includes(file) &&
          (target.startsWith('src/audio/') || target.startsWith('src/compiler/'))
        ) {
          violations.push({
            file,
            line: imp.line,
            rule: 'workspace-definitions-pure',
            message: `Remove "${imp.specifier}"; ${file} cannot depend on src/audio/ or src/compiler/.`,
          });
        }
      }
    }
  }

  return violations;
}

export function loadRepoFilesForArch(rootDir = process.cwd()) {
  const fileMap = {};
  const indexPath = path.join(rootDir, 'index.html');
  if (fs.existsSync(indexPath)) {
    fileMap['index.html'] = fs.readFileSync(indexPath, 'utf8');
  }
  const srcDir = path.join(rootDir, 'src');
  if (fs.existsSync(srcDir)) {
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.css')) {
          const rel = path.relative(rootDir, full).replace(/\\/g, '/');
          fileMap[rel] = fs.readFileSync(full, 'utf8');
        }
      }
    };
    walk(srcDir);
  }
  return fileMap;
}

function main() {
  const fileMap = loadRepoFilesForArch(process.cwd());
  const violations = checkArchitecture(fileMap);
  if (violations.length > 0) {
    for (const v of violations) {
      console.error(`[ARCH] ${v.file}:${v.line} violates ${v.rule} — Remediation: ${v.message}`);
    }
    process.exit(1);
  }
  console.log(`[ARCH] OK (${Object.keys(fileMap).length} source files checked)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
