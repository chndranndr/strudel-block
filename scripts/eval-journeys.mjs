#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withStudioBrowser } from './browser-legibility.mjs';
import { testConcurrentIsolation, withIsolatedSession } from './workspace-session.mjs';

function dirSizeBytes(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSizeBytes(full) : fs.statSync(full).size;
  }
  return total;
}

function collectSampleFiles(manifest) {
  const files = [];
  for (const [k, v] of Object.entries(manifest)) {
    if (k.startsWith('_')) continue;
    if (typeof v === 'string') files.push(v);
    else if (Array.isArray(v)) files.push(...v);
    else if (v && typeof v === 'object') {
      for (const nested of Object.values(v)) {
        if (typeof nested === 'string') files.push(nested);
        else if (Array.isArray(nested)) files.push(...nested);
      }
    }
  }
  return files;
}

async function main() {
  const rootDir = process.cwd();
  const distDir = path.join(rootDir, 'dist');
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'dist/index.html missing; run npm run build first');

  const gates = [];

  // Gate 1: Offline bundle and sample budget
  const distBytes = dirSizeBytes(distDir);
  assert.ok(distBytes < 5 * 1024 * 1024, `dist/ size ${distBytes} exceeds 5 MB NFR`);
  const sampleManifest = JSON.parse(fs.readFileSync(path.join(distDir, 'samples', 'manifest.json'), 'utf8'));
  const sampleFiles = collectSampleFiles(sampleManifest);
  for (const file of sampleFiles) {
    assert.ok(fs.existsSync(path.join(distDir, 'samples', file)), `Missing built sample dist/samples/${file}`);
  }
  gates.push({
    gate: 'offline_bundle_budget',
    status: 'pass',
    distBytes,
    sampleCount: sampleFiles.length,
  });

  // Gate 2: Concurrent workspace isolation
  const isoResult = await testConcurrentIsolation(rootDir);
  gates.push({
    gate: 'workspace_isolation',
    status: 'pass',
    ports: [isoResult.s1.port, isoResult.s2.port],
  });

  // Gates 3-8: Live browser critical journeys via headless CDP
  await withIsolatedSession({ rootDir, mode: 'static', idPrefix: 'eval' }, async (session) => {
    await withStudioBrowser(session, async (browser) => {
      // Journey 1: Boot, Starter Workspace, Health, Accessibility
      await browser.navigate(session.url);
      await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
      await browser.waitFor('document.querySelectorAll("#blockly-container svg.blocklySvg .blocklyBlockCanvas g.blocklyDraggable").length >= 3', 10000);

      const telemetry1 = await browser.getTelemetry();
      assert.equal(telemetry1.domHealth?.ready, true, 'Health script must report ready=true');
      assert.ok(
        telemetry1.snapshot?.traces.some((t) => t.name === 'studio.bootstrap' && t.status === 'ok'),
        'studio.bootstrap span must be recorded',
      );
      const a11y = await browser.getAccessibilityAudit();
      assert.equal(a11y.unlabeled.length, 0, 'All interactive controls must have accessible labels');
      gates.push({
        gate: 'journey_boot_and_accessibility',
        status: 'pass',
        axNodeCount: a11y.axNodeCount,
        blockCount: telemetry1.domHealth.blockCount,
      });

      // Journey 2: Peek at Code (1-to-1 explicit rests, zero stepTicks telemetry)
      await browser.click('#btn-code-drawer');
      await browser.waitFor('document.getElementById("code-drawer")?.hidden === false', 5000);
      const code1 = await browser.evalJs('document.getElementById("code-drawer-output")?.textContent ?? ""');
      const codeExpanded = await browser.evalJs('document.getElementById("btn-code-drawer")?.getAttribute("aria-expanded")');
      assert.equal(codeExpanded, 'true');
      assert.ok(code1.includes('setcps(120 / 60 / 4)'), 'Initial code must include 120 BPM cps header');
      assert.ok(code1.includes('~'), 'Initial code must render explicit rest (~) tokens');
      assert.ok(code1.includes('s("bd'), 'Initial code must render drum grid code');
      assert.ok(code1.includes('note("c4'), 'Initial code must render melody code');
      assert.equal(code1.includes('_playhead'), false, 'Peek code must never leak _playhead');
      assert.equal(code1.includes('stepTicks'), false, 'Peek code must never leak stepTicks');
      gates.push({ gate: 'journey_peek_at_code', status: 'pass' });

      // Journey 3: Preset Switching & Live Sync (clean initial preset -> no confirm dialog)
      await browser.select('#preset-select', '8bit-adventure');
      await browser.waitFor('document.getElementById("tempo-readout")?.textContent?.trim() === "136 BPM"', 5000);
      const code8Bit = await browser.evalJs('document.getElementById("code-drawer-output")?.textContent ?? ""');
      assert.ok(code8Bit.includes('setcps(136 / 60 / 4)'), 'Preset code must reflect 136 BPM');
      assert.ok(code8Bit.includes('chiptune'), '8-Bit Adventure code must include chiptune');
      assert.ok(code8Bit.includes('laser'), '8-Bit Adventure code must include laser');
      const telemetry3 = await browser.getTelemetry();
      assert.ok(telemetry3.snapshot.metrics.presetLoadCount >= 1, 'presetLoadCount must increment');
      gates.push({ gate: 'journey_preset_switch', status: 'pass', bpm: 136 });

      // Journey 4: Share URL Compression & Reload Round-Trip
      await browser.click('#btn-share');
      await browser.waitFor('window.location.hash.startsWith("#s=")', 5000);
      const shareHash = await browser.evalJs('window.location.hash');
      assert.ok(shareHash.startsWith('#s=') && shareHash.length > 20, 'Share button must encode #s= hash');
      await browser.evalJs('localStorage.clear()');
      // Navigate away first so opening the exact same #s= URL performs a cold page load
      await browser.navigate('about:blank');
      await browser.navigate(`${session.url}${shareHash}`);
      await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
      const reloadState = await browser.evalJs(`(() => ({
        tempo: document.getElementById('tempo-readout')?.textContent?.trim() ?? '',
        toast: document.getElementById('studio-toast')?.textContent?.trim() ?? '',
      }))()`);
      assert.equal(reloadState.tempo, '136 BPM', 'Reloading shared URL must restore 136 BPM');
      assert.ok(reloadState.toast.includes('Loaded shared song!'), 'Reloading shared URL must announce toast');
      await browser.click('#btn-code-drawer');
      await browser.waitFor('document.getElementById("code-drawer")?.hidden === false', 5000);
      const reloadedCode = await browser.evalJs('document.getElementById("code-drawer-output")?.textContent ?? ""');
      assert.ok(reloadedCode.includes('chiptune') && reloadedCode.includes('laser'), 'Shared URL reload must preserve song blocks');
      gates.push({ gate: 'journey_share_roundtrip', status: 'pass', hashLength: shareHash.length });

      // Journey 5: Play/Stop Transport, Metronome & Ear-Safety Limiter
      await browser.click('#btn-metronome');
      await browser.waitFor('document.getElementById("btn-metronome")?.getAttribute("aria-pressed") === "true"', 5000);
      await browser.click('#btn-play-stop');
      await browser.waitFor('window.__STUDIO_TELEMETRY__?.getHealth().playing === true', 10000);
      const playingInfo = await browser.evalJs(`(() => ({
        btnText: document.getElementById('btn-play-stop')?.textContent?.trim() ?? '',
        audioStatus: document.getElementById('audio-status')?.textContent?.trim() ?? '',
        health: window.__STUDIO_TELEMETRY__?.getHealth() ?? null,
      }))()`);
      assert.equal(playingInfo.btnText, 'Stop');
      assert.ok(playingInfo.audioStatus.includes('Limiter -6dB / 0.8'));
      assert.deepEqual(
        {
          threshold: playingInfo.health?.limiter?.threshold,
          ratio: playingInfo.health?.limiter?.ratio,
          masterGain: playingInfo.health?.limiter?.masterGain,
        },
        { threshold: -6, ratio: 16, masterGain: 0.8 },
      );

      await browser.click('#btn-play-stop');
      await browser.waitFor('window.__STUDIO_TELEMETRY__?.getHealth().playing === false', 5000);
      const stoppedTelemetry = await browser.getTelemetry();
      assert.ok(
        stoppedTelemetry.snapshot.traces.some((t) => t.name === 'transport.play' && t.status === 'ok'),
        'transport.play span must succeed',
      );
      assert.ok(
        stoppedTelemetry.snapshot.traces.some((t) => t.name === 'transport.stop' && t.status === 'ok'),
        'transport.stop span must succeed',
      );
      gates.push({
        gate: 'journey_transport_and_limiter',
        status: 'pass',
        audioState: playingInfo.health?.audioState,
      });

      // Journey 6: Visual legibility screenshot capture
      const shotPath = path.join(session.artifactsDir, 'eval-studio.png');
      const shot = await browser.captureScreenshot(shotPath);
      const pngHeader = fs.readFileSync(shot.path).subarray(0, 4).toString('hex');
      assert.ok(shot.bytes > 5000 && pngHeader === '89504e47', 'Screenshot must be a valid PNG');
      gates.push({
        gate: 'journey_visual_screenshot',
        status: 'pass',
        bytes: shot.bytes,
      });

      const errors = browser.getErrors();
      assert.equal(errors.consoleErrors.length, 0, `Unexpected console errors: ${errors.consoleErrors.join('; ')}`);
      assert.equal(errors.pageExceptions.length, 0, `Unexpected page exceptions: ${errors.pageExceptions.join('; ')}`);
      assert.equal(errors.logErrors.length, 0, `Unexpected browser log errors: ${errors.logErrors.join('; ')}`);
      assert.equal(errors.dialogs.length, 0, `Unexpected JS dialogs: ${errors.dialogs.join('; ')}`);
    });
  });

  // Gate 9: Quality scorecard & gap ledger verification
  const qualityDoc = fs.readFileSync(path.join(rootDir, 'docs', 'quality.md'), 'utf8');
  assert.ok(qualityDoc.includes('Verification scorecard') && qualityDoc.includes('Technical debt'), 'docs/quality.md must contain scorecard and debt ledger');
  gates.push({ gate: 'quality_scorecard_ledger', status: 'pass' });

  console.log('[EVAL] All 9 Full-profile evaluation gates passed:');
  console.log(JSON.stringify(gates, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[EVAL] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
