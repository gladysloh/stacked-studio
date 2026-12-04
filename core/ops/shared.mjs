import { z } from 'zod';
import { INPUT_ROLES } from '../generate.mjs';
import { withReview } from '../records.mjs';

// Input shapes and the answer summary shared by several operations.

export const Input = z.object({
  path: z.string().optional().describe('A local PNG, JPEG or WebP file'),
  sha: z.string().optional().describe('An image already in the media cache, by its sha256'),
  generation: z.string().optional().describe('An earlier image, by record id'),
  output: z.number().int().min(0).optional().describe('Which output of that record (default 0)'),
  role: z.enum(INPUT_ROLES).optional().describe('What the image is for: product (keep exact), reference, style, person, layout'),
  note: z.string().optional().describe('What to take from it, e.g. "lighting only"'),
});

export const Where = {
  client: z.string().optional().describe('Client folder or name. Leave out to work without a client (scratch).'),
  project: z.string().optional().describe('Project folder or name. Created if new.'),
};

export const imageOpts = {
  n: z.number().int().min(1).max(4).default(1).describe('How many variations'),
  provider: z.string().optional().describe('gemini, fal or test. Leave out for the default.'),
  model: z.string().optional(),
  size: z.enum(['1K', '2K', '4K']).optional(),
  aspect: z.string().optional().describe('e.g. 4:5, 1:1, 9:16, 16:9'),
  allow_text: z.boolean().optional().describe('Allow headlines or copy in the image. Default: only text printed on the product.'),
  use_look: z.boolean().optional().describe('false to leave out the project colour palette (looks/) for this image'),
  context_used: z.array(z.object({ kind: z.string(), ref: z.string(), version: z.string().optional() })).optional().describe('Client knowledge you relied on (from client_context), so the record shows it'),
  request_id: z.string().optional().describe('A unique id for this request: repeating it returns the first result instead of paying twice'),
};

/** Keeps answers small for agents: the files to open, ids, status. */
export function summarize(g) {
  const r = withReview(g);
  return {
    id: r.id,
    kind: r.kind,
    status: r.status,
    client: r.client,
    project: r.project,
    deliverable: r.deliverable,
    version: r.version,
    previous_version: r.parent,
    branch_of: r.branch_of,
    history: r.root,
    prompt: r.prompt,
    what_changed: r.what_changed,
    provider: r.provider,
    model: r.model,
    settings: r.params,
    inputs: r.inputs?.map((i) => ({ role: i.role, note: i.note, name: i.name })),
    cost_usd: r.cost_usd,
    error: r.error ?? null,
    outputs: r.outputs.map((o, i) => ({ output: i, file: o.file, width: o.width, height: o.height, status: o.status, drive_id: o.drive_id, ...(o.check ? { check: { verdict: o.check.verdict, overall: o.check.overall ?? null, summary: o.check.summary ?? null } } : {}) })),
    ...(g.repeated ? { repeated: true } : {}),
  };
}
