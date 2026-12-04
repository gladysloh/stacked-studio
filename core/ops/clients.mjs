import { z } from 'zod';
import { clientContext, search } from '../index.mjs';
import { ensureProject, listClients, listProjects, resolveClient } from '../workspace.mjs';

// Clients: who they are, what the studio knows about them, products, the inbox, folders, sync.

export default {
  client_list: {
    title: 'Clients and projects',
    description: 'Lists clients (folders in clients/) and, for one client, its projects.',
    input: { client: z.string().optional() },
    run: async ({ client }) => {
      if (client) {
        const slug = resolveClient(client);
        return { client: slug, projects: listProjects(slug) };
      }
      return { clients: listClients().map((c) => ({ slug: c.slug, name: c.name, industry: c.industry ?? null })) };
    },
  },

  client_context: {
    title: 'Client context',
    description:
      "A client's card, links and all APPROVED brand rules, plus (with a query) the most relevant briefs, deliverables, products, references, deck comments and past images, each labelled approved / source / draft / unverified. " +
      'Call this before making anything for a client, and pass what you relied on as context_used when generating.',
    input: { client: z.string(), query: z.string().optional().describe('What you are about to make, e.g. "D01 honey jar product shot, warm light"'), project: z.string().optional(), deliverable: z.string().optional().describe("An asset code: adds its creative direction (direction.yaml + its group's) as text"), k: z.number().int().min(1).max(40).optional() },
    run: async ({ client, query, project, deliverable, k }) => {
      const c = resolveClient(client);
      const out = await clientContext(c, { query, project, k });
      if (deliverable && project) {
        const { directionPromptContext } = await import('../directions.mjs');
        try {
          out.direction = directionPromptContext(c, ensureProject(c, project, { create: false }), deliverable);
        } catch {
          out.direction = null;
        }
      }
      return out;
    },
  },

  search: {
    title: 'Search',
    description: 'Searches client knowledge, briefs, decks, comments, products, references, Drive files and past generations (keywords + meaning). Filters by client, project, kind and trust status.',
    input: {
      query: z.string().min(1),
      client: z.string().optional(),
      project: z.string().optional(),
      kinds: z.array(z.string()).optional().describe('brand, knowledge, brief, deliverable, concept, product, reference, past_work, research, deck_slide, deck_comment, drive_file, generation'),
      statuses: z.array(z.enum(['approved', 'source', 'draft', 'unverified'])).optional(),
      k: z.number().int().min(1).max(50).optional(),
    },
    run: async ({ query, client, ...rest }) => search(query, { client: client ? resolveClient(client) : undefined, ...rest }),
  },

  product_list: {
    title: 'Products',
    description: "A client's products: exact name, label text and the photos/cutouts to pass as `product` inputs (by sha). Use before any product shot.",
    input: { client: z.string() },
    run: async ({ client }) => {
      const { listProducts } = await import('../products.mjs');
      return { products: listProducts(resolveClient(client)) };
    },
  },

  product_add: {
    title: 'Add a product',
    description: 'Adds a product (or another photo of one) to the client library with its exact label text. With cutout: true and the media tools installed, also stores a background-free cutout.',
    input: {
      client: z.string(),
      name: z.string(),
      label_text: z.string().optional().describe('The label exactly as printed, lines separated by " / "'),
      shape: z.string().optional().describe('What the pack looks like, for prompts: form, cap, finish, colours, windows (e.g. "slim tall gold cylinder, flat gold cap, clear band at the base showing beige powder")'),
      size: z.string().optional().describe('Real size, always added to prompts (e.g. "compact 60 g travel can, about the length of a hand")'),
      notes: z.string().optional().describe('Known quirks, e.g. "small print always garbles: keep label front-facing"'),
      image: z.object({ path: z.string().optional(), sha: z.string().optional(), name: z.string().optional().describe('What the photo shows, e.g. "60ml front"'), drive_id: z.string().optional() }).optional(),
      style: z.enum(['packshot', 'group', 'angles', 'lifestyle']).optional(),
      cutout: z.boolean().optional(),
    },
    run: async ({ client, ...a }) => {
      const { addProduct } = await import('../products.mjs');
      return addProduct(resolveClient(client), a);
    },
  },

  inbox_list: {
    title: 'Inbox',
    description: "Images waiting in a client's inbox (clients/<client>/inbox/) to be filed: name, local file (open it to look), size and the uploader's note.",
    input: { client: z.string().optional() },
    run: async ({ client }) => {
      const { listInbox } = await import('../inbox.mjs');
      const c = client ? resolveClient(client) : '_scratch';
      return { client: c, items: listInbox(c).map(({ cache_file, ...x }) => x) };
    },
  },

  inbox_file: {
    title: 'File inbox images',
    description:
      'Files inbox images where they belong: as a product photo (product name, exact label text), a reference or logo, past work, a moodboard image, or a deliverable reference (project + code) — with shot-library tags, subject and what to take. Or discard. Then the readable folders are refreshed. Look at each image before filing it.',
    input: {
      client: z.string().optional(),
      items: z.array(z.object({
        name: z.string().optional(), sha: z.string().optional(),
        as: z.enum(['product', 'reference', 'logo', 'past_work', 'board', 'deliverable', 'discard']),
        product: z.string().optional(), label_text: z.string().optional(), style: z.enum(['packshot', 'group', 'angles', 'lifestyle']).optional(),
        board: z.string().optional(), project: z.string().optional(), deliverable: z.string().optional(), role: z.string().optional(),
        title: z.string().optional(), take: z.string().optional(), subject: z.string().optional(), shots: z.array(z.string()).optional(),
      })).min(1).max(200),
    },
    run: async ({ client, items }) => {
      const { fileInbox } = await import('../inbox.mjs');
      return fileInbox(client ? resolveClient(client) : '_scratch', items);
    },
  },

  organise_folders: {
    title: 'Refresh readable folders',
    description: "Rebuilds a client's readable folders (brand/logos, products/<p>/photos|cutouts, library/references|past-work|moodboards, projects/<p>/<CODE-name>/references|versions|final) from the records, with clear file names. Files people added themselves are never touched.",
    input: { client: z.string() },
    run: async ({ client }) => {
      const { organiseClient } = await import('../organise.mjs');
      const r = organiseClient(resolveClient(client));
      return { ...r, skipped_existing: r.skipped_existing.slice(0, 20) };
    },
  },

  client_sync: {
    title: 'Sync a client with the team Drive',
    description: "Two-way sync of a client folder with the team's Shared Drive (one shared copy per client): pulls and merges teammates' changes, then pushes the result. Files changed on both sides are flagged, not overwritten.",
    input: { client: z.string() },
    run: async ({ client }) => {
      const { syncClient } = await import('../google/studio-drive.mjs');
      const r = await syncClient(resolveClient(client));
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

};
