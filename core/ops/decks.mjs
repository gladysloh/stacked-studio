import { z } from 'zod';
import { ensureProject, resolveClient } from '../workspace.mjs';

// Decks: the review decks, importing working decks, notes and creative directions.

export default {
  review_deck: {
    title: 'Update a review deck',
    description: "Keeps one of the project's two decks up to date in a Google Slides file, in place (comments and anything added by hand stay; only sections whose content changed are redrawn). target 'draft' (default): the working deck, with every version and round of each asset (cover, overview, one section per asset: the working-deck visual, the versions with what changed, date, model and status, the round slides); rejected versions are left out. target 'team': the review deck for the team, with only what they should look at now: the rounds newest first (previous version, then the Selected / Refine / Final options), then versions the team chose that no round shows, then Final. Pass `deck` (a Slides link) the first time for each target; later runs reuse it. `redraw: [codes]` updates only those assets and leaves every other asset's slides as they are. `rebuild: true` replaces the whole file instead (loses comments).",
    input: {
      client: z.string(),
      project: z.string(),
      target: z.enum(['draft', 'team']).optional().describe("Which deck: 'draft' (default) or 'team'"),
      deck: z.string().optional().describe('Google Slides link, the first time'),
      redraw: z.array(z.string()).optional().describe('Update only these asset codes; other assets stay as they are'),
      only: z.array(z.string()).optional().describe('The deck holds only these asset codes (kept for later runs)'),
      cover: z.string().optional().describe('Image sha for a full-bleed cover (kept for later runs)'),
      rebuild: z.boolean().optional().describe('Replace the whole file instead of updating in place (comments on slides are lost)'),
    },
    run: async ({ client, project, target, deck, redraw, only, cover, rebuild }) => {
      const c = resolveClient(client);
      const { publishReviewDeck } = await import('../decks/review-deck.mjs');
      return publishReviewDeck(c, ensureProject(c, project, { create: false }), { deck, only, cover, rebuild, target, redraw });
    },
  },

  review_notes: {
    title: 'Changes requested',
    description: "An asset's \"changes requested\" list (deliverable.yaml review_notes), shown on the review deck and used for the next prompts. action list (default), add (change, from), done / undone (index, marks a change as handled), remove (index).",
    input: {
      client: z.string(),
      project: z.string(),
      deliverable: z.string(),
      action: z.enum(['list', 'add', 'done', 'undone', 'remove']).optional(),
      change: z.string().optional(),
      from: z.string().optional().describe('Who asked for it'),
      index: z.number().int().min(0).optional(),
    },
    run: async ({ client, project, deliverable, action = 'list', change, from, index }) => {
      const c = resolveClient(client);
      const p = ensureProject(c, project, { create: false });
      const { listNotes, editNotes } = await import('../review-notes.mjs');
      return { client: c, project: p, deliverable, notes: action === 'list' ? listNotes(c, p, deliverable) : editNotes(c, p, deliverable, { action, change, from, index }) };
    },
  },

  prune_rejected: {
    title: 'Free disk space from rejected images',
    description: "Deletes this computer's copies of a project's REJECTED versions, keeping them on Drive (02_Rejected). Uploads any rejected version not on Drive first; deletes only when Drive has a live file with the same checksum, and never an image a kept version, deliverable or product still uses. History and Drive links stay. dry_run shows what would go.",
    input: { client: z.string(), project: z.string(), dry_run: z.boolean().optional() },
    run: async ({ client, project, dry_run }) => {
      const c = resolveClient(client);
      const { pruneRejected } = await import('../prune.mjs');
      return pruneRejected(c, ensureProject(c, project, { create: false }), { dryRun: Boolean(dry_run) });
    },
  },

  deck_import: {
    title: 'Import a Google Slides deck',
    description: "Imports or re-syncs a Google Slides deck into the client's decks/ folder: slide text, speaker notes and every comment thread with its resolved state (plus slide thumbnails if asked). With `images`, also files the deck's images per asset and drafts each asset's creative direction. Safe to repeat; reports new and newly resolved comments.",
    input: {
      client: z.string(),
      deck: z.string().optional().describe('Slides link or id. Leave out to re-sync every deck linked to the client.'),
      thumbnails: z.boolean().optional(),
      images: z.boolean().optional().describe("Also export the deck as PowerPoint and file its images, labelled parts and sections (like deck_import_file), then draft each asset's direction"),
      project: z.string().optional().describe('With images: the project the assets belong to'),
    },
    run: async ({ client, deck, thumbnails, images, project }) => {
      const { importDeck, linkedDecks } = await import('../google/slides.mjs');
      const slug = resolveClient(client);
      const list = deck ? [deck] : linkedDecks(slug);
      if (!list.length) throw new Error(`${slug} has no linked decks yet. Pass a Slides link.`);
      const results = [];
      for (const d of list) {
        const r = await importDeck(slug, d, { thumbnails });
        if (images) {
          const { exportPptx } = await import('../google/drive.mjs');
          const { importPptx } = await import('../decks/pptx.mjs');
          const { paths } = await import('../paths.mjs');
          const path = await import('node:path');
          const file = await exportPptx(d, path.join(paths().cache, 'decks', `${r.deck}.pptx`));
          const filed = importPptx(slug, file, { project, force: true });
          const { seedProject } = await import('../directions.mjs');
          r.images = { project: filed.project, deliverables: filed.deliverables, images_stored: filed.images_stored, section_images: filed.section_images };
          if (filed.codes?.length) r.directions = seedProject(slug, filed.project, filed.codes).map((x) => ({ code: x.code, status: x.status, changed: x.changed }));
          const { organiseClient } = await import('../organise.mjs');
          organiseClient(slug);
        }
        results.push(r);
      }
      const r = deck ? results[0] : { decks: results };
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

  deck_import_file: {
    title: 'Import deck images (.pptx)',
    description:
      'Reads a deck downloaded from Google Slides as PowerPoint and files its images: each asset slide (code like ABC006) → that deliverable (earlier versions, lighting, references, plus its creative idea, description, lighting and palette in the brief), a section\'s mood and overview slides → every deliverable in that section, other images → library/references. Deliverables found in the deck but missing are created. Safe to repeat with a newer download.',
    input: { client: z.string(), file: z.string().describe('Path to the .pptx'), project: z.string().optional(), force: z.boolean().optional().describe('Import even if the file name doesn\'t match the working deck') },
    run: async ({ client, file, project, force }) => {
      const slug = resolveClient(client);
      const { importPptx } = await import('../decks/pptx.mjs');
      const r = importPptx(slug, file, { project, force });
      // A first draft of each asset's creative direction from what was filed (people's edits are kept).
      if (r.codes?.length) {
        const { seedProject } = await import('../directions.mjs');
        r.directions = seedProject(slug, r.project, r.codes).map((x) => ({ code: x.code, status: x.status, changed: x.changed }));
      }
      const { organiseClient } = await import('../organise.mjs');
      r.readable_files = organiseClient(slug).files;
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

  direction_get: {
    title: 'Creative direction',
    description: "An asset's creative direction (direction.yaml) merged with its group's shared direction: concept, references with what to follow, palette/light/composition/mood…, locked / required / open, specs, feedback, status. With `as_text`, the plain-text version to write a prompt from. With only `project`, every group and asset with its status.",
    input: { client: z.string(), project: z.string(), deliverable: z.string().optional(), group: z.string().optional().describe('A group (deck section) name, to read its shared direction'), as_text: z.boolean().optional() },
    run: async ({ client, project, deliverable, group, as_text }) => {
      const c = resolveClient(client);
      const p = ensureProject(c, project, { create: false });
      const d = await import('../directions.mjs');
      if (deliverable) return as_text ? { client: c, project: p, deliverable, text: d.directionPromptContext(c, p, deliverable) } : { client: c, project: p, ...d.effectiveDirection(c, p, deliverable) };
      if (group) return { client: c, project: p, group: d.readGroupDirection(c, p, group) };
      return { client: c, project: p, groups: d.directionOverview(c, p) };
    },
  },

  direction_save: {
    title: 'Save creative direction',
    description:
      "Writes an asset's direction (deliverable) or a group's shared direction (group). Follow the deck: describe what its reference images show and keep the group's colours; don't invent new concepts. Asset fields: concept, references [{sha, slide, role, describes, follow[], ignore[]}], direction {palette, lighting, composition, camera, materials, mood, styling, environment} (per key; null = inherit the group's), products [ids], locked[], required[], open[], deliverable {aspect, size, usage}, feedback [{source, id, author, text, folded}], group. Group fields: summary, direction, recurring[], consistency[], look, codes[], references. A change to an approved direction puts it back to in review.",
    input: {
      client: z.string(),
      project: z.string(),
      deliverable: z.string().optional(),
      group: z.string().optional(),
      patch: z.record(z.string(), z.any()).describe('Only the fields to change'),
      note: z.string().optional().describe('What changed, in a few words (shown on the deck)'),
    },
    run: async ({ client, project, deliverable, group, patch, note }) => {
      const c = resolveClient(client);
      const p = ensureProject(c, project, { create: false });
      const d = await import('../directions.mjs');
      if (deliverable) return { client: c, project: p, deliverable, ...d.saveDirection(c, p, deliverable, patch, { note }) };
      if (group) return { client: c, project: p, ...d.saveGroupDirection(c, p, group, patch, { note }) };
      throw new Error('Pass a deliverable or a group.');
    },
  },

  direction_seed: {
    title: 'Draft directions from the deck',
    description: "First draft of each asset's direction from what the deck import filed (creative idea, description, images, palette, lighting, comments, change notes). No model call; fields a person edited are kept. Then describe the references and write the concept with the deck-direction skill.",
    input: { client: z.string(), project: z.string(), deliverables: z.array(z.string()).optional().describe('Codes; leave out for every deliverable') },
    run: async ({ client, project, deliverables }) => {
      const c = resolveClient(client);
      const p = ensureProject(c, project, { create: false });
      const { seedProject } = await import('../directions.mjs');
      return { client: c, project: p, seeded: seedProject(c, p, deliverables ?? null) };
    },
  },

  direction_approve: {
    title: 'Approve a direction',
    description: "Sets an asset's or group's direction status: approved (default; only when the person says so), in_review or draft. Approved directions are what prompts are written from.",
    input: { client: z.string(), project: z.string(), deliverable: z.string().optional(), group: z.string().optional(), status: z.enum(['approved', 'in_review', 'draft']).optional() },
    run: async ({ client, project, deliverable, group, status }) => {
      const c = resolveClient(client);
      const p = ensureProject(c, project, { create: false });
      if (!deliverable && !group) throw new Error('Pass a deliverable or a group.');
      const { setDirectionStatus } = await import('../directions.mjs');
      return { client: c, project: p, result: setDirectionStatus(c, p, { code: deliverable, group, status }) };
    },
  },

};
