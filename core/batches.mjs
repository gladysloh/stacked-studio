import fs from 'node:fs';
import path from 'node:path';
import { author, settings } from './config.mjs';
import { StudioError } from './errors.mjs';
import { readYaml, writeYamlAtomic } from './fsutil.mjs';
import { newId } from './ids.mjs';
import { mediaPath } from './media.mjs';
import { pickProvider } from './providers/index.mjs';
import { findGeneration } from './records.mjs';
import { checkBudget } from './spend.mjs';
import { ensureProject, layout, requireAsset, resolveClient } from './workspace.mjs';

// Batches: several deliverables made in one go. A batch is a file (projects/<p>/_records/batches/<id>.yaml)
// holding one item per image request: the deliverable code, the feedback it answers, its prompt (and the
// prompt it replaced), inputs and how many variations. The person approves the whole list once; then
// every item runs in parallel through makeImage, each with its own request_id so a rerun never pays twice.

export const BATCH_STATUSES = ['draft', 'approved', 'running', 'done', 'partial'];
const ITEM_FIELDS = ['code', 'key', 'feedback', 'based_on', 'edit_of', 'edit_output', 'prompt_before', 'prompt', 'instruction', 'what_changed', 'inputs', 'n', 'aspect', 'allow_text', 'context_used'];

const dir = (client, project) => layout.batches(client, project);
const file = (client, project, id) => layout.batch(client, project, id);

function where(client, project) {
  const c = resolveClient(client);
  return { client: c, project: ensureProject(c, project, { create: false }) };
}

export function readBatch(client, project, id) {
  const w = where(client, project);
  const b = readYaml(file(w.client, w.project, id));
  if (!b) throw new StudioError(`There's no batch ${id} in ${w.client}/${w.project}.`, 'See them with batch_get without an id.');
  return b;
}

export function listBatches(client, project) {
  const w = where(client, project);
  const d = dir(w.client, w.project);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .reverse()
    .map((f) => readYaml(path.join(d, f)))
    .filter(Boolean)
    .map((b) => ({ id: b.id, title: b.title ?? null, status: b.status, created: b.created, items: b.items.length, images: images(b.items), done: b.items.filter((i) => i.status === 'done').length }));
}

const images = (items) => items.reduce((s, i) => s + (i.n ?? 1), 0);

function cleanItem(raw, prev = {}) {
  const item = { ...prev };
  for (const k of ITEM_FIELDS) if (raw[k] !== undefined) item[k] = raw[k];
  item.code = String(item.code ?? '').trim().toUpperCase();
  if (!item.code) throw new StudioError('Every batch item needs a deliverable code.');
  item.key = String(item.key ?? item.code);
  if (!item.prompt?.trim()) throw new StudioError(`Item ${item.key} needs a prompt.`);
  item.n = item.n ?? 1;
  if (!Number.isInteger(item.n) || item.n < 1 || item.n > 4) throw new StudioError(`Item ${item.key}: n must be 1 to 4.`);
  item.inputs = item.inputs ?? [];
  // A changed prompt or inputs means the item has to run again.
  const changed = ['prompt', 'inputs', 'n', 'aspect', 'allow_text', 'edit_of', 'edit_output'].some((k) => raw[k] !== undefined && JSON.stringify(raw[k]) !== JSON.stringify(prev[k]));
  if (!prev.status || changed) {
    item.status = 'pending';
    delete item.generation;
    delete item.error;
    delete item.cost_usd;
  }
  return item;
}

/** Price of the pending items with the batch's provider/model/size (0 when no provider is usable yet). */
export function estimateBatch(b, { pendingOnly = true } = {}) {
  const s = settings();
  let provider;
  try {
    ({ provider } = pickProvider('image', b.provider));
  } catch {
    return null;
  }
  const model = b.model || s.image_model || provider.DEFAULT_MODEL;
  const resolved = provider.MODELS?.[model] ? model : provider.DEFAULT_MODEL;
  const size = b.size || s.size;
  const n = images(b.items.filter((i) => !pendingOnly || i.status !== 'done'));
  return { provider: provider.id, model: resolved, size, images: n, cost_usd: Math.round(provider.estimate({ model: resolved, size, n }) * 1000) / 1000 };
}

/**
 * Creates or updates a batch. Items are matched by key (default: the code), so sending one item changes
 * only that one. Any change to an approved batch puts it back to draft unless approve is set in the same call.
 */
export function saveBatch({ client, project, id, title, items = [], remove = [], provider, model, size, approve = false }) {
  const w = where(client, project);
  const now = new Date().toISOString();
  let b;
  if (id) {
    b = readBatch(w.client, w.project, id);
    if (b.status === 'running') throw new StudioError(`Batch ${id} is running; wait for it to finish.`);
  } else {
    if (!items.length) throw new StudioError('A new batch needs at least one item.');
    b = { id: newId('b'), title: title ?? null, status: 'draft', client: w.client, project: w.project, author: author(), created: now, provider: null, model: null, size: null, items: [] };
  }
  const before = JSON.stringify(b.items) + b.provider + b.model + b.size;
  if (title !== undefined) b.title = title;
  if (provider !== undefined) b.provider = provider;
  if (model !== undefined) b.model = model;
  if (size !== undefined) b.size = size;
  const drop = new Set(remove.map(String));
  b.items = b.items.filter((i) => !drop.has(i.key) && !drop.has(i.code));
  for (const raw of items) {
    const key = String(raw.key ?? raw.code ?? '').trim() || String(raw.code ?? '');
    const idx = b.items.findIndex((i) => i.key === key || (raw.key === undefined && i.key === String(raw.code ?? '').toUpperCase()));
    if (idx >= 0) b.items[idx] = cleanItem(raw, b.items[idx]);
    else b.items.push(cleanItem(raw));
  }
  // Every item is for an asset that exists: a batch never makes loose images (docs/architecture.md).
  for (const i of b.items) requireAsset(w.client, w.project, i.code);
  const keys = b.items.map((i) => i.key);
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) throw new StudioError(`Two items share the key ${dup}.`, 'Give one of them its own key, e.g. ABC005-b.');
  const edited = before !== JSON.stringify(b.items) + b.provider + b.model + b.size;
  if (approve) {
    b.status = 'approved';
    b.approved = now;
  } else if (edited && b.status !== 'draft') {
    b.status = 'draft';
    delete b.approved;
  }
  b.updated = now;
  writeYamlAtomic(file(w.client, w.project, b.id), b);
  return { ...b, estimate: estimateBatch(b) };
}

/** Runs `fn` over `list` with at most `limit` at a time; never rejects. */
async function pool(list, limit, fn) {
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      await fn(list[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
}

/**
 * Runs an approved batch: every item not done yet, `concurrency` at a time. One failure doesn't stop the
 * rest. Then refreshes the client's local folders right away and starts the Drive upload and deck redraw
 * in the background (sync: false skips that).
 */
export async function runBatch({ client, project, id, concurrency = 3, sync = true }) {
  const { makeImage } = await import('./generate.mjs');
  const w = where(client, project);
  const b = readBatch(w.client, w.project, id);
  if (b.status === 'draft') throw new StudioError(`Batch ${id} hasn't been approved yet.`, 'Show the prompts to the person; approve with batch_save approve: true once they say so.');
  if (b.status === 'running') throw new StudioError(`Batch ${id} is already running.`);
  const todo = b.items.filter((i) => i.status !== 'done');
  if (!todo.length) return summary(b, { organised: null, background: null });

  const est = estimateBatch(b);
  if (est) checkBudget(est.cost_usd);

  const save = () => writeYamlAtomic(file(w.client, w.project, id), b);
  b.status = 'running';
  b.started = new Date().toISOString();
  save();

  await pool(todo, Math.max(1, Math.min(6, concurrency)), async (item) => {
    try {
      // An item with edit_of is an edit of that version (only when the person asked for an edit):
      // the version is passed as the source image and the prompt is the edit instruction.
      const edit = item.edit_of ? { mode: 'edit', parent: item.edit_of, parent_output: item.edit_output ?? 0 } : { mode: 'new', client: w.client, project: w.project, ...(item.based_on && findGeneration(item.based_on) ? { based_on: item.based_on } : {}) };
      const g = await makeImage({
        ...edit,
        deliverable: item.code,
        prompt: item.prompt,
        instruction: item.instruction ?? [`batch ${b.id}`, item.feedback, item.edit_of ? `edit of ${item.edit_of}` : item.based_on ? `based on ${item.based_on}` : null].filter(Boolean).join(' · '),
        what_changed: item.what_changed ?? null,
        inputs: item.inputs,
        n: item.n,
        aspect: item.aspect,
        allow_text: item.allow_text ?? false,
        context_used: item.context_used ?? [],
        provider: b.provider ?? undefined,
        model: b.model ?? undefined,
        size: b.size ?? undefined,
        request_id: `${b.id}:${item.key}`,
      });
      item.status = 'done';
      item.generation = g.id;
      item.cost_usd = g.repeated ? 0 : g.cost_usd ?? 0;
      item.files = g.outputs.map((o) => o.file);
      if (g.error) item.error = g.error;
      else delete item.error;
    } catch (err) {
      item.status = 'failed';
      item.error = err.message;
    }
    save();
  });

  b.status = b.items.every((i) => i.status === 'done') ? 'done' : 'partial';
  b.finished = new Date().toISOString();
  save();

  let organised = null;
  try {
    const { organiseClient } = await import('./organise.mjs');
    const r = organiseClient(w.client);
    organised = { placed: r.placed, kept: r.kept };
  } catch (err) {
    organised = { error: err.message };
  }

  let background = null;
  const codes = [...new Set(b.items.filter((i) => i.status === 'done').map((i) => i.code))];
  if (sync && codes.length) {
    background = 'started';
    // Not awaited: the reply goes out now; the outcome is written into the batch file.
    syncInBackground(w.client, w.project, id, codes);
  }
  return summary(readBatch(w.client, w.project, id), { organised, background });
}

async function syncInBackground(client, project, id, codes) {
  const out = { started: new Date().toISOString() };
  try {
    const { pushProjectVersions } = await import('./google/studio-drive.mjs');
    const r = await pushProjectVersions(client, project);
    out.drive = { uploaded: r.uploaded, moved: r.moved };
  } catch (err) {
    out.drive = { error: err.message };
  }
  const proj = readYaml(layout.projectYaml(client, project), {}) ?? {};
  if (proj.links?.review_deck) {
    try {
      const { publishReviewDeck } = await import('./decks/review-deck.mjs');
      await publishReviewDeck(client, project, { redraw: codes });
      out.deck = { redrawn: codes };
    } catch (err) {
      out.deck = { error: err.message };
    }
  }
  out.finished = new Date().toISOString();
  try {
    const b = readYaml(file(client, project, id));
    if (b) writeYamlAtomic(file(client, project, id), { ...b, background: out });
  } catch {}
  return out;
}

// Batch files keep the image paths from when they ran; the image store can move since, so find each by its hash.
const currentFile = (f) => mediaPath(path.basename(String(f)).match(/^([0-9a-f]{64})\./)?.[1]) ?? f;

function summary(b, extra) {
  return {
    id: b.id,
    status: b.status,
    items: b.items.map((i) => ({ key: i.key, code: i.code, status: i.status, generation: i.generation ?? null, files: (i.files ?? []).map(currentFile), cost_usd: i.cost_usd ?? 0, error: i.error ?? null })),
    done: b.items.filter((i) => i.status === 'done').length,
    failed: b.items.filter((i) => i.status === 'failed').length,
    cost_usd: Math.round(b.items.reduce((s, i) => s + (i.cost_usd ?? 0), 0) * 1000) / 1000,
    ...extra,
  };
}
