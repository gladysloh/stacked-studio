import { z } from 'zod';
import { StudioError } from './errors.mjs';
import { writeYamlAtomic } from './fsutil.mjs';

// The shape of every metadata file the studio writes (docs/architecture.md). Each is lenient about
// extra fields (people add their own), strict about the ones the studio relies on.

const Link = z.union([z.string(), z.object({ title: z.string().optional(), url: z.string().optional(), drive_id: z.string().optional() }).passthrough()]);

export const ClientSchema = z
  .object({
    name: z.string().min(1),
    industry: z.string().optional(),
    description: z.string().optional(),
    code_prefix: z.string().regex(/^[A-Z]{1,6}$/).optional(),
    readable: z.enum(['one_home', 'copies']).optional(),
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
    code_prefix: z.string().regex(/^[A-Z]{1,6}$/).optional(),
    groups: z.array(z.string().min(1)).optional(),
    links: z.record(z.string(), z.any()).optional(),
  })
  .passthrough();

/** An asset's record: asset.yaml (deliverable.yaml in assets made before it). */
export const AssetSchema = z
  .object({
    code: z.string().regex(/^[A-Za-z0-9]+$/, 'letters and digits only'),
    group: z.string().min(1).optional(),
    title: z.string().optional(),
    concept: z.string().optional(),
    products: z.array(z.string()).optional(),
    files: z.array(z.object({ sha: z.string() }).passthrough()).optional(),
  })
  .passthrough();

export const ConceptSchema = z
  .object({
    name: z.string().min(1),
    status: z.enum(['proposed', 'chosen', 'dropped']),
    idea: z.string().optional(),
    source: z.enum(['studio', 'deck', 'person']).optional(),
    assets: z.array(z.string()).optional(),
    refs: z.array(z.object({ sha: z.string() }).passthrough()).optional(),
  })
  .passthrough();

export const ProductSchema = z
  .object({
    name: z.string().min(1),
    label_text: z.union([z.string(), z.array(z.string())]).optional(),
    shape: z.string().optional(),
    kind: z.enum(['product', 'set']).optional(),
    input: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    includes: z.array(z.string()).optional(),
    cutouts: z.array(z.object({ sha: z.string() }).passthrough()).optional(),
  })
  .passthrough();

export const BoardSchema = z
  .object({
    name: z.string().min(1),
    items: z.array(z.object({}).passthrough()).optional(),
  })
  .passthrough();

export const SCHEMAS = { client: ClientSchema, project: ProjectSchema, asset: AssetSchema, concept: ConceptSchema, product: ProductSchema, board: BoardSchema };

/** Checks `data` against a metadata schema; throws a plain-words error naming the file. */
export function validateMeta(kind, data, file = kind) {
  const r = SCHEMAS[kind].safeParse(data);
  if (r.success) return r.data;
  throw new StudioError(`${file} has a problem: ${r.error.issues.map((i) => `${i.path.join('.') || '(top)'}: ${i.message}`).join('; ')}`);
}

/** Writes a metadata file atomically, after checking its shape. */
export function writeMeta(kind, file, data) {
  validateMeta(kind, data, file);
  writeYamlAtomic(file, data);
  return data;
}
