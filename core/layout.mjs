import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.mjs';

// Every path the studio uses, in one place (docs/architecture.md). Nothing else in core/, apps/ or
// scripts/ joins folder or file names itself: it asks here. test/layout.test.mjs fails if one does.
//
// This module only builds paths. Creating folders and files is core/workspace.mjs (ensureClient,
// ensureProject, ensureAsset, ensureDir).

export const SCRATCH = '_scratch';
export const SCRATCH_PROJECT = 'scratch';

/** File names of the metadata files. */
export const FILES = {
  client: 'client.yaml',
  project: 'project.yaml',
  asset: 'asset.yaml',
  assetLegacy: 'deliverable.yaml', // assets made before asset.yaml: still read and written in place
  concept: 'concept.yaml',
  brief: 'brief.md',
  brand: 'brand.md',
  direction: 'direction.yaml',
  product: 'product.yaml',
  board: 'board.yaml',
  references: 'references.yaml',
  pastWork: 'past-work.yaml',
  sections: 'sections.yaml',
  renumber: 'renumber.yaml',
  deck: 'deck.yaml',
  slides: 'slides.md',
  comments: 'comments.jsonl',
  fullText: 'full-text.txt',
  scene: 'scene.json',
  review: 'review.jsonl',
  promptReads: 'prompt_reads.jsonl',
  organised: '.organised.json',
  inboxNotes: 'inbox.yaml',
};

/** Folder names. */
export const DIRS = {
  clients: 'clients',
  brand: 'brand',
  notes: 'notes',
  logos: 'logos',
  brandAssets: 'assets',
  products: 'products',
  productGroups: '_groups',
  photos: 'photos',
  cutouts: 'cutouts',
  threeD: '3d',
  library: 'library',
  references: 'references',
  pastWork: 'past-work',
  moodboards: 'moodboards',
  decks: 'decks',
  inbox: 'inbox',
  projects: 'projects',
  records: '_records',
  generations: 'generations',
  batches: 'batches',
  archive: '_archive',
  directions: 'directions',
  looks: 'looks',
  progress: 'progress',
  concepts: 'concepts',
  experiments: 'experiments',
  versions: 'versions',
  final: 'final',
  renders: 'renders',
  textures: 'textures',
  hdri: 'hdri',
  web: 'web',
  scene: 'scene',
  views: 'views',
  stage: 'stage',
  video: 'video',
  work: 'work',
  backups: 'backups',
};

/** Folders inside a project that are never assets. */
export const PROJECT_RESERVED = new Set([DIRS.records, DIRS.archive, DIRS.concepts, 'images', DIRS.final, DIRS.versions, DIRS.references, DIRS.looks, DIRS.directions, DIRS.progress, DIRS.experiments]);

/** Folders a scan for 3D models or assets never walks into. */
export const SCAN_SKIP = new Set(['node_modules', DIRS.archive, 'archive', DIRS.versions, DIRS.records, DIRS.references, DIRS.final, DIRS.concepts]);

/** The folders a client starts with. */
export const CLIENT_DIRS = [
  [DIRS.brand, DIRS.notes],
  [DIRS.products],
  [DIRS.library, DIRS.references],
  [DIRS.library, DIRS.pastWork],
  [DIRS.library, DIRS.moodboards],
  [DIRS.decks],
  [DIRS.inbox],
  [DIRS.projects],
];

/**
 * Review status → readable folder. One map for local folders and Drive.
 * Local: versions/<folder>/, Final in final/. Drive: the numbered project folder.
 */
export const STATUS = {
  new: { local: 'generated', drive: 'working' },
  selected: { local: 'selected', drive: 'selected' },
  refine: { local: 'refine', drive: 'selected' },
  submitted: { local: 'submitted', drive: 'submitted' },
  rejected: { local: 'rejected', drive: 'rejected' },
  approved: { local: null, drive: 'final' }, // Final → final/
};
export const statusLocalFolder = (status) => STATUS[status]?.local ?? STATUS.new.local;
export const statusDriveKey = (status) => STATUS[status]?.drive ?? STATUS.new.drive;
/** Every readable version folder name (for pruning and checks). */
export const VERSION_FOLDERS = Object.values(STATUS).map((s) => s.local).filter(Boolean);

/** Drive's numbered project folders (a team pack can rename them). */
export const DRIVE_PROJECT_FOLDERS = { working: '01_Generated', rejected: '02_Rejected', selected: '03_Selected', submitted: '04_Submitted', final: '05_Final', decks: '06_Review Decks' };

export const clientDir = (slug) => path.join(paths().clients, slug);
export const projectDir = (client, project) => path.join(clientDir(client), DIRS.projects, project);

/** Paths inside a client folder. */
export const layout = {
  /** A dated copy of a client folder made before a migration (workspace backups/, gitignored). */
  backup: (name) => path.join(paths().workspace, DIRS.backups, name),
  clientYaml: (c) => path.join(clientDir(c), FILES.client),
  organised: (c) => path.join(clientDir(c), FILES.organised),
  clientArchive: (c) => path.join(clientDir(c), DIRS.archive),
  brandDir: (c) => path.join(clientDir(c), DIRS.brand),
  brand: (c) => path.join(clientDir(c), DIRS.brand, FILES.brand),
  notes: (c) => path.join(clientDir(c), DIRS.brand, DIRS.notes),
  logos: (c) => path.join(clientDir(c), DIRS.brand, DIRS.logos),
  products: (c) => path.join(clientDir(c), DIRS.products),
  product: (c, slug) => path.join(clientDir(c), DIRS.products, slug),
  productYaml: (productDir) => path.join(productDir, FILES.product),
  productGroups: (c) => path.join(clientDir(c), DIRS.products, DIRS.productGroups),
  productGroup: (c, slug) => path.join(clientDir(c), DIRS.products, DIRS.productGroups, slug),
  product3d: (c, slug) => path.join(clientDir(c), DIRS.products, slug, DIRS.threeD),
  library: (c) => path.join(clientDir(c), DIRS.library),
  referencesDir: (c) => path.join(clientDir(c), DIRS.library, DIRS.references),
  references: (c) => path.join(clientDir(c), DIRS.library, DIRS.references, FILES.references),
  pastWorkDir: (c) => path.join(clientDir(c), DIRS.library, DIRS.pastWork),
  pastWork: (c) => path.join(clientDir(c), DIRS.library, DIRS.pastWork, FILES.pastWork),
  boards: (c) => path.join(clientDir(c), DIRS.library, DIRS.moodboards),
  boardDir: (c, slug) => path.join(clientDir(c), DIRS.library, DIRS.moodboards, slug),
  board: (c, slug) => path.join(clientDir(c), DIRS.library, DIRS.moodboards, slug, FILES.board),
  decks: (c) => path.join(clientDir(c), DIRS.decks),
  deck: (c, slug) => path.join(clientDir(c), DIRS.decks, slug),
  deckYaml: (deckDir) => path.join(deckDir, FILES.deck),
  deckSlides: (deckDir) => path.join(deckDir, FILES.slides),
  deckComments: (deckDir) => path.join(deckDir, FILES.comments),
  deckFullText: (deckDir) => path.join(deckDir, FILES.fullText),
  inbox: (c) => path.join(clientDir(c), DIRS.inbox),
  inboxNotes: (c) => path.join(clientDir(c), DIRS.inbox, FILES.inboxNotes),
  projects: (c) => path.join(clientDir(c), DIRS.projects),

  // project
  projectYaml: (c, p) => path.join(projectDir(c, p), FILES.project),
  projectBrief: (c, p) => path.join(projectDir(c, p), FILES.brief),
  sections: (c, p) => path.join(projectDir(c, p), FILES.sections),
  renumber: (c, p) => path.join(projectDir(c, p), FILES.renumber),
  sectionRefs: (c, p, section) => path.join(projectDir(c, p), DIRS.references, section),
  directions: (c, p) => path.join(projectDir(c, p), DIRS.directions),
  groupDirection: (c, p, slug) => path.join(projectDir(c, p), DIRS.directions, `${slug}.yaml`),
  looks: (c, p) => path.join(projectDir(c, p), DIRS.looks),
  progress: (c, p) => path.join(projectDir(c, p), DIRS.progress),
  projectConcepts: (c, p) => path.join(projectDir(c, p), DIRS.concepts),
  projectArchive: (c, p) => path.join(projectDir(c, p), DIRS.archive),
  projectSub: (c, p, name) => path.join(projectDir(c, p), name),
  /** Images made with no asset folder to go to. */
  projectVersions: (c, p, status) => path.join(projectDir(c, p), DIRS.versions, statusLocalFolder(status)),
  records: (c, p) => path.join(projectDir(c, p), DIRS.records),
  generations: (c, p) => path.join(projectDir(c, p), DIRS.records, DIRS.generations),
  generation: (c, p, id) => path.join(projectDir(c, p), DIRS.records, DIRS.generations, `${id}.yaml`),
  review: (c, p) => path.join(projectDir(c, p), DIRS.records, FILES.review),
  batches: (c, p) => path.join(projectDir(c, p), DIRS.records, DIRS.batches),
  batch: (c, p, id) => path.join(projectDir(c, p), DIRS.records, DIRS.batches, `${id}.yaml`),
  promptReads: (c, p) => path.join(projectDir(c, p), DIRS.records, FILES.promptReads),

  // concepts: projects/<p>/concepts/<slug>/concept.yaml (+ references/, video/)
  concept: (c, p, slug) => path.join(projectDir(c, p), DIRS.concepts, slug),
  conceptYaml: (conceptDir) => path.join(conceptDir, FILES.concept),
  conceptReferences: (conceptDir) => path.join(conceptDir, DIRS.references),
  conceptVideo: (conceptDir) => path.join(conceptDir, DIRS.video),

  // asset (by its folder: assets can sit in a group folder)
  /** The asset's record: asset.yaml, or deliverable.yaml for an asset made before it (kept in place). */
  assetYaml: (assetDir) => {
    const legacy = path.join(assetDir, FILES.assetLegacy);
    return fs.existsSync(legacy) && !fs.existsSync(path.join(assetDir, FILES.asset)) ? legacy : path.join(assetDir, FILES.asset);
  },
  assetVideo: (assetDir) => path.join(assetDir, DIRS.video),
  assetBrief: (assetDir) => path.join(assetDir, FILES.brief),
  assetDirection: (assetDir) => path.join(assetDir, FILES.direction),
  assetReferences: (assetDir) => path.join(assetDir, DIRS.references),
  assetVersions: (assetDir, status) => (status === undefined ? path.join(assetDir, DIRS.versions) : status === 'approved' ? path.join(assetDir, DIRS.final) : path.join(assetDir, DIRS.versions, statusLocalFolder(status))),
  assetFinal: (assetDir) => path.join(assetDir, DIRS.final),
  assetConcepts: (assetDir) => path.join(assetDir, DIRS.concepts),
  assetExperiments: (assetDir) => path.join(assetDir, DIRS.experiments),
  assetWork: (assetDir, ...sub) => path.join(assetDir, DIRS.work, ...sub),
  asset3d: (assetDir) => path.join(assetDir, DIRS.threeD),
  deliverable3d: (assetDir) => path.join(assetDir, DIRS.threeD), // old name, kept for callers
  scene: (assetDir) => path.join(assetDir, DIRS.threeD, FILES.scene),
  renders: (assetDir) => path.join(assetDir, DIRS.threeD, DIRS.renders),
  textures: (assetDir) => path.join(assetDir, DIRS.threeD, DIRS.textures),
  hdri: (assetDir) => path.join(assetDir, DIRS.threeD, DIRS.hdri),
  web3d: (assetDir) => path.join(assetDir, DIRS.threeD, DIRS.web),
};

/**
 * Relative paths inside a client folder, for the readable tree (organise) and Drive mirroring.
 * Same shapes as `layout`, joined with "/" so they work as manifest keys on every platform.
 */
const j = (...parts) => parts.filter((p) => p !== undefined && p !== null && p !== '').join('/');
export const rel = {
  productFile: (slug, kind, name, { group = false } = {}) => j(DIRS.products, group ? DIRS.productGroups : null, slug, kind === 'cutout' ? DIRS.cutouts : DIRS.photos, name),
  logo: (name) => j(DIRS.brand, DIRS.logos, name),
  reference: (subject, name) => j(DIRS.library, DIRS.references, subject, name),
  pastWork: (subject, name) => j(DIRS.library, DIRS.pastWork, subject, name),
  board: (slug, name) => j(DIRS.library, DIRS.moodboards, slug, name),
  project: (p) => j(DIRS.projects, p),
  sectionRef: (p, section, name) => j(DIRS.projects, p, DIRS.references, section, name), // projects not yet migrated
  conceptRef: (p, slug, name) => j(DIRS.projects, p, DIRS.concepts, slug, DIRS.references, name),
  /** An asset's (or, with no asset folder, the project's) readable files. `assetRel` is the asset folder inside the project, or null. */
  assetRef: (p, assetRel, name) => j(DIRS.projects, p, assetRel, DIRS.references, name),
  deckVisual: (p, assetRel, name) => j(DIRS.projects, p, assetRel, DIRS.versions, name),
  version: (p, assetRel, status, name) => (status === 'approved' ? j(DIRS.projects, p, assetRel, DIRS.final, name) : j(DIRS.projects, p, assetRel, DIRS.versions, statusLocalFolder(status), name)),
};

/** Cache and personal-state files (rebuildable or per person). */
export const cache = {
  driveIndex: (client) => path.join(paths().cache, 'drive', `${client}.jsonl`),
  driveDir: () => path.join(paths().cache, 'drive'),
  driveFetched: () => path.join(paths().cache, 'drive', 'fetched.json'),
  drivePushed: () => path.join(paths().cache, 'drive', 'pushed.json'),
  driveSync: () => path.join(paths().cache, 'drive', 'sync.json'),
  runs: () => path.join(paths().cache, 'runs.jsonl'),
  deckPptx: (deck) => path.join(paths().cache, DIRS.decks, `${deck}.pptx`),
};

// ---- names ----

/** Asset codes are compared without regard to case. */
export const sameCode = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
/** The code part of an asset folder name ("ABC001-hero-serum" → "ABC001"). */
export const codeOf = (folder) => String(folder).match(/^([A-Za-z0-9]+)/)?.[1] ?? folder;
/** A group folder: two digits, then "_" ("01_Working"); older folders have a space or "-" ("01 Working"). */
export const GROUP_FOLDER = /^\d{2}[ _-]/;
/** "01_Working" (or "01 Working") → "Working"; "03_Not-Ours" → "Not Ours". */
export const groupLabel = (folder) => String(folder).replace(/^\d{2}[ _-]+/, '').replace(/-/g, ' ').trim() || String(folder);
/** Group names compared without case, spaces, "_" or "-". */
export const sameGroup = (a, b) => String(a).toLowerCase().replace(/[\s_-]+/g, '') === String(b).toLowerCase().replace(/[\s_-]+/g, '');
/** A code prefix: 1–6 capital letters. */
export const CODE_PREFIX = /^[A-Z]{1,6}$/;
/** "Acme Beauty" → "ACM" (letters only): the default prefix for a client's asset codes. */
export const prefixFromName = (name) => (String(name ?? '').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'A');
/** "ABC", 7 → "ABC007". */
export const assetCode = (prefix, n) => `${prefix}${String(n).padStart(3, '0')}`;
/** "Working", 1 → "01_Working". No spaces in folder names: spaces inside a group name become "-". */
export const groupFolder = (n, group) => `${String(n).padStart(2, '0')}_${String(group).trim().replace(/\s+/g, '-')}`;
