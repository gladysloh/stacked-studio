import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIRS, FILES } from '../core/layout.mjs';

// Every path is built by core/layout.mjs (docs/architecture.md). This fails when code in core/, apps/
// (servers), scripts/ or bin/ names a studio file or folder itself. A line marked `// layout-ok: <why>`
// is a deliberate exception (e.g. paths.mjs defining the workspace root).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = new Set(['core/layout.mjs']);

function sources() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.posix.join(dir, e.name);
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      if (e.isDirectory()) walk(rel);
      // Browser code (apps/*/app.js, public/) only shows paths the servers send it.
      else if (/\.mjs$/.test(e.name) && !ALLOWED.has(rel)) out.push(rel);
    }
  };
  for (const d of ['core', 'apps', 'scripts', 'bin']) walk(d);
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const fileNames = Object.values(FILES);
// Folder names that are plain words elsewhere ("notes", "web"…) only count inside a path join or a "/…/" template.
const dirNames = [...new Set(Object.values(DIRS))];
const quotedFile = new RegExp(`['"\`](${fileNames.map(esc).join('|')})['"\`]`);
const joinCall = /path\.(join|resolve)\(([^()]|\([^()]*\))*\)/g;
const quotedDir = new RegExp(`['"\`](${dirNames.map(esc).join('|')})['"\`]`);
const templateDir = new RegExp(`\`[^\`]*(\\$\\{[^}]+\\}|^|[^A-Za-z0-9_-])/(${dirNames.map(esc).join('|')})(/|\\$|\`)`);
const templateStart = new RegExp(`\`(${dirNames.map(esc).join('|')})/`);

test('paths come only from core/layout.mjs', () => {
  const found = [];
  for (const f of sources()) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/^\s*\*.*$/, '');
      if (/layout-ok:/.test(line)) return; // a deliberate exception, explained on the line
      const hit =
        quotedFile.test(code) ||
        [...code.matchAll(joinCall)].some((m) => quotedDir.test(m[0])) ||
        templateDir.test(code) ||
        templateStart.test(code);
      if (hit) found.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(found, [], `Build these paths with core/layout.mjs:\n${found.join('\n')}`);
});

// ---- creating things (core/workspace.mjs) and metadata shapes (core/schemas.mjs) ----
import { afterEach, beforeEach } from 'node:test';
import { tempStudio } from './helpers.mjs';

let t;
beforeEach(() => (t = tempStudio()));
afterEach(() => t.cleanup());

test('ensureClient makes the whole starting tree once, then finds it by name', async () => {
  const ws = await import('../core/workspace.mjs');
  const { CLIENT_DIRS, layout } = await import('../core/layout.mjs');
  const slug = ws.ensureClient('Acme Beauty');
  assert.equal(slug, 'acme-beauty');
  for (const d of CLIENT_DIRS) assert.ok(fs.existsSync(path.join(ws.clientDir(slug), ...d)), d.join('/'));
  assert.ok(fs.existsSync(layout.brand(slug)));
  assert.equal(ws.ensureClient('acme beauty'), slug);
  assert.equal(ws.ensureClient(null), ws.SCRATCH);
});

test('ensureAsset reuses an existing asset (any case) and makes new ones in their group folder', async () => {
  const ws = await import('../core/workspace.mjs');
  const { layout } = await import('../core/layout.mjs');
  const c = ws.ensureClient('Acme');
  const p = ws.ensureProject(c, 'Launch');
  const dir = ws.ensureAsset(c, p, 'ABC001', { title: 'Serum on stone', group: 'Working' });
  assert.equal(path.relative(ws.projectDir(c, p), dir), path.join('01 Working', 'ABC001-serum-on-stone'));
  assert.equal(ws.ensureAsset(c, p, 'abc001', { title: 'other' }), dir);
  assert.equal(fs.existsSync(layout.assetYaml(dir)), true);
});

test('metadata files are checked before they are written', async () => {
  const { validateMeta, writeMeta } = await import('../core/schemas.mjs');
  assert.throws(() => validateMeta('asset', { group: 'Working' }, 'deliverable.yaml'), /deliverable\.yaml has a problem: code/);
  assert.throws(() => validateMeta('asset', { code: 'ABC 001' }), /letters and digits/);
  assert.throws(() => validateMeta('project', { name: 'x', code_prefix: 'abc' }), /code_prefix/);
  assert.ok(validateMeta('asset', { code: 'ABC001', custom: 1 }).custom, 'extra fields are kept');
  const f = path.join(process.env.STACKED_WORKSPACE, 'p.yaml');
  assert.throws(() => writeMeta('product', f, { label_text: 'X' }));
  assert.equal(fs.existsSync(f), false, 'nothing written when the shape is wrong');
});
