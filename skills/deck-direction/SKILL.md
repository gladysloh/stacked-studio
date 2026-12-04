---
name: deck-direction
description: Turn a client deck's already-decided idea into one written creative direction per asset (direction.yaml) and a shared direction per group, review it on the draft deck's CONCEPT BOARD page, and write prompts from it once approved. Use when the deck already shows the concept for an asset ("Creative Idea" image, lighting/mood refs, palette) and the job is to produce that idea, not invent a new one.
metadata:
  area: concepts
  version: "1.0.0"
  tools: [deck_import, deck_import_file, direction_seed, direction_get, direction_save, direction_approve, review_deck, product_list, client_context]
---

# Deck direction: follow the deck, don't invent

When a deck already shows the idea for an asset, your job is to understand it and write it down so it can be generated faithfully. **Don't come up with new concepts and don't research**: no `research_plan`, `image_search`, Pinterest, shot-library browsing or `concept-directions`. Everything comes from the deck: its reference images, its text and comments, and the group's colour and theme.

## Files
- `<CODE>-<name>/direction.yaml`: one per asset. It holds the concept, references (with what to follow and ignore), the visual direction, products, locked / required / open, deliverable specs, feedback, status and history.
- `projects/<p>/directions/<group>.yaml`: one per group, which is the deck section (e.g. "GIFTING SERIES"). It holds the summary, visual direction (palette, lighting, mood, materials, styling, environment), `recurring` (elements in every asset) and `consistency` (what must match across assets).
- An asset inherits each visual-direction key from its group unless it sets its own. Set a key to null to go back to the group's value.
- Statuses: `draft` → `in_review` → `approved`. Any change after approval puts it back to `in_review`.

## Steps
1. **Import.** Run `deck_import` with `images: true` and `project`. This re-syncs the text and comments, files the images and drafts every asset's direction. If you only have a .pptx download, use `deck_import_file`. To redo the drafts only, run `direction_seed`. Seeding never overwrites what a person has edited.
2. **Group first.** Look at the group's mood and overview images and at all its assets' deck visuals. Write the shared direction with `direction_save` (`group`):
   - `palette`: hex colours measured from the deck visuals (`media_run` `palette`)
   - `lighting`, `mood`, `materials`, `styling`, `environment`
   - `recurring`: what appears in every asset, e.g. "pink satin ribbon"
   - `consistency`: e.g. "same pink backdrop, same light direction"
   Describe what is there; don't improve on it.
3. **Then each asset.** Open every reference image (`direction_get` lists them by sha; the readable copies are in `references/` and `versions/deck-NN`). For each one, use `reference-decoding` to describe what it actually shows and fill in its reference entry:
   - `describes`: one plain line on what the image shows
   - `follow`: what to keep from it, e.g. composition, bow shape, products hanging on ribbons
   - `ignore`: what not to copy, e.g. a wrong product, the logo position
4. **Write the concept** as a faithful description of the deck's idea. Keep the same subject, layout, props, framing and background. Then:
   - Name the products and leave their look to their locked product descriptions (`product_list` → `shape`). Put the product ids in `products`.
   - Fold in the open comments and change notes. Mark each as `folded: true` in `feedback`, and keep the original text.
   - Put only real differences in `direction`. Leave everything else to the group.
5. **Sort the decisions.**
   - `locked`: what the deck fixes, e.g. "two products hang from one pink satin bow".
   - `required`: must-haves from the brief or comments, e.g. labels facing front and legible, 4:5.
   - `open`: anything the deck doesn't show or decide, e.g. cloud shapes or bokeh. If you aren't sure, put it in `open` rather than inventing it.
6. **Put it on the draft deck.** Run `review_deck` (target draft, `redraw: [<code>]`) in the background. Each asset gets one **CONCEPT BOARD** page with:
   - its deck images, numbered, with follow and ignore
   - the concept
   - locked / required / open
   - the visual direction, with group values marked
   - specs, feedback and what changed
   
   The group gets a **Shared direction** page before its first asset.
   
   In the chat, give a short summary per asset and say anything you were unsure of.
7. **Review loop.** The person comments on the CONCEPT BOARD page or tells you in chat. Re-sync (`deck_import`), read the new comments for that code, update with `direction_save` (`note`: what changed), say what changed, then redraw that code.
8. **Approve** with `direction_approve`, and only when the person says so. That includes an "approved" reply on the page.

## Generating from an approved direction
- Get the direction with `direction_get` (`as_text: true`), or `client_context` with `deliverable`.
- Write the prompt from it:
  - the concept's scene and layout
  - every locked item, in its own words
  - the products' locked descriptions
  - what each reference says to follow, in words; references are never passed as inputs
  - the group palette and light, worded the same for every asset in the group
- Stay inside the direction: no new ideas. Anything open can vary.
- Then follow the usual rules: show the prompt before → after in the chat and wait for approval, use the front packshots as the only inputs, and make one asset at a time.
- If the direction isn't approved yet, say so before generating. The record notes `direction_used` either way.

## Checking
`creative-qa` adds two scores:
- `direction_alignment`: concept, locked items and references
- `group_consistency`: palette, light, mood and recurring elements against the group's other assets

Pass `locked`, one `{item, ok}` per locked or required item. Any miss means changes are needed. `qa_basics` also checks the image's colours against the direction palette.
