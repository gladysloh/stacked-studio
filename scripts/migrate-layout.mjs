#!/usr/bin/env node
// One-time move of client folders to the current layout (docs/client-folders.md). Safe to run again.
//
//   node scripts/migrate-layout.mjs            show what would change (changes nothing)
//   node scripts/migrate-layout.mjs --apply    make the changes
//   node scripts/migrate-layout.mjs --apply --tidy   also delete .DS_Store files and Blender .blend1 backups
//
// What it does, per client and project:
//   1. Asset folders in numbered group folders ("01 Working/<CODE>-x") move up to the project folder;
//      the group becomes `group:` in deliverable.yaml and project.yaml lists `groups` in their order.
//   2. Dropped assets (`_dropped-<folder>`) move to `_archive/<folder>`.
//   3. Paths written in scripts, scene args and notes that point into a moved folder are updated
//      (never in _records/, which is never edited; the studio reads old records by hash).
//   4. The studio's list of readable copies (.organised.json) follows the moves.
//   5. The image store moves from .cache/media to media/ (it is data, not a cache).
// Everything inside an asset folder (3d/, experiments/…) moves with it unchanged, so relative
// paths inside .blend files and scripts keep working. Every move is listed in
// clients/<client>/_archive/layout-migration-<date>.json.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, readYaml, writeJsonAtomic, writeYamlAtomic } from '../core/fsutil.mjs';
import { paths } from '../core/paths.mjs';
import { groupLabel, isGroupFolder, listClients, listProjects, projectDir, clientDir, SCRATCH } from '../core/workspace.mjs';

const apply = process.argv.includes('--apply');
const tidy = process.argv.includes('--tidy');
const TEXT = /\.(json|jsonl|py|txt|md|html|yaml|yml|js|csv)$/i;
const p = paths();
const today = new Date().toISOString().slice(0, 10);
const report = { apply, clients: {}, media: null, tidy: null, problems: [] };

function* walkFiles(dir, skip = () => false) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!skip(f, e.name)) yield* walkFiles(f, skip);
    } else if (e.isFile()) yield f;
  }
}

const clients = [...listClients().map((c) => c.slug), ...(fs.existsSync(path.join(p.clients, SCRATCH)) ? [SCRATCH] : [])];

for (const client of clients) {
  const cdir = clientDir(client);
  const moves = []; // { from, to } relative to the client folder
  const groupsByProject = {};
  for (const { slug: project } of listProjects(client)) {
    const base = projectDir(client, project);
    const groupFolders = fs.readdirSync(base).filter((n) => !n.startsWith('.') && fs.statSync(path.join(base, n)).isDirectory() && isGroupFolder(path.join(base, n))).sort();
    for (const g of groupFolders) {
      (groupsByProject[project] ??= []).push(groupLabel(g));
      for (const n of fs.readdirSync(path.join(base, g))) {
        const from = path.join(base, g, n);
        if (n.startsWith('.') || !fs.statSync(from).isDirectory()) continue;
        const to = path.join(base, n);
        if (fs.existsSync(to)) {
          report.problems.push(`${client}/${project}: ${g}/${n} and ${n} both exist; left as is.`);
          continue;
        }
        moves.push({ kind: 'asset', group: groupLabel(g), from: path.relative(cdir, from), to: path.relative(cdir, to) });
      }
    }
    for (const n of fs.readdirSync(base).filter((n) => n.startsWith('_dropped-'))) {
      const to = path.join(base, '_archive', n.slice('_dropped-'.length));
      if (fs.existsSync(to)) report.problems.push(`${client}/${project}: _archive/${path.basename(to)} already exists; ${n} left as is.`);
      else moves.push({ kind: 'dropped', from: path.relative(cdir, path.join(base, n)), to: path.relative(cdir, to) });
    }
  }
  if (!moves.length && !Object.keys(groupsByProject).length) continue;

  // Paths written in text files that point into a moved folder (absolute or relative to the client).
  const swaps = moves.map((m) => [m.from.split(path.sep).join('/') + '/', m.to.split(path.sep).join('/') + '/']);
  const rewrites = [];
  const skipRecords = (f, name) => name === '_records' || name === 'node_modules';
  for (const f of walkFiles(cdir, skipRecords)) {
    if (!TEXT.test(f) || path.basename(f) === '.organised.json') continue;
    let text;
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      continue;
    }
    let next = text;
    for (const [a, b] of swaps) next = next.split(a).join(b);
    if (next !== text) rewrites.push({ file: f, text: next });
  }

  report.clients[client] = {
    assets_moved: moves.filter((m) => m.kind === 'asset').length,
    dropped_archived: moves.filter((m) => m.kind === 'dropped').map((m) => m.from),
    groups: groupsByProject,
    files_with_updated_paths: rewrites.map((r) => path.relative(cdir, r.file)),
  };
  if (!apply) continue;

  for (const m of moves) {
    const from = path.join(cdir, m.from);
    const to = path.join(cdir, m.to);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
    if (m.kind === 'asset') {
      const y = path.join(to, 'deliverable.yaml');
      const meta = readYaml(y, null);
      if (meta) writeYamlAtomic(y, { ...meta, group: m.group });
      else writeYamlAtomic(y, { code: path.basename(to).match(/^([A-Za-z0-9]+)/)?.[1] ?? path.basename(to), group: m.group, status: 'not_started' });
    }
  }
  for (const r of rewrites) {
    const file = moves.reduce((f, m) => f.split(path.join(cdir, m.from) + path.sep).join(path.join(cdir, m.to) + path.sep), r.file);
    fs.writeFileSync(file, r.text);
  }
  for (const [project, groups] of Object.entries(groupsByProject)) {
    const base = projectDir(client, project);
    const py = path.join(base, 'project.yaml');
    const meta = readYaml(py, {}) ?? {};
    writeYamlAtomic(py, { ...meta, groups: [...new Set([...(meta.groups ?? []), ...groups])] });
    // Empty group folders go; anything else left in one (loose files) is kept in _archive.
    for (const g of fs.readdirSync(base).filter((n) => isGroupFolder(path.join(base, n)) && fs.statSync(path.join(base, n)).isDirectory())) {
      const gdir = path.join(base, g);
      for (const n of fs.readdirSync(gdir)) if (n === '.DS_Store') fs.rmSync(path.join(gdir, n));
      if (!fs.readdirSync(gdir).length) fs.rmdirSync(gdir);
      else {
        const to = path.join(base, '_archive', `group-${g.replace(/\s+/g, '-').toLowerCase()}`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.renameSync(gdir, to);
        report.problems.push(`${client}/${project}: loose files in "${g}" kept in ${path.relative(cdir, to)}.`);
      }
    }
  }
  const manifestFile = path.join(cdir, '.organised.json');
  const placed = readJson(manifestFile, null);
  if (placed) {
    const next = {};
    for (const [rel, sha] of Object.entries(placed)) next[swaps.reduce((r, [a, b]) => (r.startsWith(a) ? b + r.slice(a.length) : r), rel)] = sha;
    writeJsonAtomic(manifestFile, next);
  }
  const log = path.join(cdir, '_archive', `layout-migration-${today}.json`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  writeJsonAtomic(log, { at: new Date().toISOString(), moves, files_with_updated_paths: rewrites.map((r) => path.relative(cdir, r.file)) });
}

// The image store: .cache/media → media/
const oldMedia = path.join(p.cache, 'media');
const newMedia = path.join(p.workspace, 'media');
if (fs.existsSync(oldMedia) && !fs.existsSync(newMedia)) {
  report.media = `.cache/media → media/ (${fs.readdirSync(oldMedia).length} folders)`;
  if (apply) fs.renameSync(oldMedia, newMedia);
} else if (fs.existsSync(oldMedia) && fs.existsSync(newMedia)) report.problems.push('Both .cache/media and media/ exist: merge them by hand.');

if (tidy) {
  const junk = [...walkFiles(p.clients, (f, n) => n === 'node_modules')].filter((f) => path.basename(f) === '.DS_Store' || f.endsWith('.blend1'));
  report.tidy = { files: junk.length, mb: Math.round(junk.reduce((s, f) => s + fs.statSync(f).size, 0) / 1e6) };
  if (apply) for (const f of junk) fs.rmSync(f);
}

console.log(JSON.stringify(report, null, 2));
if (!apply) console.log('\nNothing changed. Run again with --apply to make these changes.');
