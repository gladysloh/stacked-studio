---
name: image-prompt-craft
description: Write the prompt an image model (for example Gemini "Nano Banana") renders for a branded key visual, plus its short what/why/how creative direction — built dimension by dimension (camera, composition, lighting, surface and material, colour and mood) and able to take each of those from a reference image. Covers product fidelity, the deliverable's messaging, negatives, text, model quirks, variations and refinements. Use this whenever you write, improve or debug an image-generation prompt, when a reference should drive the angle, light or composition, or when an image came out wrong and you need to work out why.
metadata:
  area: image
  version: "1.3.0"
  tools: [image_generate, image_edit, prompt_from_image, client_context, shot_library]
---

# Image prompt craft

You are the art director for one key visual. In the studio you get:
- the **deliverable's messaging** from `client_context` (query: the deliverable code): campaign, product, key message, super, client remarks, creative description, and its open deck comments;
- the client's **approved brand rules (brand.md)** from `client_context`: brand, tone, products, preferences;
- the real **format**;
- **product, talent and style reference images** (the client's Brand files, or files the person gives you).

The image model receives those images alongside your prompt. You write **one prompt** and a **what / why / how** note for the person.

## The five dimensions
Every image is decided along five dimensions. Each has its own vocabulary file. Read the ones the direction or a reference touches, and use their exact terms, because precise words steer the model and vague ones don't.

| Dimension | Decides | File |
|---|---|---|
| Camera | height, distance, orientation, lens look, true stance | [camera.md](references/camera.md) |
| Composition | placement, space, depth, format fit, several products | [composition.md](references/composition.md) |
| Lighting | direction, quality, source, shadows, highlights | [lighting.md](references/lighting.md) |
| Surface and material | background, surface, props, hero materials | [surface-and-material.md](references/surface-and-material.md) |
| Colour and mood | palette, grade, contrast, five mood words | [colour-and-mood.md](references/colour-and-mood.md) |

**Taking a dimension from a reference.** Describe references under these same five headings (see [reference-decoding](../reference-decoding/SKILL.md)). For each dimension, decide where it comes from:
- **the reference:** reuse its words ("hard side light from camera left");
- **the direction:** the person's words, the deliverable's creative description, or a deck comment overrides it;
- **client knowledge** (brand rules).

When a reference and the direction disagree on a dimension, the direction wins, and you must state the new value explicitly. An unstated dimension silently follows the reference image.

**Letting Gemini read it (`prompt_from_image`).** To recreate the look of a reference or an earlier version, have Gemini 3.1 Pro read it and write the starting prompt. Its wording is the vocabulary Nano Banana understands best. The default instruction already leaves out label text and brand names. Then adapt the result:
- remove any label line or product name that slipped in (these get printed on the label or make the model rearrange it);
- add the product's locked description, such as a verbatim cap paragraph;
- keep the inputs to product shots only. The reference is read, never passed to `image_generate`.

Show the adapted prompt to the person before generating.

## Method
1. **Product identity comes from the image, not your words.** Name the product and stop. Never describe its packaging, colour, label or typography; the attached photo is the identity, and words compete with it. The one exception is the product's locked `shape` description from `product.yaml`: use it verbatim. Keep one locked description per product; test variations only on purpose, then save the winner. Ask for every product to be fully visible unless the direction says otherwise. Pass the product shots that match the deliverable's **Product** first in `inputs` (role `product`).

   **Several products:** refer to each as "the <type> from image N" (e.g. "the tube from image 2"). No product names, colour words or label text near a product or in input notes: they get printed onto labels. Never write "authentic product".

   **Tilt:** name where the cap and base sit ("cap up and to the right, base lower left"), not "lean left/right".
2. **Put the most fragile thing first.** Lead with the camera line, then product identity and placement, then the rest. The model weighs early words most.
3. **Choose the prompt's shape.**
   - **Reference attached → terse.** Camera, subject (with true materials), environment, lighting, mood, once each. Don't restate what the reference already carries unless you're changing it.
   - **No reference → full spec,** in this order: camera, photographic style, subject and product, composition, background and surface, lighting, palette and brand constraints, the few negatives needed, mood.
4. **Keep it short.** Aim for about 80–120 words, up to about 200 with several products. Attention fades with length. If it needs more than about 300 words, the shot needs compositing, not a longer prompt.

   **When a prompt is too long** (over about 300 words, or full of repeated or competing instructions), whether the person pasted it or it grew over several regenerates, don't generate with it as it is. Long prompts make the model weigh each instruction lightly: it redraws the packaging from its own idea even with the packshots attached, and it ignores placement written in the middle. In one production case, a 2,000-word prompt kept the real packaging about 2 times in 10. The same scene in 200 words got packaging, labels and placement right on the first try.
   1. Tell the person the prompt is too long, and why that hurts the result.
   2. Write a shortened version: about 200 words, one short paragraph per element (products and placement; props or fabric; background elements; background and light), then a few constraints.
   3. List what you're removing or changing, item by item: duplicates merged, product details the attached photos already carry, wording condensed. **No context is lost.** Every decision in the original (placement, stagger, what covers what, colours, light direction, what to avoid) is still in the short version. If something can't be kept, say so.
   4. Generate only after the person agrees, unless they've already said to go ahead.

   Once a short prompt works, later regenerates change it in place (step 10).
5. **The deliverable's messaging.**
   - **Key message:** becomes the image's intent: what the viewer should feel or understand. It is *never* written into the image.
   - **Creative description:** goes into the scene almost word for word.
   - **Client remarks and open deck comments:** feedback to act on. Each one that applies becomes a change in the prompt.
   - **Super and other copy** (headlines, claims like "Dermatologist tested", logo lock-ups, prices, CTAs) is added later in layout, not in the image. Leave it out of the prompt and mention in `why` that it's for layout. The logo on the product's own packaging is enough.

   Never drop an explicit do-not-use rule from approved brand rules (brand.md).
6. **Write constraints as positives, and only the ones you need.**
   - "The only text visible is printed on the product packaging" beats "no text, no words, no letters".
   - Don't contradict yourself ("sunburst … no sunburst rays").
   - Repeating an instruction doesn't strengthen it.
   - Add a negative for a brand or brief restriction, or a failure you've actually seen.
   - People are in or out according to the brief: describe the talent when it's attached or asked for.
7. **No copy in the image.** Images are clean product visuals; copy goes on later in layout, where it can be spelled right and moved per format. Never ask for on-image text, quoted words, typography, badges, stickers or graphic overlays. If you want room for copy, ask for *empty space* ("upper third: calm negative space"), never the copy itself. The studio adds a no-added-text line to every render automatically, so you don't need to repeat it.
8. **Know the model's limits.**
   - Strong angles need anchoring ([camera.md](references/camera.md)).
   - About 3 products is the reliable maximum; strict depth order isn't reliable.
   - Reference limits depend on the model: **Nano Banana 2** takes up to 10 product/object images and 4 people; **Nano Banana Pro** takes up to 6 objects, 5 people and 3 style images (14 in total for both). Put products first. Use Pro when product fidelity or label text matters most.
   - A reference with garbled text spreads that text into every image made from it.
   - The same prompt gives a near-identical image, so variety comes from changing the prompt.
9. **Variations and concepts.** Several variations from one direction should ideally vary **one dimension** each (light, surface, crop, time of day), so the person can tell what made the difference. A **new concept** for an deliverable should be clearly different from its existing concepts (listed by `client_context` (query: the deliverable code)) unless the person asks to stay close.
10. **Refining** is the same concept with better execution:
    - Start from the previous version's prompt and change only what the person, a deck comment or QA names. The person outranks everything.
    - **"Regenerate this, but …"** means: take that version's exact prompt from its record (`_records/generations/<id>.yaml` → `prompt`, or `history`), change only the words for what they named, and keep its inputs and model. Rewriting the rest makes everything else drift.
    - **Replace, don't append.** Put the requested change where the old detail was and remove the old detail, so the prompt reads as if it had been written fresh with the new requirement. Keep every detail that didn't change; remove anything outdated or conflicting.
      - Original: "A blue sea surrounded by palm trees." Change: turquoise sea with mountains.
      - Right: "A turquoise sea surrounded by mountains."
      - Wrong: "A turquoise sea surrounded by mountains, not a blue sea with palm trees."
    - **Describe the outcome you want, not what it shouldn't be.** Don't add guardrails, negatives ("never grey", "not honeycombed") or repeated constraints by default. Add one only when there's evidence the model keeps drifting from that requirement or ignoring it, and say why in the instruction.
    - **Change one word, not the whole description.** Descriptors swing far: "porous, honeycombed" turned a rock into a sponge, and "rounded, lumpy" then turned it into a smooth ball. When a material or shape is off, look at the wording of the version the person liked and change the smallest thing.
    - When the model keeps snapping back to a reference, ask for **small relative changes** from the latest version ("about 10° lower than the previous frame, same direction"). Stop after three steps that don't move it, and suggest a different route.
    - If the person edited the prompt themselves, use it word for word.

11. **Simple words: short, plain and the person's own.** Short prompts, one change per run. When the person gives keywords, use them as written, 4–6 plain phrases ("warm golden-brown limestone rock, ochre", "gentle wind ripples"), plus at most one short framing line. Don't stack extra descriptors on top. Colours that must match go in as words plus a colour code marked "for matching only; never print it".

Worked prompts: [examples.md](references/examples.md).

Name shots precisely with the **shot library**. `shot_library` (query or category) gives each angle, placement, pose, light, surface and motion entry with wording the model follows and its known problems. With an id it also returns the team's tagged example images. For client work, study the best one and describe it in words; don't pass it (inputs stay products only). Without a client, you can pass it (role `reference` or `layout`, with a note saying what to take).

Deeper notes from production work:
- [gemini-prompt-best-practices.md](references/gemini-prompt-best-practices.md) — what Nano Banana honours and ignores, product-label limits, tested openers and negatives.
- [style-analysis.md](references/style-analysis.md) — turning a style reference into prompt language.
- [prompt-examples.md](references/prompt-examples.md) — annotated prompts that worked, and why.
- [composite-workflow.md](references/composite-workflow.md) — when to build a shot in passes (backdrop, then products) instead of one prompt.
- [lookdev-render.md](references/lookdev-render.md) — **prompting from a layout image** (3D lookdev render, composite, mockup) plus the product photo: one authoritative reference per attribute, Locked / Guided / Enhanced, the template, and production-tested model quirks (named shapes, half shapes, one product source, ignored boxes, label leaks, tilt). Read it whenever an input has role `layout`.

## The what / why / how note
One or two sentences each, written for an art director:
- **what:** the visual idea, and what varies;
- **why:** how it serves the key message and the audience;
- **how:** camera, light, surface, palette, composition.

## In the studio
Call `image_generate` with:
- `instruction`: the person's words, exactly;
- `prompt`;
- `inputs`: product shots first (role `product`), each with a short `note`;
- `deliverable`, and `concept` when continuing one.

Refining: take the exact prompt from the record, replace the changed detail in place, and call `image_generate` again. `image_edit` is a separate tool, used only when the person asks for an edit.

Show the prompt and wait for approval before generating. Then read the image, check it, and reply with the what / why / how note in a few lines. Other formats: [format-adaptation](../format-adaptation/SKILL.md). Checking an image: [creative-qa](../creative-qa/SKILL.md).
