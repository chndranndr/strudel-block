import assert from 'node:assert/strict';
import fs from 'node:fs';

// Exercise the public file picker, serialization and editors in an isolated browser profile.
export async function parityJourney(browser, session) {
  const drums = { type: 'studio_drums' };
  const roll = { type: 'studio_roll', fields: { INSTRUMENT: 'pack_bells_v1_gong' } };
  const control = { type: 'studio_control', inputs: { BODY: { block: { type: 'sound_fx' } } } };
  drums.next = { block: roll };
  roll.next = { block: control };
  control.next = { block: { type: 'studio_voicing', fields: {
    ROOT: 'D', SHAPE: 'lefthand:m7', INSTRUMENT: 'sine', MODE: 'above', OFFSET: -1,
  } } };
  const root = { type: 'song_root', x: 10, y: 30, inputs: { TRACKS: { block: drums } } };
  const song = { v: 2, bpm: 120, workspace: { blocks: { languageVersion: 0, blocks: [root] } } };
  await browser.evalJs(`localStorage.setItem('strudel-block-studio:workspace:v1', ${JSON.stringify(JSON.stringify(song))})`);
  const reload = async () => {
    await browser.navigate('about:blank');
    await browser.navigate(session.url);
    await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"');
  };
  await reload();
  const code = 'document.getElementById("code-drawer-output").textContent';
  await browser.click('#btn-code-drawer');
  await browser.waitFor(code + '.includes("marimba")');
  assert.ok((await browser.evalJs(code)).includes('chord("Dm7").dict("lefthand").anchor("A4").mode("above").offset(-1).voicing()'));
  await browser.click('#btn-code-drawer');
  await browser.evalJs(`Array.from(document.querySelectorAll('.blocklyBlockCanvas text'))
    .find(t => t.textContent.includes('rows')).id = 'editrows'`);
  await browser.clickPoint('#editrows');
  await browser.waitFor('!!document.querySelector(".row-editor[open]")');
  await browser.click('.row-editor > button[aria-pressed]');
  await browser.click('.row-editor section button[aria-pressed="true"]');
  await browser.evalJs(`(() => {
    const length = document.querySelector('.hit-controls label:last-child input');
    length.value = '3';
    length.dispatchEvent(new Event('change'));
  })()`);
  assert.equal(await browser.evalJs('document.querySelectorAll(".row-editor .held").length'), 2);
  assert.equal(await browser.evalJs('document.querySelector(".hit-controls label:last-child output").value'), '3');
  await browser.click('.row-editor > button[aria-pressed]');
  await browser.click('.row-editor section button[aria-pressed="true"]');
  await browser.click('.row-editor button[value=apply]');
  await browser.clickPoint('image[alt="Edit wave"]');
  await browser.waitFor('!!document.querySelector("dialog[open] canvas")');
  await browser.click('dialog[open] button[value=apply]');
  await browser.click('#btn-code-drawer');
  await browser.waitFor(code + '.includes("sine.range(300, 3000).slow(4)")');
  await browser.click('#btn-library');
  const wav = fs.readFileSync('public/samples/bell.wav').toString('base64');
  const pack = { v: 1, id: 'bells', version: 1, sounds: { gong: wav }, license: 'private' };
  await browser.evalJs(`(() => {
    const input = document.querySelector('dialog[open] input[type=file]');
    const transfer = new DataTransfer();
    transfer.items.add(new File([${JSON.stringify(JSON.stringify(pack))}], 'pack.json'));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
  })()`);
  await browser.waitFor('document.querySelector("dialog[open] p[role]").textContent !== ""');
  const message = await browser.evalJs('document.querySelector("dialog[open] p[role]").textContent');
  assert.match(message, /1 local sound/);
  await browser.click('dialog[open] button[value=apply]');
  await browser.waitFor(code + '.includes("pack_bells_v1_gong")');
  await browser.click('#btn-play-stop');
  await browser.waitFor('window.__STUDIO_TELEMETRY__.getHealth().playing');
  await new Promise(resolve => setTimeout(resolve, 700));
  await browser.click('#btn-play-stop');
  await reload();
  await browser.click('#btn-code-drawer');
  await browser.waitFor(code + '.includes("pack_bells_v1_gong")');
  await browser.click('#btn-library');
  await browser.waitFor('!!document.querySelector("dialog[open] section button")');
  await browser.click('dialog[open] section button');
  await browser.waitFor(code + '.includes("marimba")');
  assert.ok(await browser.evalJs(`localStorage.getItem('strudel-block-studio:workspace:v1').includes('pack_bells_v1_gong')`));

  // Simulate a recipient opening a file offline, then save and inspect its contents.
  const project = { format: 'studio-1', song, packs: [{ ...pack, sounds: { gong: { c3: [wav], c4: [wav, wav] } }, license: 'CC0-1.0' }] };
  await browser.setOffline(true);
  try {
    await browser.evalJs(`(() => {
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {
        if (blob.type === 'application/json') window.savedProject = blob;
        return create(blob);
      };
      const confirmReplace = window.confirm;
      window.confirm = () => { window.confirm = confirmReplace; return true; };
      const input = document.querySelector('dialog[open] input[type=file]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([${JSON.stringify(JSON.stringify(project))}], 'example.studio'));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    })()`);
    await browser.waitFor('!document.querySelector("dialog[open]")');
    await browser.waitFor(code + '.includes("pack_bells_v1_gong")');
    await browser.click('#btn-library');
    await browser.click('#save-project');
    await browser.waitFor('!!window.savedProject');
    const saved = await browser.evalJs('window.savedProject.text().then(JSON.parse)');
    assert.deepEqual(saved.packs, project.packs);
    assert.equal(saved.song.bpm, song.bpm);
    if (process.argv.includes('--banks')) {
      await browser.selectDirectory('#bank-folder', '.harness/artifacts/strudel-banks');
      await browser.waitFor('!document.querySelector("#close-banks").hidden', 30000);
      const preview = '.sound-preview button';
      await browser.evalJs(`(() => {
        const input = document.querySelector('dialog[open] input[type=search]');
        input.value = 'RolandTR808 bd';
        input.dispatchEvent(new Event('input'));
      })()`);
      assert.equal(await browser.evalJs(`document.querySelectorAll('${preview}').length`), 1);
      await browser.click(preview);
      await browser.click('#close-banks');
      await browser.waitFor('document.querySelector("#close-banks").hidden');
    }
  } finally {
    await browser.setOffline(false);
  }
}

export async function verifyRecordedPitch(browser, session) {
  const melody = { type: 'melody_piano', fields: { INSTRUMENT: 'sine', NOTES: ['a4', '-', '-', '-'] } };
  const root = { type: 'song_root', inputs: { TRACKS: { block: melody } } };
  const song = { v: 2, bpm: 120, workspace: { blocks: { languageVersion: 0, blocks: [root] } } };
  await browser.evalJs(`localStorage.setItem('strudel-block-studio:workspace:v1', ${JSON.stringify(JSON.stringify(song))})`);
  await browser.navigate('about:blank');
  await browser.navigate(session.url);
  await browser.waitFor('document.documentElement.dataset.studioHealth === "ready"');
  await browser.evalJs(`(() => {
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob.type === 'audio/wav') window.recordedWav = blob;
      return create(blob);
    };
  })()`);
  await browser.click('#btn-export-wav');
  await browser.waitFor('document.getElementById("btn-export-wav").getAttribute("aria-pressed") === "true"');
  await new Promise(resolve => setTimeout(resolve, 1000));
  await browser.click('#btn-export-wav');
  await browser.waitFor('!!window.recordedWav');
  const result = await browser.evalJs(`(async () => {
    const buffer = await window.recordedWav.arrayBuffer();
    const pcm = new Int16Array(buffer, 44);
    const rate = new DataView(buffer).getUint32(24, true);
    let peak = 0, crossings = 0, first = -1, last = -1;
    for (let i = 2; i < pcm.length; i += 2) {
      peak = Math.max(peak, Math.abs(pcm[i]));
      if (pcm[i] > 0 && pcm[i - 2] <= 0) {
        if (first < 0) first = i;
        last = i;
        crossings++;
      }
    }
    return { hz: (crossings - 1) * rate * 2 / (last - first), peak, crossings };
  })()`);
  assert.ok(result.peak > 100 && result.peak < 32767, 'Expected non-silent unclipped PCM16');
  assert.ok(result.crossings > 100 && Math.abs(result.hz - 440) < 1, 'Expected A4 at 440 Hz');
  return result;
}
