import fs from 'node:fs';
import path from 'node:path';
import { StudioError } from './errors.mjs';
import { readYaml, slugify, writeFileAtomic, writeYamlAtomic } from './fsutil.mjs';
import { paths } from './paths.mjs';
import { ClientSchema, ProjectSchema, writeMeta } from './schemas.mjs';
import { CLIENT_DIRS, DIRS, FILES, GROUP_FOLDER, PROJECT_RESERVED, SCRATCH, SCRATCH_PROJECT, clientDir, codeOf, groupFolder, groupLabel, layout, projectDir, sameCode } from './layout.mjs';

// The one place that creates client, project and asset folders (docs/architecture.md). Paths come from layout.mjs.
export { CLIENT_DIRS, DIRS, FILES, PROJECT_RESERVED, SCRATCH, SCRATCH_PROJECT, clientDir, codeOf, groupLabel, layout, projectDir };

// Client and project folders: the source of truth, readable and editable by hand.
// Work without a client goes to clients/_scratch/projects/scratch/ with the same layout.

export { ClientSchema, ProjectSchema };

export function listClients() {
  const root = paths().clients;
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root)
    .filter((n) => !n.startsWith('.') && n !== SCRATCH && fs.existsSync(layout.clientYaml(n)))
    .sort()
    .map((slug) => ({ slug, ...readYaml(layout.clientYaml(slug), {}) }));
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
  const file = layout.clientYaml(slug);
  const data = readYaml(file, null);
  if (!data) throw new StudioError(`Client folder "${slug}" has no client.yaml.`);
  const parsed = ClientSchema.safeParse(data);
  if (!parsed.success) throw new StudioError(`client.yaml for "${slug}" has a problem: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return { slug, ...parsed.data };
}

export function createClient(name, fields = {}) {
  const slug = slugify(name);
  const dir = clientDir(slug);
  if (fs.existsSync(layout.clientYaml(slug))) throw new StudioError(`Client "${slug}" already exists.`);
  const data = writeMeta('client', layout.clientYaml(slug), { name, links: {}, ...fields });
  for (const d of CLIENT_DIRS) fs.mkdirSync(path.join(dir, ...d), { recursive: true });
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
    .map((slug) => ({ slug, ...readYaml(layout.projectYaml(client, slug), { name: slug }) }));
}

/** Returns the project folder slug, creating the folder when `create` is set. */
export function ensureProject(client, project, { create = true } = {}) {
  const slug = project ? slugify(project) : client === SCRATCH ? SCRATCH_PROJECT : null;
  if (!slug) throw new StudioError('Which project is this for?', `Pass a project, or see them with: studio project list ${client}`);
  const dir = projectDir(client, slug);
  if (!fs.existsSync(layout.projectYaml(client, slug))) {
    const existing = listProjects(client).find((p) => String(p.name).toLowerCase() === String(project ?? '').toLowerCase());
    if (existing) return existing.slug;
    if (!create) throw new StudioError(`There's no project "${project}" for ${client}.`);
    writeMeta('project', layout.projectYaml(client, slug), { name: project ?? slug, status: 'active', created: new Date().toISOString() });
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
    const pdir = layout.projects(c);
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


/**
 * Deliverables are sorted into numbered group folders inside the project ("01 Working", "02 Approved",
 * "03 Other"), so the deck's grouping shows in Finder. The `group` field in deliverable.yaml is the
 * record; the folder follows it (sortIntoGroupFolders, run by organise). Numbers follow project.yaml
 * `groups`. An asset with no `group` field stays where it is (its folder, if any, is its group).
 *
 * A group folder is two digits, then a space, "_" or "-", and has no deliverable.yaml itself.
 */
export const isGroupFolder = (dir) => GROUP_FOLDER.test(path.basename(dir)) && !fs.existsSync(layout.assetYaml(dir));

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
      const meta = readYaml(layout.assetYaml(d.dir), {}) ?? {};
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
  return groupFolder(n, group);
}

/** The folder for a deliverable code; with `create`, made as <CODE>-<title> in its group folder (or the project, with no group). */
export function deliverableDir(client, project, code, { title, group, create = false } = {}) {
  const hit = listDeliverables(client, project).find((d) => sameCode(d.code, code));
  if (hit) return hit.dir;
  if (!create) return null;
  const name = title ? `${code}-${deliverableSlug(title)}` : String(code);
  const parent = group ? path.join(projectDir(client, project), groupFolderName(client, project, group)) : projectDir(client, project);
  const dir = path.join(parent, name);
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(layout.assetYaml(dir))) writeMeta('asset', layout.assetYaml(dir), { code: String(code), ...(group ? { group: String(group) } : {}), status: 'not_started' });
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
    const meta = readYaml(layout.assetYaml(d.dir), {}) ?? {};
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

// ---- creating things: every tool asks here, none makes folders itself ----

/** The client's folder, made with the full starting tree when it's new. Returns the slug. */
export function ensureClient(name, fields = {}) {
  if (!name || name === SCRATCH) return SCRATCH;
  try {
    return resolveClient(name);
  } catch {
    return createClient(name, fields);
  }
}

/** An asset folder for a code: the existing one, or a new one (<CODE>-<title> in its group folder). */
export function ensureAsset(client, project, code, { title, group } = {}) {
  return deliverableDir(client, project, code, { title, group, create: true });
}

/** Makes a folder (and its parents) that `layout` named. Returns it. */
export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
