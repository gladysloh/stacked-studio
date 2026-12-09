---
name: deck-batch
description: Make new images for several deliverables at once from the client's working deck — each with its own prompt and 1–3 variations chosen from its comments and feedback — with every prompt approved in the chat, then all generated in parallel. Use only when the person asks for a batch ("do ABC002, ABC004 and ABC005", "everything in Working with open comments", "regenerate these four with the feedback"); otherwise work one asset at a time.
metadata:
  area: campaign
  version: "1.0.0"
  steps: [image-prompt-craft, product-shot, image-generate, review-deck]
  tools: [client_context, product_list, history, batch_save, batch_get, image_batch, organise_folders]
---

# A batch of deliverables from the working deck

Everything in `studio` → "Making a deliverable's image: always fresh" still applies to each item. This pipeline only changes the rhythm: write every prompt first, approve them together, generate together. Use it only when the person asks for a batch; by default go one asset at a time (prompt → approve → generate → check).

## 1. Pick the deliverables
Take the codes the person names. For "everything with open comments" or "everything in Working", re-sync the working deck (`deck_import` with no link) and list the candidates with their comment in one line each, then confirm the list before writing prompts.

## 2. One item per prompt
Per code:
1. `client_context` (query: the code) → brief, key message, creative description, client remarks, open deck comments.
2. **Products:** every product it names is in `product_list` with a front packshot. Missing → leave the item out and tell the person; never generate without it.
3. **Regenerate or fresh?**
   - Comments on an existing version ("change X", "keep but…") → `based_on` = that version; `prompt_before` = its exact prompt from the record; `prompt` = the same text with only the named details replaced in place (no appended corrections or "not …" lines). Same inputs and model.
   - New, or a new direction → a fresh prompt from the brief (`image-prompt-craft`, `product-shot`); the old visual is described in words, never passed as an input.
   - The asset has a direction (`direction_get`, `as_text: true`) → write from it, staying inside its concept and locked items (`deck-direction`). Assets in the same group share the group's palette and light wording word for word. Flag any whose direction isn't approved yet.
4. **Inputs:** the front product packshots only (role `product`), unless the person asks for another image.
5. **How many (`n`)**, from the feedback:
   - a clear, specific fix → `n: 1`;
   - an open direction ("try something warmer", "explore a lower angle") or no feedback on a new asset → `n: 2`, up to 3 if they asked for options.
   - When two genuinely different prompts are wanted for one code, make two items with keys (`ABC005`, `ABC005-b`) instead of a bigger `n`.
6. `feedback` = the comment(s) the item answers, in a line. `instruction` = the person's words.

## 3. Save and show — nothing is generated yet
`batch_save` with all items (defaults: model `gemini-3-pro-image`, size `2K`, aspect `4:5` unless the brief says otherwise). Then show the prompts **in the chat**: at the top the total images and the estimate from `batch_save`; per item: code, the feedback it answers, before → after with the changed words marked (regenerates) or the full prompt (fresh), the input packshots by name, `n`.

Wait. Edits come back per code: update only those items with `batch_save` (`id` + the changed items), show the changed prompts again, wait again. When the person approves, `batch_save` with `approve: true`.

## 4. Generate
`image_batch` with the batch id (concurrency 3 by default). It makes every item, refreshes the local folders immediately, and starts the Drive upload and review-deck redraw (`redraw` = the batch's codes) in the background. When it's done, add each item's new versions to its `deliverable.yaml` `rounds` entry as `options`, with the reference it followed in `refs`, then `review_deck` (target draft, `redraw` = those codes), so each round slide shows the previous version, the reference and 3 options (`review-deck` skill, Revision rounds).

## 5. Report
Open every returned file. Per deliverable, one line: what worked, what didn't, and the comment check (✓/✗ per requested change, labels front-facing and readable). Then: done / failed (with the reason) / cost. Failed items: fix the cause, `batch_save` the item, approve, and `image_batch` again — only items not done run, and nothing is paid twice. Say when the Drive upload and deck redraw have finished (`batch_get` shows `background`).
