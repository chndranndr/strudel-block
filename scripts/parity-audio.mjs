import fs from 'node:fs';
import { build } from 'vite';
import { withStudioBrowser } from './browser-legibility.mjs';
import { withIsolatedSession } from './workspace-session.mjs';

fs.mkdirSync('.harness/tmp', { recursive: true });
const rootDir = fs.mkdtempSync('.harness/tmp/audio-');
const outDir = rootDir + '/dist';
try {
  await build({ configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error', build: {
    outDir, lib: { name: 'AudioComparison', entry: 'scripts/render-reference.mjs', formats: ['iife'], fileName: () => 'render.js' },
  } });
  fs.writeFileSync(outDir + '/index.html', '<!doctype html><link rel="icon" href="data:,"><body><input type="file" id="banks" webkitdirectory multiple><script src="render.js"></script>');
  const results = await withIsolatedSession({ rootDir }, session => withStudioBrowser(session, async browser => {
    await browser.navigate(session.url);
    if (!await browser.evalJs('typeof window.compareAudio === "function"')) throw Error(JSON.stringify(browser.getErrors()));
    const rows = await browser.evalJs('window.compareAudio().catch(error => ({ error: String(error), stack: error.stack }))');
    if (rows.error) throw Error(rows.error + ' ' + rows.stack);
    if (process.argv.includes('--banks')) {
      await browser.setOffline(true);
      await browser.selectDirectory('#banks', '.harness/artifacts/strudel-banks');
      await browser.waitFor('document.querySelector("#banks").files.length > 0', 60000);
      await browser.evalJs('void window.verifyBankFolder().catch(error => {window.bankProgress = {error: String(error)};})');
      const deadline = Date.now() + 600000;
      while (true) {
        const state = await browser.evalJs('window.bankProgress');
        if (state?.error) throw Error(state.error);
        if (state?.complete) {
          fs.writeFileSync('.harness/artifacts/bank-audio.json', JSON.stringify(state, null, 2) + '\n');
          console.log(state);
          if (state.failed.length || state.variants !== 4558 || state.files !== 4485 ||
              state.sounds !== 848 || state.decoded !== state.files || state.renders.length !== 6 ||
              state.renders.some(row => row.maxError > 1 || row.peak < 100 || row.peak >= 32767)) {
            throw Error('Incomplete external bank verification');
          }
          break;
        }
        if (Date.now() > deadline) throw Error('Bank decode timed out');
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    if (process.argv.includes('--all-clips')) {
      const report = [];
      const size = 96;
      const output = '.harness/artifacts/bank-renders.json';
      for (let start = 0; start < 4558; start += size) {
        await browser.setOffline(false);
        await browser.navigate('about:blank');
        await browser.navigate(session.url);
        await browser.waitFor('typeof window.prepareBatch === "function"');
        await browser.setOffline(true);
        await browser.selectDirectory('#banks', '.harness/artifacts/strudel-banks');
        await browser.waitFor('document.querySelector("#banks").files.length > 0', 60000);
        const count = await browser.evalJs(`window.prepareBatch(${start}, ${size})`);
        if (count !== 4558) throw Error('Unexpected catalog size ' + count);
        for (let i = 0; i < size; i += 8) {
          report.push(...await browser.evalJs(`window.renderSlice(${i}, 8)`));
        }
        fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
        console.log('Compared', report.length, 'bank entries');
      }
      const bad = report.filter(r => r.error || !(r.sourceFrames > 0 && r.cycles * 44100 >= r.sourceFrames)
        || !(r.maxError <= 1) || !r.peak || r.peak >= 32767);
      if (report.length !== 4558 || new Set(report.map(r => r.name)).size !== 4558 || bad.length) throw Error('Bank render failures ' + bad.length + ' in ' + output);
    }
    const errors = browser.getErrors();
    if (Object.values(errors).some(list => list.length)) throw Error(JSON.stringify(errors));
    return rows;
  }));
  console.table(results);
  fs.mkdirSync('.harness/artifacts', { recursive: true });
  fs.writeFileSync('.harness/artifacts/audio-parity.json', JSON.stringify(results, null, 2) + '\n');
  const failed = results.filter(row => row.peak < 100 || row.peak >= 32767 ||
    (row.name === 'synth supersaw' ? row.trials !== 16
      : row.name === 'vocal filter' ? !(row.activeError <= 1 && row.maxError <= 16 && row.rmsError < 1)
      : !(row.maxError <= 1)) ||
    (['release', 'delay', 'room', 'long tail'].includes(row.name) && row.tailRms < 1));
  if (results.length !== 83) throw Error('Expected 83 audio comparisons, got ' + results.length);
  if (failed.length) throw Error('Audio mismatch: ' + failed.map(row => row.name).join(', '));
} finally {
  fs.rmSync(rootDir, { recursive: true, force: true });
}
