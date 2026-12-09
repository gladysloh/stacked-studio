import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

test('older projects: asset folders in numbered group folders are still found by code, labelled by group', async () => {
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
  assert.deepEqual(list.map((d) => [d.code, d.group]), [['D01', 'Working'], ['D02', 'Approved'], ['D03', null]]);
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

test('new assets go into their numbered group folder; no group sits in the project; long titles cut on a word', async () => {
  const ws = await import('../core/workspace.mjs');
  const { writeYamlAtomic } = await import('../core/fsutil.mjs');
  const slug = ws.createClient('Acme');
  const p = ws.ensureProject(slug, 'Spring');
  const base = ws.projectDir(slug, p);
  writeYamlAtomic(ws.layout.projectYaml(slug, p), { name: 'Spring', groups: ['Working', 'Approved', 'Other'] });
  const dir = ws.deliverableDir(slug, p, 'D01', { create: true, title: 'amber night serum and day cream duo with a very long name', group: 'Working' });
  assert.equal(path.dirname(dir), path.join(base, '01 Working'));
  assert.equal(path.basename(dir), 'D01-amber-night-serum-and-day-cream-duo-with');
  ws.deliverableDir(slug, p, 'D02', { create: true, title: 'gel' });
  ws.deliverableDir(slug, p, 'D03', { create: true, title: 'mist', group: 'Other' });
  assert.deepEqual(ws.listDeliverables(slug, p).map((d) => [d.code, d.group, d.rel]), [
    ['D01', 'Working', `01 Working/${path.basename(dir)}`], ['D02', null, 'D02-gel'], ['D03', 'Other', '03 Other/D03-mist'],
  ]);
  const { projectPage } = await import('../core/projects.mjs');
  const page = projectPage(slug, p);
  assert.deepEqual(page.groups, ['Working', 'Approved', 'Other']);
  // project-level folders are never taken for assets
  for (const n of ['progress', 'experiments', '_archive', 'looks', 'directions', 'references']) fs.mkdirSync(path.join(base, n), { recursive: true });
  assert.equal(ws.listDeliverables(slug, p).length, 3);
});

test('a group change moves the whole asset folder; flat assets get sorted; empty group folders go', async () => {
  const ws = await import('../core/workspace.mjs');
  const { writeYamlAtomic, readYaml } = await import('../core/fsutil.mjs');
  const slug = ws.createClient('Acme');
  const p = ws.ensureProject(slug, 'Spring');
  const base = ws.projectDir(slug, p);
  writeYamlAtomic(ws.layout.projectYaml(slug, p), { name: 'Spring', groups: ['Working', 'Approved', 'Other'] });
  // a flat asset (the 4 Dec layout) with a group field and a 3d/ file
  const flat = path.join(base, 'D01-serum');
  fs.mkdirSync(path.join(flat, '3d', 'scene'), { recursive: true });
  fs.writeFileSync(path.join(flat, '3d', 'scene', 'tex.png'), 'x');
  writeYamlAtomic(path.join(flat, 'deliverable.yaml'), { code: 'D01', group: 'Working' });
  let r = ws.sortIntoGroupFolders(slug, p);
  assert.deepEqual(r.moved.map((m) => m.to), ['01 Working/D01-serum']);
  assert.ok(fs.existsSync(path.join(base, '01 Working', 'D01-serum', '3d', 'scene', 'tex.png')));
  // approved: moves to 02 Approved, and the empty 01 Working is removed
  const f = path.join(base, '01 Working', 'D01-serum', 'deliverable.yaml');
  writeYamlAtomic(f, { ...readYaml(f), group: 'Approved' });
  r = ws.sortIntoGroupFolders(slug, p);
  assert.deepEqual(r.moved.map((m) => m.to), ['02 Approved/D01-serum']);
  assert.ok(!fs.existsSync(path.join(base, '01 Working')));
  assert.deepEqual(ws.sortIntoGroupFolders(slug, p).moved, []);
});

test('the image store moved out of .cache: the old place is used until it is moved', async () => {
  const { mediaRoot } = await import('../core/paths.mjs');
  assert.equal(mediaRoot(t.dir), path.join(t.dir, 'media'));
  fs.mkdirSync(path.join(t.dir, '.cache', 'media'), { recursive: true });
  assert.equal(mediaRoot(t.dir), path.join(t.dir, '.cache', 'media'));
  fs.mkdirSync(path.join(t.dir, 'media'));
  assert.equal(mediaRoot(t.dir), path.join(t.dir, 'media'));
});
