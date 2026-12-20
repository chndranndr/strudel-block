#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stripCommentsPreservingLines } from './check-architecture.mjs';

const MAX_SAMPLES_BYTES = 2 * 1024 * 1024;
const MAX_DIST_BYTES = 5 * 1024 * 1024;

function getLineNumber(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text[i] === '\n') {
      line += 1;
    }
  }
  return line;
}

function extractCssBlock(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(?:^|\\n)\\s*${escaped}(?:\\s*,\\s*[^\\{]+)?\\s*\\{([^\\}]*)\\}`, 'm');
  const match = regex.exec(css);
  return match ? match[1] : null;
}

function extractMethodBody(source, methodSignatureStart) {
  const idx = source.indexOf(methodSignatureStart);
  if (idx === -1) {
    return null;
  }
  const braceStart = source.indexOf('{', idx);
  if (braceStart === -1) {
    return null;
  }
  let depth = 0;
  for (let i = braceStart; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

export function checkTasteInvariants(fileMap) {
  const violations = [];

  for (const [file, content] of Object.entries(fileMap).sort(([a], [b]) => a.localeCompare(b))) {
    if (!file.startsWith('src/') || !file.endsWith('.ts') || file.endsWith('.d.ts')) {
      continue;
    }

    const rawSuppression = /@ts-ignore|@ts-nocheck/.exec(content);
    if (rawSuppression) {
      violations.push({
        file,
        line: getLineNumber(content, rawSuppression.index),
        rule: 'no-ts-suppression',
        message: `Remove ${rawSuppression[0]} and fix the underlying TypeScript type cleanly.`,
      });
    }

    const stripped = stripCommentsPreservingLines(content);
    const asAny = /\bas\s+any\b/.exec(stripped);
    if (asAny) {
      violations.push({
        file,
        line: getLineNumber(stripped, asAny.index),
        rule: 'no-as-any',
        message: 'Replace "as any" with an explicit interface or narrow unknown cast.',
      });
    }

    if (file.endsWith('.test.ts')) {
      continue;
    }

    const evalMatch = /\beval\s*\(|\bnew\s+Function\b/.exec(stripped);
    if (evalMatch) {
      violations.push({
        file,
        line: getLineNumber(stripped, evalMatch.index),
        rule: 'no-eval',
        message: `Remove ${evalMatch[0].trim()}; compile directly to Strudel Pattern objects (ADR-02).`,
      });
    }

    if (!file.startsWith('src/telemetry/')) {
      const consoleMatch = /\bconsole\.(?:log|info|warn|error|debug)\s*\(/.exec(stripped);
      if (consoleMatch) {
        violations.push({
          file,
          line: getLineNumber(stripped, consoleMatch.index),
          rule: 'structured-telemetry-only',
          message: `Replace ${consoleMatch[0].trim()} with StudioTelemetry structured logging in src/telemetry/studio-telemetry.ts.`,
        });
      }
    }

    if (file === 'src/audio/playhead-bus.ts' && /\bgetBBox\s*\(/.test(stripped)) {
      violations.push({
        file,
        line: 1,
        rule: 'no-playhead-reflow',
        message: 'Remove getBBox() from PlayheadBus to maintain 60 FPS without layout reflow.',
      });
    }

    if (file === 'src/workspace/field-drum-grid.ts' || file === 'src/workspace/field-mini-piano.ts') {
      const body = extractMethodBody(stripped, 'setActiveStep(');
      if (body && /\bgetBBox\s*\(/.test(body)) {
        violations.push({
          file,
          line: 1,
          rule: 'no-playhead-reflow',
          message: 'Remove getBBox() inside setActiveStep() to avoid SVG reflow during playback.',
        });
      }
    }
  }

  // Touch target >= 44px on core interactive selectors
  const requiredTouchSelectors = [
    { file: 'src/styles/theme.css', selector: '.btn-transport' },
    { file: 'src/styles/theme.css', selector: '.btn-toolbar' },
    { file: 'src/styles/theme.css', selector: '.preset-select' },
    { file: 'src/styles/theme.css', selector: '.btn-drawer' },
    { file: 'src/styles/dropdown-editors.css', selector: '.resolution-btn' },
    { file: 'src/styles/dropdown-editors.css', selector: '.dropdown-btn' },
    { file: 'src/styles/dropdown-editors.css', selector: '.drum-pad' },
    { file: 'src/styles/dropdown-editors.css', selector: '.piano-slot-btn' },
    { file: 'src/styles/dropdown-editors.css', selector: '.piano-key' },
  ];

  for (const { file, selector } of requiredTouchSelectors) {
    const css = fileMap[file];
    if (!css) {
      continue;
    }
    const block = extractCssBlock(css, selector);
    if (!block) {
      violations.push({
        file,
        line: 1,
        rule: 'touch-target-44px',
        message: `Missing CSS rule for ${selector} enforcing >= 44px touch target.`,
      });
      continue;
    }
    const minH = /(?:^|;|\s)(?:min-height|height)\s*:\s*(\d+)px/m.exec(block);
    if (!minH || Number(minH[1]) < 44) {
      violations.push({
        file,
        line: 1,
        rule: 'touch-target-44px',
        message: `Ensure ${selector} declares min-height/height >= 44px for kid touch ergonomics.`,
      });
    }
  }

  return violations;
}

function collectSampleFiles(manifest) {
  const files = [];
  for (const [key, entry] of Object.entries(manifest)) {
    if (key.startsWith('_')) continue;
    if (typeof entry === 'string') {
      files.push(entry);
    } else if (Array.isArray(entry)) {
      files.push(...entry);
    } else if (entry && typeof entry === 'object') {
      for (const nested of Object.values(entry)) {
        if (typeof nested === 'string') files.push(nested);
        else if (Array.isArray(nested)) files.push(...nested);
      }
    }
  }
  return files;
}

function dirSizeBytes(dirPath) {
  let total = 0;
  if (!fs.existsSync(dirPath)) {
    return 0;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += dirSizeBytes(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

export function checkDomainInvariants(ctx) {
  const violations = [];
  const {
    manifestJson,
    sampleSizes = {},
    blocksSource = '',
    drumGridSource = '',
    astToPatternSource = '',
    astToCodeSource = '',
    engineSource = '',
    samplesTotalBytes = 0,
    distTotalBytes = null,
  } = ctx;

  // 1. Sample manifest and binary verification
  let manifestKeys = new Set();
  if (!manifestJson || typeof manifestJson !== 'object') {
    violations.push({
      file: 'public/samples/manifest.json',
      rule: 'valid-sample-manifest',
      message: 'Ensure public/samples/manifest.json is a valid JSON object.',
    });
  } else {
    manifestKeys = new Set(Object.keys(manifestJson).filter((k) => !k.startsWith('_')));
    for (const sampleFile of collectSampleFiles(manifestJson)) {
      const bytes = sampleSizes[sampleFile];
      if (!bytes || bytes <= 0) {
        violations.push({
          file: `public/samples/${sampleFile}`,
          rule: 'sample-file-exists',
          message: `Add non-empty audio asset public/samples/${sampleFile} referenced in manifest.json.`,
        });
      }
    }
  }

  // 2. Instrument, FX, and Drum sounds present in manifest
  const drumRowMatch = /export const DRUM_ROW_SOUNDS\s*=\s*\[([^\]]+)\]/m.exec(drumGridSource);
  if (drumRowMatch) {
    const sounds = [...drumRowMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const sName of sounds) {
      if (!manifestKeys.has(sName)) {
        violations.push({
          file: 'src/workspace/field-drum-grid.ts',
          rule: 'sound-in-manifest',
          message: `Drum sound "${sName}" is missing from public/samples/manifest.json.`,
        });
      }
    }
  }

  for (const fieldName of ['INSTRUMENT', 'SOUND']) {
    const blockOptionRegex = new RegExp(
      `name:\\s*['"]${fieldName}['"][\\s\\S]*?options:\\s*\\[([\\s\\S]*?)\\]\\s*,?\\s*}`,
      'm',
    );
    const optMatch = blockOptionRegex.exec(blocksSource);
    if (optMatch) {
      const pairs = [...optMatch[1].matchAll(/\[\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g)];
      for (const pair of pairs) {
        const key = pair[1];
        const synth = fieldName === 'INSTRUMENT' &&
          ['sine', 'triangle', 'square', 'sawtooth', 'supersaw'].includes(key);
        if (!synth && !manifestKeys.has(key)) {
          violations.push({
            file: 'src/workspace/blocks.ts',
            rule: 'sound-in-manifest',
            message: `Block ${fieldName} option "${key}" is missing from public/samples/manifest.json.`,
          });
        }
      }
    }
  }

  // 3. BLOCK_TYPES parity across toolbox, ast-to-pattern, and ast-to-code
  const blockTypesMatch = /export const BLOCK_TYPES\s*=\s*\{([\s\S]*?)\}\s*as const/m.exec(blocksSource);
  const toolboxMatch = /export const STUDIO_TOOLBOX[\s\S]*$/m.exec(blocksSource);
  if (!blockTypesMatch || !toolboxMatch) {
    violations.push({
      file: 'src/workspace/blocks.ts',
      rule: 'block-types-definition',
      message: 'Ensure BLOCK_TYPES and STUDIO_TOOLBOX are defined in src/workspace/blocks.ts.',
    });
  } else {
    const blockKeys = [...blockTypesMatch[1].matchAll(/^\s*([A-Z0-9_]+)\s*:/gm)].map((m) => m[1]);
    for (const key of blockKeys) {
      if (!new RegExp(`BLOCK_TYPES\\.${key}\\b`).test(toolboxMatch[0])) {
        violations.push({
          file: 'src/workspace/blocks.ts',
          rule: 'block-toolbox-parity',
          message: `Expose BLOCK_TYPES.${key} in STUDIO_TOOLBOX.`,
        });
      }
      if (!new RegExp(`case\\s+BLOCK_TYPES\\.${key}\\s*:`).test(astToPatternSource)) {
        violations.push({
          file: 'src/compiler/ast-to-pattern.ts',
          rule: 'block-compiler-parity',
          message: `Handle BLOCK_TYPES.${key} inside compileBlock() in src/compiler/ast-to-pattern.ts.`,
        });
      }
      if (!new RegExp(`case\\s+BLOCK_TYPES\\.${key}\\s*:`).test(astToCodeSource)) {
        violations.push({
          file: 'src/compiler/ast-to-code.ts',
          rule: 'block-formatter-parity',
          message: `Handle BLOCK_TYPES.${key} inside formatBlock() in src/compiler/ast-to-code.ts.`,
        });
      }
    }
  }

  // 4. Ear-safety limiter config invariants
  const limiterMatch = /export const MASTER_LIMITER_CONFIG\s*=\s*\{([\s\S]*?)\}/m.exec(engineSource);
  if (!limiterMatch) {
    violations.push({
      file: 'src/audio/engine.ts',
      rule: 'master-limiter-config',
      message: 'Ensure MASTER_LIMITER_CONFIG is exported in src/audio/engine.ts.',
    });
  } else {
    const body = limiterMatch[1];
    const threshold = Number(/threshold\s*:\s*(-?\d+(?:\.\d+)?)/.exec(body)?.[1]);
    const ratio = Number(/ratio\s*:\s*(\d+(?:\.\d+)?)/.exec(body)?.[1]);
    const masterGain = Number(/masterGain\s*:\s*(\d+(?:\.\d+)?)/.exec(body)?.[1]);

    if (!Number.isFinite(threshold) || threshold > -3) {
      violations.push({
        file: 'src/audio/engine.ts',
        rule: 'master-limiter-threshold',
        message: 'Keep MASTER_LIMITER_CONFIG.threshold <= -3 dB for ear safety.',
      });
    }
    if (!Number.isFinite(ratio) || ratio < 10) {
      violations.push({
        file: 'src/audio/engine.ts',
        rule: 'master-limiter-ratio',
        message: 'Keep MASTER_LIMITER_CONFIG.ratio >= 10 for hard limiting.',
      });
    }
    if (!Number.isFinite(masterGain) || masterGain > 0.85 || masterGain <= 0) {
      violations.push({
        file: 'src/audio/engine.ts',
        rule: 'master-limiter-gain',
        message: 'Keep MASTER_LIMITER_CONFIG.masterGain within (0, 0.85].',
      });
    }
  }

  // 5. Speed multiplier clamp bounds
  const minSpeed = Number(/MIN_SPEED_MULTIPLIER\s*=\s*(\d+(?:\.\d+)?)/.exec(astToPatternSource)?.[1]);
  const maxSpeed = Number(/MAX_SPEED_MULTIPLIER\s*=\s*(\d+(?:\.\d+)?)/.exec(astToPatternSource)?.[1]);
  if (!Number.isFinite(minSpeed) || minSpeed < 0.25) {
    violations.push({
      file: 'src/compiler/ast-to-pattern.ts',
      rule: 'speed-clamp-min',
      message: 'Keep MIN_SPEED_MULTIPLIER >= 0.25.',
    });
  }
  if (!Number.isFinite(maxSpeed) || maxSpeed > 8) {
    violations.push({
      file: 'src/compiler/ast-to-pattern.ts',
      rule: 'speed-clamp-max',
      message: 'Keep MAX_SPEED_MULTIPLIER <= 8 to prevent scheduler density stalls.',
    });
  }

  // 6. Asset and bundle size budgets
  if (samplesTotalBytes > MAX_SAMPLES_BYTES) {
    violations.push({
      file: 'public/samples',
      rule: 'samples-size-budget',
      message: `Keep public/samples/ <= 2 MB (current: ${samplesTotalBytes} bytes).`,
    });
  }
  if (distTotalBytes !== null && distTotalBytes >= MAX_DIST_BYTES) {
    violations.push({
      file: 'dist',
      rule: 'dist-size-budget',
      message: `Keep dist/ total size < 5 MB (current: ${distTotalBytes} bytes).`,
    });
  }

  return violations;
}

export function runAllInvariants(rootDir = process.cwd()) {
  const fileMap = {};
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.css')) {
        fileMap[path.relative(rootDir, full).replace(/\\/g, '/')] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(path.join(rootDir, 'src'));

  const samplesDir = path.join(rootDir, 'public', 'samples');
  const manifestPath = path.join(samplesDir, 'manifest.json');
  let manifestJson = null;
  const sampleSizes = {};
  if (fs.existsSync(manifestPath)) {
    manifestJson = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const file of collectSampleFiles(manifestJson)) {
      const full = path.join(samplesDir, file);
      if (fs.existsSync(full)) {
        sampleSizes[file] = fs.statSync(full).size;
      }
    }
  }

  const distDir = path.join(rootDir, 'dist');
  const distTotalBytes = fs.existsSync(distDir) ? dirSizeBytes(distDir) : null;

  const tasteViolations = checkTasteInvariants(fileMap);
  const domainViolations = checkDomainInvariants({
    manifestJson,
    sampleSizes,
    blocksSource: fileMap['src/workspace/blocks.ts'] ?? '',
    drumGridSource: fileMap['src/workspace/field-drum-grid.ts'] ?? '',
    astToPatternSource: fileMap['src/compiler/ast-to-pattern.ts'] ?? '',
    astToCodeSource: fileMap['src/compiler/ast-to-code.ts'] ?? '',
    engineSource: fileMap['src/audio/engine.ts'] ?? '',
    samplesTotalBytes: dirSizeBytes(samplesDir),
    distTotalBytes,
  });

  return { tasteViolations, domainViolations };
}

function main() {
  const { tasteViolations, domainViolations } = runAllInvariants(process.cwd());
  for (const v of tasteViolations) {
    console.error(`[TASTE] ${v.file}:${v.line ?? 1} violates ${v.rule} — Remediation: ${v.message}`);
  }
  for (const v of domainViolations) {
    console.error(`[DOMAIN] ${v.file} violates ${v.rule} — Remediation: ${v.message}`);
  }
  if (tasteViolations.length > 0 || domainViolations.length > 0) {
    process.exit(1);
  }
  console.log('[INVARIANTS] OK (taste and domain invariants verified)');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
