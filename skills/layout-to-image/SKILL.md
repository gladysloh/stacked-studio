---
name: layout-to-image
description: Turn a layout image — a 3D lookdev render, a composite of real packshots, a Figma or Photoshop mockup, or a sketch — plus the real product photo into the final photographic image, with one authoritative reference per visual attribute, then validate layout and label (E and Validate in the SCALE workflow). Use when there is a layout image to follow exactly, after scene-3d, or when the person says "make it like this mockup / composite / render".
metadata:
  area: image
  version: "1.1.0"
  tools: [image_generate, image_edit, product_list, client_context, qa_basics, qa_record]
---

# Layout → image (SCALE: Enhance, Validate)

**Rule:** each visual attribute has one authoritative reference.

## 1. Inputs (one job each)
| Role (`inputs[].role`) | Image | Authority over | |
|---|---|---|---|
| `layout` | the lookdev render / composite / mockup | geometry, dimensions, scale, positions, camera, framing, composition; with a lookdev render also base colours, material types and light direction | required |
| `product` | the front packshot (`product_list`, cutout first) | packaging, colours, finishes, branding, typography, artwork | required |
| `product` | other sides of the **same** product | only for angles the front can't show; note which side | optional |
| `style` | a photograph to match | photographic treatment only | optional |
| `reference` | ingredient or material photo | that one element's look; say which in the note | optional |

Never give two images authority over the same thing. A composite of real packshots *is* the product source and the **only** input: don't add a packshot next to it (it made the model redraw every product). Check the inputs before generating.

Notes, e.g. `[Image 1]: lookdev render — geometry, camera, light direction and material types; render as real photography` and `[Image 2]: product photo — how the product looks; never for position, angle or size`.

Upload order: the render first, then one packshot per product (not with a packshot composite: that goes alone).

Boxes or outlines drawn on a background are ignored as placement guides (the model redraws the frame). For exact placement, build a composite locally (`media_run` `cutout` + Photoshop/Figma) and use it as the layout.

## 2. Prompt
Write it with `image-prompt-craft` → "Prompting from a lookdev render" (Locked / Guided / Enhanced and the template), in this order: geometry → labels → materials → how materials take light → environment light → photo treatment. Describe what the light does (highlights, reflections, shadows), not only where it comes from. Label text comes from `product.yaml` `label_text`. Format (`aspect`, `size`) from the deliverable direction, else the deck default.

## 3. Approve, then generate
Show the prompt and inputs; generate only after the person approves. `image_generate` with `deliverable`, `concept`, `instruction` (their words), the inputs above, model Nano Banana Pro, `n` as asked (say the cost).

## 4. Validate (every output)
Compare with the layout and the packshot, then `qa_basics` and `qa_record`:
| Check | Against |
|---|---|
| Product position, scale, proportions | layout |
| Camera / perspective, composition | layout |
| Label text, logo, typography | packshot + `label_text` |
| Packaging colour | packshot |
| Every required element present (props, ingredients) | brief / layout |
| Materials read as real, not CG | — |
| Photographic quality | — |
| Product ratio (height : width) | real dimensions |
| Sizes next to each other; identical products identical | layout |
| Outlines line up at 50 % opacity over the render | layout |

Pass → record the version (round options, edits, captions), `organise_folders`, Drive and deck in the background.
Fail → the smallest fix:
- An object grew or shrank: add **one sentence about that object only** ("the bottle keeps exactly the height and width it has in image 1") and generate again.
- A word or detail: change it in place in the prompt.
- Label, small print or a cap detail: paste the real packshot over the image when the angles match (align on the label, relight with brightness only, match the gold to the generated bottle).
- Or a targeted `image_edit`. Automated geometry and OCR checks are planned (V3).

## Output modes
- **A — full AI** (now): layout + packshot → image.
- **B — AI environment + 3D product composite**, **C — AI environment + real packshot composite**: planned (V4), using render passes from `scene-3d`.
