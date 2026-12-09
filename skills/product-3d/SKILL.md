---
name: product-3d
description: Give a product an approved, reusable 3D model (the S in the SCALE workflow) — register an existing model or build one, render front / three-quarter / side / top check views next to the packshot, get the person's approval, and record it in the product's model_3d. Use when a product is needed in a 3D scene (scene-3d) and has no approved model, when someone hands over a product .glb/.blend, or when a model needs re-checking because its packshots or dimensions changed.
metadata:
  area: product
  version: "1.1.0"
  tools: [product_list, client_context]
  needs: [blender]
---

# Product 3D model (SCALE: Shape)

**SCALE:** 3D establishes the physical structure. Product references establish authenticity. Creative direction establishes visual intent. AI delivers the photographic treatment. This skill makes the product's physical structure once, so every scene can reuse it.

Blender runs headless: `<blender> -b [file] --python py/blender/<script>.py -- '<json>'`. `<blender>` is the `blender_path` setting (`studio config blender_path`; on a Mac usually `/Applications/Blender.app/Contents/MacOS/Blender`). Each script prints one `RESULT:{json}` line.

## 1. Look first
`product_list` → the product's packshots (front, back, side) and `label_text`. Open `products/<p>/product.yaml`:
- `model_3d.status: approved` → done; use it in `scene-3d`. Re-check it (step 4) if the packshots it was made from (`model_3d.references`) or its dimensions changed since `approval.approved_at`.
- no `model_3d` → continue.

## 2. Build the model (from scratch)
A generic mesh with the packshot wrapped on is not a model. Build a real asset in Blender:
- **Parts:** each modelled separately (body, cap, collar, pump, seams), with real bevels, rounded edges and wall thickness.
- **Materials:** real shaders (base colour, metal, roughness, gloss, transparency, thick glass).
- **Labels and logos:** separate decals, never the whole photo.
- A model the person or the brand hands over (.glb, .gltf, .blend) → copy into `products/<p>/3d/`, `modelling.method: imported`, and hold it to the same bar.

**Ask early** for side, back and bottom photos and the maker's drawings or label artwork (PDF). A front-only model guesses depth.

**Geometry:** trace the silhouette from the front packshot, or from the maker's 1:1 drawings when you have them. Fit curves to the trace; never tune by eye. Check with an orthographic render overlaid on the packshot at the packshot's scale, and a wireframe view (front, side, three-quarter) before any material goes on.

**Labels and logos:** rebuild as vectors from the maker's artwork or PDF: rasterise only the print area at high dpi, separate ink from paper (gradient-aware where the paper is a gradient), place 1:1 in mm. No artwork → take only the layout (positions, sizes) from the packshot and set real glyphs there. Never trace or upscale packshot pixels.

**Work in one file.** Overwrite the working model and its renders while iterating; save a numbered copy only when the person approves a stage.

**Dimensions:** use the **real product's** width × depth × height in mm, cap included, never the outer box.
- Look them up on the **maker's own site**, not a retailer (retailers often list the box), or measure the product. Note where each number comes from; if two sources disagree, say so.
- Unknown → record `null` and `verified: false`, and say that depth is a guess.

**Build at real size, in millimetres.** After building, **measure every part** (height, width, depth, cap) in Blender and list it next to the real size before the model goes into any scene. If something is off, rebuild that part to the number; never scale by eye to make it fit. Identical products (two soaps, two bottles) come from **one** model, duplicated, so they can't drift apart.

## 3. Check views
```
<blender> -b --python py/blender/product_views.py -- '{"model": "<abs>/products/<p>/3d/<file>.glb", "out_dir": "<abs>/products/<p>/3d/views", "size": 800}'
```
Renders `front`, `three_quarter`, `side`, `top` in soft studio packshot light: large soft front, side softboxes, light-grey or white surround, satin finish, no harsh highlights. Colour: one base colour plus only the printed ink. Show them **next to the front packshot** and say what you see: proportions, cap shape and colour, label placement, print sharpness up close.

## 4. Approval (two checkpoints — the person decides)
1. **Clay:** geometry only, untextured (front, three-quarter, side, back, top, close-ups, wireframe, ortho overlay). The person approves.
2. **Materials:** shaders, decals and print on the approved geometry. The person approves.
Only then is the model used in a scene or for AI images.

Write `model_3d` in `product.yaml` (plain file; keep every other field):
```yaml
model_3d:
  version: 1
  status: pending            # approved | pending | needs_review
  files: { glb: 3d/<file>.glb, blend: 3d/<file>.blend }
  size_mm: { width: null, depth: null, height: null }
  dimensions: { source: null, verified: false }   # source: manufacturer_spec | measured | estimated
  modelling: { method: custom, parts: [body, collar, cap] }
  references: [{ role: front, sha256: <packshot sha> }]
  approval: { approved_at: null, approved_by: null }
  validation: { front_view: 3d/views/front.png, three_quarter_view: …, side_view: …, top_view: … }
  notes: "known limits"
```
Only when the person approves both stages: `status: approved`, `approved_at` (date), `approved_by` (their name or role). A new version of the model → `version + 1`, `status: pending` again. Lessons about the product's shape go in its brand note (`brand/notes/product-<p>-description.md`).

## Known limits
- Steep angles (top-down, side) show parts no packshot covers; say so before using them.

## Planned (V2): modelling toolkit
Pick the method by shape; record it in `modelling.method`:
| Method | For |
|---|---|
| `lathe` | round bottles, jars |
| `rounded_extrusion` | flat bottles, sticks |
| `loft` | tapered or curved packs |
| `parametric_multipart` | caps, pumps, sprays, asymmetric caps |
| `imported` | brand or manufacturer models |
| `custom` | anything else, modelled by hand |
