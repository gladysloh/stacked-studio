import { z } from 'zod';
import { ensureProject, resolveClient } from '../workspace.mjs';

// Google: Drive (index, fetch, save, push) and Sheets.

export default {
  drive_index: {
    title: 'Index a client\'s Drive folder',
    description: "Lists every file in the client's Google Drive folder (Shared Drives included) so `search` can find guidelines, decks, product shots and past work by name, folder and description. Downloads nothing.",
    input: { client: z.string() },
    run: async ({ client }) => {
      const { indexDrive } = await import('../google/studio-drive.mjs');
      const r = await indexDrive(resolveClient(client));
      const { refresh } = await import('../index.mjs');
      refresh();
      return r;
    },
  },

  drive_fetch: {
    title: 'Fetch from Drive',
    description: 'Downloads a Google Drive file (link or id) into the local cache, once, and returns its local file and sha — ready to use as an image input (`{sha}`) or to read. Google Slides/Docs come back as PDF. Find ids with `search` (kind drive_file).',
    input: { file: z.string().describe('Drive link or file id') },
    run: async ({ file }) => {
      const { fetchFile } = await import('../google/drive.mjs');
      return fetchFile(file);
    },
  },

  drive_save: {
    title: 'Save to Drive',
    description: "Uploads an image to Google Drive — by default the project's status folder in the client's Drive folder (01_Generated … 05_Final) — and records the Drive link in its history. Saving the same image twice returns the first upload. Usually for approved images.",
    input: { id: z.string(), output: z.number().int().min(0).optional(), folder: z.string().optional().describe('A Drive folder link or id, instead of the client folder'), name: z.string().optional() },
    run: async ({ id, output = 0, folder, name }) => {
      const { saveToDrive } = await import('../google/studio-drive.mjs');
      return saveToDrive({ id, output, folder, name });
    },
  },

  drive_project_folders: {
    title: 'Make project folders on Drive',
    description: "Creates (or finds) a project's numbered folders in the client's Drive folder: <project name>/01_Generated (needs review), 02_Rejected, 03_Selected (Selected and Refine), 04_Submitted (sent, waiting for feedback), 05_Final (signed off), 06_Review Decks, each with one subfolder per asset code. A project's existing folders keep their ids and are renamed to match. Safe to run again.",
    input: { client: z.string(), project: z.string() },
    run: async ({ client, project }) => {
      const { ensureProjectFolders } = await import('../google/studio-drive.mjs');
      return ensureProjectFolders(resolveClient(client), ensureProject(resolveClient(client), project, { create: false }));
    },
  },

  drive_push_versions: {
    title: 'Put every version on Drive',
    description: "Uploads every version of a project that isn't on Drive yet into <project>/01_Generated/<CODE>/ (or 02_Rejected / 03_Selected / 04_Submitted / 05_Final by status), and moves saved ones whose status changed. Safe to run again.",
    input: { client: z.string(), project: z.string() },
    run: async ({ client, project }) => {
      const c = resolveClient(client);
      const { pushProjectVersions } = await import('../google/studio-drive.mjs');
      return pushProjectVersions(c, ensureProject(c, project, { create: false }));
    },
  },

  drive_push: {
    title: 'Upload folders to Drive',
    description: "Uploads the client's readable folders to its Drive folder with the same names and layout — only when the person asks. Parts: brand (logos), products, library (references, past work, moodboards), final (approved images), versions (every made image), references (deck inspiration per deliverable). Already-uploaded files are skipped.",
    input: { client: z.string(), parts: z.array(z.enum(['brand', 'products', 'library', 'final', 'versions', 'references'])).optional(), dry_run: z.boolean().optional() },
    run: async ({ client, parts, dry_run }) => {
      const { pushToDrive } = await import('../google/studio-drive.mjs');
      return pushToDrive(resolveClient(client), { parts, dryRun: dry_run });
    },
  },

  sheet_read: {
    title: 'Read a Google Sheet',
    description: 'Reads a Google Sheet (shot list, deliverables tracker, batch of prompts) as rows keyed by the header row. Each row has _row, its sheet row number, for writing results back.',
    input: { sheet: z.string().describe('Sheets link or id'), range: z.string().optional().describe('e.g. "Shots!A1:H200"; default: the first sheet'), limit: z.number().int().min(1).max(5000).optional() },
    run: async ({ sheet, range, limit }) => {
      const { readSheet } = await import('../google/sheets.mjs');
      return readSheet(sheet, { range, limit });
    },
  },

  sheet_write: {
    title: 'Write to a Google Sheet',
    description: 'Writes values into a Google Sheet range, e.g. a status and a Drive link next to each shot. Only write where the person asked for results to go.',
    input: { sheet: z.string(), range: z.string().describe('e.g. "Shots!G2:H2"'), values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))) },
    run: async ({ sheet, range, values }) => {
      const { writeSheet } = await import('../google/sheets.mjs');
      return writeSheet(sheet, { range, values });
    },
  },

};
