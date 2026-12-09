# Client folders

> This page describes the **current** layout. The target architecture, and the rules the core will enforce, are in [architecture.md](architecture.md). This page is replaced when that migration is done.

Each client is one folder in `clients/`. It's private: never in Git, and shared only through the team's Drive. Everything about the client lives here, in folders named for people. This page is the one description of the layout; the code reads it from `layout` in `core/workspace.mjs`.

```
clients/<client>/
├── client.yaml                Who the client is, plus links: Drive folder, decks, Figma, Pinterest, competitors
├── brand/
│   ├── brand.md               The approved brand rules (palette, type, tone, do's and don'ts). The studio follows these.
│   ├── notes/                 Drafts and unverified notes (from decks, feedback, research). Hints, not rules. history/ keeps earlier versions.
│   ├── logos/
│   └── assets/                Other brand material: patterns, textures, fabric swatches
├── products/                  Shared by every project
│   ├── <product>/
│   │   ├── product.yaml       Exact name, label text, the locked description, real size (model_3d.size_mm)
│   │   ├── photos/  cutouts/  Packshots to use as product inputs
│   │   └── 3d/                The product's 3D model (see "3D work")
│   └── _groups/<group>/       Duos, trios, line-ups: shots with several products together
├── library/                   Shared by every project
│   ├── references/<subject>/  Other people's images to learn from, sorted by subject and tagged (angle, light, layout…)
│   ├── past-work/             The client's own finished campaigns
│   └── moodboards/<board>/    Research boards (board.yaml + images), one folder each
├── decks/<deck>/              Google Slides decks: slide text, speaker notes, every comment thread
├── inbox/                     New images waiting to be sorted (see below)
├── _archive/                  Old exports and migration logs. The studio doesn't read it.
└── projects/<project>/        One per brief, e.g. summer-launch
    ├── project.yaml           Name, deck links, and `groups` (the deck's asset groups, in order)
    ├── brief.md               The project brief
    ├── sections.yaml          Which deck section each asset belongs to
    ├── renumber.yaml          When the working deck renumbered its assets
    ├── references/<section>/  Mood and overview images shared by a section of the deck, stored once
    ├── directions/<group>.yaml  A creative direction shared by a group of assets
    ├── looks/<look>.yaml      A shared look (sky, sea, light) applied to several assets
    ├── progress/YYYY-MM-DD.md The day's working log
    ├── versions/generated/    Images made for the project but not for one asset (managed by the studio)
    ├── NN <group>/<CODE>-<name>/  One per deliverable in its group folder, e.g. 01 Working/ABC001-night-serum-hero
    │   ├── deliverable.yaml   Code, `group` (Working, Approved, Other…), messaging, deck images
    │   ├── brief.md           What this asset must say and show
    │   ├── direction.yaml     Its creative direction, when developed
    │   ├── references/        Inspiration from the deck (mood, lighting, overview); round-N/ for a round's references
    │   ├── concepts/          Concept write-ups
    │   ├── versions/          Every image made for it: deck-NN (earlier rounds) and, by status, generated/ selected/ refine/ submitted/ rejected/
    │   ├── final/             Final (client-approved) images only
    │   ├── 3d/                Its 3D scene (see "3D work")
    │   └── experiments/<topic>/  Test runs and their prompts, kept for reference
    ├── _archive/<CODE>-<name>/  Assets dropped from the deck
    └── _records/              The studio's history: every version's prompt, settings and approvals. Don't edit.
clients/_scratch/              Work without a client, same layout (projects/scratch/ by default)
```

**Shared or per asset?** Anything more than one asset uses lives one level up: product models in `products/`, a section's mood images in `projects/<p>/references/<section>/`, looks and group directions in the project. An asset points to them in its `deliverable.yaml` or `scene.json`; it doesn't keep a copy.

**Groups are folders that follow a field.** Asset folders sit in numbered group folders inside the project (`01 Working/`, `02 Approved/`, `03 Other/`, numbered by project.yaml `groups`) so the grouping shows in Finder. The record is `group:` in each `deliverable.yaml`: change it and the next organise moves the whole asset folder (relative paths inside, like Blender textures in `3d/`, keep working). An asset with no `group:` stays where it is.

**Names:** lowercase with hyphens for everything the studio makes; asset folders `<CODE>-<name>` (the name at most 40 characters); versions of a hand-made file end in `-v1`, `-v2`…; a leading `_` marks folders the studio keeps for itself or archives. No spaces.

## 3D work

A product's model is made once and used by every scene, so it lives with the product. A scene belongs to one asset.

```
products/<product>/3d/
├── <product>-vN.blend / .glb / -args-vN.json   One file per version (variants as -closed, -opened…)
├── views/ (or views-vN/)                       Check renders next to the packshot
└── archive/                                    Versions no longer used

projects/<p>/NN <group>/<CODE>-<name>/3d/
├── scene.json                 The 3D Studio's set (products are linked from products/, never copied)
├── renders/  textures/  hdri/  Saved by the 3D Studio
├── scene/                     The current Blender scene: <code>-scene-vN.blend with its scene-args-vN.json, layout-vN.png, scripts/, prompts/
├── <topic>/                   Trials (lookdev, lighting…), one folder per topic; the chosen one marked chosen-…
└── archive/                   Earlier builds
```

Keep a scene's files where they are once made: Blender finds textures by their place next to the `.blend` file, so moving files inside `3d/` breaks them. Move the whole asset folder instead (that keeps working).

## Three kinds of things

- **The record:** `.yaml`, `.md` and `.jsonl` files. These are the truth. You can read them, and edit briefs, brand rules and notes freely. Don't edit `_records/`.
- **Images:** named copies of every recorded image, placed where you'd expect them. The originals are in `media/` (by hash), and the copies take no extra disk space on a Mac. The studio rebuilds them from the record (`studio run organise_folders '{"client":"<client>"}'`), so renaming or deleting one doesn't lose anything.
- **Your own files:** anything you add yourself (3D scenes, scripts, experiments) is never moved, renamed or deleted by the studio.

## Why an inbox?

The studio only knows about an image once it's recorded: which product it is, the exact label text, what it shows, which deliverable it's for. The inbox is the one place to drop images without deciding any of that yet:

1. Drop images into `inbox/` (Finder, or the Workbench upload).
2. Click **Organise with agent** (or ask your agent). Each image is looked at and filed: a product photo with its label text, a reference with tags, past work, or a deliverable's reference.
3. They then appear in the right folders, are searchable, and can be used in prompts.

If you already know where an image belongs, you can still drop it straight into that folder. The studio then treats it as your own file and won't touch it. It isn't recorded until it goes through the inbox.
