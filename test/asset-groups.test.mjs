import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

test('asset folders sorted into numbered group folders are still found by code', async () => {
  const ws = await import('../core/workspace.mjs');
  const slug = ws.createClient('Acme');
  const p = ws.ensureProject(slug, 'Spring');
  const base = ws.projectDir(slug, p);
  for (const code of ['D01', 'D02', 'D03']) ws.deliverableDir(slug, p, code, { create: true, title: 'serum' });
  fs.mkdirSync(path.join(base, '01 Working'));
  fs.mkdirSync(path.join(base, '02 Approved'));
  fs.renameSync(path.join(base, 'D01-serum'), path.join(base, '01 Working', 'D01-serum'));
  fs.renameSync(path.join(base, 'D02-serum'), path.join(base, '02 Approved', 'D02-serum'));

  const list = ws.listDeliverables(slug, p);
  assert.deepEqual(list.map((d) => [d.code, d.group]), [['D01', '01 Working'], ['D02', '02 Approved'], ['D03', null]]);
  assert.equal(ws.deliverableDir(slug, p, 'D01'), path.join(base, '01 Working', 'D01-serum'));
  // an empty group is not mistaken for an asset, and finding an existing asset never makes a duplicate
  fs.mkdirSync(path.join(base, '03 Other'));
  assert.equal(ws.listDeliverables(slug, p).length, 3);
  assert.equal(ws.deliverableDir(slug, p, 'D02', { create: true, title: 'serum' }), path.join(base, '02 Approved', 'D02-serum'));
  assert.ok(!fs.existsSync(path.join(base, 'D02-serum')));
});

test('readable copies follow an asset into its group folder, with no leftovers at the top', async () => {
  const ws = await import('../core/workspace.mjs');
  const { importFile } = await import('../core/media.mjs');
  const { writeYamlAtomic } = await import('../core/fsutil.mjs');
  const { organiseClient } = await import('../core/organise.mjs');
  const { pngFile } = await import('./helpers.mjs');
  const slug = ws.createClient('Acme');
  const p = ws.ensureProject(slug, 'Spring');
  const base = ws.projectDir(slug, p);
  const img = importFile(pngFile(t.dir, 'v.png', [9, 9, 9]));
  const dir = ws.deliverableDir(slug, p, 'D01', { create: true, title: 'serum' });
  writeYamlAtomic(path.join(dir, 'deliverable.yaml'), { code: 'D01', files: [{ sha: img.sha, role: 'visual' }] });
  organiseClient(slug);
  assert.ok(fs.existsSync(path.join(base, 'D01-serum', 'versions', 'deck-01.png')));

  fs.mkdirSync(path.join(base, '01 Working'));
  fs.renameSync(path.join(base, 'D01-serum'), path.join(base, '01 Working', 'D01-serum'));
  organiseClient(slug);
  assert.ok(fs.existsSync(path.join(base, '01 Working', 'D01-serum', 'versions', 'deck-01.png')));
  assert.ok(!fs.existsSync(path.join(base, 'D01-serum')));
});
