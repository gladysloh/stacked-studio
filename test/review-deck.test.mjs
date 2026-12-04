import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pngFile, tempStudio } from './helpers.mjs';

const t = tempStudio();

test('review deck: version labels come from the request; pptx is a valid zip with one slide per page', async () => {
  const { versionLabel } = await import('../core/decks/review-deck.mjs');
  assert.deepEqual(versionLabel({ version: 1, instruction: 'ABC005 Option 1 (slide 4 comments): rocks more realistic' }), { label: 'Option 1', note: 'rocks more realistic', source: 'slide 4 comments' });
  assert.equal(versionLabel({ version: 3, instruction: 'warmer light please' }).label, 'Version 3');

  const { buildPptx, emu } = await import('../core/decks/pptx-write.mjs');
  const png = fs.readFileSync(pngFile(t.dir, 'tiny.png'));
  const bytes = buildPptx({
    slides: [
      { elements: [{ type: 'text', x: 0, y: 0, w: emu(4), h: emu(1), text: ['Title & <more>', { text: 'Gold Spray\u000bGold Stick\u0001', bold: true }] }] },
      { elements: [{ type: 'rect', x: 0, y: 0, w: emu(1), h: emu(1), fill: 'EEEEEE' }, { type: 'image', data: png, ext: 'png', x: 0, y: 0, w: emu(2), h: emu(2) }] },
    ],
  });
  const file = path.join(t.dir, 'deck.pptx');
  fs.writeFileSync(file, bytes);
  const list = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
  for (const part of ['ppt/presentation.xml', 'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/media/image1.png', 'ppt/theme/theme1.xml']) assert.match(list, new RegExp(part.replace('.', '\\.')));
  execFileSync('unzip', ['-tq', file]); // CRCs check out
  const slide1 = execFileSync('unzip', ['-p', file, 'ppt/slides/slide1.xml'], { encoding: 'utf8' });
  assert.match(slide1, /Title &amp; &lt;more&gt;/);
  assert.match(slide1, /Gold Spray Gold Stick</); // control characters never reach the XML
});

test('review deck: summarised changes (review_notes) replace raw comments, newest date first', async () => {
  const { changesFor } = await import('../core/decks/review-deck.mjs');
  const notes = [
    { date: '2026-11-20', change: 'Rocks more realistic', done: true },
    { date: '2026-11-24', change: 'Beach should feel Southeast Asian' },
    { date: '2026-11-24', change: 'Keep product placement' },
  ];
  const c = changesFor({ review_notes: notes }, [{ body: 'raw', created: '2026-11-24T00:00:00Z' }]);
  assert.equal(c.kind, 'summary');
  assert.deepEqual(c.groups.map((g) => g.date), ['2026-11-24', '2026-11-20']);
  assert.equal(c.groups[0].items.length, 2);
  assert.equal(c.groups[1].items[0].done, true);
  const raw = changesFor({}, [{ author: 'A', body: 'raw @someone@x.com text', created: '2026-11-24T00:00:00Z' }]);
  assert.equal(raw.kind, 'comments');
});

test('review deck: rejected versions are left out; an asset in the chosen list with no versions gets a placeholder', async () => {
  const ws = await import('../core/workspace.mjs');
  const { runOp } = await import('../core/ops.mjs');
  const slug = ws.createClient('Deckco');
  const p = ws.ensureProject(slug, 'Spring');
  ws.deliverableDir(slug, p, 'D01', { title: 'Hero', create: true });
  ws.deliverableDir(slug, p, 'D02', { title: 'Other', create: true });
  const a = await runOp('image_generate', { prompt: 'a', client: slug, project: 'Spring', deliverable: 'D01', instruction: 'D01 Option 1 (comments): first' });
  const b = await runOp('image_generate', { prompt: 'b', client: slug, project: 'Spring', deliverable: 'D01', instruction: 'D01 Option 2 (comments): second' });
  await runOp('review', { id: a.id, action: 'reject' });
  const { listGenerations } = await import('../core/records.mjs');
  const fsu = await import('../core/fsutil.mjs');
  // Test-provider images are hidden by default; mark these as real for the deck.
  for (const g of listGenerations({ client: slug, project: p })) {
    const f = path.join(t.ws, 'clients', slug, 'projects', p, '_records', 'generations', `${g.id}.yaml`);
    fsu.writeYamlAtomic(f, { ...fsu.readYaml(f), is_test: false });
  }
  const { reviewDeckData } = await import('../core/decks/review-deck.mjs');
  const d = reviewDeckData(slug, p, { only: ['D01', 'D02'] });
  const d01 = d.assets.find((x) => x.code === 'D01');
  assert.deepEqual(d01.versions.map((v) => v.id), [b.id]);
  assert.equal(d01.rejected, 1);
  assert.equal(d.assets.find((x) => x.code === 'D02').versions.length, 0);
});

test('review deck: concept board directions get letters, resolve refs by sha or path, and add a slide before the versions', async () => {
  const { conceptBoard, buildReviewDeck } = await import('../core/decks/review-deck.mjs');
  const { importFile } = await import('../core/media.mjs');
  const dir = path.join(t.dir, 'board');
  fs.mkdirSync(dir, { recursive: true });
  pngFile(dir, 'ref.png');
  const sha = importFile(pngFile(t.dir, 'ref2.png')).sha;
  const board = conceptBoard(
    {
      concept_board: [
        { name: 'Bridged over the cap', idea: 'Low angle on a sand crest', refs: ['ref.png', sha, 'missing.png'], verdict: 'liked' },
        { name: 'Overhead prism', refs: [] },
        { idea: 'no name, skipped' },
      ],
    },
    dir,
  );
  assert.deepEqual(board.map((b) => b.key), ['A', 'B']);
  assert.equal(board[0].refs.length, 2); // the missing file is dropped
  assert.equal(board[0].verdict, 'liked');
  assert.equal(board[1].verdict, null);

  // An asset with only a concept board (no versions yet) still gets into the deck: cover + overview + board + placeholder slide.
  const ws = await import('../core/workspace.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const slug = ws.createClient('Boardco');
  const p = ws.ensureProject(slug, 'Summer');
  const d = ws.deliverableDir(slug, p, 'B01', { title: 'Stick', create: true });
  const ddir = typeof d === 'string' ? d : d.dir;
  const yf = path.join(ddir, 'deliverable.yaml');
  fsu.writeYamlAtomic(yf, { ...(fsu.readYaml(yf, {}) ?? {}), code: 'B01', concept_board: [{ name: 'Bridged', refs: [sha] }, { name: 'Prism' }, { name: 'Upright cap' }, { name: 'Shoreline' }] });
  const built = await buildReviewDeck(slug, p);
  const b01 = built.data.assets.find((x) => x.code === 'B01');
  assert.equal(b01.board.length, 4);
  assert.equal(built.slides, 1 + 1 + 1 + 1); // the concept board is one slide, all four directions on it
});

test('review deck: a project look adds a Scene guide section (scene + colours, then lettered options) before the assets', async () => {
  const { buildSections } = await import('../core/decks/review-deck.mjs');
  const { importFile } = await import('../core/media.mjs');
  const ws = await import('../core/workspace.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const slug = ws.createClient('Sceneco');
  const p = ws.ensureProject(slug, 'Beach');
  const d = ws.deliverableDir(slug, p, 'S01', { title: 'Hero', create: true });
  fsu.writeYamlAtomic(path.join(d, 'deliverable.yaml'), { code: 'S01', concept_board: [{ name: 'One' }] });
  const sha = importFile(pngFile(t.dir, 'scene.png')).sha;
  const looks = path.join(t.ws, 'clients', slug, 'projects', p, 'looks');
  fs.mkdirSync(looks, { recursive: true });
  fsu.writeYamlAtomic(path.join(looks, 'beach.yaml'), {
    name: 'Beach',
    applies_to: ['S01'],
    scene: 'Limestone cove, pale sand, emerald water.',
    rocks: { words: 'rough grey limestone', hex: '#9A958C' },
    options: [{ name: 'Andaman limestone', refs: [sha] }, { name: 'Granite coves' }, { name: 'El Nido' }, { name: 'Volcanic' }],
  });
  fsu.writeYamlAtomic(path.join(looks, 'other.yaml'), { name: 'Other', applies_to: ['X99'] });
  const { sections } = await buildSections(slug, p);
  const keys = sections.map((s) => s.key);
  assert.deepEqual(keys, ['cover', 'overview', 'scene:looks/beach.yaml', 'asset:S01']); // a look for no asset in the deck is left out
  assert.equal(sections[2].slides.length, 1 + 2); // the scene, then options 3 + 1
});

test('review deck: one asset can have a round entry per concept, each with its own title and slides (3 options per slide)', async () => {
  const ws = await import('../core/workspace.mjs');
  const { runOp } = await import('../core/ops.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const { listGenerations } = await import('../core/records.mjs');
  const { buildSections } = await import('../core/decks/review-deck.mjs');
  const slug = ws.createClient('Roundco');
  const p = ws.ensureProject(slug, 'Spring');
  const d = ws.deliverableDir(slug, p, 'R01', { title: 'Hero', create: true });
  const ddir = typeof d === 'string' ? d : d.dir;
  const ids = [];
  for (const prompt of ['prev a', 'prev b', 'a1', 'a2', 'b1', 'b2', 'b3', 'b4']) ids.push((await runOp('image_generate', { prompt, client: slug, project: 'Spring', deliverable: 'R01' })).id);
  for (const g of listGenerations({ client: slug, project: p })) {
    const f = path.join(t.ws, 'clients', slug, 'projects', p, '_records', 'generations', `${g.id}.yaml`);
    fsu.writeYamlAtomic(f, { ...fsu.readYaml(f), is_test: false });
  }
  const yf = path.join(ddir, 'deliverable.yaml');
  const ref = (id) => `${id}:0`;
  fsu.writeYamlAtomic(yf, { ...(fsu.readYaml(yf, {}) ?? {}), code: 'R01', rounds: [
    { round: 'Round 2', title: 'Glass lab', previous: ref(ids[0]), options: [ref(ids[2]), ref(ids[3])] },
    { round: 'Round 2', title: 'Lab depth', previous: ref(ids[1]), refs: [listGenerations({ client: slug, project: p }).find((g) => g.id === ids[0]).outputs[0].sha], options: ids.slice(4).map(ref) },
  ] });
  const pf = path.join(t.ws, 'clients', slug, 'projects', p, 'project.yaml');
  fsu.writeYamlAtomic(pf, { ...fsu.readYaml(pf), links: { review_deck: { rounds: [{ name: 'Round 2', assets: ['R01'] }] } } });
  const { sections } = await buildSections(slug, p, { only: ['R01'], rounds: [{ name: 'Round 2', assets: ['R01'] }] });
  const keys = sections.map((s) => s.key).filter((k) => k.startsWith('round:'));
  assert.deepEqual(keys, ['round:Round 2', 'round:Round 2:R01', 'round:Round 2:R01:2']); // the first keeps its old key
  const [first, second] = sections.filter((s) => s.key.startsWith('round:Round 2:'));
  assert.equal(first.slides.length, 1);
  assert.equal(second.slides.length, 2); // 4 options: 3, then 1
  const texts = (s) => s.elements.filter((e) => e.type === 'text').map((e) => [e.text].flat().map((x) => x?.text ?? x).join(''));
  assert.ok(texts(first.slides[0]).some((x) => /ROUND 2 {2}· {2}GLASS LAB/.test(x)));
  assert.ok(texts(second.slides[1]).some((x) => /LAB DEPTH {2}· {2}2 OF 2/.test(x)));
  // The reference sits under the previous version on every slide of the round: previous + ref + 3 options.
  assert.ok(texts(second.slides[1]).includes('REFERENCE'));
  assert.equal(second.slides[0].elements.filter((e) => e.type === 'image').length, 1 + 1 + 3);
  assert.ok(!texts(first.slides[0]).includes('REFERENCE'));
});

test('review deck: rejected round options are left out; the team deck shows rounds newest first, chosen versions only, then Chosen earlier and Final', async () => {
  const ws = await import('../core/workspace.mjs');
  const { runOp } = await import('../core/ops.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const { listGenerations, addReview } = await import('../core/records.mjs');
  const { buildSections } = await import('../core/decks/review-deck.mjs');
  const slug = ws.createClient('Teamco');
  const p = ws.ensureProject(slug, 'Spring');
  const d = ws.deliverableDir(slug, p, 'T01', { title: 'Hero', create: true });
  const ddir = typeof d === 'string' ? d : d.dir;
  const ids = [];
  for (const prompt of ['prev', 'r2 a', 'r2 b', 'r3 a', 'r3 b', 'early pick', 'signed off', 'new pick']) ids.push((await runOp('image_generate', { prompt, client: slug, project: 'Spring', deliverable: 'T01' })).id);
  for (const g of listGenerations({ client: slug, project: p })) {
    const f = path.join(t.ws, 'clients', slug, 'projects', p, '_records', 'generations', `${g.id}.yaml`);
    fsu.writeYamlAtomic(f, { ...fsu.readYaml(f), is_test: false });
  }
  const ref = (id) => `${id}:0`;
  const set = (id, action) => addReview({ target: id, output: 0, action });
  set(ids[0], 'refine');
  set(ids[1], 'select');
  set(ids[2], 'reject');
  set(ids[3], 'select');
  set(ids[5], 'refine');
  set(ids[6], 'approve');
  set(ids[7], 'select');
  const yf = path.join(ddir, 'deliverable.yaml');
  fsu.writeYamlAtomic(yf, { ...(fsu.readYaml(yf, {}) ?? {}), code: 'T01', rounds: [
    { round: 'Round 2', previous: ref(ids[0]), options: [ref(ids[1]), ref(ids[2])] },
    { round: 'Round 3', previous: ref(ids[1]), options: [ref(ids[3]), ref(ids[4])] },
  ] });
  const rounds = [{ name: 'Round 2', assets: ['T01'] }, { name: 'Round 3', assets: ['T01'] }];
  const labels = (secs, key) => secs.find((s) => s.key === key).slides.flatMap((s) => s.elements.filter((e) => e.type === 'text').map((e) => [e.text].flat().map((x) => x?.text ?? x).join('')));
  const short = (id) => id.slice(-6);

  // Draft: the rejected Round 2 option is gone; Needs review options still show.
  const draft = (await buildSections(slug, p, { only: ['T01'], rounds })).sections;
  assert.ok(!labels(draft, 'round:Round 2:T01').some((x) => x.includes(short(ids[2]))));
  assert.ok(labels(draft, 'round:Round 3:T01').some((x) => x.includes(short(ids[4]))));
  assert.ok(draft.some((s) => s.key === 'overview'));

  // Team: no overview or history; Round 3 before Round 2; only Selected / Refine / Final options.
  const team = (await buildSections(slug, p, { only: ['T01'], rounds, mode: 'team' })).sections;
  const keys = team.map((s) => s.key);
  assert.ok(!keys.includes('overview') && !keys.some((k) => k.startsWith('asset:')));
  assert.ok(keys.indexOf('round:Round 3') < keys.indexOf('round:Round 2'));
  assert.ok(labels(team, 'round:Round 3:T01').some((x) => x.includes(short(ids[3]))));
  assert.ok(!labels(team, 'round:Round 3:T01').some((x) => x.includes(short(ids[4])))); // Needs review: not for the team
  assert.ok(keys.includes(`team:Chosen earlier:T01:${ids[5]}:0`));
  assert.ok(keys.includes(`team:Final:T01:${ids[6]}:0`));
  assert.ok(keys.includes(`team:Selected for the team:T01:${ids[7]}:0`)); // Selected, but in no round
  assert.ok(keys.indexOf('team:Selected for the team') < keys.indexOf('team:Final'));
  assert.ok(!keys.some((k) => k.includes(`${ids[0]}:0`) && k.startsWith('team:'))); // already shown as a round's previous
  assert.ok(team.filter((s) => s.code).every((s) => s.code === 'T01')); // every asset section says which asset it is
});

test('review deck: a direction with refs shows them on the left of every slide, three versions per slide', async () => {
  const ws = await import('../core/workspace.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const { runOp } = await import('../core/ops.mjs');
  const { listGenerations } = await import('../core/records.mjs');
  const { buildSections } = await import('../core/decks/review-deck.mjs');
  const slug = ws.createClient('Refco');
  const p = ws.ensureProject(slug, 'Autumn');
  const d = ws.deliverableDir(slug, p, 'G01', { title: 'Pour', create: true });
  const ddir = typeof d === 'string' ? d : d.dir;
  fs.mkdirSync(path.join(ddir, 'references'), { recursive: true });
  pngFile(path.join(ddir, 'references'), 'opt.png');
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await runOp('image_generate', { prompt: `p${i}`, client: slug, project: 'Autumn', deliverable: 'G01', instruction: `G01 try ${i}` })).id);
  for (const g of listGenerations({ client: slug, project: p })) {
    const f = path.join(t.ws, 'clients', slug, 'projects', p, '_records', 'generations', `${g.id}.yaml`);
    fsu.writeYamlAtomic(f, { ...fsu.readYaml(f), is_test: false });
  }
  const yf = path.join(ddir, 'deliverable.yaml');
  fsu.writeYamlAtomic(yf, {
    ...(fsu.readYaml(yf, {}) ?? {}),
    code: 'G01',
    review_groups: [
      { name: 'With ref', versions: ids.slice(0, 4).map((x) => x.slice(-6)), refs: ['references/opt.png', 'references/missing.png'] },
      { name: 'No ref', versions: [ids[4].slice(-6)] },
    ],
  });
  const { sections } = await buildSections(slug, p, { only: ['G01'] });
  const slides = sections.find((s) => s.key === 'asset:G01').slides;
  const images = (s) => s.elements.filter((e) => e.type === 'image');
  const texts = (s) => s.elements.filter((e) => e.type === 'text').map((e) => [].concat(e.text).map((x) => (typeof x === 'string' ? x : x.text)).join(''));
  const withRef = slides.filter((s) => texts(s).some((x) => x.includes('WITH REF')));
  assert.equal(withRef.length, 2); // 4 versions: 3 + 1
  assert.equal(images(withRef[0]).length, 1 + 3); // the ref (missing one dropped) + three versions
  assert.equal(images(withRef[1]).length, 1 + 1); // the ref repeats on the second slide
  assert.ok(texts(withRef[0]).includes('REFERENCE'));
  const refImg = images(withRef[0])[0];
  assert.ok(images(withRef[0]).slice(1).every((e) => e.x > refImg.x + refImg.w)); // versions sit to the right of the ref
  const noRef = slides.filter((s) => texts(s).some((x) => x.includes('NO REF')));
  assert.equal(noRef.length, 1);
  assert.ok(!texts(noRef[0]).includes('REFERENCE')); // groups without refs keep the plain grid
});
