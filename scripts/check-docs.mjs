#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const REQUIRED_CAPABILITIES = [
  'application_scaffold',
  'agent_workflow',
  'knowledge_base',
  'repository_commands',
  'quality_checks',
  'ci',
  'evaluation',
  'architecture_boundaries',
  'taste_invariants',
  'domain_invariants',
  'observability',
  'interactive_legibility',
  'workspace_isolation',
  'execution_planning',
  'review_loop',
  'workspace_cleanup',
  'entropy_control',
];

export const COMMAND_SLOTS = [
  'setup',
  'dev',
  'format',
  'check',
  'test',
  'eval',
  'doctor',
  'gc',
];

export const VALID_STATUSES = new Set([
  'implemented',
  'partial',
  'deferred',
  'not_applicable',
]);

export const INSPECTION_PROCEDURES = new Set([
  'inspect: project has no interactive surface',
  'inspect: adapter exposes the critical surface',
  'inspect: agent workflow is discoverable',
  'inspect: generated paths have regeneration evidence',
  'inspect: findings have evidence and remediation',
  'inspect: links resolve',
  'inspect: manifest matches observed artifacts',
]);

export const OPERATING_CONTRACT_MARKERS = [
  'observable acceptance criteria',
  'non-goals',
  'red -> green -> refactor',
  'proportionate verification',
  'behavior',
  'pass, fail, skipped, or blocked evidence',
  'smallest safe diff',
  'AGENTS.md',
  'docs/index.md',
  '.harness/manifest.json',
];

export const REQUIRED_BOOTSTRAP_LINKS = [
  '](docs/index.md#task-workflow)',
  '](.harness/manifest.json)',
];

export const REQUIRED_PLAN_HEADINGS = [
  'goal',
  'acceptance criteria',
  'scope / non-goals',
  'current state',
  'plan',
  'progress',
  'decisions',
  'verification',
  'remaining risks',
];

const VERIFY_TOKEN_RE = /^[A-Za-z0-9_./:@%+=,-]+(?: [A-Za-z0-9_./:@%+=,-]+)*$/;
const FORBIDDEN_VERIFY_WORDS = /(?:timestamp|sha(?:1|224|256|384|512)?|md5|secret|token|password|transient)/i;

export function slugifyHeading(headingText) {
  return headingText
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\w\s-]/g, '')
    .replace(/\s/g, '-');
}

export function extractHeadings(markdown) {
  const headings = new Set();
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      headings.add(slugifyHeading(match[1]));
    }
  }
  return headings;
}

function stripMarkdownCode(markdown) {
  const out = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push('');
      continue;
    }
    if (inFence) {
      out.push('');
      continue;
    }
    out.push(line.replace(/`[^`]*`/g, ''));
  }
  return out.join('\n');
}

export function validateMarkdownLinks(rootDir, relativeFiles) {
  const errors = [];
  const resolvedRoot = path.resolve(rootDir);

  for (const rel of relativeFiles) {
    const absSource = path.resolve(resolvedRoot, rel);
    if (!fs.existsSync(absSource)) {
      errors.push(`[DOCS] Missing markdown file ${rel} — Remediation: create ${rel} or update doc list.`);
      continue;
    }
    const cleaned = stripMarkdownCode(fs.readFileSync(absSource, 'utf8'));
    const lines = cleaned.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      const regex = /!?\[[^\]]*\]\(([^)]+)\)/g;
      let match;
      while ((match = regex.exec(lineText)) !== null) {
        const rawTarget = match[1].trim();
        if (
          !rawTarget ||
          rawTarget.startsWith('http://') ||
          rawTarget.startsWith('https://') ||
          rawTarget.startsWith('mailto:')
        ) {
          continue;
        }
        const [filePart, anchorPart] = rawTarget.split('#');
        const targetAbs = filePart
          ? path.resolve(path.dirname(absSource), filePart)
          : absSource;

        if (!targetAbs.startsWith(resolvedRoot)) {
          errors.push(
            `[DOCS] ${rel}:${i + 1} escapes repository root via link (${rawTarget}) — Remediation: use a repository-relative path.`,
          );
          continue;
        }

        if (!fs.existsSync(targetAbs)) {
          errors.push(
            `[DOCS] ${rel}:${i + 1} has broken link (${rawTarget}) — Remediation: fix path or create target.`,
          );
          continue;
        }

        if (anchorPart && targetAbs.endsWith('.md')) {
          const headings = extractHeadings(fs.readFileSync(targetAbs, 'utf8'));
          if (!headings.has(anchorPart)) {
            errors.push(
              `[DOCS] ${rel}:${i + 1} references missing anchor #${anchorPart} in ${rawTarget} — Remediation: align heading or anchor slug.`,
            );
          }
        }
      }
    }
  }

  return errors;
}

export function validateAgentsContract(content) {
  const errors = [];
  for (const marker of OPERATING_CONTRACT_MARKERS) {
    if (!content.includes(marker)) {
      errors.push(
        `[DOCS] AGENTS.md omits operating contract marker ${JSON.stringify(marker)} — Remediation: include ${JSON.stringify(marker)} in AGENTS.md.`,
      );
    }
  }
  for (const link of REQUIRED_BOOTSTRAP_LINKS) {
    if (!content.includes(link)) {
      errors.push(
        `[DOCS] AGENTS.md omits required link ${link} — Remediation: add markdown link ending with ${link}.`,
      );
    }
  }
  return errors;
}

export function isValidVerifyEntry(value) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    return false;
  }
  if (INSPECTION_PROCEDURES.has(value)) {
    return true;
  }
  if (value.startsWith('inspect:') || FORBIDDEN_VERIFY_WORDS.test(value)) {
    return false;
  }
  if (!VERIFY_TOKEN_RE.test(value)) {
    return false;
  }
  if (value.startsWith('/') || value.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(value)) {
    return false;
  }
  return !value.includes('..');
}

export function resolvesVerifyEntry(value, commands) {
  if (!isValidVerifyEntry(value)) {
    return false;
  }
  if (INSPECTION_PROCEDURES.has(value)) {
    return true;
  }
  if (!commands || typeof commands !== 'object') {
    return false;
  }
  return Object.values(commands).some((cmd) => typeof cmd === 'string' && cmd === value);
}

function isRepoRelativePosixPath(p) {
  return (
    typeof p === 'string' &&
    p.length > 0 &&
    !p.includes('\\') &&
    !p.startsWith('/') &&
    !/^[A-Za-z]:/.test(p) &&
    !p.split('/').includes('..')
  );
}

export function validateManifest(manifest, rootDir, options = {}) {
  const requireArtifactsExist = options.requireArtifactsExist !== false;
  const errors = [];

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['[MANIFEST] Manifest must be a JSON object — Remediation: regenerate .harness/manifest.json.'];
  }

  if (manifest.schema_version !== 2) {
    errors.push('[MANIFEST] schema_version must be 2 — Remediation: upgrade manifest to schema v2.');
  }

  if (!['lite', 'standard', 'full'].includes(manifest.profile)) {
    errors.push(`[MANIFEST] Invalid profile ${JSON.stringify(manifest.profile)} — Remediation: set profile to lite, standard, or full.`);
  }

  if (!manifest.project || typeof manifest.project !== 'object') {
    errors.push('[MANIFEST] Missing project metadata — Remediation: set project.kind and project.stacks.');
  } else {
    if (typeof manifest.project.kind !== 'string' || !manifest.project.kind.trim()) {
      errors.push('[MANIFEST] project.kind must be a non-empty string.');
    }
    const stacks = manifest.project.stacks;
    if (!Array.isArray(stacks) || stacks.length === 0) {
      errors.push('[MANIFEST] project.stacks must be a non-empty sorted array.');
    } else {
      const sorted = [...stacks].sort();
      if (JSON.stringify(stacks) !== JSON.stringify(sorted) || new Set(stacks).size !== stacks.length) {
        errors.push('[MANIFEST] project.stacks must be unique and sorted.');
      }
      for (const s of stacks) {
        if (typeof s !== 'string' || !s.trim() || /\d+\.\d+|^v?\d+$/.test(s)) {
          errors.push(`[MANIFEST] Invalid stack entry ${JSON.stringify(s)} — omit versions.`);
        }
      }
    }
  }

  if (!manifest.commands || typeof manifest.commands !== 'object' || Array.isArray(manifest.commands)) {
    errors.push('[MANIFEST] Missing commands object.');
  } else {
    const keys = Object.keys(manifest.commands);
    if (JSON.stringify(keys) !== JSON.stringify(COMMAND_SLOTS)) {
      errors.push(
        `[MANIFEST] commands keys must be exactly ${COMMAND_SLOTS.join(', ')} in order (got ${keys.join(', ')}).`,
      );
    }
    for (const slot of COMMAND_SLOTS) {
      const val = manifest.commands[slot];
      if (val !== null && (typeof val !== 'string' || !val.trim())) {
        errors.push(`[MANIFEST] commands.${slot} must be a non-empty string or null.`);
      }
    }
  }

  const allowedCapSet = new Set(REQUIRED_CAPABILITIES);
  const capabilities = manifest.capabilities;
  if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) {
    errors.push('[MANIFEST] Missing capabilities object.');
  } else {
    for (const [capName, entry] of Object.entries(capabilities)) {
      if (!allowedCapSet.has(capName)) {
        errors.push(`[MANIFEST] Unknown capability ${capName} — use v2 taxonomy.`);
        continue;
      }
      if (!entry || typeof entry !== 'object') {
        errors.push(`[MANIFEST] Capability ${capName} must be an object.`);
        continue;
      }
      if (!VALID_STATUSES.has(entry.status)) {
        errors.push(`[MANIFEST] Capability ${capName} has invalid status ${JSON.stringify(entry.status)}.`);
      }
      if (!Array.isArray(entry.artifacts)) {
        errors.push(`[MANIFEST] Capability ${capName} must have an artifacts array.`);
      } else {
        for (const art of entry.artifacts) {
          if (!isRepoRelativePosixPath(art)) {
            errors.push(`[MANIFEST] Capability ${capName} has invalid artifact path ${JSON.stringify(art)}.`);
          } else if (requireArtifactsExist && !fs.existsSync(path.join(rootDir, art))) {
            errors.push(`[MANIFEST] Capability ${capName} references missing artifact ${art}.`);
          }
        }
      }
      if (entry.status === 'implemented') {
        if (!Array.isArray(entry.verify) || entry.verify.length === 0) {
          errors.push(`[MANIFEST] Implemented capability ${capName} requires non-empty verify array.`);
        }
      }
      if (entry.verify !== undefined) {
        if (!Array.isArray(entry.verify)) {
          errors.push(`[MANIFEST] Capability ${capName} verify must be an array.`);
        } else {
          for (const v of entry.verify) {
            if (!isValidVerifyEntry(v)) {
              errors.push(`[MANIFEST] Capability ${capName} has malformed verify entry ${JSON.stringify(v)}.`);
            } else if (!resolvesVerifyEntry(v, manifest.commands)) {
              errors.push(`[MANIFEST] Capability ${capName} verify entry ${JSON.stringify(v)} does not resolve in commands or closed inspect vocabulary.`);
            }
          }
        }
      }
    }

    if (manifest.profile === 'full') {
      for (const reqCap of REQUIRED_CAPABILITIES) {
        if (!(reqCap in capabilities)) {
          errors.push(`[MANIFEST] Full profile requires capability ${reqCap} in capabilities.`);
        }
      }
    }
  }

  if (!Array.isArray(manifest.managed_artifacts)) {
    errors.push('[MANIFEST] managed_artifacts must be an array.');
  } else {
    const sorted = [...manifest.managed_artifacts].sort();
    if (
      JSON.stringify(manifest.managed_artifacts) !== JSON.stringify(sorted) ||
      new Set(manifest.managed_artifacts).size !== manifest.managed_artifacts.length
    ) {
      errors.push('[MANIFEST] managed_artifacts must be unique and sorted.');
    }
    for (const art of manifest.managed_artifacts) {
      if (!isRepoRelativePosixPath(art)) {
        errors.push(`[MANIFEST] Invalid managed_artifacts path ${JSON.stringify(art)}.`);
      } else if (requireArtifactsExist && !fs.existsSync(path.join(rootDir, art))) {
        errors.push(`[MANIFEST] managed_artifacts references missing file ${art}.`);
      }
    }
  }

  if (!Array.isArray(manifest.deferred)) {
    errors.push('[MANIFEST] deferred must be an array.');
  } else {
    const deferredCaps = new Set();
    for (const item of manifest.deferred) {
      if (!item || typeof item !== 'object') {
        errors.push('[MANIFEST] Each deferred entry must be an object.');
        continue;
      }
      const keys = Object.keys(item).sort();
      if (JSON.stringify(keys) !== JSON.stringify(['capability', 'next_step', 'reason'])) {
        errors.push(`[MANIFEST] Deferred entry keys must be exactly capability, reason, next_step (got ${keys.join(', ')}).`);
      }
      const capEntry = capabilities?.[item.capability];
      if (!capEntry || !['deferred', 'partial'].includes(capEntry.status)) {
        errors.push(`[MANIFEST] Deferred entry ${item.capability} must map to a deferred or partial capability.`);
      }
      deferredCaps.add(item.capability);
    }
    if (capabilities && typeof capabilities === 'object') {
      for (const [capName, entry] of Object.entries(capabilities)) {
        if (entry?.status === 'deferred' && !deferredCaps.has(capName)) {
          errors.push(`[MANIFEST] Deferred capability ${capName} is missing from deferred array.`);
        }
      }
    }
  }

  if (!Array.isArray(manifest.evidence_gaps)) {
    errors.push('[MANIFEST] evidence_gaps must be an array.');
  }

  return errors;
}

export function validatePlans(rootDir) {
  const plansDir = path.join(rootDir, 'docs', 'plans');
  if (!fs.existsSync(plansDir)) {
    return [];
  }
  const errors = [];
  for (const name of fs.readdirSync(plansDir).sort()) {
    if (!name.endsWith('.md')) {
      continue;
    }
    const content = fs.readFileSync(path.join(plansDir, name), 'utf8');
    const headings = extractHeadings(content);
    for (const req of REQUIRED_PLAN_HEADINGS) {
      const expectedSlug = slugifyHeading(req);
      if (!headings.has(expectedSlug)) {
        errors.push(`[PLANS] docs/plans/${name} is missing required section heading "# ${req}"`);
      }
    }
  }
  return errors;
}

export function validateWorkflows(rootDir) {
  const workflowsDir = path.join(rootDir, '.github', 'workflows');
  if (!fs.existsSync(workflowsDir)) {
    return [];
  }

  const errors = [];
  const pkgPath = path.join(rootDir, 'package.json');
  let scripts = {};
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
    } catch (err) {
      errors.push(`[CI] Failed to parse package.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const files = fs
    .readdirSync(workflowsDir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();

  for (const name of files) {
    const rel = `.github/workflows/${name}`;
    const raw = fs.readFileSync(path.join(workflowsDir, name), 'utf8');
    const lines = raw.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      if (/^\t/.test(lines[i])) {
        errors.push(`[CI] ${rel}:${i + 1} uses tab indentation — Remediation: use spaces in YAML.`);
      }
    }

    for (const key of ['name', 'on', 'permissions', 'jobs']) {
      if (!new RegExp(`^${key}:`, 'm').test(raw)) {
        errors.push(`[CI] ${rel} is missing top-level "${key}:" key.`);
      }
    }

    const npmRunRegex = /\bnpm run ([A-Za-z0-9:_-]+)/g;
    let match;
    while ((match = npmRunRegex.exec(raw)) !== null) {
      const scriptName = match[1];
      if (!(scriptName in scripts)) {
        errors.push(
          `[CI] ${rel} references missing package.json script "npm run ${scriptName}" — Remediation: add script or fix workflow.`,
        );
      }
    }
  }

  return errors;
}

export function runDocsCheck(rootDir = process.cwd()) {
  const errors = [];
  const agentsPath = path.join(rootDir, 'AGENTS.md');
  if (!fs.existsSync(agentsPath)) {
    errors.push('[DOCS] Missing AGENTS.md at repository root.');
  } else {
    errors.push(...validateAgentsContract(fs.readFileSync(agentsPath, 'utf8')));
  }

  const mdFiles = [];
  if (fs.existsSync(agentsPath)) {
    mdFiles.push('AGENTS.md');
  }
  if (fs.existsSync(path.join(rootDir, 'prd.md'))) {
    mdFiles.push('prd.md');
  }
  const docsDir = path.join(rootDir, 'docs');
  if (fs.existsSync(docsDir)) {
    const walkDocs = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkDocs(full);
        } else if (entry.name.endsWith('.md')) {
          mdFiles.push(path.relative(rootDir, full).replace(/\\/g, '/'));
        }
      }
    };
    walkDocs(docsDir);
  }

  errors.push(...validateMarkdownLinks(rootDir, mdFiles.sort()));
  errors.push(...validatePlans(rootDir));
  errors.push(...validateWorkflows(rootDir));

  const manifestPath = path.join(rootDir, '.harness', 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    errors.push('[MANIFEST] Missing .harness/manifest.json — Remediation: initialize manifest.');
  } else {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      errors.push(...validateManifest(manifest, rootDir, { requireArtifactsExist: true }));
    } catch (err) {
      errors.push(`[MANIFEST] Failed to parse .harness/manifest.json: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { checkedDocs: mdFiles.length, errors };
}

function main() {
  const result = runDocsCheck(process.cwd());
  if (result.errors.length > 0) {
    for (const err of result.errors) {
      console.error(err);
    }
    process.exit(1);
  }
  console.log(`[DOCS] OK (${result.checkedDocs} markdown files and manifest verified)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
