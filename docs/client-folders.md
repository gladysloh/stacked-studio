# Client folders

Each client is one folder in `clients/`. It's private: never in Git, and shared only through the team's Drive. Everything about the client lives here, in folders named for people.

**You never make these folders yourself.** The studio makes each one the first time it's needed, and `studio check` tells you when something is out of place. Every path comes from `core/layout.mjs`; the rules behind them are in [architecture.md](architecture.md).

```
clients/<client>/
├── client.yaml                Who the client is, plus links: Drive folder, decks, Figma, Pinterest, competitors
├── brand/
│   ├── brand.md               The approved brand rules (palette, type, tone, do's and don'ts). The studio follows these.
│   ├── notes/                 Drafts and unverified notes (from decks, feedback, research). Hints, not rules.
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
├── _archive/                  Old exports. The studio doesn't read it.
└── projects/<project>/        One per brief, e.g. summer-launch
    ├── project.yaml           Name, deck links, `groups` (the deck's asset groups, in order), `code_prefix` for new asset codes
    ├── brief.md               The project brief
    ├── concepts/<concept>/    An idea several assets share (a deck section, or a direction you explored)
    │   ├── concept.yaml       name, status (proposed, chosen, dropped), idea, source (deck, studio, person), assets, refs
    │   ├── concept.md         The full write-up, when there is one
    │   ├── references/        Its mood and overview images
    │   └── video/             Treatment and shot list, when the concept is a film
    ├── sections.yaml          The deck's sections (the review deck still reads it; each section is also a concept)
    ├── renumber.yaml          When the working deck renumbered its assets
    ├── references/<section>/  Mood images shared by a deck section
    ├── directions/  looks/    Creative directions and looks shared by several assets
    ├── progress/YYYY-MM-DD.md The day's working log
    ├── NN <group>/<CODE>-<name>/  One asset, in its group folder, e.g. 01 Working/ABC001-night-serum-hero
    │   ├── asset.yaml         code, title, group, concept, products, deck images, review notes, rounds
    │   │                      (assets made before asset.yaml keep the name deliverable.yaml: same fields)
    │   ├── brief.md           What this asset must say and show
    │   ├── direction.yaml     Its creative direction, when developed
    │   ├── references/        The studio's copies of this asset's own references
    │   ├── versions/          Every image made for it, by status: generated/ selected/ refine/ submitted/ rejected/ (and deck-NN from the deck)
    │   ├── final/             Final (client-approved) images only
    │   ├── 3d/                Its 3D scene (see "3D work")
    │   └── work/              Your own files: trials, composites, layout boxes, prompts, round references. The studio never writes here.
    ├── _archive/<CODE>-<name>/  Assets dropped from the deck
    └── _records/              The studio's history: every version's prompt, settings and approvals. Don't edit.
clients/_scratch/              Work without a client, same layout (projects/scratch/ by default)
```

## What happens when you work

| You | The studio |
|---|---|
| Name a brand it doesn't know | Asks once, then makes the client folder (`client_new`) |
| Name a new project | Makes `projects/<project>/` |
| Explore an idea | Makes `concepts/<concept>/` (proposed); your pick becomes chosen |
| Make an image without an asset code | Makes the next asset (`<PREFIX>001`, `<PREFIX>002`…) in `01 Working/`, linked to the concept, and saves v1 |
| Make an image for an asset code that doesn't exist | Refuses, and suggests the closest codes. Nothing is written. |
| Regenerate, edit, upscale or adapt a version | Saves the next version (v2, v3…) in the same asset, with the version it came from |
| Change a version's status | Moves its copy between `versions/<status>/` and `final/`; Drive follows in the background |
| Change an asset's `group:` | Moves the whole asset folder to that group folder |
| Drop images in `inbox/` | Files each one (product photo, reference, past work, an asset's reference) |

**One copy per image.** Each image has one readable copy, in the place that owns it: its product, its version folder, the asset that uses it, the concept or section several assets share, or the library. Everywhere else points to it by id. The originals are in `media/` (by hash), and the copies take no extra disk space on a Mac.

**Groups are folders that follow a field.** Asset folders sit in numbered group folders (`01 Working/`, `02 Approved/`, `03 Other/`, numbered by project.yaml `groups`) so the grouping shows in Finder. The record is `group:` in the asset's record: change it and the next organise moves the whole folder (relative paths inside, like Blender textures in `3d/`, keep working).

**Names:** lowercase with hyphens for everything the studio makes; codes in capitals; asset folders `<CODE>-<name>` (the name at most 40 characters, cut on a word); a leading `_` marks folders the studio keeps for itself or archives.

## Checking and tidying

- `studio check [client]` (also the `folders_check` tool, and a line in `studio doctor`) lists anything out of place, each with its fix: assets in the wrong group folder, your files inside the studio's folders, images with no asset, metadata in the wrong shape, missing or duplicate copies, leftovers.
- `studio check --fix` applies only the safe fixes (leftovers, copies, group folders). It never moves or deletes your own files.
- `studio migrate <client>` brings a client made before this layout in line. It's a dry run unless you add `--apply`, which first copies the whole client folder to `backups/`.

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

`3d/` is yours like `work/`: the studio never moves files in it. Keep a scene's files where they are once made, because Blender finds textures by their place next to the `.blend` file. Move the whole asset folder instead (that keeps working).

## Three kinds of things

- **The record:** `.yaml`, `.md` and `.jsonl` files. These are the truth. You can read them, and edit briefs, brand rules and notes freely. Don't edit `_records/`.
- **Images:** readable copies of every recorded image, placed where you'd expect them. The studio rebuilds them from the record (`organise_folders`), so renaming or deleting one loses nothing.
- **Your own files:** anything in `work/` and `3d/`, and anything you add elsewhere. The studio never moves, renames or deletes them; `studio check` only suggests where they belong.

## Why an inbox?

The studio only knows about an image once it's recorded: which product it is, the exact label text, what it shows, which asset it's for. The inbox is the one place to drop images without deciding any of that yet:

1. Drop images into `inbox/` (Finder, or the Workbench upload).
2. Click **Organise with agent** (or ask your agent). Each image is looked at and filed: a product photo with its label text, a reference with tags, past work, or an asset's reference.
3. They then appear in the right folders, are searchable, and can be used in prompts.

A file you put straight into an asset's `work/` folder stays yours: the studio doesn't record it, but you can pass it as an image input by its path.

## First run: a new brand from scratch

1. "I have a brand called Abc" → the studio asks once, then makes `clients/abc/` with `client.yaml` and an empty `brand/brand.md`.
2. "Make a hero shot of the night serum on wet stone" → `projects/scratch/` (or the project you name), a new asset `01 Working/ABC001-night-serum-on-wet-stone/`, and its v1 in `versions/generated/`.
3. "Make the light softer" → v2 in the same folder, linked to v1.
4. "Select v2" → its copy moves to `versions/selected/`. "Approve it" → `final/`.
5. "Let's explore three ideas for the launch" → `concepts/<idea>/` for each, proposed; the one you pick becomes chosen, and the images made for it are new assets linked to it.
