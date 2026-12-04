import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempStudio } from './helpers.mjs';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'migrate-layout.mjs');
let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args], { env: process.env, encoding: 'utf8' }).split('\n\nNothing changed')[0]);

test('layout migration: group folders → flat assets with a group field; dropped → _archive; paths in scripts follow; media leaves .cache', async () => {
  const ws = await import('../core/workspace.mjs');
  const fsu = await import('../core/fsutil.mjs');
  const slug = ws.createClient('Acme');
  const p = ws.ensureProject(slug, 'Spring');
  const base = ws.projectDir(slug, p);
  for (const code of ['D01', 'D02', 'D03']) ws.deliverableDir(slug, p, code, { create: true, title: 'serum' });
  fs.mkdirSync(path.join(base, '01 Working'));
  fs.mkdirSync(path.join(base, '03 Other'));
  fs.renameSync(path.join(base, 'D01-serum'), path.join(base, '01 Working', 'D01-serum'));
  fs.renameSync(path.join(base, 'D02-serum'), path.join(base, '03 Other', 'D02-serum'));
  fs.renameSync(path.join(base, 'D03-serum'), path.join(base, '_dropped-D03-serum'));
  const scene = path.join(base, '01 Working', 'D01-serum', '3d', 'scene');
  fs.mkdirSync(scene, { recursive: true });
  const abs = path.join(base, '01 Working', 'D01-serum', '3d', 'scene', 'layout.png');
  fs.writeFileSync(path.join(scene, 'args.json'), JSON.stringify({ out: abs }));
  fs.writeFileSync(path.join(scene, 'scene.blend'), 'binary 01 Working');
  fs.mkdirSync(path.join(base, '_records'), { recursive: true });
  fs.writeFileSync(path.join(base, '_records', 'prompt_reads.jsonl'), JSON.stringify({ file: abs }) + '\n');
  fs.writeFileSync(path.join(ws.clientDir(slug), '.organised.json'), JSON.stringify({ 'projects/spring/01 Working/D01-serum/versions/deck-01.png': 'a'.repeat(64) }));
  fs.mkdirSync(path.join(t.ws, '.cache', 'media', 'ab'), { recursive: true });
  fs.writeFileSync(path.join(base, '01 Working', 'D01-serum', '3d', '.DS_Store'), '');

  const dry = run('--tidy');
  assert.equal(dry.clients.acme.assets_moved, 2);
  assert.ok(fs.existsSync(path.join(base, '01 Working', 'D01-serum')), 'dry run changes nothing');

  const r = run('--apply', '--tidy');
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.clients.acme.groups, { spring: ['Working', 'Other'] });
  assert.ok(!fs.existsSync(path.join(base, '01 Working')) && !fs.existsSync(path.join(base, '03 Other')));
  assert.deepEqual(ws.listDeliverables(slug, p).map((d) => [d.code, d.group, d.rel]), [['D01', 'Working', 'D01-serum'], ['D02', 'Other', 'D02-serum']]);
  assert.ok(fs.existsSync(path.join(base, '_archive', 'D03-serum', 'deliverable.yaml')));
  assert.deepEqual(fsu.readYaml(path.join(base, 'project.yaml')).groups, ['Working', 'Other']);
  const args = JSON.parse(fs.readFileSync(path.join(base, 'D01-serum', '3d', 'scene', 'args.json'), 'utf8'));
  assert.equal(args.out, path.join(base, 'D01-serum', '3d', 'scene', 'layout.png'));
  assert.equal(fs.readFileSync(path.join(base, 'D01-serum', '3d', 'scene', 'scene.blend'), 'utf8'), 'binary 01 Working'); // binaries untouched
  assert.match(fs.readFileSync(path.join(base, '_records', 'prompt_reads.jsonl'), 'utf8'), /01 Working/); // records never edited
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(ws.clientDir(slug), '.organised.json'), 'utf8'))), ['projects/spring/D01-serum/versions/deck-01.png']);
  assert.ok(fs.existsSync(path.join(t.ws, 'media', 'ab')) && !fs.existsSync(path.join(t.ws, '.cache', 'media')));
  assert.ok(!fs.existsSync(path.join(base, 'D01-serum', '3d', '.DS_Store')));
  assert.ok(fs.readdirSync(path.join(ws.clientDir(slug), '_archive')).some((n) => n.startsWith('layout-migration-')));

  // Safe to run again: nothing left to do.
  const again = run('--apply');
  assert.equal(again.clients.acme, undefined);
  assert.equal(again.media, null);
});
