# Review deck slide types

Every slide is 10 × 5.625 in, white, with the same header (asset code, section · direction, products, key message) and footer (client · project · Review, "Updated <date>", which is when the slide was last redrawn). A sample of each, with made-up content: `docs/review-deck/sample.pptx`.

## Cover
Project name, client, updated date. Or a full-bleed image when `links.review_deck.cover` is set.

## Overview
One row per asset: code, products, key message, number of versions, status counts. Rejected versions are only counted.

## Scene guide / Chosen scene (per project look)
```
┌──────────────────────────────────────────────────────────┐
│ Scene   BEACH · CHOSEN SCENE        Applies to A1, A2     │
├───────────────────────┬──────────────────────────────────┤
│ THE SCENE             │ [scene image] [scene image]      │
│ Warm limestone cove   │                                  │
│ KEYWORDS              │                                  │
│ warm brown limestone  │                                  │
│ COLOURS ■ Sky #…      │                                  │
│         ■ Rocks #…    │                                  │
└───────────────────────┴──────────────────────────────────┘
```
Before a pick, "Scene options" slides show the options lettered A, B, C.

## Concept board
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · CONCEPT BOARD                              │
│ Directions before we generate. Comment by letter…         │
│ ┌ A  Name   [Liked] ┐ ┌ B  Name  [Maybe] ┐ ┌ C  Name ──┐ │
│ │ [ref][ref][ref]   │ │ [ref]            │ │ No refs   │ │
│ │ idea text         │ │ idea text        │ │ idea text │ │
│ └───────────────────┘ └──────────────────┘ └───────────┘ │
└──────────────────────────────────────────────────────────┘
```

One slide per asset, with every direction side by side (the columns narrow as more are added). Scene options keep three per slide.

## Round options: `rounds:` in deliverable.yaml
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · ROUND 4 · 1 OF 2             KEY MESSAGE   │
│ The previous version and the reference, then the options │
│ [previous]  │ [opt 1]      [opt 2]      [opt 3]           │
│ Previous·id │ Option 1·id  Option 2·id  Option 3·id       │
│ REFERENCE   │ – edit       – edit       – edit            │
│ [ref][ref]  │ – edit       – edit                         │
└──────────────────────────────────────────────────────────┘
```
Three options per slide (`per_slide` on the round in project.yaml changes it); the previous version and the round's `refs` (up to three) repeat on the left of every slide. Without options yet, one slide: the previous version with the changes for the round and the references.

## Brief (once per asset)
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · BRIEF                        KEY MESSAGE   │
├──────────────┬───────────────────┬───────────────────────┤
│              │ CREATIVE IDEA     │ CHANGES REQUESTED     │
│  [current    │ idea text         │ 24 Nov                │
│   working-   │ PROMPT KEYWORDS   │ • change  (who)       │
│   deck       │ (CURRENT VISUAL)  │ ✓ done                │
│   visual]    │ keyword · keyword │                       │
│              │ COLOUR PALETTE ■… │                       │
└──────────────┴───────────────────┴───────────────────────┘
```
`current_prompt:` in deliverable.yaml keeps the prompt that made the working-deck visual (given by the person); `current_keywords:` (its key words, picked out by you) show under the creative idea in bold teal. With only a prompt, a shortened prompt shows instead. With no working-deck visual, a grey "Not in the working deck yet" box takes its place.

## Versions grid (no shortlist)
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · DIRECTION · 1 OF 2           KEY MESSAGE   │
├──────────────────────────────────────────────────────────┤
│ [img]        [img]        [img]        [img]              │
│ ID: Option 1 ID: Option 2 ID: Option 3 ID: Option 4       │
│ [Needs rev.] [Needs rev.] …   date · model                │
│ note         note         note         note               │
└──────────────────────────────────────────────────────────┘
```
Four per slide, one row, all the same height; more spill onto "2 of 3" slides. ID is the last six characters of the version's id (as in the file name). One set of grid slides per `review_groups` direction. The concept board (if any) sits between the brief and the grids.

### Direction with references: `review_groups[].refs`
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · DIRECTION · 1 OF 2           KEY MESSAGE   │
├──────────────────────────────────────────────────────────┤
│ REFERENCE  │ VERSIONS                                     │
│ [ref]      │ [img]          [img]          [img]          │
│            │ ID: Option 1   ID: Option 2   ID: Option 3   │
│ [ref]      │ [Needs rev.]   …  date · model               │
│            │ note           note           note           │
└──────────────────────────────────────────────────────────┘
```
`review_groups: [{ name, versions, refs: [<sha> | "references/x.png"] }]` (up to three refs, stacked). The references sit on the left of every slide of that direction; three versions per slide on the right. Directions without `refs` keep the plain four-across grid.

## Selected (shortlist): `selected:` in deliverable.yaml
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · DIRECTION                    KEY MESSAGE   │
├──────────────────────┬───────────────────────────────────┤
│                      │ Selected                          │
│                      │ [Needs review] Option 1 · date    │
│     [image, large]   │ ───────────────────────────────── │
│                      │ COMMENTS                          │
│                      │ •  One change per point           │
│                      │ •  In simple English              │
└──────────────────────┴───────────────────────────────────┘
```
Title defaults to "Selected"; `title:` overrides it (e.g. "Second option", "Not working"). With no `notes`, the latest open changes requested are shown.

## Before / after: `compare:` in deliverable.yaml
```
┌──────────────────────────────────────────────────────────┐
│ A1   SECTION · NAME                         KEY MESSAGE   │
│ note                                                      │
│                  │ [opt 1]   [opt 2]   [opt 3]            │
│  [preferred,     │ Option 1  Option 2  Option 3           │
│   large]         │ – edit    – edit    – edit             │
│                  │           – edit    – edit             │
│ Preferred · id   │                                       │
└──────────────────┴───────────────────────────────────────┘
```
The grid picks the column count that makes the options largest, never larger than the preferred image. `edits` under each option list what changed in its prompt compared with the preferred one.
