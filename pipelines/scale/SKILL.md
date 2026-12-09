---
name: scale
description: 3D First, AI Second — the SCALE pipeline for images whose angle, scale or layout must be exact - Shape the product in 3D, Compose the scene, Align the camera, Lock a lookdev render, Enhance it into a photograph with AI, then validate. Use when Nano Banana keeps getting a product's angle, tilt or placement wrong, when the person asks for a 3D-based layout, or says "use SCALE".
metadata:
  area: image
  version: "1.1.0"
  steps: [product-3d, scene-3d, layout-to-image]
---

# SCALE: 3D First, AI Second

3D establishes the physical structure. Product references establish authenticity. Creative direction establishes visual intent. AI delivers the photographic treatment.

| Step | Skill | Checkpoint |
|---|---|---|
| 0 Inputs | `product-3d` step 1 | real dimensions with a source for each number; front + second-angle photo; a sketch, reference or a few sentences for the composition |
| **S** Shape | `product-3d` — skip when `model_3d.status: approved` | 1. **clay** (geometry only, ortho overlay + wireframe; measured size next to the real size) approved; 2. **materials** (shaders, decal labels) approved. No scene or AI image before both |
| **C** Compose | `scene-3d` | — |
| **A** Align | `scene-3d` | packshot can supply the angle |
| **L** Lock | `scene-3d` → lookdev render in `references/` | the person sees the render |
| **E** Enhance | `layout-to-image` + `image-prompt-craft` | the person approves the prompt (paid) |
| Validate | `layout-to-image` | ratio, relative sizes, 50 % overlay on the render; fail → one sentence about that object only, or paste the real packshot |

Steps S–L run locally in Blender and cost nothing. Only E costs money, after approval.

While iterating, overwrite one working model, scene, render and layout; save a numbered copy only when the person approves one.

Without 3D (a composite or mockup is the layout), start at E.

## Which layout input (production-tested)
| What must be exact | Layout input | Why |
|---|---|---|
| Product size, proportions, angle, cap or glass geometry; several products at the same scale | **3D render** (this pipeline) | the model keeps every size and shape it sees |
| A photoreal organic scene (sand, water, food, foliage) with real products | **3D render with abstract stand-ins** for the organic parts, or a **packshot composite on black** | the model copies whatever surface the render shows: a modelled, smooth CG sand came back as CG sand. Stand-ins named as stand-ins get replaced |
| An exact background pattern you already have as a photo | **edit that plate** and add the products | a new generation redraws the pattern |
| Small print, a label, a cap detail | **paste the real packshot after** | the model garbles small print in multi-product images |

With a packshot composite, the empty space between the products sets how big a "centre" (a sun, a ring) comes out: move the products, not the words.
