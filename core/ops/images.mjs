import { z } from 'zod';
import { compare, makeImage } from '../generate.mjs';
import { addReview, history, listGenerations, DECISIONS, REVIEW_ACTIONS, requireGeneration } from '../records.mjs';
import { resolveClient } from '../workspace.mjs';
import { Input, Where, imageOpts, summarize } from './shared.mjs';

// Images: make, edit, compare, review and check them; batches; format plans.

export default {
  image_generate: {
    title: 'Make images',
    description:
      'Makes new images from a prompt, optionally with reference images (products, style, people, layout), and records them with full history. ' +
      'Every image belongs to an asset: name its code, pass based_on to regenerate a version, or leave both out to start a new asset. Versions are numbered per asset (v1, v2 …). ' +
      'Always use this (or image_edit) to make images; never call image services directly. Costs money with a real provider (about $0.04–0.15 per image). ' +
      'Returns file paths: open them to check the result.',
    input: {
      prompt: z.string().min(1).describe('The final prompt for the image model'),
      instruction: z.string().optional().describe("The person's request in their own words"),
      ...Where,
      inputs: z.array(Input).max(14).optional().describe('Reference images, most important first'),
      deliverable: z.string().optional().describe('The asset code, e.g. ABC001. Leave out for a new idea: the studio makes the next asset. An unknown code is refused.'),
      based_on: z.string().optional().describe('For a regenerate: the record id of the version this one replaces. Same asset, next version number, and the link is kept.'),
      concept: z.string().optional().describe('The concept this image is for (made as "proposed" if new)'),
      ...imageOpts,
    },
    run: async (a) => summarize(await makeImage({ ...a, mode: 'new' })),
  },

  image_edit: {
    title: 'Change an image',
    description:
      'Changes an existing image without starting over: natural-language or targeted edits ("softer lighting", "remove the shadow on the left"), product fixes, compositing extra inputs. ' +
      'mode "edit" makes the next version of the same image; mode "branch" starts a new direction from it. The source image is passed automatically.',
    input: {
      id: z.string().describe('Record id of the image to change'),
      output: z.number().int().min(0).optional().describe('Which of its outputs (default 0)'),
      prompt: z.string().min(1).describe('What to change, as an instruction to the image model'),
      instruction: z.string().optional(),
      what_changed: z.string().optional().describe('One short line for the history'),
      mode: z.enum(['edit', 'branch']).default('edit'),
      inputs: z.array(Input).max(13).optional().describe('Extra images to use (e.g. a product cutout to composite)'),
      ...imageOpts,
    },
    run: async ({ id, output = 0, ...a }) => summarize(await makeImage({ ...a, mode: a.mode ?? 'edit', parent: id, parent_output: output })),
  },

  image_upscale: {
    title: 'Upscale an image',
    description: 'Makes a higher-resolution version of an image, keeping it otherwise identical. Recorded as the next version.',
    input: { id: z.string(), output: z.number().int().min(0).optional(), provider: z.string().optional() },
    run: async ({ id, output = 0, provider }) => summarize(await makeImage({ mode: 'upscale', parent: id, parent_output: output, provider, what_changed: 'Upscaled' })),
  },

  image_compare: {
    title: 'Compare images',
    description: 'Puts 2–4 images side by side (files, prompts, a word diff of the prompts) and records the comparison; optionally records which one was picked.',
    input: {
      items: z.array(z.union([z.string(), z.object({ id: z.string(), output: z.number().int().min(0).optional() })])).min(2).max(4),
      pick: z.union([z.string(), z.object({ id: z.string(), output: z.number().int().min(0).optional() })]).optional(),
      note: z.string().optional(),
    },
    run: async (a) => compare(a),
  },

  prompt_from_image: {
    title: 'Read an image into a prompt',
    description:
      'Nano Banana + Gemini: a Gemini text model (default Gemini 3.1 Pro) looks at 1–4 images and writes a prompt or description for the image model. ' +
      'Makes no image. By default it writes a recreate-this-photo prompt with no label text or product names. Adapt the result ' +
      '(locked product wording, products-only inputs) and show it to the person before generating. Costs a fraction of a cent; kept in _records/prompt_reads.jsonl.',
    input: {
      images: z.array(Input).min(1).max(4).describe('The images to read; the note becomes its [Image n] label'),
      instruction: z.string().optional().describe('What to ask Gemini. Default: a recreate-this-photo prompt under 200 words, no label text, no brand names'),
      ...Where,
      deliverable: z.string().optional(),
      provider: z.string().optional().describe('gemini or test. Leave out for the default.'),
      model: z.string().optional(),
    },
    run: async (a) => {
      const { readPrompt } = await import('../prompt-read.mjs');
      return readPrompt(a);
    },
  },

  history: {
    title: 'History',
    description: 'With an id: every version of that image, oldest first, with status and what changed. Without: recent images, filtered by client/project.',
    input: { id: z.string().optional(), ...Where, limit: z.number().int().min(1).max(200).optional() },
    run: async ({ id, client, project, limit = 20 }) => {
      if (id) return { versions: history(id).map(summarize) };
      return { images: listGenerations({ client: client ? resolveClient(client) : undefined, project, limit }).map(summarize) };
    },
  },

  review: {
    title: 'Review',
    description: "Sets an image's status, or rates (1–5), likes or comments on it. Statuses: select = Selected (the user: show it to the team), refine = Refine (the team liked it but wants changes; the next round starts from it), submit = Submitted (sent to the client, waiting for feedback), approve = Final (the client signed it off), reject = Rejected, reset = back to Needs review (undoes any of them). These are people's decisions: only set them when the person says so.",
    input: { id: z.string(), output: z.number().int().min(0).optional(), action: z.enum(REVIEW_ACTIONS.filter((a) => !['pick', 'compare', 'save', 'check'].includes(a))), value: z.number().optional(), note: z.string().optional() },
    run: async ({ id, output = 0, action, value, note }) => {
      requireGeneration(id);
      addReview({ target: id, output, action, value: value ?? null, note: note ?? null });
      let drive = null;
      if (action in DECISIONS) {
        // A version already saved to Drive moves to its status folder (05_Final, 02_Rejected, or back to working). Never blocks the review.
        try {
          const { placeSaved } = await import('../google/studio-drive.mjs');
          drive = await placeSaved(id, output);
        } catch (err) {
          drive = { moved: false, error: err.message };
        }
      }
      return { ...summarize(requireGeneration(id)), ...(drive ? { drive } : {}) };
    },
  },

  batch_save: {
    title: 'Plan several images at once',
    description:
      'Creates or updates a batch: several deliverables (and variations) to make in one go, one item per prompt. Nothing is generated. ' +
      'Items are matched by key (default: the code), so sending one item changes only that one; remove drops items. ' +
      'Show every prompt to the person in the chat (before → after for regenerates) and pass approve: true only once they approve; any later change puts it back to draft. ' +
      'Returns the batch with its cost estimate.',
    input: {
      client: z.string(),
      project: z.string(),
      id: z.string().optional().describe('Batch id to update; leave out to start a new one'),
      title: z.string().optional(),
      items: z
        .array(
          z.object({
            code: z.string().describe('Deliverable code, e.g. ABC005'),
            key: z.string().optional().describe('Only when one code has two different prompts, e.g. ABC005-b'),
            feedback: z.string().optional().describe('The deck comment or remark this item answers'),
            based_on: z.string().optional().describe('The version whose prompt was changed, when regenerating'),
            edit_of: z.string().optional().describe('Only when the person asked for an edit: the version to edit (prompt = the edit instruction)'),
            edit_output: z.number().int().min(0).optional(),
            prompt_before: z.string().optional().describe("That version's exact prompt, for the before → after view"),
            prompt: z.string().optional(),
            instruction: z.string().optional().describe("The person's words"),
            what_changed: z.string().optional(),
            inputs: z.array(Input).max(14).optional().describe('Front product packshots first'),
            n: z.number().int().min(1).max(4).optional().describe('Variations: 1 for a clear fix, 2–3 for an open direction'),
            aspect: z.string().optional(),
            allow_text: z.boolean().optional(),
            context_used: imageOpts.context_used,
          })
        )
        .optional(),
      remove: z.array(z.string()).optional().describe('Item keys or codes to drop'),
      provider: imageOpts.provider,
      model: z.string().optional(),
      size: imageOpts.size,
      approve: z.boolean().optional().describe('The person approved every prompt in the batch'),
    },
    run: async (a) => {
      const { saveBatch } = await import('../batches.mjs');
      return saveBatch(a);
    },
  },

  batch_get: {
    title: 'See batches',
    description: "A project's batches (without id), or one batch with every item's prompt, status and files.",
    input: { client: z.string(), project: z.string(), id: z.string().optional() },
    run: async ({ client, project, id }) => {
      const { listBatches, readBatch, estimateBatch } = await import('../batches.mjs');
      if (!id) return { batches: listBatches(client, project) };
      const b = readBatch(client, project, id);
      return { ...b, estimate: estimateBatch(b) };
    },
  },

  image_batch: {
    title: 'Make a batch of images',
    description:
      'Makes every item of an APPROVED batch in parallel (concurrency at a time; one failure does not stop the rest), each recorded like image_generate. ' +
      'Running it again only makes items not done yet and never pays twice. Afterwards the local folders are refreshed, and Drive upload plus deck redraw start in the background. ' +
      'Costs money with a real provider: say the estimate first. Returns each item\'s files: open them.',
    input: {
      client: z.string(),
      project: z.string(),
      id: z.string().describe('Batch id from batch_save'),
      concurrency: z.number().int().min(1).max(6).optional().describe('Images made at the same time (default 3)'),
      sync: z.boolean().optional().describe('false to skip the background Drive upload and deck redraw'),
    },
    run: async (a) => {
      const { runBatch } = await import('../batches.mjs');
      return runBatch(a);
    },
  },

  qa_basics: {
    title: 'Measured checks',
    description: "Checks without AI: the image's format and resolution against what was asked, and (with the media tools) how much of it sits near the brand palette in brand.md. Run before a creative review.",
    input: { id: z.string(), output: z.number().int().min(0).optional(), aspect: z.string().optional(), min_px: z.number().int().optional() },
    run: async (a) => {
      const { basics } = await import('../qa.mjs');
      return basics(a);
    },
  },

  qa_record: {
    title: 'Save a creative check',
    description:
      'Saves a creative-qa review of an image (scores 1–5 per area, including direction_alignment and group_consistency for deck assets with a direction; labels read letter by letter; locked items pass/fail; up to 3 paste-ready fixes). The verdict and overall score are computed from the scores by the fixed rule. Shows on the image in the Workbench. Never approves or rejects.',
    input: {
      id: z.string(),
      output: z.number().int().min(0).optional(),
      scores: z.record(z.string(), z.object({ score: z.number().int().min(1).max(5).nullable(), note: z.string(), severity: z.enum(['none', 'minor', 'major', 'critical']).optional() })),
      labels: z.array(z.object({ product: z.string(), expected: z.string().optional(), read: z.string(), ok: z.boolean().nullable() })).optional(),
      suggestions: z.array(z.string()).max(3).optional(),
      summary: z.string().optional(),
      aesthetic: z.enum(['poor', 'competent', 'strong', 'exceptional']).optional(),
      locked: z.array(z.object({ item: z.string(), ok: z.boolean().nullable(), note: z.string().optional() })).optional().describe("Each locked / required item of the asset's direction, pass or fail. Any fail means changes are needed."),
    },
    run: async (a) => {
      const { recordCheck } = await import('../qa.mjs');
      return recordCheck(a);
    },
  },

  adapt_plan: {
    title: 'Plan format adaptations',
    description:
      'For a key visual and a list of sizes (names like INSTAGRAM_STORY, LEADERBOARD, PAID_SOCIAL_4_5, or WIDTHxHEIGHT), returns per size: exact pixels, the safe box for product/logo/copy, the layout archetype, and the action — resize, crop (with the crop box), recompose (with the model aspect and a prompt hint for image_edit), or lay out in Figma for extreme banners.',
    input: { id: z.string().optional().describe('The source image (approved KV)'), output: z.number().int().min(0).optional(), formats: z.array(z.union([z.string(), z.object({ name: z.string().optional(), w: z.number().int(), h: z.number().int() })])).min(1).max(40) },
    run: async (a) => {
      const { planAdapts } = await import('../adapt.mjs');
      return planAdapts(a);
    },
  },

};
