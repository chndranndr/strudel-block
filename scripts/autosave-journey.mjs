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

  await browser.navigate(session.url + '?journey=autosave');
  await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"');
  await setTempo(80);
  await browser.waitFor(`${saved}?.bpm === 80`);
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
  await browser.navigate(session.url + '?journey=autosave-reopened');
  await browser.waitFor('document.documentElement.dataset.studioHealth === "ready" && document.getElementById("tempo-slider").value === "126"');
}
