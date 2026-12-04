import { z } from 'zod';
import { resolveClient } from '../workspace.mjs';

// Research: the shot vocabulary, reference searches, moodboards and tags.

export default {
  shot_library: {
    title: 'Shot library',
    description:
      'The shared vocabulary of angles, placements and layouts, model poses, hands, lighting, surfaces, motion and framing. Each entry has prompt wording that image models follow, when to use it, pitfalls and search terms. With an id: that entry plus the team\'s own tagged example images (use them as inputs). With a query/category/subject: matching entries. Use it to name shots precisely in prompts and plans.',
    input: { id: z.string().optional().describe('e.g. placement.podium'), query: z.string().optional().describe('e.g. "floating dynamic"'), category: z.enum(['angle', 'placement', 'pose', 'hands', 'lighting', 'surface', 'motion', 'framing']).optional(), subject: z.string().optional().describe('product, model, product_with_model, hands, texture, food_beverage, fashion, device, interior'), limit: z.number().int().min(1).max(100).optional() },
    run: async ({ id, query, category, subject, limit }) => {
      const lib = await import('../library.mjs');
      if (id) return lib.getShot(id);
      const list = lib.findShots({ query, category, subject, limit });
      return { categories: lib.loadLibrary().categories, subjects: lib.subjects().map((s) => ({ id: s.id, name: s.name })), entries: list.map(({ id: i, name, category: c, prompt, use_when, watch_out }) => ({ id: i, name, category: c, prompt, use_when, watch_out })) };
    },
  },

  research_plan: {
    title: 'Plan reference research',
    description:
      'Turns what you are shooting into targeted searches: per subject type (product → packshots, dynamic layouts, angles, groupings; model → poses, hands, application; texture → smears, drops…) and per shot category, with ready links for Pinterest, Google Images and Behance, plus competitor searches from client.yaml. Says whether image_search is available. Run the searches, then moodboard_save the best images tagged with shot ids.',
    input: {
      subject: z.string().default('product').describe('product, product_with_model, model, hands, texture, food_beverage, fashion, device, interior'),
      subject_name: z.string().optional().describe('What exactly, e.g. "amber glass serum bottle"'),
      category: z.string().optional().describe('e.g. "skincare"'),
      shots: z.array(z.string()).optional().describe('Specific shot ids to research; default: the most relevant per category'),
      per_category: z.number().int().min(1).max(10).optional(),
      client: z.string().optional(),
      competitors: z.array(z.string()).optional(),
      sources: z.array(z.enum(['pinterest', 'google_images', 'behance'])).optional(),
    },
    run: async ({ client, ...a }) => {
      const { planResearch } = await import('../research-plan.mjs');
      return planResearch({ ...a, client: client ? resolveClient(client) : undefined });
    },
  },

  image_search: {
    title: 'Image search',
    description: 'Searches the web for reference images (direct image links) with the team\'s image-search key (Brave or SerpAPI). Without a key it says so: then use your own web/browser tools on research_plan\'s queries. Results are not saved: pick the good ones and moodboard_save them.',
    input: { query: z.string().min(2), count: z.number().int().min(1).max(50).optional(), provider: z.enum(['brave', 'serpapi']).optional() },
    run: async (a) => {
      const { imageSearch } = await import('../providers/search.mjs');
      return imageSearch(a);
    },
  },

  moodboard_save: {
    title: 'Save a moodboard',
    description:
      'Creates or extends a moodboard in library/moodboards/<board>/board.yaml: each reference with its link, image, what to take from it, and the shot-library ids it shows. Image links are downloaded into the cache so they can be used as inputs (by sha). Returns `untagged` images: open each and tag it with reference_tag so the shot library learns from it. Leave out client to save without one. Research stays unverified context.',
    input: {
      client: z.string().optional(),
      name: z.string(),
      for: z.string().optional().describe('What the board is for, e.g. "D01 concept routes"'),
      notes: z.string().optional().describe('What the set says, in 2–3 lines'),
      items: z.array(z.object({ title: z.string().optional(), url: z.string().optional(), image_url: z.string().optional(), fallback_url: z.string().optional(), sha: z.string().optional(), take: z.string().optional().describe('What to borrow'), subject: z.string().optional().describe('product, model, product_with_model, texture…'), shots: z.array(z.string()).optional().describe('Shot-library ids it shows, e.g. angle.low-hero, placement.podium'), tags: z.array(z.string()).optional(), source: z.string().optional() })).max(100),
    },
    run: async ({ client, ...a }) => {
      const { saveMoodboard } = await import('../research.mjs');
      const r = await saveMoodboard({ client: client ? resolveClient(client) : undefined, ...a });
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

  pinterest_board: {
    title: 'Read a Pinterest board',
    description: "Reads a public Pinterest board's recent pins (title, link, image, note) through its RSS feed — no login. With save_as, saves them straight into a moodboard; otherwise returns them so you can pick and annotate before moodboard_save.",
    input: { link: z.string().describe('https://www.pinterest.com/<user>/<board>/'), client: z.string().optional(), save_as: z.string().optional().describe('Moodboard name to save into') },
    run: async ({ link, client, save_as }) => {
      const { pinterestBoard, saveMoodboard } = await import('../research.mjs');
      const b = await pinterestBoard(link);
      if (!save_as) return b;
      const r = await saveMoodboard({ client: client ? resolveClient(client) : undefined, name: save_as, for: b.board ? `Pinterest: ${b.board}` : undefined, items: b.pins.map((p) => ({ title: p.title, url: p.url, image_url: p.image_url, fallback_url: p.fallback_url, take: p.note, tags: ['pinterest'], source: 'pinterest' })) });
      const { refresh } = await import('../index.mjs');
      refresh();
      return { ...r, pinterest_board: b.board };
    },
  },

  reference_tag: {
    title: 'Tag references',
    description:
      'Tags saved references with the shot-library ids they show (angle, placement, pose, lighting…), plus optional subject and what to take. Use right after moodboard_save on its `untagged` images (open each first), or on the client\'s references / past work. Tagged images become examples in shot_library.',
    input: {
      client: z.string().optional(),
      board: z.string().optional().describe('Moodboard name; leave out to tag the client references (or past work with where)'),
      project: z.string().optional().describe('Tag images inside this project\'s deliverables instead (match by sha)'),
      where: z.enum(['references', 'past-work']).optional(),
      tags: z.array(z.object({ index: z.number().int().min(0).optional(), sha: z.string().optional(), url: z.string().optional(), shots: z.array(z.string()), subject: z.string().optional(), take: z.string().optional(), replace: z.boolean().optional() })).min(1).max(200),
    },
    run: async ({ client, project, ...a }) => {
      if (project) {
        const { tagDeliverableImages } = await import('../research.mjs');
        return tagDeliverableImages({ client: resolveClient(client), project, tags: a.tags });
      }
      const { tagReferences } = await import('../research.mjs');
      const r = tagReferences({ client: client ? resolveClient(client) : undefined, ...a });
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

};
