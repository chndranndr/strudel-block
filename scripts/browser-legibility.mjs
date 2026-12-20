#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withIsolatedSession } from './workspace-session.mjs';

export function findBrowserBinary() {
  const candidates = [];
  if (process.env.BROWSER_BIN) {
    candidates.push(process.env.BROWSER_BIN);
  }

  if (process.platform === 'win32') {
    const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const localApp = process.env.LOCALAPPDATA || '';
    candidates.push(
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(localApp, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    );
  }

  for (const bin of candidates) {
    if (bin && fs.existsSync(bin)) {
      return bin;
    }
  }

  throw new Error(
    'No Chromium/Edge/Chrome browser binary found. Set BROWSER_BIN to a valid Chromium executable.',
  );
}

function terminateBrowser(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill('SIGTERM');
  } catch {
    // Ignore
  }
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      shell: false,
    });
  }
}

export async function withStudioBrowser(session, fn) {
  const browserBin = findBrowserBinary();
  const child = spawn(
    browserBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--no-sandbox',
      '--remote-debugging-port=0',
      `--user-data-dir=${session.browserProfileDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
      '--window-size=1280,840',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let ws = null;

  try {
    const devToolsWsUrl = await new Promise((resolve, reject) => {
      let stderr = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for headless browser DevTools port. Stderr: ${stderr}`));
      }, 15000);

      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`Browser exited prematurely with code ${code}. Stderr: ${stderr}`));
      });

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
        const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
    });

    const cdpPort = new URL(devToolsWsUrl).port;
    let pageTarget = null;
    for (let i = 0; i < 20; i++) {
      const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      pageTarget = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (pageTarget) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    if (!pageTarget) {
      throw new Error('Could not find CDP page target.');
    }

    ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', (err) => reject(err), { once: true });
    });

    let nextId = 0;
    const pending = new Map();
    const consoleErrors = [];
    const pageExceptions = [];
    const logErrors = [];
    const dialogs = [];

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
        }, 15000);
        pending.set(id, {
          resolve: (res) => {
            clearTimeout(timeout);
            resolve(res);
          },
          reject: (err) => {
            clearTimeout(timeout);
            reject(err);
          },
        });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && pending.has(msg.id)) {
        const handler = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) {
          handler.reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        } else {
          handler.resolve(msg.result);
        }
        return;
      }

      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || [])
          .map((a) => a.value ?? a.description ?? '')
          .join(' ');
        consoleErrors.push(text);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params?.exceptionDetails;
        pageExceptions.push(details?.exception?.description || details?.text || 'Unknown exception');
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        logErrors.push(msg.params.entry.text || 'Log error');
      } else if (msg.method === 'Page.javascriptDialogOpening') {
        dialogs.push(msg.params?.message || '');
        void send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      }
    });

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Log.enable');
    await send('Accessibility.enable');

    const evalJs = async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(
          `Page JS error: ${
            result.exceptionDetails.exception?.description || result.exceptionDetails.text
          }`,
        );
      }
      return result.result?.value;
    };

    const waitFor = async (expression, timeoutMs = 10000, intervalMs = 100) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const val = await evalJs(expression);
        if (val) return val;
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      throw new Error(`Timed out waiting for condition: ${expression}`);
    };

    const navigate = async (url) => {
      await send('Page.navigate', { url });
      await waitFor('document.readyState === "complete"', 10000);
    };

    const click = async (selector) => {
      const ok = await evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!ok) {
        throw new Error(`Element not found for click: ${selector}`);
      }
    };

    const selectDirectory = async (selector, directory) => {
      const { root } = await send('DOM.getDocument');
      const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId || !fs.statSync(directory).isDirectory()) throw Error('Missing bank picker or folder');
      await send('DOM.setFileInputFiles', { nodeId, files: [path.resolve(directory)] });
    };

    const select = async (selector, value) => {
      const ok = await evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.value = ${JSON.stringify(value)};
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      if (!ok) {
        throw new Error(`Element not found for select: ${selector}`);
      }
    };

    const clickPoint = async (selector) => {
      const pt = await evalJs(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      })()`);
      if (!pt) {
        throw new Error(`Visible element not found for clickPoint: ${selector}`);
      }
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: pt.x,
        y: pt.y,
        button: 'none',
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: pt.x,
        y: pt.y,
        button: 'left',
        clickCount: 1,
      });
      await send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: pt.x,
        y: pt.y,
        button: 'left',
        clickCount: 1,
      });
    };

    const setOffline = async (offline) => {
      await send('Network.emulateNetworkConditions', {
        offline: Boolean(offline),
        latency: 0,
        downloadThroughput: offline ? 0 : -1,
        uploadThroughput: offline ? 0 : -1,
      });
    };

    const setViewport = async (width, height, mobile = false) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: 1,
        mobile: Boolean(mobile),
      });
    };

    const captureScreenshot = async (outPath) => {
      const res = await send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(res.data, 'base64');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, buf);
      return { path: outPath, bytes: buf.byteLength };
    };

    const getAccessibilityAudit = async () => {
      const axTree = await send('Accessibility.getFullAXTree');
      const domAudit = await evalJs(`(() => {
        const controls = Array.from(document.querySelectorAll('header button, header select, header input, aside button, #sync-popover button, #sync-popover input'));
        const unlabeled = [];
        for (const el of controls) {
          const ariaLabel = el.getAttribute('aria-label') || '';
          const text = (el.textContent || '').trim();
          const title = el.getAttribute('title') || '';
          if (!ariaLabel && !text && !title) {
            unlabeled.push(el.id || el.className || el.tagName);
          }
        }
        const playBtn = document.getElementById('btn-play-stop');
        const metBtn = document.getElementById('btn-metronome');
        const codeBtn = document.getElementById('btn-code-drawer');
        return {
          totalControlsChecked: controls.length,
          unlabeled,
          aria: {
            playPressed: playBtn?.getAttribute('aria-pressed') ?? null,
            metronomePressed: metBtn?.getAttribute('aria-pressed') ?? null,
            codeExpanded: codeBtn?.getAttribute('aria-expanded') ?? null,
          },
        };
      })()`);
      return {
        axNodeCount: Array.isArray(axTree?.nodes) ? axTree.nodes.length : 0,
        ...domAudit,
      };
    };

    const getTelemetry = async () =>
      evalJs(`(() => {
        const scriptEl = document.getElementById('studio-health');
        let domHealth = null;
        if (scriptEl && scriptEl.textContent) {
          try { domHealth = JSON.parse(scriptEl.textContent); } catch {}
        }
        return {
          datasetHealth: document.documentElement.dataset.studioHealth ?? null,
          domHealth,
          snapshot: window.__STUDIO_TELEMETRY__ ? window.__STUDIO_TELEMETRY__.getSnapshot() : null,
        };
      })()`);

    const getErrors = () => ({
      consoleErrors: [...consoleErrors],
      pageExceptions: [...pageExceptions],
      logErrors: [...logErrors],
      dialogs: [...dialogs],
    });

    return await fn({
      browserBin,
      navigate,
      evalJs,
      waitFor,
      click,
      clickPoint,
      select,
      selectDirectory,
      setOffline,
      setViewport,
      captureScreenshot,
      getAccessibilityAudit,
      getTelemetry,
      getErrors,
    });
  } finally {
    try {
      ws?.close();
    } catch {
      // Ignore close error
    }
    terminateBrowser(child);
  }
}

async function main() {
  const args = process.argv.slice(2);
  let screenshotArg = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--screenshot') {
      screenshotArg = path.resolve(args[++i]);
    }
  }

  const summary = await withIsolatedSession({ mode: 'static', idPrefix: 'legibility' }, async (session) => {
    return await withStudioBrowser(session, async (browser) => {
      await browser.navigate(session.url);
      await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
      await browser.waitFor('Boolean(document.querySelector("#blockly-container svg.blocklySvg"))', 10000);

      const telemetry = await browser.getTelemetry();
      const a11y = await browser.getAccessibilityAudit();
      const domState = await browser.evalJs(`(() => ({
        title: document.title,
        renderedBlocks: document.querySelectorAll('#blockly-container svg.blocklySvg .blocklyBlockCanvas g.blocklyDraggable').length,
        playButtonText: document.getElementById('btn-play-stop')?.textContent?.trim() ?? null,
        tempoReadout: document.getElementById('tempo-readout')?.textContent?.trim() ?? null,
        audioStatus: document.getElementById('audio-status')?.textContent?.trim() ?? null,
      }))()`);

      const outShot = screenshotArg || path.join(session.artifactsDir, 'legibility.png');
      const shot = await browser.captureScreenshot(outShot);
      const header = fs.readFileSync(shot.path).subarray(0, 4).toString('hex');
      if (shot.bytes < 5000 || header !== '89504e47') {
        throw new Error(`Invalid screenshot output (${shot.bytes} bytes, header ${header})`);
      }

      const errors = browser.getErrors();
      if (
        errors.consoleErrors.length > 0 ||
        errors.pageExceptions.length > 0 ||
        errors.logErrors.length > 0
      ) {
        throw new Error(`Runtime errors observed: ${JSON.stringify(errors)}`);
      }
      if (a11y.unlabeled.length > 0) {
        throw new Error(`Unlabeled controls found: ${a11y.unlabeled.join(', ')}`);
      }

      return {
        browserBin: browser.browserBin,
        url: session.url,
        domState,
        a11y,
        health: telemetry.domHealth,
        screenshotBytes: shot.bytes,
        screenshotSavedAt: screenshotArg ? shot.path : '(ephemeral session artifact cleaned up)',
        errors,
      };
    });
  });

  console.log('[LEGIBILITY] OK:');
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[LEGIBILITY] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
