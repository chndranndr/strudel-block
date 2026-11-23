#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

export function allocateEphemeralPort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, host, () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to resolve ephemeral port')));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function createStaticHandler(distRoot) {
  const resolvedRoot = path.resolve(distRoot);
  return (req, res) => {
    try {
      const rawUrl = (req.url || '/').split('?')[0];
      const decoded = decodeURIComponent(rawUrl);
      const rel = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
      const target = path.resolve(resolvedRoot, rel);

      if (!target.startsWith(resolvedRoot)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      let filePath = target;
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err instanceof Error ? err.message : String(err));
    }
  };
}

function makeSessionDirs(rootDir, sessionId) {
  const safeId = sessionId.replace(/[^A-Za-z0-9_-]/g, '-');
  const sessionDir = path.join(rootDir, '.harness', 'sessions', safeId);
  const browserProfileDir = path.join(sessionDir, 'browser-profile');
  const viteCacheDir = path.join(sessionDir, 'vite-cache');
  const artifactsDir = path.join(sessionDir, 'artifacts');
  fs.mkdirSync(browserProfileDir, { recursive: true });
  fs.mkdirSync(viteCacheDir, { recursive: true });
  fs.mkdirSync(artifactsDir, { recursive: true });
  return {
    id: safeId,
    sessionDir,
    browserProfileDir,
    viteCacheDir,
    artifactsDir,
    metadataPath: path.join(sessionDir, 'session.json'),
    logPath: path.join(sessionDir, 'server.log'),
  };
}

function removeDirSafe(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120);
    }
  }
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup on Windows file locks
  }
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function terminatePid(pid) {
  if (!isPidAlive(pid)) return;
  try {
    process.kill(pid);
  } catch {
    // Ignore
  }
  if (process.platform === 'win32' && isPidAlive(pid)) {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      shell: false,
    });
  }
}

async function waitForHttpReady(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        return true;
      }
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

export async function withIsolatedSession(options, fn) {
  const rootDir = path.resolve(options?.rootDir ?? process.cwd());
  const mode = options?.mode ?? 'static';
  const id =
    options?.id ??
    `${options?.idPrefix ?? 'session'}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (mode !== 'static') {
    throw new Error(`withIsolatedSession currently supports static mode in-process (got ${mode})`);
  }

  const distDir = path.join(rootDir, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist/index.html not found — run `npm run build` first.');
  }

  const dirs = makeSessionDirs(rootDir, id);
  const server = http.createServer(createStaticHandler(distDir));
  let port = 0;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind static session port'));
        return;
      }
      port = addr.port;
      resolve();
    });
  });

  const session = {
    ...dirs,
    mode,
    host: '127.0.0.1',
    port,
    url: `http://127.0.0.1:${port}/`,
    pid: process.pid,
    startedAt: new Date().toISOString(),
  };
  fs.writeFileSync(dirs.metadataPath, JSON.stringify(session, null, 2) + '\n', 'utf8');

  try {
    return await fn(session);
  } finally {
    await new Promise((resolve) => server.close(() => resolve()));
    if (!options?.keepSessionDir) {
      removeDirSafe(dirs.sessionDir);
    }
  }
}

export async function testConcurrentIsolation(rootDir = process.cwd()) {
  const started = await withIsolatedSession({ rootDir, idPrefix: 'iso-a' }, async (s1) => {
    return await withIsolatedSession({ rootDir, idPrefix: 'iso-b' }, async (s2) => {
      assert.notEqual(s1.port, s2.port, 'Concurrent sessions must receive distinct ports');
      assert.notEqual(s1.sessionDir, s2.sessionDir, 'Concurrent sessions must use distinct dirs');
      assert.notEqual(
        s1.browserProfileDir,
        s2.browserProfileDir,
        'Concurrent sessions must use distinct browser profile dirs',
      );
      assert.notEqual(
        s1.artifactsDir,
        s2.artifactsDir,
        'Concurrent sessions must use distinct artifacts dirs',
      );

      const [r1, r2] = await Promise.all([fetch(s1.url), fetch(s2.url)]);
      assert.equal(r1.status, 200, 'Session 1 must return HTTP 200');
      assert.equal(r2.status, 200, 'Session 2 must return HTTP 200');
      const [html1, html2] = await Promise.all([r1.text(), r2.text()]);
      assert.ok(html1.includes('Strudel Block Studio'), 'Session 1 HTML must match studio app');
      assert.ok(html2.includes('Strudel Block Studio'), 'Session 2 HTML must match studio app');

      return {
        s1: { id: s1.id, port: s1.port, dir: s1.sessionDir },
        s2: { id: s2.id, port: s2.port, dir: s2.sessionDir },
      };
    });
  });

  assert.equal(fs.existsSync(started.s1.dir), false, 'Session 1 dir must be removed on teardown');
  assert.equal(fs.existsSync(started.s2.dir), false, 'Session 2 dir must be removed on teardown');
  return started;
}

async function cmdStart(args) {
  const rootDir = process.cwd();
  const mode = args.mode || 'static';
  const id = args.id || `session-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const dirs = makeSessionDirs(rootDir, id);
  const port = await allocateEphemeralPort('127.0.0.1');

  let childCmd = process.execPath;
  let childArgs;
  if (mode === 'static') {
    const distDir = path.join(rootDir, 'dist');
    if (!fs.existsSync(path.join(distDir, 'index.html'))) {
      throw new Error('dist/index.html not found — run `npm run build` first.');
    }
    childArgs = [path.resolve('scripts/workspace-session.mjs'), '_serve', '--root', distDir, '--port', String(port)];
  } else if (mode === 'dev' || mode === 'preview') {
    const viteBin = path.resolve('node_modules', 'vite', 'bin', 'vite.js');
    childArgs =
      mode === 'dev'
        ? [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort']
        : [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'];
  } else {
    throw new Error(`Unsupported mode "${mode}". Expected static, dev, or preview.`);
  }

  const outFd = fs.openSync(dirs.logPath, 'a');
  const child = spawn(childCmd, childArgs, {
    cwd: rootDir,
    detached: true,
    stdio: ['ignore', outFd, outFd],
    env: {
      ...process.env,
      STUDIO_SESSION_ID: dirs.id,
      STUDIO_VITE_CACHE_DIR: dirs.viteCacheDir,
    },
  });
  child.unref();
  fs.closeSync(outFd);

  const url = `http://127.0.0.1:${port}/`;
  try {
    await waitForHttpReady(url, 15000);
  } catch (err) {
    terminatePid(child.pid);
    removeDirSafe(dirs.sessionDir);
    throw err;
  }

  const metadata = {
    ...dirs,
    mode,
    host: '127.0.0.1',
    port,
    url,
    pid: child.pid,
    startedAt: new Date().toISOString(),
  };
  fs.writeFileSync(dirs.metadataPath, JSON.stringify(metadata, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(metadata, null, 2));
}

function cmdStop(args) {
  const rootDir = process.cwd();
  const sessionsRoot = path.join(rootDir, '.harness', 'sessions');
  if (!fs.existsSync(sessionsRoot)) {
    console.log('No active sessions.');
    return;
  }

  const targets = args.id
    ? [args.id]
    : fs.readdirSync(sessionsRoot).filter((name) => fs.statSync(path.join(sessionsRoot, name)).isDirectory());

  const stopped = [];
  for (const id of targets) {
    const sessionDir = path.join(sessionsRoot, id);
    const metaPath = path.join(sessionDir, 'session.json');
    if (fs.existsSync(metaPath)) {
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        terminatePid(meta.pid);
      } catch {
        // Ignore malformed metadata
      }
    }
    if (args.keepArtifacts) {
      if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
    } else {
      removeDirSafe(sessionDir);
    }
    stopped.push(id);
  }
  console.log(JSON.stringify({ stopped }, null, 2));
}

function cmdStatus() {
  const sessionsRoot = path.join(process.cwd(), '.harness', 'sessions');
  if (!fs.existsSync(sessionsRoot)) {
    console.log(JSON.stringify({ sessions: [] }, null, 2));
    return;
  }
  const sessions = [];
  for (const name of fs.readdirSync(sessionsRoot).sort()) {
    const metaPath = path.join(sessionsRoot, name, 'session.json');
    if (!fs.existsSync(metaPath)) continue;
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    sessions.push({
      id: meta.id,
      mode: meta.mode,
      url: meta.url,
      port: meta.port,
      pid: meta.pid,
      alive: isPidAlive(meta.pid),
      artifactsDir: meta.artifactsDir,
    });
  }
  console.log(JSON.stringify({ sessions }, null, 2));
}

function parseCliArgs(argv) {
  const [subcommand = 'status', ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === '--id') opts.id = rest[++i];
    else if (arg === '--mode') opts.mode = rest[++i];
    else if (arg === '--root') opts.root = rest[++i];
    else if (arg === '--port') opts.port = Number(rest[++i]);
    else if (arg === '--keep-artifacts') opts.keepArtifacts = true;
    else if (arg === '--all') opts.all = true;
  }
  return { subcommand, opts };
}

async function main() {
  const { subcommand, opts } = parseCliArgs(process.argv.slice(2));
  if (subcommand === '_serve') {
    const server = http.createServer(createStaticHandler(opts.root || path.resolve('dist')));
    server.listen(opts.port || 0, '127.0.0.1');
    return;
  }
  if (subcommand === 'start') {
    await cmdStart(opts);
    return;
  }
  if (subcommand === 'stop') {
    cmdStop(opts);
    return;
  }
  if (subcommand === 'status') {
    cmdStatus();
    return;
  }
  if (subcommand === 'test') {
    const res = await testConcurrentIsolation(process.cwd());
    console.log('[ISOLATION] OK — concurrent isolated sessions verified and torn down:');
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  throw new Error(`Unknown subcommand "${subcommand}". Use start | stop | status | test.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[ISOLATION] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
