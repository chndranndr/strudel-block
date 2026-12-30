import assert from 'node:assert/strict';

// Exercise the built studio, not a second implementation of its persistence code.
export async function verifyAutosaveRecovery(browser, session) {
  const key = JSON.stringify('strudel-block-studio:workspace:v1');
  const saved = `JSON.parse(localStorage.getItem(${key}))`;
  const warning = 'document.getElementById("autosave-warning")';
  const setTempo = (bpm) => browser.evalJs(`(() => {
    const slider = document.getElementById('tempo-slider');
    slider.value = ${bpm}; slider.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  const ready = 'document.documentElement.dataset.studioHealth === "ready"';
  const metrics = () => browser.evalJs(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const host = rect('#blockly-container');
    resolve({
      hostHeight: host.height, hostBottom: host.bottom, svgHeight: rect('#blockly-container svg.blocklySvg').height,
      scrollbarBottom: rect('.blocklyMainWorkspaceScrollbar.blocklyScrollbarHorizontal').bottom,
      trashBottom: rect('.blocklyTrash').bottom, viewportHeight: innerHeight,
    });
  })))`);
  const assertFit = (m) => {
    assert.equal(m.viewportHeight, 1024);
    assert.ok(Math.abs(m.hostHeight - m.svgHeight) <= 1, JSON.stringify(m));
    const bottom = Math.min(m.hostBottom, m.viewportHeight) + 1;
    assert.ok(m.scrollbarBottom <= bottom && m.trashBottom <= bottom, JSON.stringify(m));
  };
  await browser.setViewport(768, 1024, true);
  const editorUrl = session.url + '?journey=autosave';
  await browser.navigate(editorUrl);
  await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"');
  await setTempo(80);
  await browser.waitFor(`${saved}?.bpm === 80`);
  await browser.evalJs(`Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: {writeText: async text => { window.copiedStudioUrl = text; }},
  })`);
  await browser.click('#btn-share');
  await browser.waitFor('Boolean(window.copiedStudioUrl)');
  const copied = await browser.evalJs('window.copiedStudioUrl');
  assert.equal(copied, await browser.evalJs('location.href'));
  assert.ok(new URL(copied).hash.startsWith('#s='));
  await browser.navigate('about:blank');
  await browser.navigate(copied);
  await browser.waitFor(ready);
  assert.equal(await browser.evalJs('location.href'), copied, 'Unchanged import must keep its share link');
  const initial = await metrics();
  assertFit(initial);
  const previous = await browser.evalJs(`localStorage.getItem(${key})`);
  await browser.evalJs(`(() => {
    const write = Storage.prototype.setItem;
    const objectUrl = URL.createObjectURL;
    window.restoreAutosaveFixture = () => {
      Storage.prototype.setItem = write;
      URL.createObjectURL = objectUrl;
    };
    Storage.prototype.setItem = function(k, v) {
      if (this === localStorage && k === ${key}) throw new DOMException('Test quota', 'QuotaExceededError');
      return write.call(this, k, v);
    };
    URL.createObjectURL = function(blob) {
      if (blob.type === 'application/json') window.exportedStudioProject = blob;
      return objectUrl.call(this, blob);
    };
  })()`);
  try {
    await setTempo(120);
    await browser.waitFor(`${warning}.getClientRects().length > 0`);
    const failed = await metrics();
    assert.ok(failed.hostHeight < initial.hostHeight, 'Showing the warning must consume layout space');
    assertFit(failed);
    assert.equal(await browser.evalJs('location.href'), copied, 'Failed saves must leave the share URL intact');
    assert.equal(await browser.evalJs(`localStorage.getItem(${key})`), previous);
    assert.equal(await browser.evalJs('document.getElementById("tempo-slider").value'), '120');
    await browser.click('#btn-retry-autosave');
    assert.equal(await browser.evalJs(`${warning}.hidden`), false);
    assert.match(await browser.evalJs('document.getElementById("studio-toast").textContent'), /still not saved/i);
    await browser.click('#btn-library');
    await browser.click('#save-project');
    await browser.waitFor('Boolean(window.exportedStudioProject)');
    const backup = await browser.evalJs('window.exportedStudioProject.text().then(JSON.parse)');
    assert.equal(backup.song.bpm, 120);
    assert.deepEqual(backup.song.workspace, JSON.parse(previous).workspace);
    await browser.click('.sound-dialog button[value="apply"]');
    await setTempo(126);
  } finally {
    await browser.evalJs('window.restoreAutosaveFixture()');
  }
  await browser.click('#btn-retry-autosave');
  await browser.waitFor(`${warning}.hidden && ${saved}?.bpm === 126`);
  assert.match(await browser.evalJs('document.getElementById("studio-toast").textContent'), /changes saved/i);
  const restored = await metrics();
  assertFit(restored);
  assert.equal(restored.hostHeight, initial.hostHeight);
  const current = await browser.evalJs('location.href');
  assert.equal(current, editorUrl, 'Only the stale snapshot fragment should be removed');
  await browser.navigate('about:blank');
  await browser.navigate(current);
  await browser.waitFor(ready);
  assert.equal(await browser.evalJs('document.getElementById("tempo-slider").value'), '126');
  await browser.navigate('about:blank');
  await browser.navigate(copied);
  await browser.waitFor(ready);
  assert.equal(await browser.evalJs('document.getElementById("tempo-slider").value'), '80');
  assert.equal(await browser.evalJs(`${saved}.bpm`), 80);
  assert.equal(await browser.evalJs('location.href'), copied);
  // A normal debounced save after creating a fresh link follows the same rule as Retry.
  await browser.click('#btn-share');
  await setTempo(96);
  await browser.waitFor(`${saved}?.bpm === 96`);
  assert.equal(await browser.evalJs('location.href'), editorUrl);
  // Following a share within the current document should still import; unrelated anchors belong to the page.
  await browser.navigate(copied);
  await browser.waitFor(`${saved}?.bpm === 80 && document.getElementById("tempo-slider").value === "80"`);
  await browser.navigate(editorUrl + '#library');
  await setTempo(92);
  await browser.waitFor(`${saved}?.bpm === 92`);
  assert.equal(await browser.evalJs('location.hash'), '#library');
  await browser.setViewport(1280, 840, false);
}
