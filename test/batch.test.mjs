import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { pngFile, tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

const load = async () => ({
  batches: await import('../core/batches.mjs'),
  ws: await import('../core/workspace.mjs'),
  rec: await import('../core/records.mjs'),
  ops: (await import('../core/ops.mjs')).OPS,
});

async function setup() {
  const m = await load();
  m.ws.createClient('Acme Skincare');
  m.ws.ensureProject('acme-skincare', 'Spring 2027');
  for (const c of ['D01', 'D02', 'D03']) m.ws.ensureAsset('acme-skincare', 'spring-2027', c);
  return m;
}

test('a draft batch is refused; approved runs every item, one failure does not stop the rest', async () => {
  const { batches, rec } = await setup();
  const product = pngFile(t.dir, 'jar.png');
  const b = batches.saveBatch({
    client: 'acme-skincare',
    project: 'spring-2027',
    items: [
      { code: 'd01', prompt: 'jar on marble', inputs: [{ path: product, role: 'product' }], n: 2, feedback: 'warmer light' },
      { code: 'D02', prompt: 'jar on linen' },
      { code: 'D03', prompt: 'jar on sand', inputs: [{ sha: 'f'.repeat(64), role: 'product' }] },
    ],
  });
  assert.equal(b.status, 'draft');
  assert.deepEqual(b.items.map((i) => i.code), ['D01', 'D02', 'D03']);
  assert.equal(b.estimate.images, 4);

  await assert.rejects(batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id }), /hasn't been approved/);

  batches.saveBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, approve: true });
  const r = await batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, sync: false });
  assert.equal(r.status, 'partial');
  assert.equal(r.done, 2);
  assert.equal(r.failed, 1);
  const d01 = r.items.find((i) => i.code === 'D01');
  assert.equal(d01.files.length, 2);
  const g = rec.requireGeneration(d01.generation);
  assert.equal(g.deliverable, 'D01');
  assert.equal(g.request_id, `${b.id}:D01`);
  assert.match(g.instruction, /warmer light/);
  assert.match(r.items.find((i) => i.code === 'D03').error, /isn't in the local cache/);

  // Local folders are refreshed right after the run (test images themselves aren't copied there).
  assert.ok(r.organised && !r.organised.error);
  assert.equal(r.background, null);

  // Fix the failed item: it goes back to draft and only it runs again.
  const fixed = batches.saveBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, items: [{ code: 'D03', inputs: [] }] });
  assert.equal(fixed.status, 'draft');
  assert.equal(fixed.items.find((i) => i.code === 'D01').status, 'done');
  batches.saveBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, approve: true });
  const r2 = await batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, sync: false });
  assert.equal(r2.status, 'done');
  assert.equal(r2.items.find((i) => i.code === 'D01').generation, d01.generation);
  const all = rec.listGenerations({ client: 'acme-skincare', project: 'spring-2027', limit: 100 });
  assert.equal(all.filter((x) => x.status === 'done').length, 3);
});

test('a rerun with the same request ids never makes a second image', async () => {
  const { batches, rec } = await setup();
  const b = batches.saveBatch({ client: 'acme-skincare', project: 'spring-2027', items: [{ code: 'D01', prompt: 'jar' }], approve: true });
  await batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, sync: false });
  // Simulate an interrupted run: the file says pending, but the image exists.
  const f = path.join(t.ws, 'clients/acme-skincare/projects/spring-2027/_records/batches', `${b.id}.yaml`);
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('status: done', 'status: pending'));
  await batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, sync: false });
  assert.equal(rec.listGenerations({ client: 'acme-skincare', project: 'spring-2027' }).length, 1);
});

test('ops: batch_save, batch_get and image_batch are wired', async () => {
  const { ops } = await setup();
  const b = await ops.batch_save.run({ client: 'acme skincare', project: 'Spring 2027', items: [{ code: 'D01', prompt: 'jar' }, { code: 'D01', key: 'D01-b', prompt: 'jar, low angle' }] });
  assert.equal(b.items.length, 2);
  const list = await ops.batch_get.run({ client: 'acme skincare', project: 'Spring 2027' });
  assert.equal(list.batches[0].images, 2);
  await ops.batch_save.run({ client: 'acme skincare', project: 'Spring 2027', id: b.id, approve: true });
  const r = await ops.image_batch.run({ client: 'acme skincare', project: 'Spring 2027', id: b.id, sync: false });
  assert.equal(r.done, 2);
});

test('an item with edit_of makes the next version of that image', async () => {
  const { batches } = await setup();
  const gen = await import('../core/generate.mjs');
  const a = await gen.makeImage({ client: 'acme-skincare', project: 'spring-2027', deliverable: 'D01', prompt: 'jar' });
  const b = batches.saveBatch({ client: 'acme-skincare', project: 'spring-2027', items: [{ code: 'D01', edit_of: a.id, prompt: 'fuller branch' }], approve: true });
  const r = await batches.runBatch({ client: 'acme-skincare', project: 'spring-2027', id: b.id, sync: false });
  const g = (await import('../core/records.mjs')).requireGeneration(r.items[0].generation);
  assert.equal(g.kind, 'edit');
  assert.equal(g.parent, a.id);
  assert.equal(g.version, 2);
  assert.equal(g.inputs[0].role, 'source');
});
