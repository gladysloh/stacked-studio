import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readJson, readYaml, sha256, slugify, writeJsonAtomic } from './fsutil.mjs';
import { EXT, mediaPath } from './media.mjs';
import { listGenerations, withReview } from './records.mjs';
import { DIRS, SCRATCH, VERSION_FOLDERS, rel as relPath } from './layout.mjs';
import { clientDir, ensureDir, layout, listDeliverables, listProjects, sortIntoGroupFolders } from './workspace.mjs';
import { listProducts } from './products.mjs';
import { readSections, sectionSlug } from './sections.mjs';

// Readable folders: every image a client uses gets a properly named copy inside the client folder,
// so people can browse, track and upload in Finder. On APFS (macOS) the copy is a clone — no extra
// disk space, and editing it never touches the stored original. The YAML files stay the record;
// this tree can be rebuilt at any time. Files a person added themselves are never touched: only
// files listed in clients/<c>/.organised.json (placed by the studio) are moved or removed.

const short = (sha) => sha.slice(0, 6);
const ext = (sha, mime) => EXT[mime] ?? path.extname(mediaPath(sha) ?? '') ?? '.png';
// A subject that slugifies to nothing kept an empty folder part ("library/references//x") in the
// manifest keys; rel.* drops empty parts, so those keys are composed as before.
const libraryKey = (folder, build, subject, name) => (subject ? build(subject, name) : [DIRS.library, folder, subject, name].join('/'));
const nice = (s, max = 48) => slugify(String(s ?? '').replace(/^slide \d+ ·\s*/i, '')).slice(0, max).replace(/-+$/, '') || 'image';

/**
 * Copy-on-write clone where the filesystem supports it, a plain copy otherwise. On macOS Node's
 * COPYFILE_FICLONE silently makes a full copy, so APFS clones go through `cp -c` instead.
 */
export function placeCopy(src, dest) {
  ensureDir(path.dirname(dest));
  if (process.platform === 'darwin' && spawnSync('/bin/cp', ['-c', src, dest]).status === 0) return;
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_FICLONE);
}

/** Every readable path the client should have: { rel: sha }. */
export function desiredTree(client, { oneHome: forceOneHome } = {}) {
  const want = new Map();
  // Every place that could show an image, with how strongly it owns it (lower wins). With one home per
  // image (client.yaml `readable: one_home`, the default for new clients; docs/architecture.md), only the
  // strongest place gets a copy and the rest point to it by sha in their yaml. Otherwise every place gets one.
  const candidates = [];
  const put = (rel, sha, mime, tier = TIER.library, asset = null) => {
    if (!sha || !mediaPath(sha)) return;
    candidates.push({ rel, sha, mime, tier, asset });
  };
  const two = (n) => String(n).padStart(2, '0');

  // Products: products/<p>/photos|cutouts/<p>-NN, groups under products/_groups/<g>/
  for (const p of listProducts(client)) {
    const counts = {};
    for (const c of p.cutouts ?? []) {
      const kind = c.kind === 'cutout' ? 'cutout' : 'photo';
      counts[kind] = (counts[kind] ?? 0) + 1;
      put(relPath.productFile(p.slug, kind, `${p.slug}-${two(counts[kind])}`, { group: Boolean(p.inGroups) }), c.sha, c.mime, TIER.product);
    }
  }

  // Logos → brand/logos; references by subject; past work by subject. Named by what they show.
  for (const it of readYaml(layout.references(client), {})?.items ?? []) {
    if (!it.sha || /^not a reference/i.test(it.take ?? '')) continue;
    const label = it.take ?? it.name ?? it.title ?? it.note;
    if (it.kind === 'logo') put(relPath.logo(`${nice(it.name ?? 'logo')}-${short(it.sha)}`), it.sha, it.mime, TIER.product);
    else if (it.kind === 'document') continue;
    else put(libraryKey(DIRS.references, relPath.reference, slugify(it.subject ?? 'unsorted'), `${nice(label)}-${short(it.sha)}`), it.sha, it.mime);
  }
  for (const it of readYaml(layout.pastWork(client), {})?.items ?? []) {
    if (it.sha) put(libraryKey(DIRS.pastWork, relPath.pastWork, slugify(it.subject ?? 'other'), `${nice(it.take ?? it.name ?? it.title)}-${short(it.sha)}`), it.sha, it.mime);
  }

  // Moodboards: library/moodboards/<board>/<title>
  const bdir = layout.boards(client);
  if (fs.existsSync(bdir)) {
    for (const b of fs.readdirSync(bdir)) {
      for (const it of readYaml(layout.board(client, b), {})?.items ?? []) if (it.sha) put(relPath.board(b, `${nice(it.title ?? it.take)}-${short(it.sha)}`), it.sha);
    }
  }

  // Projects: per deliverable — references/ (deck inspiration), versions/ (earlier rounds from the
  // deck, then everything made in the studio by status), final/ (Final). Blank deck crops are skipped.
  for (const p of listProjects(client)) {
    const deliverables = listDeliverables(client, p.slug);
    for (const d of deliverables) {
      const meta = readYaml(layout.assetYaml(d.dir), null);
      const counts = {};
      for (const f of meta?.files ?? []) {
        if (f.blank) continue;
        const role = f.role ?? 'other';
        counts[role] = (counts[role] ?? 0) + 1;
        if (role === 'visual') put(relPath.deckVisual(p.slug, d.rel, `deck-${two(counts[role])}`), f.sha, f.mime, TIER.deckVisual, d.code);
        else put(relPath.assetRef(p.slug, d.rel, `${role}-${two(counts[role])}`), f.sha, f.mime, TIER.assetRef, d.code);
      }
    }
    // Section mood/overview images, once per project: references/<section>/<role>-NN
    for (const sec of readSections(client, p.slug)) {
      const counts = {};
      for (const im of sec.images ?? []) {
        counts[im.role] = (counts[im.role] ?? 0) + 1;
        put(sec.slug ? relPath.conceptRef(p.slug, sec.slug, `${im.role}-${two(counts[im.role])}`) : relPath.sectionRef(p.slug, sectionSlug(sec.name), `${im.role}-${two(counts[im.role])}`), im.sha, im.mime, TIER.section);
      }
    }
    const folderFor = new Map(deliverables.map((d) => [d.code.toLowerCase(), d.rel]));
    for (const g of listGenerations({ client, project: p.slug, limit: 100_000 })) {
      if (g.status !== 'done' || g.is_test) continue;
      const r = withReview(g);
      const label = (g.deliverable ?? nice(g.concept ?? 'image', 24)).replace(/[^A-Za-z0-9_-]/g, '');
      const folder = g.deliverable && folderFor.get(String(g.deliverable).toLowerCase());
      r.outputs.forEach((o, i) => {
        const name = `${label}_v${g.version}${r.outputs.length > 1 ? `_${i + 1}` : ''}_${g.id.slice(-6)}`;
        // One folder per status, so a status change moves the copy: versions/generated (Needs review),
        // versions/selected, versions/refine, versions/submitted (sent, waiting for feedback), versions/rejected; Final goes to final/.
        put(relPath.version(p.slug, folder || null, o.status, name), o.sha, o.mime, TIER.version);
      });
    }
  }

  const keep = (forceOneHome ?? oneHome(client)) ? homes(candidates) : null;
  for (const c of candidates) {
    if (keep && !keep.has(c)) continue;
    let r = c.rel + ext(c.sha, c.mime);
    // Same name, different image: add a counter.
    for (let n = 2; want.has(r) && want.get(r) !== c.sha; n++) r = `${c.rel}-${n}${ext(c.sha, c.mime)}`;
    want.set(r, c.sha);
  }
  return want;
}

/** How strongly a place owns an image: products and logos, then versions, an asset's deck visual, an asset's own reference, a section's, then the library. */
const TIER = { product: 0, version: 1, deckVisual: 2, assetRef: 3, section: 4, sharedAssetRef: 5, library: 6 };

/** One home per image is on for clients made with it (client.yaml readable: one_home) and for scratch. */
export function oneHome(client) {
  if (client === SCRATCH) return true;
  return readYaml(layout.clientYaml(client), {})?.readable === 'one_home';
}

/** The candidate that is each image's home: the lowest tier; a reference used by several assets loses to a section. */
function homes(candidates) {
  const assetsBySha = new Map();
  for (const c of candidates) if (c.tier === TIER.assetRef) assetsBySha.set(c.sha, new Set([...(assetsBySha.get(c.sha) ?? []), c.asset]));
  const best = new Map();
  for (const c of candidates) {
    const tier = c.tier === TIER.assetRef && assetsBySha.get(c.sha).size > 1 ? TIER.sharedAssetRef : c.tier;
    const b = best.get(c.sha);
    if (!b || tier < b.tier) best.set(c.sha, { c, tier });
  }
  return new Set([...best.values()].map((x) => x.c));
}

/** Brings the readable tree in line with the records. Returns what changed. */
export function organiseClient(client, { dryRun = false, oneHome: forceOneHome } = {}) {
  const dir = clientDir(client);
  const manifestFile = layout.organised(client);
  const placed = readJson(manifestFile, {}) ?? {};
  // Asset folders follow their deck group first, so the readable copies land in the right place.
  const grouped = listProjects(client).map((p) => ({ project: p.slug, ...sortIntoGroupFolders(client, p.slug, { dryRun }) }));
  const want = desiredTree(client, { oneHome: forceOneHome });
  const out = { client, placed: 0, kept: 0, removed: 0, skipped_existing: [], files: want.size, regrouped: grouped.flatMap((g) => g.moved.map((m) => ({ project: g.project, ...m }))), group_clashes: grouped.flatMap((g) => g.clashes.map((m) => ({ project: g.project, ...m }))) };

  for (const [rel, sha] of want) {
    const dest = path.join(dir, rel);
    if (placed[rel] === sha && fs.existsSync(dest)) {
      out.kept++;
      continue;
    }
    if (fs.existsSync(dest) && placed[rel] !== sha) {
      // Already the right image (e.g. moved with a renamed folder): adopt it.
      if (sha256(fs.readFileSync(dest)) === sha) {
        placed[rel] = sha;
        out.kept++;
        continue;
      }
      // The studio's own earlier copy of another image (a name passed to a different image): replace it.
      if (placed[rel] && sha256(fs.readFileSync(dest)) === placed[rel]) {
        if (!dryRun) fs.rmSync(dest);
      } else {
        // Something the person put there: never overwrite it.
        out.skipped_existing.push(rel);
        continue;
      }
    }
    if (!dryRun) placeCopy(mediaPath(sha), dest);
    placed[rel] = sha;
    out.placed++;
  }
  // Files the studio placed earlier that are no longer wanted (renamed, re-grouped): remove them,
  // but only if they're still the exact file it placed.
  for (const [rel, sha] of Object.entries(placed)) {
    if (want.get(rel) === sha) continue;
    const f = path.join(dir, rel);
    if (fs.existsSync(f) && !dryRun) {
      if (sha256(fs.readFileSync(f)) === sha) {
        fs.rmSync(f);
        out.removed++;
      }
    }
    delete placed[rel];
  }
  if (!dryRun) {
    writeJsonAtomic(manifestFile, placed);
    pruneEmpty(dir);
  }
  return out;
}

// Folder names from older layouts that may still sit empty in a client folder.
const LEGACY = ['unsorted', 'images', 'approved', 'deck'];
const PRUNABLE = new RegExp(`/(${[DIRS.versions, DIRS.final, ...VERSION_FOLDERS, DIRS.references, DIRS.photos, DIRS.cutouts, DIRS.logos, ...LEGACY].join('|')})(/|$)`);

function pruneEmpty(dir) {
  for (const sub of [DIRS.products, DIRS.brand, DIRS.library, DIRS.projects]) {
    const walk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const n of fs.readdirSync(d)) {
        const f = path.join(d, n);
        if (fs.statSync(f).isDirectory()) {
          walk(f);
          if (!fs.readdirSync(f).length && PRUNABLE.test(f)) fs.rmdirSync(f);
        }
      }
    };
    walk(path.join(dir, sub));
  }
}
