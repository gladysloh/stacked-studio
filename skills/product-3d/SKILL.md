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

## 2. Get the model (V1: import)
| Source | Do |
|---|---|
| A model the person or the brand already has (.glb, .gltf, .blend) | Copy into `products/<p>/3d/`. `modelling.method: imported`. |
| None yet | Build it by hand in Blender (or ask the person to), from the packshots. The scripted modelling toolkit is planned (V2) — see below. |

**Dimensions:** use the **real product's** width × depth × height in mm, cap included, never the outer box.
- Look them up on the **maker's own site**, not a retailer (retailers often list the box), or measure the product. Note where each number comes from; if two sources disagree, say so.
- Ask for a **front and a second-angle photo**: a front-only model guesses depth.
- Unknown → record `null` and `verified: false`, and say that depth is a guess.

**Build at real size, in millimetres.** After building, **measure every part** (height, width, depth, cap) in Blender and list it next to the real size before the model goes into any scene. If something is off, rebuild that part to the number; never scale by eye to make it fit. Identical products (two soaps, two bottles) come from **one** model, duplicated, so they can't drift apart.

## 3. Check views
```
<blender> -b --python py/blender/product_views.py -- '{"model": "<abs>/products/<p>/3d/<file>.glb", "out_dir": "<abs>/products/<p>/3d/views", "size": 800}'
```
Renders `front`, `three_quarter`, `side`, `top` on neutral grey. Show them **next to the front packshot** and say what you see: proportions, cap shape and colour, label placement, where the label wraps or smears, flat baked-in label light.

## 4. Approval (a checkpoint — the person decides)
Write `model_3d` in `product.yaml` (plain file; keep every other field):
```yaml
model_3d:
  version: 1
  status: pending            # approved | pending | needs_review
  files: { glb: 3d/<file>.glb, blend: 3d/<file>.blend }
  size_mm: { width: null, depth: null, height: null }
  dimensions: { source: null, verified: false }   # source: manufacturer_spec | measured | estimated
  modelling: { method: imported, parts: [body, collar, cap] }
  references: [{ role: front, sha256: <packshot sha> }]
  approval: { approved_at: null, approved_by: null }
  validation: { front_view: 3d/views/front.png, three_quarter_view: …, side_view: …, top_view: … }
  notes: "known limits"
```
Only when the person approves: `status: approved`, `approved_at` (date), `approved_by` (their name or role). A new version of the model → `version + 1`, `status: pending` again. Lessons about the product's shape go in its brand note (`brand/notes/product-<p>-description.md`).

## Known limits
- A label wrapped from a photo carries the photo's own light: right from the front, flatter as it turns. That's acceptable because in `layout-to-image` the packshot, not the model, supplies the label.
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
