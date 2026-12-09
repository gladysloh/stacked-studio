import fs from 'node:fs';
import path from 'node:path';
import { readJson, readYaml } from './fsutil.mjs';
import { listInbox } from './inbox.mjs';
import { DIRS, FILES, GROUP_FOLDER, PROJECT_RESERVED, SCRATCH, layout } from './layout.mjs';
import { desiredTree, oneHome, organiseClient } from './organise.mjs';
import { listGenerations } from './records.mjs';
import { validateMeta } from './schemas.mjs';
import { clientDir, deliverableDir, isGroupFolder, listClients, listConcepts, listDeliverables, listProjects, projectDir, sortIntoGroupFolders } from './workspace.mjs';

// The folder check (docs/architecture.md, "Validation"): reports everything out of place in a client
// folder, each with its fix. With fix, applies only the safe ones: junk files go, and organise_folders
// re-sorts asset folders and readable copies. Your own files are never moved or deleted.

const JUNK = (name) => name === '.DS_Store' || name === '__pycache__' || name.endsWith('.blend1') || name.startsWith('.probe-');
// File names the studio gives its readable copies (role-NN, deck-NN, CODE_vN_ID).
const STUDIO_NAME = /^([a-z]+-\d{2}(-\d+)?|deck-\d{2}(-\d+)?|[A-Za-z0-9]+_v\d+(_\d+)?_[A-Za-z0-9]{6})\.[a-z0-9]+$/;
const PROJECT_FILES = new Set([FILES.project, FILES.brief, FILES.sections, FILES.renumber]);

function walk(dir, visit, { skip = () => false } = {}) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (visit(p, e) === 'stop' || skip(p, e)) continue;
    if (e.isDirectory()) walk(p, visit, { skip });
  }
}

/** Checks one client folder. Returns { client, problems: [{ check, path, problem, fix, auto }], counts }. */
export function checkClient(client, { fix = false } = {}) {
  const root = clientDir(client);
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const problems = [];
  const add = (check, p, problem, fixText, auto = false) => problems.push({ check, path: p ? rel(p) : null, problem, fix: fixText, auto });

  // Junk: Blender backups, Finder and Python leftovers.
  const junk = [];
  walk(root, (p, e) => {
    if (JUNK(e.name)) {
      junk.push(p);
      return 'stop';
    }
  });
  for (const p of junk) add('junk', p, 'Leftover file', 'Safe to delete', true);

  // Metadata shapes.
  const meta = (kind, file) => {
    if (!fs.existsSync(file)) return;
    try {
      validateMeta(kind, readYaml(file, {}) ?? {}, rel(file));
    } catch (e) {
      add('schema', file, e.message, 'Fix the field it names');
    }
  };
  if (client !== SCRATCH) meta('client', layout.clientYaml(client));

  // Products: every product folder has its product.yaml.
  for (const base of [layout.products(client), layout.productGroups(client)]) {
    if (!fs.existsSync(base)) continue;
    for (const n of fs.readdirSync(base)) {
      const d = path.join(base, n);
      if (n.startsWith('.') || n.startsWith('_') || !fs.statSync(d).isDirectory()) continue;
      if (!fs.existsSync(layout.productYaml(d))) add('product', d, 'Product folder with no product.yaml: the studio can’t use it', 'product_add, or move it under the right product');
      else meta('product', layout.productYaml(d));
    }
  }

  // Inbox: files waiting to be filed.
  const waiting = listInbox(client);
  if (waiting.length) add('inbox', layout.inbox(client), `${waiting.length} file${waiting.length > 1 ? 's' : ''} waiting`, 'File them with inbox_file (organise-inbox skill)');

  // Readable copies: what the studio placed (and should place).
  const placed = readJson(layout.organised(client), {}) ?? {};
  const want = desiredTree(client);
  // The studio's own copies: placed already, or about to be.
  const placedPaths = new Set([...Object.keys(placed), ...want.keys()]);
  const missing = [...want.keys()].filter((k) => placed[k] !== want.get(k) || !fs.existsSync(path.join(root, k)));
  if (missing.length) add('readable', null, `${missing.length} readable cop${missing.length > 1 ? 'ies' : 'y'} missing or out of date`, 'organise_folders', true);
  const bySha = new Map();
  for (const [k, sha] of Object.entries(placed)) bySha.set(sha, (bySha.get(sha) ?? 0) + 1);
  const extra = [...bySha.values()].reduce((n, c) => n + Math.max(0, c - 1), 0);
  if (extra) add('duplicates', null, `${extra} extra readable cop${extra > 1 ? 'ies' : 'y'} of the same images`, oneHome(client) ? 'organise_folders' : 'One copy per image comes with the folder migration', oneHome(client));

  for (const p of listProjects(client)) {
    const pdir = projectDir(client, p.slug);
    meta('project', layout.projectYaml(client, p.slug));
    for (const c of listConcepts(client, p.slug)) meta('concept', layout.conceptYaml(c.dir));

    // Loose files at the project's top level and in group folders.
    for (const n of fs.readdirSync(pdir)) {
      const f = path.join(pdir, n);
      if (n.startsWith('.')) continue;
      const st = fs.statSync(f);
      if (st.isFile() && !PROJECT_FILES.has(n) && !JUNK(n)) add('loose', f, 'Loose file in the project folder', 'Move it into an asset (its work/ folder), a concept, or the inbox');
      if (st.isDirectory() && isGroupFolder(f) && /\s/.test(n)) add('name', f, 'Group folder name has a space', `studio migrate ${client} renames it to ${n.replace(/\s+/, '_').replace(/\s+/g, '-')}`);
      if (st.isDirectory() && isGroupFolder(f)) for (const m of fs.readdirSync(f)) if (!m.startsWith('.') && fs.statSync(path.join(f, m)).isFile()) add('loose', path.join(f, m), 'Loose file in a group folder', 'Move it into an asset’s work/ folder');
      if (st.isDirectory() && !PROJECT_RESERVED.has(n) && !n.startsWith('_') && !isGroupFolder(f) && !fs.existsSync(layout.assetYaml(f))) add('loose', f, 'Folder that is not an asset (no asset.yaml)', 'asset_new for it, or move it into an asset’s work/ folder');
    }

    // Asset folders: in the group folder their record names.
    const sorted = sortIntoGroupFolders(client, p.slug, { dryRun: true });
    for (const m of sorted.moved) add('group', path.join(pdir, m.from), `In the wrong group folder (its record says ${m.to.split('/')[0]})`, 'organise_folders', true);
    for (const m of sorted.clashes) add('group', path.join(pdir, m.from), `Can’t move to ${m.to}: a folder with that name is there`, 'Rename or merge one of them by hand');

    // Your files inside the studio's folders, and your files using the studio's names.
    const studioDirs = [path.join(pdir, DIRS.versions)];
    for (const d of listDeliverables(client, p.slug)) {
      meta('asset', layout.assetYaml(d.dir));
      studioDirs.push(layout.assetVersions(d.dir), layout.assetFinal(d.dir));
      const refs = layout.assetReferences(d.dir);
      if (fs.existsSync(refs)) for (const n of fs.readdirSync(refs)) {
        const f = path.join(refs, n);
        if (fs.statSync(f).isFile() && STUDIO_NAME.test(n) && !placedPaths.has(rel(f))) add('name', f, 'Your file uses a name the studio gives its copies', 'Rename it (e.g. what it shows)');
      }
    }
    for (const d of studioDirs) walk(d, (f, e) => {
      if (e.isFile() && !JUNK(e.name) && !placedPaths.has(rel(f))) add('studio-folder', f, 'Your file inside a folder the studio manages', 'Move it to the asset’s work/ folder');
    });

    // Images with no asset folder.
    const orphans = new Map();
    for (const g of listGenerations({ client, project: p.slug, limit: 1_000_000, includeTests: false })) {
      if (g.status !== 'done') continue;
      if (!g.deliverable) continue; // made before every image had an asset: still in History, nothing to fix
      const key = g.deliverable;
      if (g.deliverable && deliverableDir(client, p.slug, g.deliverable)) continue;
      orphans.set(key, (orphans.get(key) ?? 0) + 1);
    }
    for (const [code, n] of orphans) add('orphan', pdir, `${n} image${n > 1 ? 's' : ''} ${code === '(none)' ? 'with no asset' : `for ${code}, which has no asset folder`}`, code === '(none)' ? 'Made before every image had an asset: they stay in History and the project versions/ folder; nothing to do' : `asset_new with code ${code}`);
  }

  let fixed = null;
  if (fix) {
    for (const p of junk) fs.rmSync(p, { recursive: true, force: true });
    const r = organiseClient(client);
    fixed = { junk_removed: junk.length, placed: r.placed, removed: r.removed, regrouped: r.regrouped.length };
  }
  const counts = {};
  for (const x of problems) counts[x.check] = (counts[x.check] ?? 0) + 1;
  return { client, ok: problems.length === 0, problems, counts, ...(fixed ? { fixed } : {}) };
}

/** Checks every client (and scratch, when it has work). */
export function checkAll({ client, fix = false } = {}) {
  const slugs = client ? [client] : [...listClients().map((c) => c.slug), ...(fs.existsSync(clientDir(SCRATCH)) ? [SCRATCH] : [])];
  return slugs.map((c) => checkClient(c, { fix }));
}

/** Plain-words lines for the terminal. */
export function renderCheck(results) {
  const lines = [];
  for (const r of results) {
    if (r.ok) {
      lines.push(`✓ ${r.client}: clean`);
      continue;
    }
    lines.push(`• ${r.client}: ${r.problems.length} to look at (${Object.entries(r.counts).map(([k, n]) => `${n} ${k}`).join(', ')})`);
    for (const p of r.problems.slice(0, 40)) lines.push(`    ${p.auto ? '[fix]' : '     '} ${p.path ?? ''}${p.path ? ': ' : ''}${p.problem} → ${p.fix}`);
    if (r.problems.length > 40) lines.push(`    … and ${r.problems.length - 40} more (--json for all)`);
    if (r.fixed) lines.push(`    Fixed: ${r.fixed.junk_removed} leftover files removed, ${r.fixed.placed} copies placed, ${r.fixed.removed} removed, ${r.fixed.regrouped} assets re-sorted.`);
  }
  if (results.some((r) => r.problems.some((p) => p.auto) && !r.fixed)) lines.push('', 'Items marked [fix] are safe to fix automatically: studio check --fix');
  return lines.join('\n');
}
