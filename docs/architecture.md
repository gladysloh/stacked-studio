# Folder architecture

How stacked-studio stores everything on disk, and the rules the core follows to create, reuse, version and check folders. People never need to make a folder by hand: the studio creates each one the first time it's needed. Every tool, agent and app uses the same rules, because they live in the core, not in skills.

> **Status:** phases 1–5 are built and the existing clients are migrated. The day-to-day layout is in [client-folders.md](client-folders.md). Deck sections are concepts (the review deck reads them), and product groups are sets in `products/`. Not done, on purpose: deck visuals stay `versions/deck-NN` (an asset can have several, and version file names are kept as they are), and `directions/` and `looks/` are still separate files.

## Principles

1. **Files are the truth, readable by people.** Every folder can be understood in Finder without the studio.
2. **One place for each thing.** Each fact and each image has one home; everything else points to it.
3. **The core decides paths.** One module builds every path and one module creates every folder. Tools never invent locations.
4. **Created on demand.** A brand, project, concept or asset gets its folder the first time someone works on it.
5. **Studio-owned and person-owned folders are separate.** The studio never touches your own files, and you never need to put files in the studio's folders.

## The tree

```
stacked-studio/                       STUDIO: shared by every client
  skills/ pipelines/ agents/ shots/     public: capabilities and the shot vocabulary
  core/ apps/ py/ bin/ docs/            public: code
  team/                                 private: the team pack (models, spending caps, Drive root)
  media/<ab>/<sha>.<ext>                private: every image and binary, stored once by content
  .cache/                               private, rebuildable: search index, Drive state, downloaded decks
  clients/<client>/                     CLIENT

clients/<client>/
  client.yaml                           name, links (Drive, decks), default code prefix
  brand/
    brand.md                            approved brand rules (only the person promotes to here)
    notes/                              drafts the studio learns while working
    logos/                              logos
  products/<product>/                   one folder per product or product set
    product.yaml                        label text, locked shape description, kind (product | set), includes (for sets), 3D model
    photos/                             packshots and cutouts
    3d/                                 the product's 3D model: <product>.blend/.glb, views/, source/, archive/
  library/
    references/<subject>/               client-wide references
    past-work/<subject>/                the client's past campaigns
    moodboards/<board>/                 client-wide boards
  decks/<deck>/                         imported deck text and comments (mirror of Google Slides)
  inbox/                                drop new files here; the studio files them
  projects/<project>/                   PROJECT
  _archive/

clients/<client>/projects/<project>/
  project.yaml                          name, code prefix, groups, links
  brief.md                              the project brief
  concepts/<concept>/                   CONCEPT
    concept.yaml                        name, status, idea, direction, look, references, source
    references/                         the concept's own references and board images
    video/                              treatment and shot list, when the concept is a film
  NN <Group>/<CODE>-<slug>/             ASSET, in its group folder (01 Working, 02 Approved, 03 Other)
    asset.yaml                          code, title, group, concept, products, brief, files, review notes, rounds
    brief.md                            a readable view of asset.yaml (generated)
    direction.yaml                      this asset's direction (on top of its concept's)
    references/                         references owned by this asset
    versions/<status>/<CODE>-v<N>.<ext> every version: generated, selected, refine, submitted, rejected
    final/<CODE>-v<N>.<ext>             Final versions (the client signed off)
    3d/                                 scene.json, renders/, scene/ (Blender file and textures), archive/
    video/                              this asset's storyboard or treatment
    work/                               your own files: retouches, trials, notes; the studio never writes here
  progress/YYYY-MM-DD.md                the daily log
  _records/                             the history, never edited: generations/, review.jsonl, batches/, prompt_reads.jsonl
  _archive/                             dropped assets and concepts
```

## What each level is for

| Level | Holds | Never holds |
|---|---|---|
| Studio | Code, skills, the shot vocabulary, team defaults, the media store, caches | Anything about a client |
| Client | Brand rules, products and their 3D models, client-wide references and boards, imported decks, the inbox | A project's references, concepts or images |
| Project | The brief, concepts, assets, history and daily log | Brand rules or product models (it points to them) |
| Concept | One creative idea shared by one or more assets: its direction, look (light and colours) and references. A deck section is a concept. | Generated images (those belong to assets) |
| Asset | One deliverable: its brief, direction, references, versions, finals, 3D scene, storyboard and your own work | Copies of shared things such as product models or concept references |
| Version | One image made for an asset: a record in `_records/generations/` and a readable copy | — |

## Identity: concept, asset or version?

| Thing | Identified by | Created when |
|---|---|---|
| Client | A slug of its name (`acme`) | Someone names a brand the studio doesn't know (after one confirmation). With no client, work goes to `_scratch`. |
| Project | A slug of its name | It's first named. With no project, work goes to the client's `scratch` project. |
| Concept | A slug of its name, unique in the project | `concept_new`, concept work, a deck section on import, or a generation naming a new concept (status `proposed`). |
| Asset | Its code (`ABC001`) | `asset_new`, deck import, brief intake, or a generation with no asset code (the studio gives it the next code). |
| Version | Its asset and a running number (`ABC001 v7`) | Every image made for the asset. |

**Rules:**
- **Asset codes.** Deck codes are kept. Otherwise the studio assigns `<prefix><NNN>`, using the project's prefix (or the client's default). Codes are stored upper-case and compared without regard to case.
- **An unknown code is an error**, with suggestions. Nothing is written, so an image can never land without an asset.
- **Versions run per asset:** `v1 … vN`. The deck's current visual is `v0`.
- **Revisions stay in the asset.** Regenerate, edit, upscale, new direction and format adaptation all add the next version to the same asset. Each version records `based_on` (the version it came from). Its `kind` says how it was made (`image` for a new or regenerated image, `edit`, `upscale`, `branch`); an adapt is a `branch` with a new aspect.
- **What makes a new asset:** only `asset_new`, or generating with no asset code.
- **Products** are never copied into assets. An asset lists its product slugs, and the studio reads them from `products/`.

## Rules the core enforces

1. **One module owns paths.** `core/layout.mjs` holds:
   - every path builder;
   - the list of reserved folder names;
   - the status → folder map, used for local folders and Drive alike;
   - the naming functions.

   A test fails if a path literal (such as `'asset.yaml'`, `'versions'` or `'3d'`) appears anywhere else in core, apps or scripts.
2. **One module creates things.** The creation functions are `ensureClient`, `ensureProject`, `ensureConcept`, `ensureAsset`, `nextVersion` and `saveArtifact(kind, target)`. Every tool calls them, and no tool makes folders itself.

   Where `saveArtifact` puts each kind of output:

   | Output | Goes to |
   |---|---|
   | Product 3D model | `products/<p>/3d/` |
   | 3D Studio scene and renders | `<asset>/3d/` |
   | Storyboard or treatment | `<asset>/video/` or `concepts/<c>/video/` |
   | Moodboard | the concept, or `library/moodboards/` when client-wide |
   | Checks and comparisons | `_records/` |
3. **Every metadata file has a schema.** This covers `client.yaml`, `project.yaml`, `concept.yaml`, `asset.yaml`, `product.yaml`, boards and scenes. Writes are atomic, and a write that doesn't fit the schema fails.
4. **One readable home per image.** The owner decides where an image lives:
   - the asset, if one asset uses it;
   - the concept, if a concept owns it;
   - otherwise the client library.

   Every other place stores the image's id. `organise_folders` builds the readable copies from these records and never makes a second copy.
5. **Studio-owned and person-owned folders.**
   - The studio writes only in `versions/`, `final/`, `references/`, `photos/`, `logos/`, `brief.md` and `_records/`.
   - `work/`, `3d/` and `brand/notes/` belong to the person, and the studio never moves files inside them. Blender finds textures by their place.
6. **Naming.**
   - Folder and file names are lowercase with hyphens, at most 40 characters, cut on a word.
   - Codes are upper-case.
   - Group folders are the one deliberate exception, `NN Title` (`01 Working`), so they read well in Finder.
   - Version files are named `<CODE>-v<N>[-<i>].<ext>`.
   - Archives are always called `archive/`.
   - Dates are written `YYYY-MM-DD`.
   - The code and the docs say "asset", the same word people use.
7. **Validation.** `folders_check` (`studio check`, also run by `studio doctor`) reports, with the fix for each problem:
   - assets in the wrong group folder;
   - your own files inside studio-owned folders;
   - your files using the studio's naming pattern;
   - versions with no asset, or with an unknown code;
   - metadata that doesn't fit its schema;
   - duplicate copies;
   - junk (`.blend1`, `.DS_Store`, `__pycache__`).

   `--fix` applies only the safe fixes.
8. **Drive mirrors the same tree:** client → project → status folder → `<CODE>-<slug>`, with the same status names as local.

## What happens as you work

| You say or do | The studio does |
|---|---|
| "I have a brand called Acme" | Creates `clients/acme/` with the whole tree and a `brand.md` template |
| "New project: spring launch" / the first image for it | Creates `projects/spring-launch/` with a code prefix |
| "Let's explore some concepts" | Creates `concepts/<name>/` for each idea (status `proposed`) |
| Generate an image with no asset named | Creates the next asset (`01 Working/ABC004-<title>/`), linked to the concept, and saves v1 |
| Regenerate, edit, upscale or adapt an asset's image | Saves the next version in that asset, with `based_on` |
| Generate for a code that doesn't exist | Stops and suggests the closest codes; nothing is written |
| Build a product model | `products/<product>/3d/` |
| Set up a shot in the 3D Studio | `<asset>/3d/scene.json` and `3d/renders/` |
| Write a storyboard or treatment | `<asset>/video/` (or the concept's, when it covers several assets) |
| Drop files in `inbox/` | Files each one into products, the library, a concept or an asset |
| Mark a version Selected, Final or Rejected | Moves its copy between `versions/<status>/` and `final/`; Drive follows in the background |

## Walkthroughs

**A new brand from scratch.**
1. "I have a brand called Acme; make a hero image of our serum on wet stone."
   - The studio asks once, then creates `clients/acme/`.
2. "Here's the packshot."
   - It's filed to `products/serum/photos/`, with `product.yaml`.
3. No project is named, so the image goes to `projects/scratch/`, and no asset code is given.
   - The studio creates `01 Working/ABC001-serum-wet-stone/`.
   - v1 lands in `versions/generated/ABC001-v1.png`.
4. "Make the light softer" gives v2 in the same folder, with `based_on: v1`.

**A deck import with 20 assets in 4 sections.**
1. Each section becomes `concepts/<section>/`, with its mood images in `concepts/<section>/references/`.
2. Each asset gets `NN <Group>/<CODE>-<title>/`, with `asset.yaml` linked to its concept.
3. The deck's current visual becomes `v0`.
4. A reference used by one asset lives in that asset. One shared by a section lives in the concept. One used across the brand lives in the library. Each is stored once.

**Regenerating an approved asset and adapting it to 9:16.**
1. Regenerating ABC001 (Final at v5) makes v6 in `versions/generated/`, with `based_on: v5`.
2. The 9:16 adapt of v5 is v7 (`kind: adapt`, aspect 9:16) in the same asset.
3. When the client signs it off, v7 moves to `final/ABC001-v7.png`.

## Migration phases

Each phase is approved before it starts.

1. **Foundation.** *(done: `core/layout.mjs`, `core/schemas.mjs`, creation functions in `core/workspace.mjs`, enforced by `test/layout.test.mjs`)*
   - `core/layout.mjs`, the creation functions, the schemas, and the path-literal test.
   - Every writer moved onto them: organise, inbox, products, directions, records, batches, sections, deck import, review deck, Drive, the 3D Studio and stage apps.
2. **Identity.** *(done: `concept_new`, `concept_list`, `asset_new`, `client_new`; `asset.yaml`; per-asset versions with `based_on`; unknown codes refused in `image_generate`, batches and inbox filing; `test/identity.test.mjs`. Deck sections become concepts in phase 4.)*
   - Concepts and `asset.yaml` (`deliverable.yaml` is still read).
   - Per-asset versions with `based_on`, and the unknown-code error.
   - `client_new`, `concept_new` and `asset_new`, and automatic assets.
3. **One home per image** in `organise_folders`, plus `folders_check` / `studio check`. *(done: on for new clients (`client.yaml readable: one_home`); existing clients switch in phase 4, after their path references become image ids. `studio check` also runs in `studio doctor`; `test/check.test.mjs`.)*
4. **Migrating existing clients.** *(built: `studio migrate <client>` is a dry run; `--apply` clones the client to `backups/` first. Done so far: record pointers → image ids, deck sections → concepts, `experiments/` and your files in studio folders → `work/`, leftovers, one copy per image. Still to do: product groups → sets, deck-NN → v0.)* A dry run with a report and a backup comes first. Then:
   - sections, directions and looks become concepts;
   - product groups become sets;
   - experiments and prompts move to `work/`;
   - deck copies become `v0`;
   - duplicate copies are removed.
5. **Docs and skills.** *(done)* `client-folders.md`, `AGENTS.md` and the skills describe this behaviour instead of instructing it, plus a first-run walkthrough.
