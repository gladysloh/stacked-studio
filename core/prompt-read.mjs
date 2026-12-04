import path from 'node:path';
import { author } from './config.mjs';
import { appendJsonl, readJsonl } from './fsutil.mjs';
import { loadInputs } from './generate.mjs';
import { newId } from './ids.mjs';
import { pickProvider } from './providers/index.mjs';
import { checkBudget, recordSpend } from './spend.mjs';
import { SCRATCH, ensureProject, layout, resolveClient } from './workspace.mjs';

// "Nano Banana + Gemini": a Gemini text model reads images and writes a prompt (or a description)
// for the image model. Nothing is generated here; the result is text for the agent to adapt and show
// the person for approval. Every reading is kept in the project's _records/prompt_reads.jsonl.

export const DEFAULT_READ_INSTRUCTION =
  'Describe this photograph as a single image-generation prompt to recreate it with Nano Banana Pro. ' +
  "Cover: the product's exact tilt and position in frame, how deep it sits in any water or surface and exactly where that line crosses it, " +
  'what is visible below that line, any splash or motion and where it sits, the water or surface colour and texture, camera height, lens and depth of field, ' +
  'light direction and quality, sky or background, and colour grade. Use plain natural language, under 200 words. ' +
  'Do not describe or quote any text printed on the product, and do not name the brand or product.';

const readsFile = (client, project) => path.join(layout.records(client, project), 'prompt_reads.jsonl');

export async function readPrompt({ images, instruction, client, project, deliverable, provider, model }) {
  const loaded = loadInputs(images);
  const { provider: p, key, fingerprint } = pickProvider('text', provider);
  const useModel = model ?? p.DEFAULT_TEXT_MODEL;
  checkBudget(p.estimateText?.({ model: useModel }) ?? 0);
  const ask = instruction?.trim() || DEFAULT_READ_INSTRUCTION;
  // Image notes become the [Image n] labels, so the model knows which picture is which.
  const labels = loaded.map((r, i) => (r.note ? `[Image ${i + 1}]: ${r.note}` : null)).filter(Boolean);
  const prompt = labels.length ? `${labels.join('\n')}\n\n${ask}` : ask;
  const res = await p.text({ key, prompt, references: loaded, model: useModel });

  const c = client ? resolveClient(client) : SCRATCH;
  const proj = ensureProject(c, project);
  const rec = {
    id: newId('read'),
    at: new Date().toISOString(),
    by: author(),
    client: c,
    project: proj,
    deliverable: deliverable ?? null,
    provider: p.id,
    model: res.model,
    images: loaded.map((r, i) => ({ sha: r.sha, note: r.note, ...(images[i].generation ? { generation: images[i].generation, output: images[i].output ?? 0 } : {}), ...(images[i].path ? { path: images[i].path } : {}) })),
    instruction: ask,
    text: res.text,
    usage: res.usage,
    cost_usd: res.cost_usd,
  };
  appendJsonl(readsFile(c, proj), rec);
  recordSpend({ provider: p.id, model: res.model, cost_usd: res.cost_usd, fingerprint, record_id: rec.id });
  return { id: rec.id, text: res.text, provider: p.id, model: res.model, cost_usd: res.cost_usd, usage: res.usage };
}

export function listPromptReads({ client, project, deliverable }) {
  const c = client ? resolveClient(client) : SCRATCH;
  const proj = ensureProject(c, project, { create: false });
  return readJsonl(readsFile(c, proj)).filter((r) => !deliverable || r.deliverable === deliverable);
}
