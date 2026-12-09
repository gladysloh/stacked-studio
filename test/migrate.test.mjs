import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { pngFile, tempStudio } from './helpers.mjs';

// Phase 4 of docs/architecture.md: bringing an older client folder in line.

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

test('migrate: dry run changes nothing; apply backs up, then ids, concepts, work/ and one copy per image', async () => {
  const ws = await import('../core/workspace.mjs');
  const { readYaml, writeYamlAtomic } = await import('../core/fsutil.mjs');
  const { importFile } = await import('../core/media.mjs');
  const { migrateClient } = await import('../core/migrate.mjs');
  const c = ws.ensureClient('Abc Studio');
  writeYamlAtomic(ws.layout.clientYaml(c), { ...readYaml(ws.layout.clientYaml(c)), readable: 'copies' });
  const p = ws.ensureProject(c, 'Launch');
  const a = ws.ensureAsset(c, p, 'ABC001', { title: 'one', group: 'Working' });
  // An older asset: deliverable.yaml, path references, an experiments/ folder, a file of the person's in references/.
  fs.renameSync(path.join(a, 'asset.yaml'), path.join(a, 'deliverable.yaml'));
  fs.mkdirSync(path.join(a, 'references', 'round-2'), { recursive: true });
  const mine = path.join(a, 'references', 'round-2', 'comp.png');
  fs.copyFileSync(pngFile(t.dir, 'comp.png', [9, 9, 9]), mine);
  const deck = path.join(a, 'references', 'deck-visual.png');
  fs.copyFileSync(pngFile(t.dir, 'deck.png', [8, 8, 8]), deck);
  fs.mkdirSync(path.join(a, 'experiments', 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(a, 'experiments', 'prompts', 'p.md'), 'x');
  fs.writeFileSync(path.join(a, 'scene.blend1'), 'x');
  writeYamlAtomic(path.join(a, 'deliverable.yaml'), {
    code: 'ABC001', group: 'Working',
    concept_board: [{ name: 'Sun', refs: ['references/round-2/comp.png'] }],
    rounds: [{ round: 'Round 2', previous: 'references/deck-visual.png', refs: ['references/round-2/comp.png'] }],
    files: [{ sha: importFile(pngFile(t.dir, 'r.png', [7, 7, 7])).sha, role: 'reference', prompt_file: 'experiments/prompts/p.md' }],
  });
  const mood = importFile(pngFile(t.dir, 'm.png', [6, 6, 6]));
  writeYamlAtomic(ws.layout.sections(c, p), { sections: [{ name: 'GOLD SERIES', codes: ['ABC001', 'ABC099'], images: [{ sha: mood.sha, role: 'mood' }] }] });

  const set = ws.layout.productGroup(c, 'duo');
  fs.mkdirSync(path.join(set, '3d'), { recursive: true });
  writeYamlAtomic(ws.layout.productYaml(set), { name: 'Duo', includes: ['serum', 'cream'] });
  fs.writeFileSync(path.join(set, '3d', 'duo.blend'), 'x');

  const dry = migrateClient(c);
  assert.equal(dry.applied, false);
  assert.ok(fs.existsSync(mine) && fs.existsSync(path.join(a, 'experiments')) && fs.existsSync(path.join(a, 'scene.blend1')));
  assert.equal(dry.summary.experiments_to_work, 1);
  assert.equal(dry.summary.hand_files_to_work, 2);
  assert.deepEqual(dry.steps.concepts[0].no_folder, ['ABC099']);

  const r = migrateClient(c, { apply: true });
  assert.ok(fs.existsSync(path.join(t.dir, 'ws', r.backup, 'client.yaml')), 'backup made first');
  const meta = readYaml(path.join(a, 'deliverable.yaml'));
  assert.match(meta.concept_board[0].refs[0], /^[0-9a-f]{64}$/);
  assert.match(meta.rounds[0].previous, /^[0-9a-f]{64}$/);
  assert.equal(meta.files[0].prompt_file, 'work/prompts/p.md');
  assert.equal(meta.concept, 'gold-series');
  const concept = readYaml(ws.layout.conceptYaml(ws.layout.concept(c, p, 'gold-series')));
  assert.deepEqual([concept.status, concept.source, concept.assets, concept.refs[0].sha], ['chosen', 'deck', ['ABC001'], mood.sha]);
  assert.ok(fs.existsSync(path.join(a, 'work', 'prompts', 'p.md')) && !fs.existsSync(path.join(a, 'experiments')));
  assert.ok(fs.existsSync(path.join(a, 'work', 'references', 'round-2', 'comp.png')) && !fs.existsSync(mine));
  assert.equal(fs.existsSync(path.join(a, 'scene.blend1')), false);
  assert.equal(readYaml(ws.layout.clientYaml(c)).readable, 'one_home');
  const moved = ws.layout.product(c, 'duo');
  assert.ok(fs.existsSync(path.join(moved, '3d', 'duo.blend')) && !fs.existsSync(ws.layout.productGroups(c)));
  assert.equal(readYaml(ws.layout.productYaml(moved)).kind, 'set');
  const { listProducts } = await import('../core/products.mjs');
  assert.deepEqual(listProducts(c).map((x) => [x.slug, x.kind]), [['duo', 'set']]);

  // Running it again finds nothing more to do.
  const again = migrateClient(c);
  assert.deepEqual([again.summary.refs_to_ids, again.summary.experiments_to_work, again.summary.hand_files_to_work], [0, 0, 0]);
});

test('migrate renames group folders with spaces ("01 Working" → "01_Working"); new ones never have spaces', async () => {
  const ws = await import('../core/workspace.mjs');
  const { migrateClient } = await import('../core/migrate.mjs');
  const { checkClient } = await import('../core/check.mjs');
  const c = ws.ensureClient('Abc Studio');
  const p = ws.ensureProject(c, 'Launch');
  const a = ws.ensureAsset(c, p, 'ABC001', { title: 'one', group: 'Working' });
  assert.equal(path.basename(path.dirname(a)), '01_Working');
  const old = path.join(ws.projectDir(c, p), '02 Approved');
  fs.mkdirSync(path.join(old, 'ABC002-two', '3d'), { recursive: true });
  fs.writeFileSync(path.join(old, 'ABC002-two', '3d', 'tex.png'), 'x');
  // a readable copy the studio placed there before the rename
  const { importFile } = await import('../core/media.mjs');
  const { readYaml, writeYamlAtomic } = await import('../core/fsutil.mjs');
  const img = importFile(pngFile(t.dir, 'ref.png', [5, 5, 5]));
  writeYamlAtomic(path.join(old, 'ABC002-two', 'deliverable.yaml'), { code: 'ABC002', group: 'Approved', files: [{ sha: img.sha, role: 'reference' }] });
  const { organiseClient } = await import('../core/organise.mjs');
  organiseClient(c);
  assert.ok(fs.existsSync(path.join(old, 'ABC002-two', 'references', 'reference-01.png')));
  assert.ok(checkClient(c).problems.some((x) => x.problem === 'Group folder name has a space'));
  assert.equal(migrateClient(c).summary.group_folders_renamed, 1);
  assert.ok(fs.existsSync(old), 'dry run changes nothing');
  migrateClient(c, { apply: true });
  assert.ok(!fs.existsSync(old));
  assert.ok(fs.existsSync(path.join(ws.projectDir(c, p), '02_Approved', 'ABC002-two', '3d', 'tex.png')));
  assert.equal(ws.deliverableDir(c, p, 'ABC002'), path.join(ws.projectDir(c, p), '02_Approved', 'ABC002-two'));
  // the studio's own copies are not mistaken for the person's files
  const moved = path.join(ws.projectDir(c, p), '02_Approved', 'ABC002-two');
  assert.ok(fs.existsSync(path.join(moved, 'references', 'reference-01.png')));
  assert.ok(!fs.existsSync(path.join(moved, 'work')), 'nothing moved to work/');
});
