# stacked-studio — instructions for coding agents

stacked-studio is a local creative production toolkit: research, concepts, images, edits, product shots, video planning, format adaptations and review. You (Claude Code, Codex or another MCP client) are the interface. The studio gives you one MCP server (`stacked-studio`) and a library of skills. Read this file before doing anything here.

## How to work

1. **Find the capability.** Read `skills/studio/SKILL.md` first. It maps what the person wants to a skill. Then read that skill. Claude Code finds skills in `.claude/skills/` automatically. Other agents can call `studio_capabilities` to get the catalog, or a skill's full text by name.
2. **Start where the person is.** A prompt → make the image. An image plus a change → edit it. Don't make anyone go through research, a brief or concepts unless they ask for them.
3. **Client work:** call `client_context` first. The client's **working deck** (Google Slides, linked in `client.yaml`) is the source of truth for deliverables, messaging and comments: re-sync it before deliverable work, and when a local file disagrees with it, the deck wins. New images are always generated new (never by editing, unless the person explicitly asks for an edit) from a full written description plus the front product packshots as the only image inputs; the old visual and slide references are studied and described in words, not passed in: see "Making a deliverable's image" in `skills/studio/SKILL.md`. To regenerate with a change, take the version's exact prompt from its record, replace only the part that needs to change (in place, so it reads as a fresh prompt, with no appended corrections or negatives), and generate again with the same inputs and model. Follow the **approved** rules, use **source** items as the client's facts, and treat **draft** and **unverified** items as hints. Without a client, work goes to `clients/_scratch/`.
4. **Images only through the studio:** use `image_generate`, `image_edit`, `image_upscale` and `image_compare`. Never call image APIs directly or save images some other way, because only these tools record the history.
5. **Statuses are people's decisions.** A version is Needs review → **Selected** (the user: show it to the team) → the team's **Refine** (liked, needs changes; the next round starts from it) → **Submitted** (`submit`: sent to the client, waiting for feedback) → **Final** (`approve`: the client signed it off); **Rejected** is out of both decks, and **Reset** puts any of them back to Needs review. Set them with `review` only when the person says so.

## Tools (MCP `stacked-studio`, also `studio run <tool> '<json>'`)

| Tool | For |
|---|---|
| `studio_status` | Checks setup, keys, providers and spending |
| `studio_capabilities` | The skill catalog, or one skill's instructions |
| `client_list`, `client_context` | Clients and projects; the brand rules plus the relevant knowledge for a request |
| `client_new`, `concept_new`, `concept_list`, `asset_new` | Make a client (ask once first), a concept, or an asset (next free code, its group folder); each returns the existing one when it's already there |
| `search` | Keyword + semantic search over briefs, decks, comments, products, references, past images, and Drive files once they're indexed |
| `image_generate` | New images: text-to-image, references with roles (product, reference, style, person, layout), variations. Every image belongs to an asset: name its code, pass `based_on` to regenerate a version (same asset, next number), or leave both out for a new asset. Unknown codes are refused |
| `image_edit` | Changes to an image: mode `edit` makes the next version, mode `branch` starts a new direction |
| `batch_save`, `batch_get`, `image_batch` | Several deliverables at once: plan every prompt in one batch, approve once, make them in parallel (pipeline `deck-batch`) |
| `image_upscale`, `image_compare` | A bigger version; a side-by-side comparison with a prompt diff and the pick |
| `prompt_from_image` | Nano Banana + Gemini: Gemini 3.1 Pro reads 1–4 images and writes a prompt or description (no image made, a fraction of a cent, kept in `_records/prompt_reads.jsonl`) |
| `history`, `review` | Every version of an image; select, refine, submit, approve (Final), reject, reset, rate, like, comment |
| `review_notes` | An asset's "changes requested" list: list, add, mark done, remove (shown on the review deck and in the Workbench) |
| `review_deck`, `prune_rejected` | Keep the project's two decks up to date in place: `target: draft` (every version and round, rejected left out) and `target: team` (what the team should see now); `redraw: [codes]` touches only those assets; comments stay attached. Free disk space from rejected images kept on Drive |
| `drive_index`, `drive_fetch`, `drive_save` | The client's Google Drive folder: make it searchable, download a file once, save an image (link recorded) |
| `drive_project_folders`, `drive_push_versions`, `drive_push` | A project's Drive status folders (01_Generated … 06_Review Decks); upload versions not on Drive yet; mirror the readable folders (logos, products, library, final…) |
| `direction_seed`, `direction_get`, `direction_save`, `direction_approve` | An asset's (or a deck group's) creative direction in `direction.yaml`: start it from the deck, read it, change it, approve it |
| `inbox_list`, `inbox_file` | Images waiting in `inbox/`, and filing each one (product photo, reference, past work, an asset's reference) |
| `deck_import` | Import or re-sync a Google Slides deck: text, notes, every comment thread |
| `deck_import_file` | File a downloaded deck's (.pptx) images: asset slides → their deliverables, section mood/overview → the project's sections, the rest → library references |
| `sheet_read`, `sheet_write` | Shot lists and batch inputs from Google Sheets; write status and links back |
| `product_list`, `product_add` | The client's products: exact label text, photos and cutouts to use as `product` inputs |
| `qa_basics`, `qa_record` | Measured checks (format, resolution, brand palette), and saving a creative-qa review (verdict computed by a fixed rule) |
| `shot_library` | The shared vocabulary of angles, placements, poses, hands, lighting, surfaces, motion and framing, with the team's tagged examples |
| `research_plan`, `image_search` | Targeted reference searches per subject (product, model, texture…) and shot type; optional image-search key (Brave or SerpAPI) |
| `moodboard_save`, `reference_tag`, `pinterest_board` | Boards with downloaded references tagged by shot id; a public Pinterest board's pins (no login) |
| `adapt_plan` | Per-size plan for adapts: pixels, safe box, archetype, and resize / crop / recompose / Figma layout |
| `client_sync` | Two-way sync of a client with the team Shared Drive |
| `folders_check` | Checks client folders against the layout and says what to fix (`studio check`, also in `studio doctor`); `fix: true` applies only the safe fixes |
| `media_run` | Optional local Python tools (cutout, palette, image_info) |

## Setup ("Set up this studio for me")

1. Run `./setup.sh --dry-run`. It changes nothing. Tell the person in a few lines what it will do, and ask before going ahead.
2. Run `./setup.sh`. Add `--with-media` only if they want the Python media tools (this needs `uv`), and `--link-codex` for Codex (ask first, because it changes Codex's settings).
3. Claude Code asks the person to approve the `stacked-studio` server from `.mcp.json`. Tell them to approve it.
4. **Keys:** the person runs `studio keys set gemini` (or `fal`) **in their own terminal** and pastes the key at a hidden prompt. Teams share billing but give each person their own key. **Never ask for a key in chat, and never read, print or store one yourself.** Without a key, the studio makes free test images.
5. **A team pack:** `studio team import <team-pack.zip>`. **A client a teammate shared:** `studio client import <client.zip or Drive link>`.
6. **Google (optional):** the person runs `studio connect google` in their own terminal (browser sign-in). Setup for the team owner: `docs/google-setup.md`.
7. Report the final `studio doctor` result in plain words. If it lists client folders to look at, `studio check` gives the details.

## Clients (private: `clients/` is gitignored)

The layout and what each folder is for: `docs/client-folders.md`. The rules behind it: `docs/architecture.md`. In short:

```
clients/<client>/client.yaml, brand/{brand.md, notes/, logos/, assets/}, products/<product or set>/{product.yaml, photos/, cutouts/, 3d/}, library/{references, past-work, moodboards}, decks/, inbox/
clients/<client>/projects/<project>/project.yaml, brief.md, concepts/<concept>/{concept.yaml, references/} (deck sections are concepts), directions/, looks/, progress/, _archive/, _records/
clients/<client>/projects/<project>/NN_<group>/<CODE>-<name>/asset.yaml, brief.md, direction.yaml, references/, versions/, final/, 3d/, work/
```

- **The tools make every folder.** `client_new` (ask once first), `concept_new`, `asset_new`, or `image_generate` with no code (it makes the next asset). Never make client, project, concept or asset folders by hand, and don't move asset folders: change `group:` in the asset's record and `organise_folders` moves the folder.
- **The asset's record** is `asset.yaml`; assets made before it keep the name `deliverable.yaml` (same fields). Point at images by id (sha), not by path.
- **Yours vs the studio's:** the studio writes `references/`, `versions/`, `final/` and the readable copies; the person's own files (trials, composites, layout boxes, prompts, round references) go in the asset's `work/`, and 3D work in its `3d/`. Don't move files inside `3d/` (Blender finds textures by their place).
- Briefs, brand rules, notes and concept write-ups are plain files: read and write them directly. Never edit `_records/`, and only add approvals through `review`. New brand facts go into `brand/notes/` as drafts; only the person promotes them to `brand/brand.md`.
- Images live in `media/` by hash (private data, not a cache); each has one readable copy, rebuilt by `organise_folders`. New images people drop in `inbox/` get filed with the `organise-inbox` skill.
- `folders_check` (`studio check`) says what's out of place; `studio migrate <client>` brings an older client folder in line (dry run first).

## Cost
Real providers cost money: roughly $0.04–0.15 per image, and more at 4K. Explore at 1K. Say the cost before making more than 2 images at once, or anything at 2K or 4K. A daily cap (`studio config daily_cap_usd`) stops runaway spending. Never raise it unless the person asks.

## Rules for changing this repo
1. **This repo is public.** Never put client names, briefs, brand material, images, keys or personal paths into tracked files. Run `npm run check:private` before any commit; it must print `check-private: clean`.
2. **One core.** Every path comes from `core/layout.mjs`, and folders are created only by `core/workspace.mjs` (`ensureClient`, `ensureProject`, `ensureAsset`, `ensureDir`); metadata shapes are in `core/schemas.mjs`. `test/layout.test.mjs` fails if code names a studio file or folder itself. Every operation is defined once, in `core/ops/<area>.mjs` (setup, clients, images, decks, research, google), listed together by `core/ops.mjs` and shared by the MCP server, the CLI and the Workbench. Every model or API call goes through `core/providers/`. Python (`py/`) only does local media work: it never calls model APIs, and Node stores what it produces.
3. **Adding a provider:** write a module in `core/providers/` and add it to `PROVIDERS` in `core/providers/index.mjs`. Nothing else changes.
4. **Adding to the shot library:** an entry in `shots/<category>.yaml` (unique `id`, short concrete `prompt`, `search` terms). Example images never go in the repo: they're tagged references in client folders.
5. **Adding a capability:** a skill folder in `skills/` (or `pipelines/` for chains), with `name`, `description` and `metadata.area` and `metadata.tools`. Prefer a skill over a new tool. Add a tool only when an agent can't do the job with the existing ones.
6. **Tests never make paid calls.** They use the test provider and fake servers: `npm test` and `cd py && uv run --group dev pytest`.
7. Ask before pushing, publishing, adding a dependency, or anything that costs money. Commit only when asked.
8. **Words for the person:** Image, Version, History, Needs review, Selected, Refine, Submitted, Final, Rejected, Reset, Regenerate, Edit, New direction. Don't use generation, lineage or hash.
