import fs from 'node:fs';
import { readYaml, slugify, writeYamlAtomic } from './fsutil.mjs';
import { writeMeta } from './schemas.mjs';
import { ensureConcept, layout, listConcepts, listDeliverables } from './workspace.mjs';

// Sections: a deck groups assets under a title ("HERO SERIES") with shared mood and overview slides.
// Each section is a concept (projects/<p>/concepts/<slug>/concept.yaml, source: deck): its assets are
// the section's codes and its refs the shared images, stored once and shown with every asset in it.
// Readable copies go in concepts/<slug>/references/. Projects not yet migrated still have the older
// sections.yaml, read until the next deck import or `studio migrate` turns it into concepts.

const legacyFile = (client, project) => layout.sections(client, project);

/** The project's deck sections: [{ name, slug, codes, images }]. */
export function readSections(client, project) {
  const all = listConcepts(client, project).filter((c) => c.source === 'deck');
  // A section the deck no longer has keeps its concept, emptied; it's no longer a section.
  const deck = all.filter((c) => (c.assets ?? []).length || (c.refs ?? []).length);
  if (all.length) return deck.map((c) => ({ name: c.name, slug: c.slug, codes: c.assets ?? [], images: c.refs ?? [] }));
  return readYaml(legacyFile(client, project), {})?.sections ?? [];
}

/** The section a deliverable belongs to, with its images. */
export function sectionFor(client, project, code) {
  return readSections(client, project).find((s) => (s.codes ?? []).some((c) => c.toLowerCase() === String(code).toLowerCase())) ?? null;
}

/**
 * Saves section images: [{ section, codes, sha, mime, width, height, role, slide }]. Entries from the
 * same source are replaced; others (e.g. added by hand) are kept. Returns the section count.
 */
export function saveSections(client, project, images, source) {
  // Replace what this source added before: its images go, and a section left without images keeps
  // only the deliverables named by the new images (or disappears).
  const before = readSections(client, project);
  const existing = before
    .map((s) => {
      const kept = (s.images ?? []).filter((i) => i.source !== source);
      return { ...s, images: kept, codes: kept.length === (s.images ?? []).length ? s.codes ?? [] : [] };
    })
    .filter((s) => s.images.length);
  const byName = new Map(existing.map((s) => [s.name, s]));
  for (const im of images) {
    const sec = byName.get(im.section) ?? { name: im.section, codes: [], images: [] };
    sec.codes = [...new Set([...(sec.codes ?? []), ...im.codes])].sort();
    if (!sec.images.some((x) => x.sha === im.sha && x.role === im.role)) sec.images.push({ sha: im.sha, mime: im.mime, width: im.width, height: im.height, role: im.role, slide: im.slide, source });
    byName.set(im.section, sec);
  }
  const sections = [...byName.values()].filter((s) => s.images.length);
  writeDeckConcepts(client, project, sections, before);
  return sections.length;
}

/** Writes sections as deck concepts, links each asset to its own, and retires sections.yaml. */
export function writeDeckConcepts(client, project, sections, before = readSections(client, project)) {
  const slugs = new Map();
  for (const sec of sections) {
    const slug = ensureConcept(client, project, sec.name, { status: 'chosen', source: 'deck' });
    const f = layout.conceptYaml(layout.concept(client, project, slug));
    writeMeta('concept', f, { ...readYaml(f, {}), assets: [...new Set((sec.codes ?? []).map((c) => String(c).toUpperCase()))], refs: sec.images ?? [] });
    slugs.set(sec.name, slug);
  }
  // A deck section that's gone keeps its concept (it may hold work) but no longer its deck images.
  for (const old of before) {
    if (slugs.has(old.name) || !old.slug) continue;
    const f = layout.conceptYaml(layout.concept(client, project, old.slug));
    writeMeta('concept', f, { ...readYaml(f, {}), assets: [], refs: [] });
  }
  for (const d of listDeliverables(client, project)) {
    const sec = sections.find((s) => (s.codes ?? []).some((c) => String(c).toUpperCase() === d.code.toUpperCase()));
    const y = layout.assetYaml(d.dir);
    const meta = readYaml(y, {}) ?? {};
    const next = { ...meta };
    if (sec) next.section = sec.name;
    else delete next.section;
    if (sec && !next.concept) next.concept = slugs.get(sec.name);
    if (JSON.stringify(next) !== JSON.stringify(meta)) writeYamlAtomic(y, next);
  }
  if (fs.existsSync(legacyFile(client, project))) fs.rmSync(legacyFile(client, project));
}

/** Deck slide titles from decks/<deck>/slides.md: slide number → title. */
function slideTitles(client, deckSlug) {
  const f = deckSlug ? layout.deckSlides(layout.deck(client, deckSlug)) : null;
  if (!f || !fs.existsSync(f)) return new Map();
  return new Map([...fs.readFileSync(f, 'utf8').matchAll(/^## Slide (\d+)(?: — (.*))?$/gm)].map((m) => [Number(m[1]), (m[2] ?? '').trim()]));
}

/**
 * Turns mood/overview images that were copied into several deliverables into shared sections.
 * Groups images by the exact set of deliverables that share them; names each group after the
 * nearest all-capitals title slide before it in the deck. Safe to run again.
 */
export function consolidateSections(client, project) {
  const dels = listDeliverables(client, project);
  const shared = new Map();
  for (const d of dels) {
    const meta = readYaml(layout.assetYaml(d.dir), {}) ?? {};
    for (const f of meta.files ?? []) {
      if (!['mood', 'overview'].includes(f.role) || f.source === 'upload') continue;
      const key = `${f.sha}|${f.role}`;
      const e = shared.get(key) ?? { ...f, codes: new Set() };
      e.codes.add(d.code);
      shared.set(key, e);
    }
  }
  const groups = new Map();
  for (const e of shared.values()) {
    if (e.codes.size < 2) continue;
    const sig = [...e.codes].sort().join(',');
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(e);
  }
  if (!groups.size) return { sections: 0, moved: 0 };
  const deck = readYaml(layout.projectYaml(client, project), {})?.deck;
  const titles = slideTitles(client, deck);
  const titleBefore = (n) => {
    for (let i = n; i > 0; i--) {
      const t = titles.get(i) ?? '';
      if (t && t.length <= 60 && t === t.toUpperCase() && /[A-Z]/.test(t) && !/^CREATIVE\b/.test(t)) return t.replace(/\s+/g, ' ');
    }
    return null;
  };
  const images = [];
  let i = 0;
  for (const [sig, list] of groups) {
    i++;
    const firstSlide = Math.min(...list.map((x) => x.slide ?? Infinity));
    const name = (Number.isFinite(firstSlide) && titleBefore(firstSlide)) || `Section ${i}`;
    for (const e of list) images.push({ section: name, codes: sig.split(','), sha: e.sha, mime: e.mime, width: e.width ?? null, height: e.height ?? null, role: e.role, slide: e.slide ?? null });
  }
  const count = saveSections(client, project, images, 'deck');
  // Remove the per-deliverable copies that are now shared.
  const movedKeys = new Set(images.map((x) => `${x.sha}|${x.role}`));
  let moved = 0;
  for (const d of dels) {
    const y = layout.assetYaml(d.dir);
    const meta = readYaml(y, {}) ?? {};
    const before = (meta.files ?? []).length;
    meta.files = (meta.files ?? []).filter((f) => !movedKeys.has(`${f.sha}|${f.role}`) || f.source === 'upload');
    moved += before - meta.files.length;
    if (meta.files.length !== before) writeYamlAtomic(y, meta);
  }
  return { sections: count, moved };
}

export const sectionSlug = (name) => slugify(name) || 'section';
