---
name: scene-3d
description: Build the 3D scene and lock a lookdev render for an image whose angle, scale or layout must be exact (C, A and L in the SCALE workflow) — compose the set around an approved product model with material and light presets, align the camera to the reference, and render a 4:5 (or the deliverable's format) lookdev render that layout-to-image turns into a photograph. Use when Nano Banana keeps getting an angle, tilt, scale or placement wrong, when the person asks for a 3D layout, or when they hand over a Blender scene.
metadata:
  area: image
  version: "1.1.0"
  tools: [client_context, product_list]
  needs: [blender]
---

# 3D scene and lookdev render (SCALE: Compose, Align, Lock)

3D establishes everything that must be accurate; AI later enhances everything that must look beautiful. The output is a **lookdev render**: a materialised blockout with the right geometry, camera, materials and light direction, not a polished final.

Scripts (`py/blender/`, run headless with `<blender> -b <scene.blend> --python <script> -- '<json>'`, each prints `RESULT:{json}`):
| Script | Does |
|---|---|
| `inspect_scene.py` | objects, groups (pivots), camera, lights, render settings |
| `render.py` | moves by name (`moves`), hides (`hide`), aspect + `long_edge`, `preview` (half size), saves the moved scene as a copy |
| `materials.py` | lookdev presets by object name: clear_glass, tinted_liquid, milk, champagne_gold_pearl, glossy_turquoise_plastic, frosted_plastic, matte_table, glossy_table, fine_sand, wet_sand, shallow_water, painted_backdrop, leaf, rock |
| `lights.py` | key / fill / rim rig with `key` direction (upper-left, upper-right, left, right, front, back, top), optional HDRI |

Never overwrite a `.blend` you were given: every script saves to a new path.

**Work in one file.** Keep one working scene, render and layout per deliverable and overwrite them on each tweak; save a numbered copy only when the person approves one or asks to keep it.

## 3D Studio (main entry)
`studio scene [CODE]` (in the background; it prints a local link) opens the deliverable's set as a live 3D photo shoot, in this order: environment → products → camera on a tripod → light fixtures → saved shots. Products and groups move directly with gizmos; the studio view and the camera preview sit side by side. The set saves to `3d/scene.json`, renders to `3d/renders/`. For a Blender scene you already have, use `studio stage <scene.blend>` (Align, step 2).

## Before
- The product has `model_3d.status: approved` (`product-3d`: clay, then materials approved). Pending → say so and get it approved first.
- Format from the deliverable: `client_context` (query: the code) → direction `deliverable.aspect` / `size`; no direction → the deck default (4:5, 2K). Never hard-code it.
- The brief, deck comments and references say what must be in the scene (props, ingredients, surfaces) and where the light comes from.

## C — Compose
1. Start from a saved scene in the deliverable or a new one with the product model imported. Deliverable 3D folders (`projects/<p>/NN <group>/<CODE>-<name>/3d/`): `scene.json` + `renders/` (the 3D Studio's set and its renders), `3d/scene/` (the current approved Blender scene + its render), `3d/<topic>/` (lookdev or other trials, one folder per topic, the chosen one marked `chosen-…`), `3d/archive/` (earlier builds). Older deliverables may still use `references/3d-scene/`. Never move files inside `3d/`: Blender finds textures by their place next to the `.blend`.
2. Build props simply; **every key element named in the brief must exist**, even as a placeholder (two leaf shapes for tea leaves, a curve for kelp). The AI should never have to infer that something exists.
   - **Organic things (fruit, foliage, food, sand patterns, water, foam) are abstract stand-ins**: simple blobs, spheres, chains or flat shapes in one clear, flat colour, at the right position and rough volume. Don't model their detail or surface: the model copies a modelled surface (a carved CG sand came back as CG sand), while a stand-in that the prompt names as a stand-in gets replaced by the real thing.
   - Products are never rescaled in the scene. Before rendering, list each product's measured size; the sizes next to each other must look right, because that's exactly what the AI keeps.
3. Group each set of props under an empty named `<Thing>_pivot` so it moves as one (`Rack_pivot`, `Petri_pivot`).
4. Materials: `materials.py` presets, base colours matching the creative direction.
5. Light: `lights.py` with the brief's key direction.

## A — Align
1. Measure the reference: product height as a share of frame height, its centre position, how much of the top shows, horizon/table line.
2. **When the person wants to try angles or move things themselves:** run `studio stage <scene.blend>` (in the background; it prints a local link and opens the browser). Stage shows the scene in three.js through the shot camera with the deliverable frame; they orbit, change the lens, drag products and `*_pivot` groups, and press Render in Blender. The layout is saved to `stage/<scene>-layout.json` (the same `moves` as `render.py`), the moved scene to `<scene>-stage.blend`, previews to `stage/`. Use that `-stage.blend` for the Lock render.
3. Otherwise, set the camera with `render.py` `moves` (`Camera`: `location`, `rotation_deg`, `lens_mm`) and preview until it matches. (Automatic matching is planned, V2.)
   - **Lens 50–100 mm.** A wide lens makes whatever is near the camera look bigger than it is.
4. **Packshot check:** the product's angle must be one the packshot can supply (`layout-to-image` uses the packshot for the label). Steep top-down or side angles → say so; suggest another product photo or the composite route.

## L — Lock
Two kinds of render:
- **Layout check:** a quick grey render (Workbench, seconds) to check sizes and placement.
- **Textured render (goes into the AI):** Cycles, with base colours on everything: products in their colours, stand-ins in their flat colour. Glass and liquids need Cycles: labels behind glass read clearly and the AI gets the glass right more often.

Preview at half size while iterating (`"preview": true`, ~15 s), then the full render:
```
<blender> -b scene.blend --python py/blender/render.py -- '{"out": "<deliverable>/references/round-N/<CODE>-lookdev.png", "aspect": "4:5", "long_edge": 1340, "moves": {...}}'
```
Moves save `<out>.blend` next to it, so the layout can be reproduced.

**Lookdev acceptance** — the render is ready when:
| Attribute | Required |
|---|---|
| Geometry, product dimensions, placement, camera | accurate |
| Aspect ratio | the deliverable's |
| Base colours | representative of the direction |
| Material types | clearly recognisable (glass reads as glass, liquid as liquid) |
| Transparency, liquid levels | physically there |
| Light and shadow direction | established |
| Reflections | representative |
| Fine textures, complex organic detail | **not modelled**: stand-ins only |
| Photographic polish | not required |

Show the render to the person, then continue with `layout-to-image`.

## Planned
- V2: automatic camera matching, scene templates, scripted product modelling.
- V4: extra passes for compositing (isolated product, product and object masks, depth, shadow).
