// Development only. No URLs or download logic enter the PWA.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

const output = '.harness/artifacts/strudel-banks';
fs.mkdirSync(output, { recursive: true });
const sources = {
  'felixroos/dough-samples': '9eacfc86ec4393e68a463ff52b01c19cfaa77f38',
  'ritchse/tidal-drum-machines': '6577395a4d05031728ced2ec3e5637fa89d8be48',
  'sgossner/VCSL': 'c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e',
  'tidalcycles/Dirt-Samples': 'c74fc80f8db8038f6a33648ffef5ac00a07ad402',
  'yaxu/mrid': '5ba409cabb2893e6e8a52a15a2812c35585cdadb',
};
const collections = ['tidal-drum-machines', 'piano', 'Dirt-Samples', 'EmuSP12', 'vcsl', 'mridangam'];
const raw = 'https://raw.githubusercontent.com/';
async function fetchBytes(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
      if (!response.ok) throw Error(response.status + ' ' + url);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt >= 3) throw error;
      await wait(1000 * 2 ** attempt);
    }
  }
}

const trees = new Map();
const jobs = new Map();
const sounds = {};
const missing = [];
for (const collection of collections) {
  const map = JSON.parse(await fetchBytes(raw + 'felixroos/dough-samples/' + sources['felixroos/dough-samples'] + '/' + collection + '.json'));
  const base = new URL(map._base);
  const [, owner, repo, , ...folder] = base.pathname.split('/');
  const repository = owner + '/' + repo;
  const revision = sources[repository];
  if (!revision || base.origin !== 'https://raw.githubusercontent.com') throw Error('Unexpected source');
  if (!trees.has(repository)) {
    const tree = JSON.parse(await fetchBytes('https://api.github.com/repos/' + repository + '/git/trees/' + revision + '?recursive=1'));
    if (tree.truncated || tree.sha !== revision) throw Error('Invalid tree for ' + repository);
    trees.set(repository, new Map(tree.tree.map(entry => [entry.path, entry])));
  }
  const files = trees.get(repository);
  function clips(entry) {
    return [entry].flat().map(path => {
      let key = folder.join('/') + decodeURIComponent(path);
      // Eight Tom 1 entries omit their parent folder in this VCSL manifest.
      if (collection === 'vcsl' && key.startsWith('Struck Membranophones/Tom 1/Mallet/')) {
        key = 'Membranophones/' + key;
      }
      const file = files.get(key);
      if (!file) { missing.push({ repository, key }); return null; }
      const ext = key.split('.').pop().toLowerCase();
      if (!['mp3', 'wav', 'ogg'].includes(ext) || file.type !== 'blob' || !/^[a-f0-9]{40}$/.test(file.sha)) throw Error(key);
      const name = file.sha + '.' + ext;
      jobs.set(name, { sha: file.sha, size: file.size,
        url: raw + repository + '/' + revision + '/' + key.split('/').map(encodeURIComponent).join('/') });
      return name;
    });
  }
  for (const [key, value] of Object.entries(map)) {
    if (key.startsWith('_')) continue;
    const id = 'bank_' + collection.replaceAll('-', '') + '_' + key;
    if (typeof value === 'string' || Array.isArray(value)) sounds[id] = clips(value);
    else {
      const pitches = {};
      for (const [note, list] of Object.entries(value)) {
        const pitch = note.toLowerCase().replace('s', '#');
        // VCSL dantranh has distinct recordings for B2 and b2. Keep both in manifest order.
        (pitches[pitch] ??= []).push(...clips(list));
      }
      sounds[id] = pitches;
    }
  }
}
console.log({ sounds: Object.keys(sounds).length, unique: jobs.size, missing: missing.length,
  bytes: [...jobs.values()].reduce((n, file) => n + file.size, 0) });
if (missing.length) {
  fs.writeFileSync('.harness/artifacts/missing-clips.json', JSON.stringify(missing, null, 2));
  console.log(missing.slice(0, 3));
  process.exitCode = 1;
}
const references = Object.values(sounds).flatMap(value => Array.isArray(value) ? value : Object.values(value).flat());
if (new Set(references).size !== jobs.size || references.length !== 4558) throw Error('Lost a sample mapping');
if (process.argv.includes('--download')) {
  const queue = [...jobs];
  let verified = 0;
  const errors = [];
  async function worker() {
    while (queue.length) {
      const [name, { url, sha, size }] = queue.shift();
      const file = output + '/' + name;
      const matches = data => data.length === size &&
        createHash('sha1').update('blob ' + size + '\0').update(data).digest('hex') === sha;
      try {
        if (!fs.existsSync(file) || !matches(fs.readFileSync(file))) {
          const data = await fetchBytes(url);
          if (!matches(data)) throw Error('Git blob mismatch ' + url);
          fs.writeFileSync(file, data);
        }
        if (++verified % 200 === 0) console.log(verified + ' files verified');
      } catch (error) {
        errors.push({ name, url, error: String(error) });
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  fs.writeFileSync('.harness/artifacts/bank-download-errors.json', JSON.stringify(errors, null, 2));
  if (errors.length || missing.length) throw Error('Incomplete mirror: ' + verified + ' verified, ' + errors.length + ' errors');
  fs.writeFileSync(output + '/studio-banks.json', JSON.stringify({ version: 1, sources, sounds }));
  console.log('Verified', verified, 'files in', output);
}
