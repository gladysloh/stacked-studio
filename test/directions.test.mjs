import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pngFile, tempStudio } from './helpers.mjs';

const t = tempStudio();

async function setup(name) {
  const ws = await import('../core/workspace.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const { importFile } = await import('../core/media.mjs');
  const slug = ws.createClient(name);
  const p = ws.ensureProject(slug, 'Gifting');
  const dir = ws.deliverableDir(slug, p, 'ABC021', { title: 'Bow', create: true });
  const visual = importFile(pngFile(t.dir, `${name}-visual.png`, [240, 190, 200])).sha;
  const light = importFile(pngFile(t.dir, `${name}-light.png`, [250, 230, 235])).sha;
  fsu.writeYamlAtomic(path.join(dir, 'deliverable.yaml'), {
    code: 'ABC021',
    section: 'GIFTING SERIES',
    files: [
      { sha: visual, role: 'visual', slide: 12, source: 'deck-file' },
      { sha: light, role: 'lighting', slide: 12, source: 'deck-file' },
      { sha: light, role: 'other', slide: 3 },
    ],
    slides: [{ slide: 12, label: 'AI asset V1', creative_idea: 'Two products hang from a pink satin bow.', description: 'Soft pink clouds behind.', lighting: 'Soft diffused daylight', palette: ['#F4C6D0', '#FBE3E8'] }],
    review_notes: [{ date: '2026-12-01', change: 'Make the bow bigger', from: 'Client' }],
  });
  // A comment from the working deck on this asset.
  const deckDir = path.join(t.ws, 'clients', slug, 'decks', 'working');
  fs.mkdirSync(deckDir, { recursive: true });
  fs.writeFileSync(path.join(deckDir, 'comments.jsonl'), JSON.stringify({ id: 'c1', author: 'AM', body: 'Labels must face front', asset_code: 'ABC021', resolved: false }) + '\n');
  const py = path.join(t.ws, 'clients', slug, 'projects', p, 'project.yaml');
  fsu.writeYamlAtomic(py, { ...(fsu.readYaml(py, {}) ?? {}), deck: 'working' });
  return { slug, p, dir, visual, light };
}

test('directions: seed from the deck, group inheritance, overrides, approval reset, YAML comments kept', async () => {
  const d = await import('../core/directions.mjs');
  const { slug, p, dir, visual } = await setup('Dirco');

  const seeded = d.seedDirection(slug, p, 'ABC021').direction;
  assert.equal(seeded.status, 'draft');
  assert.match(seeded.concept, /pink satin bow[\s\S]*clouds/);
  assert.deepEqual(seeded.references.map((r) => r.role), ['visual', 'lighting']); // 'other' images aren't references
  assert.equal(seeded.references[0].sha, visual);
  assert.deepEqual(seeded.direction.palette.value, ['#F4C6D0', '#FBE3E8']);
  assert.equal(seeded.group.name, 'GIFTING SERIES');
  assert.deepEqual(seeded.feedback.map((f) => f.source).sort(), ['comment', 'review_note']);

  // Group direction is inherited; the asset overrides single keys; null goes back to the group's.
  d.saveGroupDirection(slug, p, 'GIFTING SERIES', { direction: { mood: 'Soft, dreamy, gift-like', lighting: 'Group light' } });
  let e = d.effectiveDirection(slug, p, 'ABC021');
  assert.deepEqual(e.direction.mood, { value: 'Soft, dreamy, gift-like', from: 'group' });
  assert.equal(e.direction.lighting.from, 'asset'); // the deck's own lighting wins
  d.saveDirection(slug, p, 'ABC021', { direction: { lighting: null } });
  e = d.effectiveDirection(slug, p, 'ABC021');
  assert.deepEqual(e.direction.lighting, { value: 'Group light', from: 'group' });

  // A person's edit is kept when the deck is re-read; approval drops to in_review on the next change.
  const file = path.join(dir, 'direction.yaml');
  fs.writeFileSync(file, `# notes from the team\n${fs.readFileSync(file, 'utf8')}`);
  d.saveDirection(slug, p, 'ABC021', { concept: 'Two products hang on thin ribbons from one large pink satin bow.', locked: ['One pink bow'] });
  d.seedDirection(slug, p, 'ABC021');
  assert.match(d.readDirection(slug, p, 'ABC021').concept, /^Two products/);
  d.setDirectionStatus(slug, p, { code: 'ABC021', status: 'approved', by: 'Tester' });
  const approved = d.readDirection(slug, p, 'ABC021');
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approved_rev, approved.rev);
  d.saveDirection(slug, p, 'ABC021', { open: ['Cloud shapes'] }, { by: 'Tester', note: 'Clouds are open' });
  const after = d.readDirection(slug, p, 'ABC021');
  assert.equal(after.status, 'in_review');
  assert.equal(after.history.at(-1).change, 'Clouds are open');
  assert.match(fs.readFileSync(file, 'utf8'), /# notes from the team/);

  // Prompt context: locked, open, group values marked, unfolded feedback listed.
  const text = d.directionPromptContext(slug, p, 'ABC021');
  assert.match(text, /Locked \(keep exactly\):\n- One pink bow/);
  assert.match(text, /mood: Soft, dreamy, gift-like \(group\)/);
  assert.match(text, /AM: Labels must face front/);

  const overview = d.directionOverview(slug, p);
  assert.equal(overview[0].name, 'GIFTING SERIES');
  assert.equal(overview[0].assets[0].code, 'ABC021');
  // The directions folder is never mistaken for a deliverable.
  const ws = await import('../core/workspace.mjs');
  assert.deepEqual(ws.listDeliverables(slug, p).map((x) => x.code), ['ABC021']);
});

test('directions: ops round-trip (seed, save, get as text, approve)', async () => {
  const { runOp } = await import('../core/ops.mjs');
  const { slug } = await setup('Opsco');
  const s = await runOp('direction_seed', { client: slug, project: 'Gifting' });
  assert.equal(s.seeded[0].code, 'ABC021');
  await runOp('direction_save', { client: slug, project: 'Gifting', group: 'GIFTING SERIES', patch: { recurring: ['Pink satin ribbon'] } });
  await runOp('direction_save', { client: slug, project: 'Gifting', deliverable: 'ABC021', patch: { required: ['4:5'] } });
  const txt = await runOp('direction_get', { client: slug, project: 'Gifting', deliverable: 'ABC021', as_text: true });
  assert.match(txt.text, /Recurring in the group: Pink satin ribbon/);
  const ok = await runOp('direction_approve', { client: slug, project: 'Gifting', deliverable: 'ABC021' });
  assert.equal(ok.result.status, 'approved');
  const all = await runOp('direction_get', { client: slug, project: 'Gifting' });
  assert.equal(all.groups[0].assets[0].status, 'approved');
});

test('directions: the draft deck gets a group page, then one CONCEPT BOARD page per asset instead of A/B/C', async () => {
  const d = await import('../core/directions.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const { buildSections } = await import('../core/decks/review-deck.mjs');
  const { slug, p, dir } = await setup('Deckdir');
  // A/B/C directions are replaced by the one concept.
  const yf = path.join(dir, 'deliverable.yaml');
  fsu.writeYamlAtomic(yf, { ...fsu.readYaml(yf, {}), concept_board: [{ name: 'A' }, { name: 'B' }] });
  d.seedDirection(slug, p, 'ABC021');
  d.saveDirection(slug, p, 'ABC021', { locked: ['One pink bow'] });
  d.saveGroupDirection(slug, p, 'GIFTING SERIES', { summary: 'Pink, soft, gift-like', direction: { palette: ['#F4C6D0'] } });
  const { sections, data } = await buildSections(slug, p);
  assert.deepEqual(sections.map((s) => s.key), ['cover', 'overview', 'group:GIFTING SERIES', 'asset:ABC021']);
  const a = data.assets[0];
  assert.equal(a.board.length, 0);
  assert.equal(a.direction.refs.length, 2);
  const asset = sections.at(-1).slides;
  assert.equal(asset.length, 2); // brief, then the concept board (no versions yet)
  const words = JSON.stringify(asset[1].elements);
  assert.match(words, /CONCEPT BOARD/);
  assert.match(words, /One pink bow/);
  assert.match(words, /F4C6D0/);
});

test('directions: images record the direction they were written from; QA counts a missed locked item', async () => {
  const d = await import('../core/directions.mjs');
  const { runOp } = await import('../core/ops.mjs');
  const { slug, p } = await setup('Genco');
  d.seedDirection(slug, p, 'ABC021');
  const g = await runOp('image_generate', { prompt: 'two products under a pink bow', client: slug, project: 'Gifting', deliverable: 'ABC021' });
  const { requireGeneration } = await import('../core/records.mjs');
  assert.deepEqual(requireGeneration(g.id).direction_used, { rev: 1, status: 'draft', warning: 'direction not approved yet' });
  const good = { score: 5, note: 'ok' };
  const r = await runOp('qa_record', { id: g.id, scores: { messaging: good, direction_alignment: good, group_consistency: good }, locked: [{ item: 'One pink bow', ok: false }] });
  assert.equal(r.verdict, 'needs_changes');
  assert.equal(r.locked_missed, 1);
});
