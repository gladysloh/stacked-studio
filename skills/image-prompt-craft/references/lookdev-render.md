# Prompting from a lookdev render (or any layout image)

Used by `layout-to-image` (the E in SCALE). One authoritative reference per visual attribute.

## Locked / Guided / Enhanced
| Locked (keep) | Guided (follow the direction) | Enhanced (the AI's job) |
|---|---|---|
| product geometry, dimensions and scale | base colours | photographic realism |
| camera and perspective | material properties | fine textures, organic detail |
| object placement, composition | light direction | light quality, optical effects |
| brand identity (from the packshot) | ingredient appearance, reflections | material richness, exposure, grade |

Don't write "keep everything exactly" or "don't reinterpret anything" on their own: the model then copies the render's CG look. Lock structure; guide look; free the finish. Say both halves in one breath: **keep** the camera, framing, and every object's silhouette, proportions and position (do not move, rescale, rotate or reshape anything); **change only** materials, surface textures, lighting and background, to make a photograph.

## Stand-ins
When the render has abstract stand-ins (`scene-3d`), say so and say what each becomes:
- "The red forms in [Image 1] are abstract stand-ins, not <thing>: use them only for position and rough volume; ignore their shapes, smooth surface and colour, and replace each one with real <thing>."
- Then describe the real thing fully (variety, size, how many, how they hang or lie, skin, droplets), and where each stand-in sits ("the long chain on the left becomes one heavy truss…"). More real things than stand-ins is fine; say so.
- A surface (sand, water, foam) the render shows in detail is not a stand-in: the model keeps it. Make it a flat stand-in in the scene, or say outright that the render's surface is a placeholder to replace.

## Product and label
- Each packshot's note: what it's for and what it's **not** for: "use it for how the product looks, never for position, angle or size".
- Label: reproduce it exactly as in the packshot, placed where the label sits in [Image 1] and following its perspective; never redraw or rewrite it. Print the exact `label_text` lines.
- Don't describe print quality ("crisp", "tack-sharp typography"): on one product it made the model swap in a newer label design.
- Describe each material by its physical look and a short colour palette: lit, mid and shadow tones (hex values are fine in the prompt), plus its finish (matte, velvety, glossy, droplets).

## Template
```
OBJECTIVE
Reconstruct the scene in [Image 1] as a real-world, professionally photographed commercial campaign featuring the authentic product from [Image 2].

REFERENCE HIERARCHY
[Image 1] — spatial and visual blueprint: object geometry, dimensions, relative scale, positions, camera perspective, framing and composition. Its base colours, material properties and light direction set the intended visual direction.
[Image 2] — authentic product: packaging, colours, finishes, branding, typography and printed artwork.
([Image 3] — photographic treatment only.)          ← only with a style reference

PRODUCT FIDELITY
Reproduce the product from [Image 2] within the geometry, scale, orientation and position the product has in [Image 1]. Print exactly: "<label_text from product.yaml>".

CREATIVE DIRECTION
<every required element, named: environment, props, ingredients, colours, intent>

MATERIALS AND LIGHTING
Authentic physical materials, realistic surface texture, natural light transmission, believable reflections, refraction and shadows. <specific materials; light quality, direction, atmosphere>

PHOTOGRAPHIC TREATMENT
<style, optics, depth of field, exposure, grade>. Elevate the lookdev render into a fully realised photograph with the material richness and optical realism of professional commercial photography.

OUTPUT REQUIREMENTS
Maintain the geometry, composition, camera perspective and relative scale of [Image 1]. Every element in the creative direction is visibly present and the product branding is accurate.
```
With a plain layout (composite, mockup, sketch) [Image 1] carries geometry and camera only: write colours, materials and light in full in the sections above.

## Model quirks (Nano Banana Pro, production-tested)
- **Named shapes come out strong.** Naming a circle gave a carved ring even with "subtle" or "no groove". For something faint, describe its surroundings and leave it unnamed ("rays start a quarter of the width out, so the centre stays smooth sand").
- **Half a shape:** "centre on the left edge" still drew a whole sun. What worked: "only its right half is in the picture: the left edge of the frame cuts straight through the middle … a semicircle with its flat side on the left border … the groove starts and ends on the border, never closing".
- **One product source.** A composite of packshots plus an extra packshot made the model redraw every product.
- **Boxes or outlines drawn on a background are ignored** as placement guides; composite locally or use a 3D layout.
- **Words near products leak onto labels.** Refer to products by image number; keep placement words away from product names.
- **Tilt words ("lean left") are ignored.** Name where the cap and the base are ("cap at upper left, base at lower right").
- **Identical light text gives identical light.** To match a look, describe what the image shows (flare, pale sand, soft low-contrast shadows) rather than reusing the same words.
- **Small print is garbled** in every multi-product image; fix in retouch.
- **A detailed render surface is copied.** A carved CG sand plate came back smooth and clay-like through four prompt rewrites ("layout only", "real photographed sand", a different sun paragraph). Use stand-ins, or a packshot composite, for organic surfaces.
- **A composite's gap sets the "centre".** With products close together, the model drew the sun's smooth centre around all of them whatever the wording; "shallow, lightly drawn, soft, light shadows" faded it.

## Grey depth plate: a carved ground the model keeps in place (production-tested)
Word-drawn carvings drift: the model moves them or the products. A coloured render surface comes back as coloured CG. What held the layout *and* gave real sand:
- **The render's ground is grey.** Map the carving photo onto the ground as luminance only (pale grey, its own shadows kept). The products keep their real colours.
- **Prompt:** "Treat the background strictly as a topographic depth map: keep the exact geometry of the carved … but completely replace the CGI material with photorealistic … sand." Add "Ignore the flat grey lighting of Image 1" so the grey doesn't flatten the products.
- **Groove darkness in the render = carving depth.** To deepen or soften part of the carving, change the plate's contrast there (for example a vertical gradient on the near half) and re-render. Prompt words barely move it.
- **Colour comes from descriptive words, not hex codes.** Hex-code product paragraphs came back pale (twice). "rich, glowing… warm and deep" went too yellow, and "pale warm champagne" went too pale. Word for the look between them, then nudge it once per run.
- **Taking away the CG look:** "Image 1 is a rough 3D mock-up: re-photograph the whole scene for real, replacing its smooth CG surfaces on the products as well as the sand"; on the products: "real moulded plastic, photographed: a fine, subtle surface texture, slightly softened edges, faint warm reflections of the ground along their lower edges"; and "a real photograph shot on a full-frame camera with a 100mm macro lens, fine natural film grain".
- **Soft sand:** "very fine and smooth, like soft powder, … matte … soft, rounded ridges, with gentle warm shadows in the grooves, never dark or grey". "Varied grain sizes, quartz sparkles" gave coarse sand with dark grey grooves.
- **Print copied onto other pieces.** With a cap and an opened base, the label appeared on both. State the fact: "Only the cap is printed; the opened base's body is plain … with just the dial window."
- **Small print slips** (one letter in a long word) about one run in three: check letter by letter and regenerate.
- **Asking another model for advice:** give it the full history (what each run used and what came out). Without it, it re-suggested a fix that had already failed.
