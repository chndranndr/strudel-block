#!/usr/bin/env node
import { verifyAutosaveRecovery } from './autosave-journey.mjs';
import { parityJourney, verifyRecordedPitch } from './parity-journey.mjs';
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

      // Journey 6: Bluetooth Sync Offset Control & Persistence
      await browser.click('#btn-sync');
      await browser.waitFor('document.getElementById("sync-popover")?.hidden === false', 5000);
      await browser.evalJs(`(() => {
        const slider = document.getElementById('sync-slider');
        slider.value = '80';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await browser.waitFor('document.getElementById("sync-readout")?.textContent?.trim() === "+80 ms"', 5000);
      const savedSync = await browser.evalJs('localStorage.getItem("strudel-block-studio:latency-offset-ms:v1")');
      assert.equal(savedSync, '80', 'Bluetooth sync offset must persist to localStorage');
      await browser.click('#btn-sync-reset');
      await browser.waitFor('document.getElementById("sync-readout")?.textContent?.trim() === "0 ms"', 5000);
      await browser.click('#btn-sync-close');
      await browser.waitFor('document.getElementById("sync-popover")?.hidden === true', 5000);
      gates.push({ gate: 'journey_bluetooth_sync_offset', status: 'pass' });

      // Journey 7: Visual legibility screenshot capture (clean desktop 1280x840)
      const shotPath = path.join(session.artifactsDir, 'eval-studio.png');
      const shot = await browser.captureScreenshot(shotPath);
      const pngHeader = fs.readFileSync(shot.path).subarray(0, 4).toString('hex');
      assert.ok(shot.bytes > 5000 && pngHeader === '89504e47', 'Screenshot must be a valid PNG');
      gates.push({
        gate: 'journey_visual_screenshot',
        status: 'pass',
        bytes: shot.bytes,
      });

      // Journey 8: Custom Field Editing (DropDownDiv 1/16 resolution + pad toggle + live Peek & autosave)
      // Pick first drum grid block's SVG field (width ~148px) using real pointer events
      await browser.clickPoint('#blockly-container svg.blocklySvg .blocklyEditableField rect[width="148"]');
      await browser.waitFor('Boolean(document.querySelector(".blocklyDropDownDiv .drum-grid-editor"))', 5000);
      const editorCheck = await browser.evalJs(`(() => {
        const pads = document.querySelectorAll('.drum-grid-editor .drum-pad');
        const contentRect = document.querySelector('.blocklyDropDownContent')?.getBoundingClientRect();
        const editorRect = document.querySelector('.drum-grid-editor')?.getBoundingClientRect();
        return {
          padCount: pads.length,
          clippedBottom: Boolean(contentRect && editorRect && editorRect.bottom > contentRect.bottom + 2),
          padHeight: pads[0]?.getBoundingClientRect().height ?? 0,
        };
      })()`);
      assert.equal(editorCheck.padCount, 48, '8-Bit Adventure drum grid must render 48 pads (3x16)');
      assert.equal(editorCheck.clippedBottom, false, '1/16 Drum Beat popup must fit inside DropDownContent');
      assert.ok(editorCheck.padHeight >= 44, `1/16 drum pad height (${editorCheck.padHeight}) must be >= 44px`);

      // Switch to 1/4 resolution cleanly, toggle kick step 1, verify Peek code + autosave update
      await browser.click('.drum-grid-editor .resolution-btn[aria-label*="4 steps"]');
      await browser.waitFor('document.querySelectorAll(".drum-grid-editor .drum-pad").length === 12', 5000);
      await browser.clickPoint('.drum-grid-editor .drum-pad[data-row="0"][data-col="1"]');
      await browser.waitFor('(document.getElementById("code-drawer-output")?.textContent ?? "").includes("bd ~ bd bd")', 5000);
      await browser.click('.drum-grid-editor .dropdown-btn-primary');
      await browser.waitFor('!document.querySelector(".blocklyDropDownDiv .drum-grid-editor")', 5000);
      await browser.waitFor('Boolean(localStorage.getItem("strudel-block-studio:workspace:v1"))', 5000);
      gates.push({ gate: 'journey_custom_field_editing', status: 'pass' });

      // Journey 9: Tablet Viewport (768x1024) Layout & Overlay Drawer Check
      await browser.setViewport(768, 1024, true);
      await browser.evalJs('window.dispatchEvent(new Event("resize"))');
      await browser.waitFor('window.innerWidth === 768', 5000);
      const tabletMetrics = await browser.evalJs(`(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const buttons = Array.from(document.querySelectorAll('header button, header select')).filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const tooShort = buttons.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.id || el.className);
        const drawer = document.getElementById('code-drawer');
        const drawerStyle = drawer ? getComputedStyle(drawer) : null;
        const drawerRect = drawer ? drawer.getBoundingClientRect() : null;
        return {
          overflow,
          tooShort,
          drawerPosition: drawerStyle?.position ?? null,
          drawerRight: drawerRect?.right ?? 0,
        };
      })()`);
      assert.ok(tabletMetrics.overflow <= 1, `Tablet viewport horizontal overflow detected: ${tabletMetrics.overflow}px`);
      assert.equal(tabletMetrics.tooShort.length, 0, `Toolbar controls shorter than 44px: ${tabletMetrics.tooShort.join(', ')}`);
      assert.equal(tabletMetrics.drawerPosition, 'absolute', 'Code drawer must overlay workspace at <=768px width');
      assert.ok(tabletMetrics.drawerRight <= 769, `Overlay drawer extends past 768px viewport: ${tabletMetrics.drawerRight}`);
      await browser.setViewport(1280, 840, false);
      await browser.evalJs('window.dispatchEvent(new Event("resize"))');
      gates.push({ gate: 'journey_tablet_viewport', status: 'pass' });

      // Journey 10: Malformed #s= Share Hash Recovery
      await browser.navigate('about:blank');
      await browser.navigate(`${session.url}#s=corrupt_not_valid_base64!!`);
      await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
      const corruptToast = await browser.evalJs('document.getElementById("studio-toast")?.textContent?.trim() ?? ""');
      assert.ok(corruptToast.includes("couldn't be read"), `Expected graceful malformed link toast, got: ${corruptToast}`);
      const recoveredBlocks = await browser.evalJs('document.querySelectorAll("#blockly-container svg.blocklySvg .blocklyBlockCanvas g.blocklyDraggable").length');
      assert.ok(recoveredBlocks >= 3, 'Workspace must recover cleanly on malformed #s= link');
      gates.push({ gate: 'journey_malformed_share_recovery', status: 'pass' });

      // Journey 11: True Offline PWA Reload & Playback Verification
      await browser.navigate(session.url);
      await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
      await browser.waitFor(
        'typeof navigator.serviceWorker !== "undefined" && navigator.serviceWorker.ready.then(r => Boolean(r.active && r.active.state === "activated"))',
        15000,
      );
      const hasController = await browser.evalJs('Boolean(navigator.serviceWorker.controller)');
      if (!hasController) {
        await browser.navigate(session.url);
        await browser.waitFor(
          'document.documentElement.dataset.studioHealth === "ready" && Boolean(navigator.serviceWorker.controller)',
          10000,
        );
      }

      await browser.setOffline(true);
      try {
        await browser.navigate(session.url);
        await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"', 10000);
        await browser.waitFor(
          'document.querySelectorAll("#blockly-container svg.blocklySvg .blocklyBlockCanvas g.blocklyDraggable").length >= 3',
          10000,
        );
        await browser.click('#btn-play-stop');
        await browser.waitFor('window.__STUDIO_TELEMETRY__?.getHealth().playing === true', 10000);
        await browser.click('#btn-play-stop');
        await browser.waitFor('window.__STUDIO_TELEMETRY__?.getHealth().playing === false', 5000);
      } finally {
        await browser.setOffline(false);
      }
      gates.push({ gate: 'journey_offline_pwa', status: 'pass' });

      // Journey 12: Phase 4 Guided Missions Drawer, Progress & Celebrations
      await browser.click('#btn-code-drawer');
      await browser.waitFor('document.getElementById("code-drawer")?.hidden === false', 5000);
      await browser.click('#btn-missions');
      await browser.waitFor('document.getElementById("missions-drawer")?.hidden === false', 5000);
      const missionsCheck1 = await browser.evalJs(`(() => ({
        codeHidden: document.getElementById('code-drawer')?.hidden ?? null,
        codeExpanded: document.getElementById('btn-code-drawer')?.getAttribute('aria-expanded'),
        missionsExpanded: document.getElementById('btn-missions')?.getAttribute('aria-expanded'),
        cardCount: document.querySelectorAll('#missions-list .mission-card').length,
      }))()`);
      assert.equal(missionsCheck1.codeHidden, true, 'Opening Missions drawer must close Peek at Code');
      assert.equal(missionsCheck1.codeExpanded, 'false');
      assert.equal(missionsCheck1.missionsExpanded, 'true');
      assert.equal(missionsCheck1.cardCount, 6, 'Missions drawer must render all 6 guided missions');

      await browser.click('#btn-missions-reset');
      await browser.waitFor('localStorage.getItem("strudel-block-studio:missions:v1") === null', 5000);
      const rhythmProBefore = await browser.evalJs(
        'Boolean(document.querySelector(\'#missions-list .mission-card[data-mission-id="rhythm-pro"].is-complete\'))',
      );
      assert.equal(rhythmProBefore, false, 'Rhythm Pro must be incomplete while Drum Beat is 1/4');

      // Edit drum grid to trigger live completion of Rhythm Pro (1/16)
      await browser.clickPoint('#blockly-container svg.blocklySvg .blocklyEditableField rect[width="148"]');
      await browser.waitFor('Boolean(document.querySelector(".blocklyDropDownDiv .drum-grid-editor"))', 5000);
      await browser.click('.drum-grid-editor .resolution-btn[aria-label*="16 steps"]');
      await browser.waitFor('document.querySelectorAll(".drum-grid-editor .drum-pad").length === 48', 5000);
      await browser.click('.drum-grid-editor .dropdown-btn-primary');
      await browser.waitFor('!document.querySelector(".blocklyDropDownDiv .drum-grid-editor")', 5000);

      await browser.waitFor(
        '(localStorage.getItem("strudel-block-studio:missions:v1") ?? "").includes("rhythm-pro") && Boolean(document.querySelector(\'#missions-list .mission-card[data-mission-id="rhythm-pro"].is-complete\'))',
        5000,
      );
      const missionsCompletedState = await browser.evalJs(`(() => ({
        badge: document.getElementById('missions-badge')?.textContent?.trim() ?? '',
        stored: localStorage.getItem('strudel-block-studio:missions:v1') ?? '',
        metric: window.__STUDIO_TELEMETRY__?.getMetrics().missionCompleteCount ?? 0,
        rhythmProCardComplete: Boolean(document.querySelector('#missions-list .mission-card[data-mission-id="rhythm-pro"].is-complete')),
      }))()`);
      assert.ok(missionsCompletedState.stored.includes('rhythm-pro'), 'Completed Rhythm Pro mission must persist');
      assert.ok(missionsCompletedState.metric >= 1, 'missionCompleteCount metric must increment');
      assert.equal(missionsCompletedState.rhythmProCardComplete, true, 'Rhythm Pro card must render as complete');

      await browser.click('#btn-missions-reset');
      await browser.waitFor(
        'localStorage.getItem("strudel-block-studio:missions:v1") === null && (document.getElementById("studio-toast")?.textContent ?? "").includes("Mission progress reset.")',
        5000,
      );
      await browser.click('#btn-close-missions');
      await browser.waitFor('document.getElementById("missions-drawer")?.hidden === true', 5000);
      gates.push({
        gate: 'journey_guided_missions',
        status: 'pass',
        earnedBadge: missionsCompletedState.badge,
      });

      // Journey 13: Offline Post-Limiter WAV Audio Clip Export
      await browser.click('#btn-export-wav');
      await browser.waitFor('document.getElementById("btn-export-wav")?.getAttribute("aria-pressed") === "true"', 10000);
      await new Promise((r) => setTimeout(r, 300));
      await browser.click('#btn-export-wav');
      await browser.waitFor(
        'document.getElementById("btn-export-wav")?.getAttribute("aria-pressed") === "false" && (window.__STUDIO_TELEMETRY__?.getMetrics().audioExportCount ?? 0) >= 1',
        5000,
      );
      const exportResult = await browser.evalJs(`(() => {
        const snap = window.__STUDIO_TELEMETRY__?.getSnapshot();
        const span = [...(snap?.traces ?? [])].reverse().find((t) => t.name === 'audio.export_wav');
        return {
          playing: snap?.health.playing ?? null,
          toast: document.getElementById('studio-toast')?.textContent?.trim() ?? '',
          exportCount: snap?.metrics.audioExportCount ?? 0,
          spanStatus: span?.status ?? null,
          bytes: span?.attrs?.bytes ?? 0,
        };
      })()`);
      assert.equal(exportResult.playing, false, 'Auto-started playback must stop cleanly after WAV export');
      assert.ok(exportResult.toast.includes('Saved strudel-song-'), `Expected saved WAV toast, got: ${exportResult.toast}`);
      assert.equal(exportResult.spanStatus, 'ok', 'audio.export_wav trace span must succeed');
      assert.ok(Number(exportResult.bytes) >= 44, `Exported WAV bytes (${exportResult.bytes}) must include valid header`);
      gates.push({
        gate: 'journey_wav_audio_export',
        status: 'pass',
        bytes: exportResult.bytes,
      });

      await parityJourney(browser, session);
      gates.push({ gate: 'journey_music_editors_and_pack_recovery', status: 'pass' });
      const pitch = await verifyRecordedPitch(browser, session);
      gates.push({ gate: 'journey_recorded_synth_pitch', status: 'pass', ...pitch });
      await verifyAutosaveRecovery(browser, session);
      gates.push({ gate: 'journey_autosave_failure_export_retry', status: 'pass' });
      const errors = browser.getErrors();
      assert.equal(errors.consoleErrors.length, 0, `Unexpected console errors: ${errors.consoleErrors.join('; ')}`);
      assert.equal(errors.pageExceptions.length, 0, `Unexpected page exceptions: ${errors.pageExceptions.join('; ')}`);
      assert.equal(errors.logErrors.length, 0, `Unexpected browser log errors: ${errors.logErrors.join('; ')}`);
      assert.equal(errors.dialogs.length, 0, `Unexpected JS dialogs: ${errors.dialogs.join('; ')}`);
    });
  });

  // Final Gate: Quality scorecard & gap ledger verification
  const qualityDoc = fs.readFileSync(path.join(rootDir, 'docs', 'quality.md'), 'utf8');
  assert.ok(qualityDoc.includes('Verification scorecard') && qualityDoc.includes('Technical debt'), 'docs/quality.md must contain scorecard and debt ledger');
  gates.push({ gate: 'quality_scorecard_ledger', status: 'pass' });

  console.log(`[EVAL] All ${gates.length} Full-profile evaluation gates passed:`);
  console.log(JSON.stringify(gates, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[EVAL] FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
