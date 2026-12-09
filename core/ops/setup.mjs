import { z } from 'zod';
import { listProviders } from '../providers/index.mjs';
import { catalog, readSkill } from '../skills.mjs';
import { spendSummary } from '../spend.mjs';

// Setup and status: what is ready, the skill catalog, local media tools.

export default {
  studio_status: {
    title: 'Studio status',
    description: 'Checks that the studio works: keys, providers, skills, optional tools. Same as `studio doctor`.',
    input: {},
    run: async () => {
      const { runChecks } = await import('../doctor.mjs');
      return { checks: await runChecks(), providers: listProviders(), spend: spendSummary(7) };
    },
  },

  studio_capabilities: {
    title: 'What the studio can do',
    description:
      'Lists every skill and pipeline (research, concepts, image generation, editing, product photography, video, campaign, QA) with when to use it. ' +
      'Pass a name to get that skill\'s full instructions. Start here when unsure which capability fits the request.',
    input: { name: z.string().optional().describe('A skill or pipeline name to read in full') },
    run: async ({ name }) => {
      if (!name) return { capabilities: catalog() };
      const s = readSkill(name);
      if (!s) throw new Error(`No skill "${name}". Call studio_capabilities without a name to see them all.`);
      return { name: s.name, type: s.type, instructions: s.text, folder: s.dir };
    },
  },

  media_run: {
    title: 'Media tools',
    description: 'Runs a local media tool (Python, optional): cutout, palette, image_info, trim, crop, rotate, thumbnail, layout_guide, blank_check, dhash, same_picture. Call with tool "list" to see what is installed.',
    input: { tool: z.string(), args: z.record(z.string(), z.any()).optional() },
    run: async ({ tool, args = {} }) => {
      const { runMedia, listMedia } = await import('../py.mjs');
      return tool === 'list' ? listMedia() : runMedia(tool, args);
    },
  },
};
