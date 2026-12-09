import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { StudioError } from './errors.mjs';
import { readYaml, slugify, writeFileAtomic, writeYamlAtomic } from './fsutil.mjs';
import { paths } from './paths.mjs';

// Client and project folders: the source of truth, readable and editable by hand.
//
// The full layout, and what each folder is for: docs/client-folders.md. Every path the code uses
// should come from `layout` below rather than a string literal.
//
// Work without a client goes to clients/_scratch/projects/scratch/ with the same layout.

export const SCRATCH = '_scratch';
export const SCRATCH_PROJECT = 'scratch';

const Link = z.union([z.string(), z.object({ title: z.string().optional(), url: z.string().optional(), drive_id: z.string().optional() }).passthrough()]);

export const ClientSchema = z
  .object({
    name: z.string().min(1),
    industry: z.string().optional(),
    description: z.string().optional(),
    links: z
      .object({
        drive_folder: Link.optional(),
        guidelines: z.array(Link).optional(),
        product_assets: z.array(Link).optional(),
        decks: z.array(Link).optional(),
        figma: z.array(Link).optional(),
        pinterest: z.array(Link).optional(),
        past_campaigns: z.array(Link).optional(),
      })
      .passthrough()
      .optional(),
    defaults: z.object({ image_model: z.string().optional(), aspect: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

export const ProjectSchema = z
  .object({
    name: z.string().min(1),
    status: z.string().optional(),
    links: z.record(z.string(), z.any()).optional(),
  })
  .passthrough();

export const clientDir = (slug) => path.join(paths().clients, slug);
export const projectDir = (client, project) => path.join(clientDir(client), 'projects', project);

/**
 * The client folder layout, in one place. Everything else asks here for paths.
 *
 *   client.yaml
 *   brand/brand.md, brand/notes/, brand/logos/, brand/assets/
 *   products/<product>/product.yaml (+ photos/, cutouts/, 3d/), products/_groups/<group>/
 *   library/references/references.yaml (+ <subject>/…), library/past-work/past-work.yaml, library/moodboards/<board>/board.yaml
 *   decks/<deck>/
 *   inbox/
 *   projects/<project>/project.yaml, brief.md, sections.yaml, references/, directions/, looks/, progress/,
 *     <CODE>-<name>/ (deliverables: deliverable.yaml, brief.md, references/, versions/, final/, 3d/, experiments/),
 *     _archive/, _records/
 */
export const layout = {
  clientYaml: (c) => path.join(clientDir(c), 'client.yaml'),
  brandDir: (c) => path.join(clientDir(c), 'brand'),
  brand: (c) => path.join(clientDir(c), 'brand', 'brand.md'),
  notes: (c) => path.join(clientDir(c), 'brand', 'notes'),
  products: (c) => path.join(clientDir(c), 'products'),
  product: (c, slug) => path.join(clientDir(c), 'products', slug),
  productGroups: (c) => path.join(clientDir(c), 'products', '_groups'),
  product3d: (c, slug) => path.join(clientDir(c), 'products', slug, '3d'),
  library: (c) => path.join(clientDir(c), 'library'),
  references: (c) => path.join(clientDir(c), 'library', 'references', 'references.yaml'),
  pastWork: (c) => path.join(clientDir(c), 'library', 'past-work', 'past-work.yaml'),
  boards: (c) => path.join(clientDir(c), 'library', 'moodboards'),
  board: (c, slug) => path.join(clientDir(c), 'library', 'moodboards', slug, 'board.yaml'),
  decks: (c) => path.join(clientDir(c), 'decks'),
  inbox: (c) => path.join(clientDir(c), 'inbox'),
  projects: (c) => path.join(clientDir(c), 'projects'),
  projectYaml: (c, p) => path.join(projectDir(c, p), 'project.yaml'),
  /** A project-level folder shared by its deliverables: references, directions, looks, progress, _archive. */
  projectSub: (c, p, name) => path.join(projectDir(c, p), name),
  /** A deliverable's 3D work: scene.json, .blend versions, renders/, textures/, hdri/, archive/. */
  deliverable3d: (deliverableDir) => path.join(deliverableDir, '3d'),
  records: (c, p) => path.join(projectDir(c, p), '_records'),
  generations: (c, p) => path.join(projectDir(c, p), '_records', 'generations'),
  review: (c, p) => path.join(projectDir(c, p), '_records', 'review.jsonl'),
};

// Folder names inside a project that are never deliverables.
export const PROJECT_RESERVED = new Set(['_records', '_archive', 'concepts', 'images', 'final', 'versions', 'references', 'looks', 'directions', 'progress', 'experiments']);
const CLIENT_DIRS = ['brand/notes', 'products', 'library/references', 'library/past-work', 'library/moodboards', 'decks', 'inbox', 'projects'];

export function listClients() {
  const root = paths().clients;
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((n) => !n.startsWith('.') && n !== SCRATCH && fs.existsSync(path.join(root, n, 'client.yaml')))
    .sort()
    .map((slug) => ({ slug, ...readYaml(path.join(root, slug, 'client.yaml'), {}) }));
}

/** Finds a client by folder name or display name (case-insensitive). */
export function resolveClient(ref) {
  if (!ref || ref === SCRATCH) return SCRATCH;
  const want = String(ref).toLowerCase();
  const hit = listClients().find((c) => c.slug === want || c.slug === slugify(ref) || String(c.name).toLowerCase() === want);
  if (!hit) throw new StudioError(`There's no client "${ref}".`, 'See clients with `studio client list`, or add one with `studio client new "<name>"`.');
  return hit.slug;
}

export function readClient(slug) {
  if (slug === SCRATCH) return { slug, name: 'No client' };
  const file = path.join(clientDir(slug), 'client.yaml');
  const data = readYaml(file, null);
  if (!data) throw new StudioError(`Client folder "${slug}" has no client.yaml.`);
  const parsed = ClientSchema.safeParse(data);
  if (!parsed.success) throw new StudioError(`client.yaml for "${slug}" has a problem: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return { slug, ...parsed.data };
}

export function createClient(name, fields = {}) {
  const slug = slugify(name);
  const dir = clientDir(slug);
  if (fs.existsSync(path.join(dir, 'client.yaml'))) throw new StudioError(`Client "${slug}" already exists.`);
  const data = ClientSchema.parse({ name, links: {}, ...fields });
  writeYamlAtomic(path.join(dir, 'client.yaml'), data);
  for (const d of CLIENT_DIRS) fs.mkdirSync(path.join(dir, d), { recursive: true });
  if (!fs.existsSync(layout.brand(slug))) {
    writeFileAtomic(
      layout.brand(slug),
      `# ${name} — brand\n\nApproved brand rules only. Drafts and unverified notes go in brand/notes/.\n\n## Palette\n\n## Typography\n\n## Tone of voice\n\n## Do\n\n## Don't\n\n## Products\n`
    );
  }
  return slug;
}

export function listProjects(client) {
  const dir = layout.projects(client);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((n) => !n.startsWith('.') && fs.statSync(path.join(dir, n)).isDirectory())
    .sort()
    .map((slug) => ({ slug, ...readYaml(path.join(dir, slug, 'project.yaml'), { name: slug }) }));
}

/** Returns the project folder slug, creating the folder when `create` is set. */
export function ensureProject(client, project, { create = true } = {}) {
  const slug = project ? slugify(project) : client === SCRATCH ? SCRATCH_PROJECT : null;
  if (!slug) throw new StudioError('Which project is this for?', `Pass a project, or see them with: studio project list ${client}`);
  const dir = projectDir(client, slug);
  if (!fs.existsSync(path.join(dir, 'project.yaml'))) {
    const existing = listProjects(client).find((p) => String(p.name).toLowerCase() === String(project ?? '').toLowerCase());
    if (existing) return existing.slug;
    if (!create) throw new StudioError(`There's no project "${project}" for ${client}.`);
    writeYamlAtomic(path.join(dir, 'project.yaml'), { name: project ?? slug, status: 'active', created: new Date().toISOString() });
  }
  fs.mkdirSync(layout.generations(client, slug), { recursive: true });
  return slug;
}

/** Every project folder in the workspace (including scratch): [{client, project, dir}]. */
export function allProjects() {
  const root = paths().clients;
  if (!fs.existsSync(root)) return [];
  const out = [];
  for (const c of fs.readdirSync(root)) {
    const pdir = path.join(root, c, 'projects');
    if (c.startsWith('.') || !fs.existsSync(pdir)) continue;
    for (const p of fs.readdirSync(pdir)) {
      const dir = path.join(pdir, p);
      if (!p.startsWith('.') && fs.statSync(dir).isDirectory()) out.push({ client: c, project: p, dir });
    }
  }
  return out;
}

// ---- deliverables: projects/<p>/<CODE>-<readable-name>/ ----
// The code (e.g. D01) is the id; the rest of the folder name is for people.

export const codeOf = (folder) => String(folder).match(/^([A-Za-z0-9]+)/)?.[1] ?? folder;

/**
 * Deliverables are sorted into numbered group folders inside the project ("01 Working", "02 Approved",
 * "03 Other"), so the deck's grouping shows in Finder. The `group` field in deliverable.yaml is the
 * record; the folder follows it (sortIntoGroupFolders, run by organise). Numbers follow project.yaml
 * `groups`. An asset with no `group` field stays where it is (its folder, if any, is its group).
 *
 * A group folder is two digits, then a space, "_" or "-", and has no deliverable.yaml itself.
 */
export const isGroupFolder = (dir) => /^\d{2}[ _-]/.test(path.basename(dir)) && !fs.existsSync(path.join(dir, 'deliverable.yaml'));
/** "01 Working" → "Working". */
export const groupLabel = (folder) => String(folder).replace(/^\d{2}[ _-]+/, '').trim() || String(folder);

/** Every deliverable folder in a project: [{ code, folder, dir, group, rel }], `rel` being its path inside the project. */
export function listDeliverables(client, project) {
  return deliverablesIn(projectDir(client, project));
}

/** The same, for a project folder given by path (apps that work on another workspace use this). */
export function deliverablesIn(base) {
  if (!fs.existsSync(base)) return [];
  const folders = (dir) => fs.readdirSync(dir).filter((n) => !n.startsWith('.') && !n.startsWith('_') && !PROJECT_RESERVED.has(n) && fs.statSync(path.join(dir, n)).isDirectory());
  const out = [];
  for (const n of folders(base)) {
    const dir = path.join(base, n);
    if (isGroupFolder(dir)) for (const m of folders(dir)) out.push({ folder: m, dir: path.join(dir, m), groupFolder: n });
    else out.push({ folder: n, dir, groupFolder: null });
  }
  return out
    .sort((a, b) => a.folder.localeCompare(b.folder))
    .map(({ groupFolder, ...d }) => {
      const meta = readYaml(path.join(d.dir, 'deliverable.yaml'), {}) ?? {};
      return { code: meta.code ?? codeOf(d.folder), ...d, group: meta.group ?? (groupFolder ? groupLabel(groupFolder) : null), rel: groupFolder ? `${groupFolder}/${d.folder}` : d.folder };
    });
}

/** Folder-name part from a title: at most 40 characters, cut at a word boundary. */
export function deliverableSlug(title) {
  const s = slugify(title);
  if (s.length <= 40) return s;
  const cut = s.slice(0, 41);
  return (cut.includes('-') ? cut.slice(0, cut.lastIndexOf('-')) : s.slice(0, 40)).replace(/-+$/, '');
}

/** The numbered folder name for a group in a project: an existing one with that label, else "NN <group>" by project.yaml `groups`. */
export function groupFolderName(client, project, group) {
  const base = projectDir(client, project);
  const existing = fs.existsSync(base) ? fs.readdirSync(base).filter((n) => isGroupFolder(path.join(base, n))) : [];
  const hit = existing.find((n) => groupLabel(n).toLowerCase() === String(group).toLowerCase());
  if (hit) return hit;
  const order = readYaml(layout.projectYaml(client, project), {})?.groups ?? [];
  const i = order.findIndex((g) => String(g).toLowerCase() === String(group).toLowerCase());
  const used = new Set(existing.map((n) => Number(n.slice(0, 2))));
  let n = i >= 0 ? i + 1 : Math.max(order.length, ...used, 0) + 1;
  while (i < 0 && used.has(n)) n++;
  return `${String(n).padStart(2, '0')} ${group}`;
}

/** The folder for a deliverable code; with `create`, made as <CODE>-<title> in its group folder (or the project, with no group). */
export function deliverableDir(client, project, code, { title, group, create = false } = {}) {
  const hit = listDeliverables(client, project).find((d) => d.code.toLowerCase() === String(code).toLowerCase());
  if (hit) return hit.dir;
  if (!create) return null;
  const name = title ? `${code}-${deliverableSlug(title)}` : String(code);
  const parent = group ? path.join(projectDir(client, project), groupFolderName(client, project, group)) : projectDir(client, project);
  const dir = path.join(parent, name);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'deliverable.yaml'))) writeYamlAtomic(path.join(dir, 'deliverable.yaml'), { code: String(code), ...(group ? { group: String(group) } : {}), status: 'not_started' });
  return dir;
}

/**
 * Moves each asset folder into the group folder its deliverable.yaml `group` names. Whole folders move,
 * so relative paths inside (Blender textures in 3d/) keep working. Never overwrites: a clash is reported.
 * Empty group folders left behind are removed.
 */
export function sortIntoGroupFolders(client, project, { dryRun = false } = {}) {
  const base = projectDir(client, project);
  const out = { moved: [], clashes: [] };
  for (const d of listDeliverables(client, project)) {
    const meta = readYaml(path.join(d.dir, 'deliverable.yaml'), {}) ?? {};
    if (!meta.group) continue; // no field: wherever the person put it is its group
    const want = path.join(groupFolderName(client, project, meta.group), d.folder);
    if (want === d.rel) continue;
    const dest = path.join(base, want);
    if (fs.existsSync(dest)) { out.clashes.push({ code: d.code, from: d.rel, to: want }); continue; }
    out.moved.push({ code: d.code, from: d.rel, to: want });
    if (dryRun) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(d.dir, dest);
  }
  if (!dryRun && fs.existsSync(base)) {
    for (const n of fs.readdirSync(base)) {
      const g = path.join(base, n);
      if (isGroupFolder(g) && fs.readdirSync(g).filter((m) => !m.startsWith('.')).length === 0) fs.rmSync(g, { recursive: true });
    }
  }
  return out;
}
