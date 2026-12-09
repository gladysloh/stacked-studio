---
name: concept-directions
description: Develop distinct creative directions from a brief or idea — a named concept, the insight behind it, the visual world (setting, light, palette, props, casting), why it fits the brand, and a first prompt — then visualise the strongest ones. Use when the person wants ideas, "three concepts", routes, territories, or a starting point before making images.
metadata:
  area: concepts
  version: "1.0.0"
  tools: [client_context, search, image_generate, image_compare, review_deck]
---

# Concept directions

1. **Ground it.** `client_context` with the brief's goal; `search` past work and approved images to avoid repeating last campaign. Note mandatories and what the client has rejected before (deck comments).
2. **Make them truly different.** Directions should differ in *idea*, not just colour. Spread across axes: literal ↔ metaphorical, product-hero ↔ world-hero, quiet ↔ bold, studio ↔ location.
3. **For each direction (default 3),** `concept_new` (name, one-line `idea`; it starts as proposed), then write the full write-up to `clients/<client>/projects/<project>/concepts/<slug>/concept.md` (when the deck already shows the idea, use `deck-direction` instead):
   ```
   ---
   name: Golden Hour Ritual
   assets: [ABC001]        # the assets it is for, if any
   status: proposed
   ---
   # Golden Hour Ritual
   **Idea:** one sentence. **Insight:** why it lands with this audience.
   **Visual world:** setting, light, palette (hex), surfaces, props, casting. Name the shots with shot-library ids (e.g. `angle.low-hero`, `placement.podium`, `light.backlit-glow`).
   **Brand fit:** which approved rules it honours; risks.
   **First prompt:** the prompt you'd use (see image-prompt-craft).
   ```
4. **Put them on the draft deck.** For a deliverable, add `concept_board: [{name, idea, refs}]` to its `asset.yaml` (refs = the reference images, by sha or path relative to the asset folder), then `review_deck` (target `draft`, `redraw: [<code>]`) in the background. The concepts and their refs then show on the asset's Concept board slide.
5. **Show, don't just tell (ask first if it costs money):** one image per direction with `image_generate` (`concept` = the name), then `image_compare` across directions.
6. Ask the person which direction to push. Their choice → set `status: chosen` in its `concept.yaml` (the others `dropped` only if they say so). Images made for it pass `concept` = its name: each becomes a new asset linked to it.
