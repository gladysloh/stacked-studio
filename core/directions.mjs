import fs from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import { author } from './config.mjs';
import { StudioError } from './errors.mjs';
import { readJsonl, readYaml, slugify } from './fsutil.mjs';
import { readSections } from './sections.mjs';
import { deliverableDir, layout, listDeliverables, projectDir } from './workspace.mjs';

// Creative direction per asset, for deck work where the idea is already decided.
//
//   <CODE>-<name>/direction.yaml               one per asset: concept, references, visual direction,
//                                               locked / required / open, specs, feedback, status
//   projects/<p>/directions/<group>.yaml       one per group (a deck section): shared palette, light,
//                                               mood, materials, recurring elements
//
// An asset inherits the group's visual direction and overrides single keys. The concept follows the
// deck: describe what its reference images show and keep the group's colours; nothing invented.
// Statuses: draft → in_review → approved. Any change after approval puts it back to in_review.
// Edits keep the rest of the file (comments, order) as it is.

export const DIRECTION_KEYS = ['palette', 'lighting', 'composition', 'camera', 'materials', 'mood', 'styling', 'environment'];
const ASSET_FIELDS = ['group', 'concept', 'references', 'direction', 'products', 'locked', 'required', 'open', 'deliverable', 'feedback'];
const GROUP_FIELDS = ['name', 'codes', 'summary', 'direction', 'recurring', 'consistency', 'look', 'references'];
const STATUSES = ['draft', 'in_review', 'approved'];

const today = () => new Date().toISOString();

function assetFile(client, project, code) {
  const dir = deliverableDir(client, project, code);
  if (!dir) throw new StudioError(`There's no deliverable ${code} in ${project}.`);
  return path.join(dir, 'direction.yaml');
}

const groupsDir = (client, project) => path.join(projectDir(client, project), 'directions');
const groupFile = (client, project, group) => path.join(groupsDir(client, project), `${slugify(group)}.yaml`);

function load(file) {
  return fs.existsSync(file) ? YAML.parseDocument(fs.readFileSync(file, 'utf8')) : new YAML.Document({});
}

function deliverableMeta(client, project, code) {
  const dir = deliverableDir(client, project, code);
  return dir ? readYaml(path.join(dir, 'deliverable.yaml'), {}) ?? {} : {};
}

/** The group an asset belongs to: its direction's `group`, else its deck section. */
export function groupOf(client, project, code) {
  const own = readYaml(assetFile(client, project, code), null);
  if (own?.group) return own.group;
  const meta = deliverableMeta(client, project, code);
  if (meta.section) return meta.section;
  return readSections(client, project).find((s) => (s.codes ?? []).some((c) => c.toLowerCase() === String(code).toLowerCase()))?.name ?? null;
}

export function readDirection(client, project, code) {
  const file = assetFile(client, project, code);
  return fs.existsSync(file) ? readYaml(file, {}) : null;
}

export function readGroupDirection(client, project, group) {
  if (!group) return null;
  const file = groupFile(client, project, group);
  return fs.existsSync(file) ? readYaml(file, {}) : null;
}

export function listGroupDirections(client, project) {
  const dir = groupsDir(client, project);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => ({ file: f, ...readYaml(path.join(dir, f), {}) }));
}

/**
 * The direction to work from: the group's visual direction with the asset's overrides on top.
 * `direction` maps each key to { value, from: 'group' | 'asset' }.
 */
export function effectiveDirection(client, project, code) {
  const own = readDirection(client, project, code) ?? {};
  const groupName = own.group ?? groupOf(client, project, code);
  const group = readGroupDirection(client, project, groupName) ?? {};
  const direction = {};
  for (const k of new Set([...Object.keys(group.direction ?? {}), ...Object.keys(own.direction ?? {})])) {
    const mine = own.direction?.[k];
    if (mine != null && mine !== '' && !(Array.isArray(mine) && !mine.length)) direction[k] = { value: mine, from: 'asset' };
    else if (group.direction?.[k] != null) direction[k] = { value: group.direction[k], from: 'group' };
  }
  return {
    code: own.code ?? code,
    status: own.status ?? null,
    rev: own.rev ?? 0,
    group: groupName ? { name: groupName, status: group.status ?? null, rev: group.rev ?? 0, summary: group.summary ?? null, recurring: group.recurring ?? [], consistency: group.consistency ?? [], look: group.look ?? null } : null,
    concept: own.concept ?? null,
    references: own.references ?? [],
    direction,
    products: own.products ?? [],
    locked: own.locked ?? [],
    required: own.required ?? [],
    open: own.open ?? [],
    deliverable: own.deliverable ?? {},
    feedback: own.feedback ?? [],
    history: own.history ?? [],
    exists: Boolean(own.code),
  };
}

function applyPatch(doc, patch, fields, { by, note, mergeDirection = true }) {
  const changed = [];
  for (const k of fields) {
    if (!(k in patch)) continue;
    let v = patch[k];
    if (k === 'direction' && mergeDirection && v && typeof v === 'object') {
      // Per key: a value sets it, null / "" removes it (the asset then inherits the group's).
      const cur = doc.get('direction')?.toJSON?.() ?? {};
      for (const [dk, dv] of Object.entries(v)) {
        if (dv == null || dv === '') delete cur[dk];
        else cur[dk] = dv;
      }
      v = cur;
    }
    const before = JSON.stringify(doc.get(k)?.toJSON?.() ?? doc.get(k) ?? null);
    if (before === JSON.stringify(v ?? null)) continue;
    if (v == null) doc.delete(k);
    else doc.set(k, v);
    changed.push(k);
  }
  if (!changed.length) return changed;
  const edited = new Set(doc.get('edited')?.toJSON?.() ?? []);
  if (by !== 'seed') changed.forEach((k) => edited.add(k));
  if (edited.size) doc.set('edited', [...edited]);
  doc.set('rev', Number(doc.get('rev') ?? 0) + 1);
  const status = doc.get('status');
  if (!status) doc.set('status', 'draft');
  else if (status === 'approved' && by !== 'seed') doc.set('status', 'in_review');
  doc.set('updated', today());
  const history = doc.get('history')?.toJSON?.() ?? [];
  history.push({ at: today(), by: by === 'seed' ? 'deck import' : by || author(), change: note || `Changed ${changed.join(', ')}` });
  doc.set('history', history.slice(-30));
  return changed;
}

/** Changes an asset's direction. patch: any of concept, references, direction, products, locked, required, open, deliverable, feedback, group. */
export function saveDirection(client, project, code, patch = {}, { by, note } = {}) {
  const file = assetFile(client, project, code);
  const doc = load(file);
  if (!doc.get('code')) doc.set('code', deliverableMeta(client, project, code).code ?? code);
  if (patch.group === undefined && !doc.get('group')) {
    const g = groupOf(client, project, code);
    if (g) patch = { ...patch, group: g };
  }
  const changed = applyPatch(doc, patch, ASSET_FIELDS, { by, note });
  if (changed.length) fs.writeFileSync(file, String(doc));
  return { changed, direction: effectiveDirection(client, project, code) };
}

/** Changes a group's shared direction. patch: any of codes, summary, direction, recurring, consistency, look, references. */
export function saveGroupDirection(client, project, group, patch = {}, { by, note } = {}) {
  if (!group) throw new StudioError('Name the group (the deck section, e.g. "GOLD SERIES").');
  const file = groupFile(client, project, group);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const doc = load(file);
  if (!doc.get('name')) doc.set('name', group);
  if (!doc.get('codes') && !patch.codes) {
    const codes = readSections(client, project).find((s) => s.name === group)?.codes ?? [];
    if (codes.length) patch = { ...patch, codes };
  }
  const changed = applyPatch(doc, patch, GROUP_FIELDS, { by, note });
  if (changed.length) fs.writeFileSync(file, String(doc));
  return { changed, group: readGroupDirection(client, project, group) };
}

/** status: approved (default), in_review or draft, for an asset (code) or a group. */
export function setDirectionStatus(client, project, { code, group, status = 'approved', by } = {}) {
  if (!STATUSES.includes(status)) throw new StudioError(`Unknown status "${status}". Use ${STATUSES.join(', ')}.`);
  const file = code ? assetFile(client, project, code) : groupFile(client, project, group);
  if (!fs.existsSync(file)) throw new StudioError(`There's no direction for ${code ?? group} yet.`, 'Seed or write it first.');
  const doc = load(file);
  doc.set('status', status);
  if (status === 'approved') {
    doc.set('approved_by', by || author());
    doc.set('approved_at', today());
    doc.set('approved_rev', Number(doc.get('rev') ?? 0));
  }
  const history = doc.get('history')?.toJSON?.() ?? [];
  history.push({ at: today(), by: by || author(), change: status === 'approved' ? 'Approved' : `Status → ${status}` });
  doc.set('history', history.slice(-30));
  fs.writeFileSync(file, String(doc));
  return code ? effectiveDirection(client, project, code) : readGroupDirection(client, project, group);
}

// ---- first draft from the deck ----

function briefSections(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  let cur = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^## (.+)/);
    if (m) cur = m[1].trim().toLowerCase();
    else if (cur && line.trim()) out[cur] = out[cur] ? `${out[cur]}\n${line.trim()}` : line.trim();
  }
  return out;
}

function deckComments(client, project, code) {
  const proj = readYaml(path.join(projectDir(client, project), 'project.yaml'), {}) ?? {};
  if (!proj.deck) return [];
  return readJsonl(path.join(layout.decks(client), proj.deck, 'comments.jsonl')).filter((c) => String(c.asset_code ?? '').toLowerCase() === String(code).toLowerCase());
}

const REF_ROLES = new Set(['visual', 'lighting', 'reference', 'layout-guide', 'mood', 'overview']);

/**
 * A first draft from what the deck import already filed (no model call): the deck's creative idea and
 * description as the concept, its images as references, its palette and lighting, and the comments
 * and change notes as feedback. Fields a person already edited are left alone.
 */
export function seedDirection(client, project, code) {
  const dir = deliverableDir(client, project, code);
  if (!dir) throw new StudioError(`There's no deliverable ${code} in ${project}.`);
  const meta = readYaml(path.join(dir, 'deliverable.yaml'), {}) ?? {};
  const brief = briefSections(path.join(dir, 'brief.md'));
  const own = readDirection(client, project, code) ?? {};
  const edited = new Set(own.edited ?? []);
  const slide = (meta.slides ?? []).at(-1) ?? {};

  const patch = {};
  const concept = [slide.creative_idea ?? brief['creative idea'], slide.description ?? brief.description].filter(Boolean).join('\n\n');
  if (concept) patch.concept = concept;

  // Keep notes already written for a reference; add new deck images.
  const known = new Map((own.references ?? []).map((r) => [r.sha, r]));
  const refs = [];
  for (const f of meta.files ?? []) {
    if (!f.sha || f.blank || !REF_ROLES.has(f.role)) continue;
    if (refs.some((r) => r.sha === f.sha)) continue;
    refs.push(known.get(f.sha) ?? { sha: f.sha, slide: f.slide ?? null, role: f.role, describes: null, follow: [], ignore: [] });
  }
  for (const r of own.references ?? []) if (!refs.some((x) => x.sha === r.sha)) refs.push(r);
  if (refs.length) patch.references = refs;

  const d = {};
  if (slide.palette?.length || brief['colour palette']) d.palette = slide.palette?.length ? slide.palette : brief['colour palette'];
  if (slide.lighting || brief.lighting) d.lighting = slide.lighting ?? brief.lighting;
  if (Object.keys(d).length) patch.direction = d;

  const fb = new Map((own.feedback ?? []).map((x) => [`${x.source}:${x.id}`, x]));
  for (const c of deckComments(client, project, code)) {
    const key = `comment:${c.id}`;
    const text = [c.body, ...(c.replies ?? []).filter((r) => r.body?.trim()).map((r) => `↳ ${r.author ? `${r.author}: ` : ''}${r.body}`)].join('\n');
    fb.set(key, { ...(fb.get(key) ?? { folded: false }), source: 'comment', id: c.id, author: c.author ?? null, slide: c.slide ?? null, text, resolved: Boolean(c.resolved) });
  }
  (meta.review_notes ?? []).forEach((n, i) => {
    const key = `review_note:${i}`;
    fb.set(key, { ...(fb.get(key) ?? { folded: false }), source: 'review_note', id: i, author: n.from ?? null, text: n.change, resolved: Boolean(n.done) });
  });
  if (fb.size) patch.feedback = [...fb.values()];

  const spec = {};
  if (meta.aspect) spec.aspect = meta.aspect;
  if (meta.size) spec.size = meta.size;
  if (meta.usage ?? brief.usage) spec.usage = meta.usage ?? brief.usage;
  if (Object.keys(spec).length) patch.deliverable = spec;

  for (const k of Object.keys(patch)) if (edited.has(k)) delete patch[k];
  // Seeding never overwrites a group direction or an override the person set.
  if (patch.direction && own.direction) patch.direction = Object.fromEntries(Object.entries(patch.direction).filter(([k]) => own.direction[k] == null));
  return saveDirection(client, project, code, patch, { by: 'seed', note: own.code ? 'Re-read from the deck' : 'First draft from the deck' });
}

/** Seeds every deliverable in a project (or the listed codes). */
export function seedProject(client, project, codes = null) {
  const want = codes?.map((c) => c.toLowerCase());
  const out = [];
  for (const d of listDeliverables(client, project)) {
    if (want && !want.includes(d.code.toLowerCase())) continue;
    const r = seedDirection(client, project, d.code);
    out.push({ code: d.code, changed: r.changed, status: r.direction.status });
  }
  return out;
}

// ---- for prompts and the deck ----

const asText = (v) => (Array.isArray(v) ? v.join(', ') : String(v));

/** The direction as plain text for writing a prompt (what to follow, what's locked, what's open). */
export function directionPromptContext(client, project, code) {
  const e = effectiveDirection(client, project, code);
  if (!e.exists) return null;
  const lines = [`# ${e.code} direction (${e.status ?? 'draft'}, rev ${e.rev}${e.group ? `; group ${e.group.name}` : ''})`];
  if (e.concept) lines.push('', 'Concept:', e.concept.trim());
  if (Object.keys(e.direction).length) {
    lines.push('', 'Visual direction:');
    for (const k of DIRECTION_KEYS.filter((k) => e.direction[k]).concat(Object.keys(e.direction).filter((k) => !DIRECTION_KEYS.includes(k)))) lines.push(`- ${k}: ${asText(e.direction[k].value)}${e.direction[k].from === 'group' ? ' (group)' : ''}`);
  }
  if (e.group?.recurring?.length) lines.push('', `Recurring in the group: ${e.group.recurring.join('; ')}`);
  if (e.group?.consistency?.length) lines.push(`Keep consistent across the group: ${e.group.consistency.join('; ')}`);
  if (e.references.length) {
    lines.push('', 'References (describe in words, never pass as inputs):');
    for (const r of e.references) lines.push(`- ${r.role ?? 'reference'}${r.slide ? ` (slide ${r.slide})` : ''}: ${r.describes ?? 'not described yet'}${r.follow?.length ? ` | follow: ${r.follow.join(', ')}` : ''}${r.ignore?.length ? ` | ignore: ${r.ignore.join(', ')}` : ''}`);
  }
  if (e.products.length) lines.push('', `Products (use their locked descriptions): ${e.products.join(', ')}`);
  if (e.locked.length) lines.push('', 'Locked (keep exactly):', ...e.locked.map((x) => `- ${x}`));
  if (e.required.length) lines.push('', 'Required:', ...e.required.map((x) => `- ${x}`));
  if (e.open.length) lines.push('', 'Open to interpretation:', ...e.open.map((x) => `- ${x}`));
  if (Object.keys(e.deliverable).length) lines.push('', `Deliverable: ${Object.entries(e.deliverable).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const open = e.feedback.filter((f) => !f.folded && !f.resolved);
  if (open.length) lines.push('', 'Feedback not folded in yet:', ...open.map((f) => `- ${f.author ? `${f.author}: ` : ''}${String(f.text).replace(/\s+/g, ' ')}`));
  return lines.join('\n');
}

/** Every group and asset in a project with its direction status. */
export function directionOverview(client, project) {
  const groups = new Map();
  for (const g of listGroupDirections(client, project)) groups.set(g.name, { name: g.name, status: g.status ?? 'draft', rev: g.rev ?? 0, assets: [] });
  for (const d of listDeliverables(client, project)) {
    const own = readYaml(path.join(d.dir, 'direction.yaml'), null);
    const g = own?.group ?? groupOf(client, project, d.code) ?? '(no group)';
    if (!groups.has(g)) groups.set(g, { name: g, status: null, rev: 0, assets: [] });
    groups.get(g).assets.push({ code: d.code, status: own?.status ?? null, rev: own?.rev ?? 0, references: own?.references?.length ?? 0, concept: Boolean(own?.concept) });
  }
  return [...groups.values()];
}
