import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { pngFile, tempStudio } from './helpers.mjs';

// Phase 3 of docs/architecture.md: one readable home per image, and the folder check.

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

async function project({ readable } = {}) {
  const ws = await import('../core/workspace.mjs');
  const { importFile } = await import('../core/media.mjs');
  const { readYaml, writeYamlAtomic } = await import('../core/fsutil.mjs');
  const c = ws.ensureClient('Abc Studio');
  if (readable) writeYamlAtomic(ws.layout.clientYaml(c), { ...readYaml(ws.layout.clientYaml(c)), readable });
  const p = ws.ensureProject(c, 'Launch');
  const img = (n) => importFile(pngFile(t.dir, `${n}.png`, [n, n, n]));
  return { ws, c, p, img, writeYamlAtomic, readYaml };
}

test('one home per image: an asset keeps its own reference, a shared one lives in the section, the library keeps the rest', async () => {
  const { ws, c, p, img, writeYamlAtomic } = await project();
  const { desiredTree } = await import('../core/organise.mjs');
  const own = img(1), shared = img(2), lib = img(3);
  const a1 = ws.ensureAsset(c, p, 'ABC001', { title: 'one', group: 'Working' });
  const a2 = ws.ensureAsset(c, p, 'ABC002', { title: 'two', group: 'Working' });
  writeYamlAtomic(ws.layout.assetYaml(a1), { code: 'ABC001', group: 'Working', files: [{ sha: own.sha, role: 'reference' }, { sha: shared.sha, role: 'reference' }] });
  writeYamlAtomic(ws.layout.assetYaml(a2), { code: 'ABC002', group: 'Working', files: [{ sha: shared.sha, role: 'reference' }] });
  writeYamlAtomic(ws.layout.sections(c, p), { sections: [{ name: 'Sun', codes: ['ABC001', 'ABC002'], images: [{ sha: shared.sha, role: 'mood' }, { sha: own.sha, role: 'mood' }] }] });
  writeYamlAtomic(ws.layout.references(c), { items: [{ sha: lib.sha, subject: 'texture', take: 'sand' }, { sha: own.sha, subject: 'texture', take: 'dup' }] });

  const where = (sha) => [...desiredTree(c)].filter(([, s]) => s === sha).map(([k]) => k);
  assert.deepEqual(where(own.sha), ['projects/launch/01_Working/ABC001-one/references/reference-01.png']);
  assert.deepEqual(where(shared.sha), ['projects/launch/references/sun/mood-01.png']);
  assert.equal(where(lib.sha).length, 1);
  assert.match(where(lib.sha)[0], /^library\/references\/texture\//);
});

test('clients made before one home keep a copy in every place until they are migrated', async () => {
  const { ws, c, p, img, writeYamlAtomic } = await project({ readable: 'copies' });
  const { desiredTree } = await import('../core/organise.mjs');
  const x = img(4);
  const a1 = ws.ensureAsset(c, p, 'ABC001', { title: 'one' });
  writeYamlAtomic(ws.layout.assetYaml(a1), { code: 'ABC001', files: [{ sha: x.sha, role: 'reference' }] });
  writeYamlAtomic(ws.layout.references(c), { items: [{ sha: x.sha, subject: 'texture', take: 'sand' }] });
  assert.equal([...desiredTree(c).values()].filter((s) => s === x.sha).length, 2);
});

test('the folder check finds what is out of place, and --fix only touches safe things', async () => {
  const { ws, c, p, img, writeYamlAtomic } = await project();
  const { checkClient } = await import('../core/check.mjs');
  const a = ws.ensureAsset(c, p, 'ABC001', { title: 'one', group: 'Working' });
  // leftovers, a hand file in versions/, a studio-style name, a wrong group, a bad record, a stray product folder
  fs.writeFileSync(path.join(a, 'scene.blend1'), 'x');
  fs.mkdirSync(ws.layout.assetVersions(a, 'new'), { recursive: true });
  fs.writeFileSync(path.join(ws.layout.assetVersions(a, 'new'), 'retouch.jpg'), 'x');
  fs.mkdirSync(ws.layout.assetReferences(a), { recursive: true });
  fs.copyFileSync(pngFile(t.dir, 'mine.png', [7, 7, 7]), path.join(ws.layout.assetReferences(a), 'reference-01.png'));
  const b = ws.ensureAsset(c, p, 'ABC002', { title: 'two', group: 'Working' });
  writeYamlAtomic(ws.layout.assetYaml(b), { code: 'ABC002', group: 'Approved' });
  const bad = ws.ensureAsset(c, p, 'ABC003', { title: 'three', group: 'Working' });
  writeYamlAtomic(ws.layout.assetYaml(bad), { code: 'ABC 003', group: 'Working' });
  fs.mkdirSync(path.join(ws.layout.products(c), 'mystery'), { recursive: true });
  fs.writeFileSync(path.join(ws.projectDir(c, p), 'notes.txt'), 'x');
  img(9);

  const r = checkClient(c);
  const kinds = r.problems.map((x) => x.check).sort();
  for (const k of ['junk', 'studio-folder', 'name', 'group', 'schema', 'product', 'loose']) assert.ok(kinds.includes(k), `finds ${k}: ${kinds}`);
  assert.ok(r.problems.find((x) => x.check === 'junk').auto);
  assert.ok(!r.problems.find((x) => x.check === 'studio-folder').auto, 'your files are never auto-fixed');

  const f = checkClient(c, { fix: true });
  assert.equal(f.fixed.junk_removed, 1);
  assert.equal(fs.existsSync(path.join(a, 'scene.blend1')), false);
  assert.equal(fs.existsSync(path.join(ws.layout.assetVersions(a, 'new'), 'retouch.jpg')), true, 'hand file left alone');
  assert.match(ws.deliverableDir(c, p, 'ABC002'), /02_Approved/);
  const after = checkClient(c).problems.map((x) => x.check);
  assert.ok(!after.includes('junk') && !after.includes('group'));
});

test('organise: when a copy name passes to another image, its own old copy is replaced in one run', async () => {
  const { ws, c, p, img, writeYamlAtomic } = await project();
  const { organiseClient } = await import('../core/organise.mjs');
  const a = ws.ensureAsset(c, p, 'ABC001', { title: 'one', group: 'Working' });
  const x = img(11), y = img(12);
  writeYamlAtomic(ws.layout.assetYaml(a), { code: 'ABC001', group: 'Working', files: [{ sha: x.sha, role: 'visual' }, { sha: y.sha, role: 'visual' }] });
  organiseClient(c);
  writeYamlAtomic(ws.layout.assetYaml(a), { code: 'ABC001', group: 'Working', files: [{ sha: y.sha, role: 'visual' }] });
  const r = organiseClient(c);
  assert.deepEqual(r.skipped_existing, []);
  const { hashFile } = await import('../core/fsutil.mjs');
  assert.equal(hashFile(path.join(a, 'versions', 'deck-01.png')), y.sha);
  assert.equal(fs.existsSync(path.join(a, 'versions', 'deck-02.png')), false);
  // a file the person put at a studio name is still never overwritten
  fs.writeFileSync(path.join(a, 'versions', 'deck-02.png'), 'mine');
  writeYamlAtomic(ws.layout.assetYaml(a), { code: 'ABC001', group: 'Working', files: [{ sha: y.sha, role: 'visual' }, { sha: x.sha, role: 'visual' }] });
  assert.deepEqual(organiseClient(c).skipped_existing.map((s) => path.basename(s)), ['deck-02.png']);
});
