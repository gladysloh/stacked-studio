import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { tempStudio } from './helpers.mjs';

// Phase 2 of docs/architecture.md: new concept vs new asset vs new version, enforced in core.

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

const load = async () => ({
  ws: await import('../core/workspace.mjs'),
  gen: await import('../core/generate.mjs'),
  rec: await import('../core/records.mjs'),
  layout: (await import('../core/layout.mjs')).layout,
  ops: (await import('../core/ops.mjs')).OPS,
});

test('no asset code: the image gets a new asset with the next code, in the first group, titled from the request', async () => {
  const { ws, gen, layout } = await load();
  ws.ensureClient('Abc Studio');
  const a = await gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'a serum bottle on wet stone, morning light', instruction: 'Serum on wet stone' });
  assert.equal(a.deliverable, 'ABC001');
  assert.equal(a.version, 1);
  const dir = ws.deliverableDir('abc-studio', 'launch', 'ABC001');
  assert.equal(path.relative(ws.projectDir('abc-studio', 'launch'), dir), path.join('01_Working', 'ABC001-serum-on-wet-stone'));
  assert.equal(path.basename(layout.assetYaml(dir)), 'asset.yaml');
  const b = await gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'a cream jar' });
  assert.equal(b.deliverable, 'ABC002', 'a second new idea is a second asset');
});

test('an unknown code is refused with the closest codes, and nothing is written', async () => {
  const { ws, gen, rec } = await load();
  ws.ensureClient('Abc Studio');
  const p = ws.ensureProject('abc-studio', 'Launch');
  ws.ensureAsset('abc-studio', p, 'ABC010');
  ws.ensureAsset('abc-studio', p, 'ABC011');
  await assert.rejects(gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'x', deliverable: 'ABC012' }), (e) => /no asset ABC012/.test(e.message) && /ABC01[01]/.test(e.fix));
  assert.equal(rec.listGenerations({ client: 'abc-studio' }).length, 0);
});

test('regenerate, edit, upscale and new direction all stay in the asset as the next version, with based_on', async () => {
  const { ws, gen } = await load();
  ws.ensureClient('Abc Studio');
  ws.ensureAsset('abc-studio', ws.ensureProject('abc-studio', 'Launch'), 'ABC001');
  const v1 = await gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'jar', deliverable: 'abc001' });
  assert.equal(v1.deliverable, 'ABC001', 'the code is stored as the asset has it');
  const v2 = await gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'jar, softer light', based_on: v1.id });
  const v3 = await gen.makeImage({ mode: 'edit', parent: v1.id, prompt: 'warmer' });
  const v4 = await gen.makeImage({ mode: 'branch', parent: v2.id, prompt: 'on sand', aspect: '9:16' });
  const v5 = await gen.makeImage({ mode: 'upscale', parent: v4.id });
  assert.deepEqual([v1, v2, v3, v4, v5].map((g) => [g.deliverable, g.version]), [['ABC001', 1], ['ABC001', 2], ['ABC001', 3], ['ABC001', 4], ['ABC001', 5]]);
  assert.deepEqual(v2.based_on, { id: v1.id, version: 1 });
  assert.equal(v2.root, v2.id, 'a regenerate is its own history, linked by based_on');
  assert.deepEqual(v5.based_on, { id: v4.id, version: 4 });
  assert.equal(ws.listDeliverables('abc-studio', 'launch').length, 1, 'no extra asset folders');
});

test('a new concept named on an image is made (proposed) and linked; upscale and branch keep it', async () => {
  const { ws, gen, ops } = await load();
  ws.ensureClient('Abc Studio');
  const a = await gen.makeImage({ client: 'abc-studio', project: 'Launch', prompt: 'x', concept: 'Morning Ritual' });
  assert.equal(a.concept, 'morning-ritual');
  const c = ws.findConcept('abc-studio', 'launch', 'morning ritual');
  assert.equal(c.status, 'proposed');
  const meta = (await import('../core/fsutil.mjs')).readYaml(ws.layout.assetYaml(ws.deliverableDir('abc-studio', 'launch', a.deliverable)));
  assert.equal(meta.concept, 'morning-ritual');
  assert.match(ws.deliverableDir('abc-studio', 'launch', a.deliverable), /ABC001-morning-ritual$/);
  const up = await gen.makeImage({ mode: 'upscale', parent: a.id });
  assert.equal(up.concept, 'morning-ritual');
  const list = await ops.concept_list.run({ client: 'abc-studio', project: 'Launch' });
  assert.deepEqual(list.concepts.map((x) => [x.slug, x.assets]), [['morning-ritual', ['ABC001']]]);
});

test('client_new, concept_new and asset_new make folders once and reuse them', async () => {
  const { ws, ops } = await load();
  const c1 = await ops.client_new.run({ name: 'Abc Studio' });
  assert.deepEqual(c1, { client: 'abc-studio', created: true });
  assert.deepEqual(await ops.client_new.run({ name: 'abc studio' }), { client: 'abc-studio', created: false });
  const k = await ops.concept_new.run({ client: 'abc-studio', project: 'Launch', name: 'Sun Ritual', idea: 'Golden hour on the terrace' });
  assert.equal(k.concept, 'sun-ritual');
  assert.equal((await ops.concept_new.run({ client: 'abc-studio', project: 'Launch', name: 'sun ritual' })).concept, 'sun-ritual');
  const a = await ops.asset_new.run({ client: 'abc-studio', project: 'Launch', title: 'Terrace hero', concept: 'Sun Ritual', products: ['serum'] });
  assert.equal(a.code, 'ABC001');
  assert.match(a.folder, /01_Working\/ABC001-terrace-hero$/);
  await assert.rejects(ops.asset_new.run({ client: 'abc-studio', project: 'Launch', title: 'again', code: 'ABC001' }), /already exists/);
  assert.equal(ws.listConcepts('abc-studio', 'launch').length, 1);
});

test('older assets keep deliverable.yaml (read and written in place); codes skip archived assets; prefixes come from project, then client', async () => {
  const { ws, layout } = await load();
  const { writeYamlAtomic } = await import('../core/fsutil.mjs');
  ws.ensureClient('Abc Studio', { code_prefix: 'ABCD' });
  const p = ws.ensureProject('abc-studio', 'Launch');
  const old = path.join(ws.projectDir('abc-studio', p), '01 Working', 'ABCD004-old');
  fs.mkdirSync(old, { recursive: true });
  writeYamlAtomic(path.join(old, 'deliverable.yaml'), { code: 'ABCD004', group: 'Working' });
  fs.mkdirSync(path.join(layout.projectArchive('abc-studio', p), 'ABCD007-dropped'), { recursive: true });
  assert.equal(path.basename(layout.assetYaml(old)), 'deliverable.yaml');
  assert.equal(ws.deliverableDir('abc-studio', p, 'abcd004'), old);
  assert.equal(ws.nextAssetCode('abc-studio', p), 'ABCD008');
  writeYamlAtomic(layout.projectYaml('abc-studio', p), { name: 'Launch', code_prefix: 'LN' });
  assert.equal(ws.nextAssetCode('abc-studio', p), 'LN001');
});
