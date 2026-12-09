# stacked-studio

An AI creative production toolkit you use through **Claude Code**, **Codex** or any MCP client. It covers research, concepts, image generation, iteration, product photography, video planning, campaign adaptations and creative review. Say what you want in plain language, and the studio picks the right skill and keeps the full history of every image.

- **Local-first.** Everything runs on your computer. There's no cloud service to run.
- **Start anywhere.** Start from a prompt, an image, a brief or a reference. Each capability works on its own or chained with others.
- **Every version is kept.** That includes prompts, references, settings, versions, comments and approvals.
- **Client work stays private.** Client folders are gitignored. You share them as zips through your team's Google Drive.
- **Swappable models.** Gemini (Nano Banana), fal.ai (incl. Seedream) and BytePlus (Seedream, direct) are built in, and adding a provider means writing one file.

## Start

```sh
git clone <this repo> stacked-studio && cd stacked-studio
./setup.sh                    # Node 22.13+; safe to re-run
studio keys set gemini        # or: node bin/studio.mjs keys set gemini (hidden prompt)
```

Then open Claude Code (or Codex) in this folder and ask, for example:

> Make three variations of a glass serum bottle on wet stone, morning light.
>
> Use Acme's brand guidelines and references to generate four product visuals, refine the second with softer lighting, compare the results and save the approved version.

Without a key the studio makes free placeholder images, so you can try every flow first.

## Optional

| | |
|---|---|
| `./setup.sh --with-media` | Local Python media tools (palette, image info, cutouts). Needs [uv](https://docs.astral.sh/uv/) |
| `studio team import team-pack.zip` | Shared team defaults: models, spending caps, the Drive root |
| `studio client import acme.zip` | A client folder a teammate shared |
| `studio ui` | The Workbench: view, compare, refine, check and approve in the browser |
| `studio connect google` | Drive, Slides and Sheets: shared library, deck sync, save to Drive, `studio client sync` ([setup](docs/google-setup.md)) |

## Layout

```
skills/        creative capabilities (SKILL.md, plain markdown)
pipelines/     chains of skills (brief → concepts, KV → adapts, product visual sets, 3D first)
agents/        two subagents: creative-director (review), researcher
shots/         the shot vocabulary: angles, placements, poses, lighting… (no images)
core/          the shared core: records, media, search, providers, decks, Google, MCP, CLI operations
apps/          browser apps: workbench (review), scene (3D Studio), stage (Blender scenes)
py/            optional Python media tools (uv) and Blender scripts
bin/ scripts/  the studio command; setup and checks
docs/ test/
```

**Public and private.** Everything above is public and shareable. Your work stays on your computer and out of Git:

| Private (gitignored) | What |
|---|---|
| `clients/` | Client folders: brand, products, decks, projects ([layout](docs/client-folders.md), [target architecture](docs/architecture.md)) |
| `media/` | Every image, stored once by hash. Data, not a cache: never delete it |
| `team/` | The team pack (shared defaults, Drive root) |
| `.cache/` | Search index and Drive state; rebuildable |
| `~/.stacked-studio/` | Your keys, settings and spending log |

`studio help` lists every command. `studio doctor` checks everything.

## Develop

```sh
npm test                      # no paid calls
cd py && uv run --group dev pytest
npm run check:private         # must be clean before committing
```
