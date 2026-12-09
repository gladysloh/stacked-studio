import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StudioError } from './errors.mjs';
import { hashFile, readJson, readYaml, writeJsonAtomic } from './fsutil.mjs';
import { importFile } from './media.mjs';
import { desiredTree, organiseClient } from './organise.mjs';
import { writeDeckConcepts } from './sections.mjs';
import { writeMeta } from './schemas.mjs';
import { DIRS, groupFolder, groupLabel } from './layout.mjs';
import { SCRATCH, clientDir, ensureDir, isGroupFolder, projectDir, findConcept, layout, listDeliverables, listProjects } from './workspace.mjs';

// Phase 4 of docs/architecture.md: brings a client folder made before the architecture in line with it.
// Dry run by default: it lists every change. With apply, it first makes a backup (a clone of the client
// folder in backups/), then:
//   1. path references on deck boards, rounds and review groups become image ids,
//   2. each deck section becomes a concept (source: deck), and its assets link to it,
//   3. an asset's experiments/ becomes work/,
//   4. files the person added inside studio folders (references/, versions/, final/) move to work/,
//   5. leftovers (.blend1, .DS_Store) go,
//   6. the client switches to one readable copy per image, and organise_folders rebuilds the copies.
// _records/, 3d/, products and media/ are never touched. Nothing is deleted except leftovers and
// readable copies the studio placed itself.

const SHA = /^[0-9a-f]{64}$/;
const REF_LISTS = ['concept_board', 'rounds', 'review_groups'];
const JUNK = (name) => name === '.DS_Store' || name.endsWith('.blend1');

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

/** A free name in dir for a file (name, name-2, name-3 …). */
function freeName(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  let n = 1;
  let p = path.join(dir, name);
  while (fs.existsSync(p)) p = path.join(dir, `${base}-${++n}${ext}`);
  return p;
}

function moveFile(from, to) {
  ensureDir(path.dirname(to));
  fs.renameSync(from, to);
}

/** A referenced file, or the one file of that name elsewhere in the asset folder (moved to an archive). */
function findRef(assetDir, ref) {
  const f = path.isAbsolute(ref) ? ref : path.join(assetDir, ref);
  if (fs.existsSync(f)) return f;
  const hits = walkFiles(assetDir).filter((x) => path.basename(x) === path.basename(ref));
  return hits.length === 1 ? hits[0] : null;
}

/** Lists (dry run) or applies the migration for one client. */
export function migrateClient(client, { apply = false } = {}) {
  if (client === SCRATCH) throw new StudioError('Scratch has no deck work to migrate.', 'studio check _scratch shows what to tidy there.');
  const root = clientDir(client);
  if (!fs.existsSync(layout.clientYaml(client))) throw new StudioError(`There's no client ${client}.`);
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const steps = { refs: [], concepts: [], work: [], hand_files: [], junk: [], missing_refs: [] };
  const clientMeta = readYaml(layout.clientYaml(client), {});
  const already = clientMeta.readable === 'one_home';

  let backup = null;
  if (apply) {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    backup = layout.backup(`${client}-${stamp}`);
    ensureDir(path.dirname(backup));
    // A clone on APFS: instant and takes no extra space until files change.
    const r = process.platform === 'darwin' ? spawnSync('/bin/cp', ['-cR', root, backup]) : spawnSync('cp', ['-R', root, backup]);
    if (r.status !== 0) throw new StudioError(`Couldn't back up ${client}: ${String(r.stderr || '').trim()}`, 'Nothing was changed.');
  }

  // 0. Group folders without spaces: "01 Working" → "01_Working". Whole folders move, so everything
  // inside (Blender textures in 3d/) keeps working.
  steps.group_folders = [];
  for (const p of listProjects(client)) {
    const base = projectDir(client, p.slug);
    for (const n of fs.readdirSync(base)) {
      const from = path.join(base, n);
      if (!isGroupFolder(from) || !/\s/.test(n)) continue;
      const to = path.join(base, groupFolder(Number(n.slice(0, 2)), groupLabel(n)));
      if (fs.existsSync(to)) {
        steps.group_folders.push({ from: rel(from), skipped: `${rel(to)} is already there` });
        continue;
      }
      steps.group_folders.push({ from: rel(from), to: rel(to) });
      if (apply) fs.renameSync(from, to);
    }
  }

  // What the studio placed, read after any folder rename so the paths match where the files are now
  // (the manifest keys are renamed with their group folder).
  let placed = readJson(layout.organised(client), {}) ?? {};
  const renamed = steps.group_folders.filter((g) => g.to);
  if (renamed.length) {
    const fix = (k) => { for (const g of renamed) if (k === g.from || k.startsWith(`${g.from}/`)) return g.to + k.slice(g.from.length); return k; };
    placed = Object.fromEntries(Object.entries(placed).map(([k, v]) => [fix(k), v]));
    if (apply) writeJsonAtomic(layout.organised(client), placed);
  }
  const before = desiredTree(client);

  for (const p of listProjects(client)) {
    const assets = listDeliverables(client, p.slug);
    const byCode = new Map(assets.map((d) => [d.code.toUpperCase(), d]));

    // 1. Path references → image ids.
    for (const d of assets) {
      const file = layout.assetYaml(d.dir);
      const meta = readYaml(file, null);
      if (!meta) continue;
      let changed = false;
      for (const list of REF_LISTS) {
        for (const entry of meta[list] ?? []) {
          if (!Array.isArray(entry?.refs)) continue;
          entry.refs = entry.refs.map((r) => {
            if (SHA.test(String(r))) return r;
            const f = findRef(d.dir, r);
            if (!f) {
              steps.missing_refs.push({ asset: d.code, ref: r });
              return r;
            }
            const sha = apply ? importFile(f).sha : hashFile(f);
            steps.refs.push({ asset: d.code, list, from: r, to: sha.slice(0, 12) });
            changed = true;
            return sha;
          });
        }
      }
      // A round that starts from a deck image names it by path: the deck reads an image id there too.
      for (const r of meta.rounds ?? []) {
        if (!r?.previous || SHA.test(String(r.previous)) || !/[./]/.test(String(r.previous))) continue;
        const f = path.join(d.dir, String(r.previous));
        if (!fs.existsSync(f)) continue;
        const sha = apply ? importFile(f).sha : hashFile(f);
        steps.refs.push({ asset: d.code, list: 'rounds.previous', from: r.previous, to: sha.slice(0, 12) });
        r.previous = sha;
        changed = true;
      }
      // A file's prompt_file points into experiments/, which becomes work/.
      for (const x of meta.files ?? []) {
        const pf = String(x.prompt_file ?? '');
        if (!pf.startsWith(`${DIRS.experiments}/`)) continue;
        x.prompt_file = `${DIRS.work}/${pf.slice(DIRS.experiments.length + 1)}`;
        steps.refs.push({ asset: d.code, list: 'files.prompt_file', from: pf, to: x.prompt_file });
        changed = true;
      }
      if (changed && apply) writeMeta('asset', file, meta);
    }

    // 2. Deck sections (sections.yaml) → concepts, and each asset's concept link.
    // The deck can repeat a section (two overview slides with the same assets): one concept, named by the first.
    if (fs.existsSync(layout.sections(client, p.slug))) {
      const merged = new Map();
      for (const sec of readYaml(layout.sections(client, p.slug), {})?.sections ?? []) {
        const key = [...new Set((sec.codes ?? []).map((c) => String(c).toUpperCase()))].sort().join(',') || sec.name;
        const m = merged.get(key);
        if (m) {
          m.images = [...(m.images ?? []), ...(sec.images ?? [])];
          m.also = [...(m.also ?? []), sec.name];
        } else merged.set(key, { ...sec, images: [...(sec.images ?? [])] });
      }
      const sections = [...merged.values()].map((sec) => ({ ...sec, all: (sec.codes ?? []).map((c) => String(c).toUpperCase()), codes: (sec.codes ?? []).map((c) => String(c).toUpperCase()).filter((c) => byCode.has(c)), images: [...new Map(sec.images.filter((im) => im.sha).map((im) => [`${im.sha}|${im.role}`, im])).values()] }));
      for (const sec of sections) {
        const { all } = sec;
        steps.concepts.push({ project: p.slug, concept: sec.name, ...(sec.also ? { merged: sec.also } : {}), assets: sec.codes.length, refs: sec.images.length, ...(all.length > sec.codes.length ? { no_folder: all.filter((c) => !byCode.has(c)) } : {}), ...(findConcept(client, p.slug, sec.name) ? { exists: true } : {}) });
      }
      if (apply) writeDeckConcepts(client, p.slug, sections.map(({ all, also, ...sec }) => sec), []);
    }

    for (const d of assets) {
      // 3. experiments/ → work/.
      const exp = layout.assetExperiments(d.dir);
      if (fs.existsSync(exp)) {
        const files = walkFiles(exp).filter((f) => !JUNK(path.basename(f)));
        steps.work.push({ asset: d.code, from: rel(exp), to: rel(layout.assetWork(d.dir)), files: files.length });
        if (apply) {
          if (!fs.existsSync(layout.assetWork(d.dir))) fs.renameSync(exp, layout.assetWork(d.dir));
          else {
            for (const f of walkFiles(exp)) moveFile(f, freeName(path.dirname(layout.assetWork(d.dir, path.relative(exp, f))), path.basename(f)));
            fs.rmSync(exp, { recursive: true, force: true });
          }
        }
      }

      // 4. The person's own files inside studio folders → work/<folder>/.
      for (const [dir, sub] of [[layout.assetReferences(d.dir), 'references'], [layout.assetVersions(d.dir), 'versions'], [layout.assetFinal(d.dir), 'final']]) {
        for (const f of walkFiles(dir)) {
          const r = rel(f);
          if (JUNK(path.basename(f))) continue;
          const sha = hashFile(f);
          if (placed[r] === sha || before.get(r) === sha) continue; // the studio's own copy
          const want = path.join(layout.assetWork(d.dir, sub), path.relative(dir, f));
          const to = freeName(path.dirname(want), path.basename(want)); // the name it really gets
          steps.hand_files.push({ asset: d.code, from: r, to: rel(to) });
          if (apply) moveFile(f, to);
        }
      }
    }
  }

  // 5a. Product groups → sets: products/_groups/<g>/ → products/<g>/ with kind: set. The whole folder moves,
  // so a set's 3d/ keeps working. A name that's already a product stays where it is.
  steps.sets = [];
  const groupsDir = layout.productGroups(client);
  if (fs.existsSync(groupsDir)) {
    for (const g of fs.readdirSync(groupsDir)) {
      const from = path.join(groupsDir, g);
      if (g.startsWith('.') || !fs.statSync(from).isDirectory()) continue;
      const to = layout.product(client, g);
      if (fs.existsSync(to)) {
        steps.sets.push({ set: g, skipped: 'a product with this name exists' });
        continue;
      }
      steps.sets.push({ set: g, from: rel(from), to: rel(to) });
      if (!apply) continue;
      fs.renameSync(from, to);
      const y = layout.productYaml(to);
      if (fs.existsSync(y)) writeMeta('product', y, { ...readYaml(y, {}), kind: 'set' });
    }
    if (apply && !fs.readdirSync(groupsDir).some((n) => !n.startsWith('.'))) fs.rmSync(groupsDir, { recursive: true, force: true });
  }

  // 5. Leftovers.
  for (const f of walkFiles(root)) {
    if (!JUNK(path.basename(f)) || rel(f).split('/').includes(DIRS.threeD)) continue; // 3d/ is the person's (Blender may be open)
    steps.junk.push(rel(f));
    if (apply) fs.rmSync(f, { force: true });
  }

  // 6. One readable copy per image.
  const copiesBefore = before.size;
  let organised;
  if (apply) {
    if (!already) writeMeta('client', layout.clientYaml(client), { ...readYaml(layout.clientYaml(client), {}), readable: 'one_home' });
    organised = organiseClient(client);
  } else organised = organiseClient(client, { dryRun: true, oneHome: true });
  const copiesAfter = organised.files;

  const out = {
    client,
    applied: apply,
    ...(backup ? { backup: path.relative(path.dirname(path.dirname(backup)), backup) } : {}),
    summary: {
      group_folders_renamed: steps.group_folders.filter((x) => !x.skipped).length,
      refs_to_ids: steps.refs.length,
      concepts: steps.concepts.length,
      experiments_to_work: steps.work.length,
      product_groups_to_sets: steps.sets.filter((x) => !x.skipped).length,
      hand_files_to_work: steps.hand_files.length,
      leftovers_removed: steps.junk.length,
      readable_copies: { before: copiesBefore, after: copiesAfter },
      copies_placed: organised.placed,
      copies_removed: organised.removed,
      kept_because_your_file_is_there: organised.skipped_existing.length,
    },
    steps,
    left_alone: { records: '_records/ untouched', '3d': 'asset and product 3d/ untouched', sections: 'sections.yaml kept: the deck still reads it', products: 'products untouched (product groups move to products/ as sets)' },
  };
  if (apply) writeJsonAtomic(path.join(backup, 'migration-report.json'), out);
  return out;
}

/** Plain-words report for the terminal. */
export function renderMigration(r) {
  const s = r.summary;
  const lines = [
    `${r.applied ? 'Migrated' : 'Dry run (nothing changed)'}: ${r.client}${r.backup ? ` · backup in ${r.backup}` : ''}`,
    `  Group folders renamed without spaces (01 Working → 01_Working): ${s.group_folders_renamed}`,
    `  Record pointers updated (deck board refs → image ids, prompt files → work/): ${s.refs_to_ids}`,
    `  Deck sections that become concepts: ${s.concepts} (${r.steps.concepts.map((c) => `${c.concept} · ${c.assets} assets${c.merged ? ` (+ ${c.merged.join(', ')})` : ''}`).join('; ')})`,
    `  experiments/ folders renamed to work/: ${s.experiments_to_work}`,
    `  Product groups moved to products/ as sets: ${s.product_groups_to_sets}${r.steps.sets.some((x) => x.skipped) ? ` (kept: ${r.steps.sets.filter((x) => x.skipped).map((x) => x.set).join(', ')})` : ''}`,
    `  Your files moved out of studio folders into work/: ${s.hand_files_to_work}`,
    `  Leftover files removed: ${s.leftovers_removed}`,
    `  Readable copies: ${s.readable_copies.before} → ${s.readable_copies.after}${r.applied ? ` (${s.copies_removed} removed, ${s.copies_placed} placed)` : ''}`,
  ];
  if (s.kept_because_your_file_is_there) lines.push(`  Copies not placed because a file of yours is in the way: ${s.kept_because_your_file_is_there}`);
  if (r.steps.missing_refs.length) lines.push(`  References that point at a missing file (left as they are): ${r.steps.missing_refs.map((m) => `${m.asset} ${m.ref}`).join(', ')}`);
  for (const h of r.steps.hand_files) lines.push(`    ${h.from} → ${h.to}`);
  for (const w of r.steps.work) lines.push(`    ${w.from} → ${w.to} (${w.files} files)`);
  return lines.join('\n');
}
