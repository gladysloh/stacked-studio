// The Workbench: clients → projects → assets → images. Review each asset's versions by status, pick what
// the team sees, record the team's decisions, refine, and keep both decks up to date.
// Plain ES module, no build step.
// Routes: #/  #/c/<client>  #/c/<client>/p/<project>  #/c/<client>/p/<project>/d/<code>
//         #/image/<id>[/<output>]  #/compare/<id:out>,<id:out>  #/all

const $ = (sel) => document.querySelector(sel);
// Optional parts are written as `cond ? el : null`: never render empty slots as text.
const replaceChildren = Element.prototype.replaceChildren;
Element.prototype.replaceChildren = function (...kids) {
  return replaceChildren.apply(this, kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
};
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : String(k));
  return el;
}
async function api(path, body) {
  const res = await fetch(`/api/${path}`, body !== undefined ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(json.fix ? `${json.error} ${json.fix}` : json.error);
  return json;
}
const media = (sha) => (sha ? `/media/${sha}` : '');
const enc = encodeURIComponent;

// Statuses, in the order work moves: the user selects what the team sees; the team asks for a
// refine; a version sent to the client is Submitted until they sign it off (Final). Rejected
// versions stay out of both decks.
const STATUS = { new: 'Needs review', selected: 'Selected', refine: 'Refine', submitted: 'Submitted', approved: 'Final', rejected: 'Rejected', not_started: 'Not started', in_progress: 'In progress' };
const TABS = ['new', 'selected', 'refine', 'submitted', 'approved', 'rejected'];
const badge = (s) => h('span', { class: `badge ${s}` }, STATUS[s] ?? s);
const thumb = (sha, alt = '') => (sha ? h('img', { src: media(sha), alt, loading: 'lazy' }) : h('div', { class: 'noimg' }, 'No image yet'));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const ui = { picked: new Set(), seenRuns: new Set(), started: false, filter: '', tab: {}, focus: 0 };

function setMeta(m) {
  if (!m) return;
  $('#meta').textContent = [m.agent ?? 'No agent found', m.providers?.length ? m.providers.join(', ') : 'Test images', `$${Number(m.spent_today ?? 0).toFixed(2)} of $${m.daily_cap} today`].join(' · ');
  if (m.runs) renderRuns(m.runs);
}
function crumbs(...parts) {
  $('#crumbs').replaceChildren(...parts.flatMap((p, i) => [i ? h('span', { class: 'muted' }, ' / ') : null, p.href ? h('a', { href: p.href }, p.label) : h('span', {}, p.label)]));
}
function toast(text, kind = '') {
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), kind === 'bad' ? 8000 : 3500);
}

/** Minimal, safe markdown: headings, bullets, paragraphs. */
function md(text) {
  const out = h('div', { class: 'md' });
  for (const block of String(text ?? '').split(/\n{2,}/)) {
    const t = block.trim();
    if (!t) continue;
    const head = t.match(/^(#{1,3})\s+(.*)$/);
    if (head) out.append(h(`h${Math.min(4, head[1].length + 2)}`, {}, head[2]));
    else if (/^[-*]\s/m.test(t)) out.append(h('ul', {}, ...t.split('\n').map((l) => h('li', {}, l.replace(/^[-*]\s+/, '')))));
    else out.append(h('p', {}, t));
  }
  return out;
}

/** Counts by status as small chips; zero counts are left out. */
function chips(counts = {}, order = ['new', 'selected', 'refine', 'submitted', 'approved']) {
  const list = order.filter((s) => counts[s]);
  return list.length ? h('span', { class: 'chips' }, ...list.map((s) => h('span', { class: `badge ${s}` }, `${counts[s]} ${STATUS[s]}`))) : null;
}

/** Updates the draft or the team review deck (all assets, or only `codes`). */
function deckButtons(client, project, decks = {}, codes = null) {
  const out = h('span', { class: 'muted small' });
  const run = (target) => async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    out.textContent = `Updating the ${target === 'team' ? 'team review' : 'draft'} deck…`;
    try {
      const r = await api('deck', { client, project, target, codes });
      out.replaceChildren(`${r.changed?.length ?? 0} section${r.changed?.length === 1 ? '' : 's'} updated · `, h('a', { href: r.url, target: '_blank', rel: 'noopener' }, 'Open deck'));
    } catch (err) {
      out.textContent = '';
      toast(err.message, 'bad');
    }
    btn.disabled = false;
  };
  return h('span', { class: 'row deckbar' },
    h('button', { onclick: run('draft'), title: 'Every version and round, rejected ones left out' }, codes ? 'Update draft deck' : 'Update draft deck (all)'),
    decks.draft ? h('a', { class: 'link', href: decks.draft, target: '_blank', rel: 'noopener' }, 'Draft ↗') : null,
    h('button', { onclick: run('team'), title: 'Only what the team should see: the rounds newest first, chosen versions only' }, codes ? 'Update team review' : 'Update team review (all)'),
    decks.team ? h('a', { class: 'link', href: decks.team, target: '_blank', rel: 'noopener' }, 'Review ↗') : null,
    out);
}

// ---------- Clients ----------
async function home() {
  const d = await api('overview');
  setMeta(d);
  crumbs({ label: 'Clients' });
  $('#view').replaceChildren(
    h('div', { class: 'row head' }, h('h2', {}, 'Clients')),
    h('div', { class: 'grid cards' },
      ...d.clients.map((c) => h('a', { class: 'tile', href: `#/c/${enc(c.slug)}` }, thumb(c.cover, c.name), h('div', { class: 'cap col' }, h('b', {}, c.name), h('span', { class: 'muted' }, `${c.projects} project${c.projects === 1 ? '' : 's'} · ${c.images} images`)))),
      h('a', { class: 'tile', href: '#/c/_scratch' }, h('div', { class: 'noimg' }, 'No client'), h('div', { class: 'cap col' }, h('b', {}, 'No client'), h('span', { class: 'muted' }, d.scratch_inbox ? `${d.scratch_inbox} in inbox` : 'Scratch work')))),
    d.clients.length ? null : h('p', { class: 'muted' }, 'No clients yet. Add one with `studio client new "<name>"` or import a client pack.'));
}

// ---------- Client ----------
async function clientView(client) {
  const d = await api(`client/${enc(client)}`);
  setMeta(d);
  crumbs({ label: 'Clients', href: '#/' }, { label: d.client.name });
  const lib = d.library ?? {};
  $('#view').replaceChildren(
    h('div', { class: 'row head' }, h('h2', {}, d.client.name), d.client.industry ? h('span', { class: 'muted' }, d.client.industry) : null),
    d.projects.length
      ? h('div', { class: 'grid cards' }, ...d.projects.map((p) => h('a', { class: 'tile', href: `#/c/${enc(client)}/p/${enc(p.slug)}` }, thumb(p.cover, p.name),
          h('div', { class: 'cap col' }, h('b', {}, p.name), h('span', { class: 'muted' }, p.deliverables != null ? `${p.deliverables} assets · ${p.images} images` : '')))))
      : h('p', { class: 'muted' }, 'No projects yet. Share a brief with your agent ("set up a project from this brief") or make an image for this client.'),
    h('details', { class: 'card more', open: (d.inbox ?? []).length ? true : null },
      h('summary', {}, `More${(d.inbox ?? []).length ? ` · ${d.inbox.length} in inbox` : ''}`),
      h('div', { class: 'row lib' },
        h('button', { onclick: () => api('open', { client }) }, 'Open folder'),
        d.drive_folder ? h('a', { class: 'btn', href: d.drive_folder, target: '_blank', rel: 'noopener' }, 'Drive folder') : null,
        ...(client === '_scratch' ? [] : [['brand', 'Brand', null], ['products', 'Products', lib.products], ['library/references', 'References', lib.references], ['library/past-work', 'Past work', lib.past_work], ['library/moodboards', 'Moodboards', lib.boards]].map(([sub, label, n]) =>
          h('button', { onclick: () => api('open', { client, sub }).catch(() => toast(`No ${label.toLowerCase()} yet.`)) }, `${label}${n == null ? '' : ` · ${n}`}`)))),
      inboxSection(client, d),
      client === '_scratch' ? null : driveSection(client, d)));
}

function inboxSection(client, d) {
  const note = h('input', { placeholder: 'Note for these images (optional): e.g. "new serum packshots" or "refs for D01"', 'aria-label': 'Note', class: 'grow' });
  const status = h('span', { class: 'muted' });
  const picker = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', multiple: true, hidden: true, onchange: (e) => upload([...e.target.files]) });
  async function upload(files) {
    files = files.filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    for (const [i, f] of files.entries()) {
      status.textContent = `Uploading ${i + 1} of ${files.length}…`;
      const res = await fetch(`/api/upload?client=${enc(client)}&name=${enc(f.name)}&note=${enc(note.value)}`, { method: 'POST', body: f });
      if (!res.ok) status.textContent = (await res.json()).error;
    }
    clientView(client);
  }
  const drop = h('div', { class: 'drop', tabindex: '0', role: 'button', 'aria-label': 'Upload images',
    onclick: () => picker.click(), onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && picker.click(),
    ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
    ondragleave: (e) => e.currentTarget.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); e.currentTarget.classList.remove('over'); upload([...e.dataTransfer.files]); } },
    'Drop images here, or click to choose');
  const items = d.inbox ?? [];
  const fileAs = (it) => {
    const sel = h('select', { 'aria-label': `File ${it.name} as` }, ...[['', 'File as…'], ['product', 'Product photo'], ['reference', 'Reference'], ['logo', 'Logo'], ['past_work', 'Past work'], ['discard', 'Discard']].map(([v, l]) => h('option', { value: v }, l)));
    sel.addEventListener('change', async () => {
      if (!sel.value) return;
      const extra = sel.value === 'product' ? { product: prompt('Product name?') ?? '' } : {};
      if (sel.value === 'product' && !extra.product) return (sel.value = '');
      await api('inbox', { client, items: [{ name: it.name, as: sel.value, ...extra }] });
      clientView(client);
    });
    return sel;
  };
  return h('section', { class: 'sub' },
    h('div', { class: 'row' }, h('h3', {}, `Inbox${items.length ? ` · ${items.length}` : ''}`), h('span', { class: 'grow' }), status,
      items.length ? h('button', { class: 'primary', onclick: async () => { await api('runs', { kind: 'organise', text: note.value, client }); poll(); } }, 'Organise with agent') : null),
    h('div', { class: 'row' }, note), drop, picker,
    items.length ? h('div', { class: 'grid small' }, ...items.map((it) => h('div', { class: 'tile' }, h('img', { src: media(it.sha), alt: it.name, loading: 'lazy' }), h('div', { class: 'cap col' }, h('span', { class: 'clip' }, it.name), it.note ? h('span', { class: 'muted clip' }, it.note) : null, fileAs(it))))) : null);
}

function driveSection(client, d) {
  const parts = [['brand', 'Logos'], ['products', 'Products'], ['library', 'Library (references, past work, moodboards)'], ['final', 'Final images'], ['versions', 'All versions'], ['references', 'Deck references']];
  const checks = parts.map(([v, l]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: v, checked: ['brand', 'products', 'library', 'final'].includes(v) }), l));
  const out = h('span', { class: 'muted' });
  const ready = d.google?.connected && d.drive_folder;
  return h('section', { class: 'sub' }, h('h3', {}, 'Upload to Drive'),
    ready
      ? h('div', {}, h('div', { class: 'row' }, ...checks), h('div', { class: 'row', style: 'margin-top:8px' },
          h('button', { class: 'primary', onclick: async (e) => {
            e.target.disabled = true;
            out.textContent = 'Uploading…';
            try {
              const r = await api('drive-push', { client, parts: checks.map((c) => c.firstChild).filter((i) => i.checked).map((i) => i.value) });
              out.textContent = `Uploaded ${r.uploaded}, already there ${r.already}.`;
            } catch (err) { out.textContent = err.message; }
            e.target.disabled = false;
          } }, 'Upload'), out))
      : h('p', { class: 'muted' }, !d.google?.configured ? 'Google is not set up for this team yet (docs/google-setup.md).' : !d.google?.connected ? 'Connect Google first: studio connect google' : `This client has no Drive folder yet: studio drive init ${client}`));
}

// ---------- Project: the asset list ----------
async function projectView(client, project) {
  const d = await api(`project/${enc(client)}/${enc(project)}`);
  setMeta(d);
  crumbs({ label: 'Clients', href: '#/' }, { label: client === '_scratch' ? 'No client' : client, href: `#/c/${enc(client)}` }, { label: d.name });
  const q = h('input', { type: 'search', placeholder: 'Find an asset: code, product, message…', 'aria-label': 'Find', class: 'grow', value: ui.find ?? '' });
  const FILTERS = [['', 'All'], ['new', 'Needs review'], ['selected', 'Selected'], ['refine', 'Refine'], ['submitted', 'Submitted'], ['approved', 'Final'], ['none', 'Not started']];
  const has = (x, f) => (f === 'none' ? !x.images : (x.counts?.[f] ?? 0) > 0);
  const filters = h('div', { class: 'filters', role: 'group', 'aria-label': 'Show' }, ...FILTERS.map(([v, l]) => h('button', { 'aria-pressed': String(ui.filter === v), onclick: () => ((ui.filter = v), projectView(client, project)) }, l)));
  const list = h('div', { class: 'assets' });
  const render = () => {
    const words = q.value.toLowerCase();
    const rows = d.deliverables.filter((x) => (!ui.filter || has(x, ui.filter)) && (!words || `${x.code} ${x.product} ${x.key_message} ${x.group ?? ''}`.toLowerCase().includes(words)));
    const card = (x) => h('a', { class: 'asset', href: `#/c/${enc(client)}/p/${enc(project)}/d/${enc(x.code)}` },
      thumb(x.thumb, x.code),
      h('div', { class: 'col' },
        h('span', { class: 'row' }, h('b', { class: 'code' }, x.code), x.product ? h('span', { class: 'clip' }, x.product) : null),
        x.key_message ? h('span', { class: 'muted clip' }, x.key_message) : null,
        x.images ? chips(x.counts) : h('span', { class: 'muted' }, x.thumb_kind === 'deck' ? 'Deck image only' : 'Not started')));
    // Deck groups (Working, Approved, Other…) as headings, in the deck's order; ungrouped assets last.
    const groups = [...(d.groups ?? []), null].filter((g) => rows.some((x) => (x.group ?? null) === g));
    list.replaceChildren(...(groups.length > 1 || groups[0]
      ? groups.flatMap((g) => [h('h3', { class: 'group' }, g ?? 'Other assets'), ...rows.filter((x) => (x.group ?? null) === g).map(card)])
      : rows.map(card)));
    if (!rows.length) list.replaceChildren(h('div', { class: 'empty' }, d.deliverables.length ? 'Nothing matches.' : 'No assets in this project yet.'));
  };
  q.addEventListener('input', () => ((ui.find = q.value), render()));
  render();
  $('#view').replaceChildren(
    h('div', { class: 'row head' }, h('h2', {}, d.name), h('span', { class: 'grow' }), h('button', { onclick: () => api('open', { client, sub: `projects/${project}` }) }, 'Open folder')),
    h('div', { class: 'card flow' }, h('b', {}, 'How work moves'), h('span', { class: 'muted' }, ' Generate → Select what the team sees (Reject the rest) → the team asks for a Refine, or it is Submitted to the client → the client signs it off: Final.'), h('div', { class: 'row' }, deckButtons(client, project, d.decks))),
    d.brief ? h('details', { class: 'card' }, h('summary', {}, 'Project brief'), md(d.brief)) : null,
    h('div', { class: 'row' }, filters, q), list);
}

// ---------- Asset: 3D Studio (opens in its own tab) ----------
async function open3d(client, project, code) {
  const tab = window.open('', '_blank'); // opened now, so the browser doesn't block it
  try {
    const r = await api('studio3d', { client, project, code });
    if (tab) tab.location = r.url;
    else location.href = r.url;
  } catch (e) {
    tab?.close();
    toast(`Could not open the 3D Studio: ${e.message}`, 'bad');
  }
}

// ---------- Asset: review versions by status ----------
async function deliverableView(client, project, code) {
  const d = await api(`deliverable/${enc(client)}/${enc(project)}/${enc(code)}`);
  setMeta(d);
  crumbs({ label: 'Clients', href: '#/' }, { label: client === '_scratch' ? 'No client' : client, href: `#/c/${enc(client)}` }, { label: project, href: `#/c/${enc(client)}/p/${enc(project)}` }, { label: code });
  const counts = d.counts ?? {};
  const key = `${client}/${project}/${code}`;
  // Open on the first tab that has something to do.
  let tab = ui.tab[key] ?? (counts.new ? 'new' : counts.selected ? 'selected' : counts.refine ? 'refine' : counts.submitted ? 'submitted' : counts.approved ? 'approved' : 'new');
  const reload = () => deliverableView(client, project, code);
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, ...TABS.map((s) => h('button', { role: 'tab', 'aria-selected': String(tab === s), class: `tab ${s}`, onclick: () => { ui.tab[key] = s; ui.focus = 0; reload(); } }, STATUS[s], h('span', { class: 'n' }, String(counts[s] ?? 0)))));
  const list = (d.versions ?? []).filter((v) => v.status === tab);
  const compareBtn = h('button', { disabled: ui.picked.size < 2, onclick: () => (location.hash = `#/compare/${[...ui.picked].join(',')}`) }, ui.picked.size ? `Compare ${ui.picked.size}` : 'Compare');
  const grid = h('div', { class: 'vgrid' }, ...list.map((v, i) => versionTile(v, i, { client, project, code, reload })));
  const open = (d.review_notes ?? []).filter((n) => !n.done).length;
  $('#view').replaceChildren(
    h('div', { class: 'row head' },
      h('h2', {}, code), h('span', { class: 'col tight' }, d.product ? h('span', {}, d.product) : null, d.key_message ? h('span', { class: 'muted' }, d.key_message) : null),
      h('span', { class: 'grow' }), h('button', { title: "Set up this asset's shot in 3D: products, camera, lights, render", onclick: () => open3d(client, project, code) }, '3D Studio'), h('button', { onclick: () => api('open', { client, sub: d.folder }).catch(() => {}) }, 'Open folder')),
    h('div', { class: 'row' }, deckButtons(client, project, d.decks, [code])),
    h('div', { class: 'asset-page' },
      h('div', { class: 'col gap' },
        h('div', { class: 'row' }, tabs, h('span', { class: 'grow' }), compareBtn),
        list.length ? grid : h('div', { class: 'empty' }, tab === 'new' ? 'Nothing waiting for review. Make a new image on the right.' : `No ${STATUS[tab].toLowerCase()} versions.`),
        h('p', { class: 'muted small' }, 'Keys: ← → move · S select · R reject · U reset · B submit · F final · E change')),
      h('div', { class: 'col gap' },
        notesCard(client, project, code, d, open),
        newImageCard(client, project, code),
        d.brief ? h('details', { class: 'card' }, h('summary', {}, 'Brief'), md(d.brief)) : null,
        d.comments.length ? h('details', { class: 'card' }, h('summary', {}, `Deck comments · ${d.comments.filter((c) => !c.resolved).length} open`), ...d.comments.map((c) => h('p', { class: c.resolved ? 'muted' : '' }, h('b', {}, c.author ?? 'Comment'), ' ', c.body, c.resolved ? ' (resolved)' : ''))) : null,
        Object.keys(d.deck_images).length ? h('details', { class: 'card' }, h('summary', {}, 'From the working deck'),
          ...Object.entries(d.deck_images).map(([role, shas]) => h('div', {}, h('p', { class: 'muted' }, `${role[0].toUpperCase()}${role.slice(1)} · ${shas.length}`), h('div', { class: 'strip' }, ...shas.map((s) => h('a', { href: media(s), target: '_blank', rel: 'noopener' }, h('img', { src: media(s), alt: role, loading: 'lazy' }))))))) : null)));
  // Keyboard review on the grid.
  const tiles = [...grid.children];
  if (tiles.length) tiles[Math.min(ui.focus, tiles.length - 1)].focus({ preventScroll: true });
}

/**
 * What each status can move to. Select is the user's call; Refine records the team's; Submit marks
 * a version sent to the client; Final is the client's sign-off. Client feedback sends it to Refine.
 */
function actionsFor(status) {
  return {
    new: [['select', 'Select', 'ok'], ['reject', 'Reject', 'bad']],
    selected: [['submit', 'Submit', 'ok'], ['refine', 'Refine', ''], ['reset', 'Reset', 'quiet'], ['reject', 'Reject', 'bad']],
    refine: [['submit', 'Submit', 'ok'], ['select', 'Back to Selected', 'quiet'], ['reject', 'Reject', 'bad']],
    submitted: [['approve', 'Final', 'ok'], ['refine', 'Feedback: refine', ''], ['reset', 'Reset', 'quiet']],
    approved: [['refine', 'Refine', 'quiet'], ['reset', 'Reset', 'quiet']],
    rejected: [['reset', 'Reset', 'quiet']],
  }[status] ?? [];
}

function versionTile(v, i, { client, project, code, reload }) {
  const ref = `${v.id}:${v.output}`;
  const act = (action) => async (e) => {
    e?.preventDefault();
    try {
      await api('review', { id: v.id, output: v.output, action });
      ui.focus = i;
      toast(`${v.name}: ${STATUS[{ select: 'selected', reject: 'rejected', refine: 'refine', submit: 'submitted', approve: 'approved', reset: 'new' }[action]]}`);
      reload();
    } catch (err) { toast(err.message, 'bad'); }
  };
  const tile = h('article', { class: `vtile${ui.picked.has(ref) ? ' picked' : ''}`, tabindex: '0', 'aria-label': `${v.name}, ${STATUS[v.status]}` },
    h('a', { href: `#/image/${v.id}/${v.output}`, class: 'pic', tabindex: '-1' }, thumb(v.sha, v.caption ?? v.name)),
    h('div', { class: 'meta' },
      h('div', { class: 'row' }, h('b', {}, v.name), h('span', { class: 'muted small' }, [day(v.created), v.model].filter(Boolean).join(' · ')), h('span', { class: 'grow' }),
        h('label', { class: 'pick', title: 'Tick to compare' }, h('input', { type: 'checkbox', checked: ui.picked.has(ref), onchange: (e) => { e.target.checked ? ui.picked.add(ref) : ui.picked.delete(ref); reload(); } }), 'Compare')),
      v.caption || v.instruction ? h('p', { class: 'what', title: v.instruction ?? '' }, v.caption ?? v.instruction) : null,
      ...(v.comments ?? []).slice(-2).map((c) => h('p', { class: 'small clip', title: c.note }, h('b', {}, c.author), ' ', c.note)),
      h('div', { class: 'row actions' },
        ...actionsFor(v.status).map(([a, l, cls]) => h('button', { class: cls, onclick: act(a) }, l)),
        h('span', { class: 'grow' }),
        h('button', { class: 'quiet', onclick: () => changeDialog(v, { client, project, code }) }, 'Change…'))));
  tile.addEventListener('keydown', (e) => {
    if (e.target !== tile || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const sib = (dir) => { const all = [...tile.parentElement.children]; const n = all[all.indexOf(tile) + dir]; if (n) { n.focus(); ui.focus = all.indexOf(n); } };
    const can = (a) => actionsFor(v.status).some(([x]) => x === a);
    if (k === 'arrowright' || k === 'arrowdown') { e.preventDefault(); sib(1); }
    else if (k === 'arrowleft' || k === 'arrowup') { e.preventDefault(); sib(-1); }
    else if (k === 's' && can('select')) act('select')(e);
    else if (k === 'r' && can('reject')) act('reject')(e);
    else if (k === 'u' && can('reset')) act('reset')(e);
    else if (k === 'b' && can('submit')) act('submit')(e);
    else if (k === 'f' && can('approve')) act('approve')(e);
    else if (k === 'e') { e.preventDefault(); changeDialog(v, { client, project, code }); }
    else if (k === 'enter') location.hash = `#/image/${v.id}/${v.output}`;
  });
  return tile;
}

/** Make a changed version: Regenerate (a new image from the same prompt with the change), or Edit this image. */
function changeDialog(v, { client, project }) {
  const ask = h('textarea', { placeholder: 'What should change? e.g. "warmer light, smaller bottle"', 'aria-label': 'What should change', rows: 4 });
  const n = h('select', { 'aria-label': 'How many' }, ...[1, 2, 3].map((x) => h('option', { value: x }, `${x} image${x > 1 ? 's' : ''}`)));
  const dlg = h('dialog', { class: 'dlg' });
  const go = (kind) => async () => {
    if (!ask.value.trim()) return ask.focus();
    await api('runs', { kind, text: ask.value, id: v.id, output: v.output, client, project, n: Number(n.value) });
    dlg.close();
    toast(kind === 'refine' ? 'Editing…' : 'Regenerating…');
    poll();
  };
  dlg.append(
    h('div', { class: 'row' }, h('img', { src: media(v.sha), alt: '', class: 'mini' }), h('div', { class: 'col' }, h('b', {}, `Change ${v.name}`), h('span', { class: 'muted small' }, 'Regenerate makes a new image from the same prompt with only this part replaced. Edit changes this image directly.'))),
    ask,
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: go('regenerate') }, 'Regenerate'), n, h('button', { onclick: go('refine') }, 'Edit this image'), h('button', { onclick: go('direction') }, 'New direction'), h('span', { class: 'grow' }), h('button', { class: 'quiet', onclick: () => dlg.close() }, 'Cancel')));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  ask.focus();
}

function newImageCard(client, project, code) {
  const ask = h('textarea', { placeholder: `Describe a new image for ${code}… (the brief, products and brand rules are used automatically)`, 'aria-label': 'New image', rows: 3 });
  const n = h('select', { 'aria-label': 'How many' }, ...[1, 2, 3, 4].map((x) => h('option', { value: x }, `${x} image${x > 1 ? 's' : ''}`)));
  return h('div', { class: 'card' }, h('h3', {}, 'New image'), ask, h('div', { class: 'row', style: 'margin-top:8px' }, n, h('button', { class: 'primary', onclick: async () => {
    if (!ask.value.trim()) return ask.focus();
    await api('runs', { kind: 'new', text: ask.value, client, project, deliverable: code, n: Number(n.value) });
    ask.value = '';
    toast('Making…');
    poll();
  } }, 'Make')));
}

/** Changes requested (deliverable.yaml review_notes): tick off, remove, add. */
function notesCard(client, project, code, d, open) {
  const notes = d.review_notes ?? [];
  const edit = async (body) => {
    await api('notes', { client, project, deliverable: code, ...body });
    deliverableView(client, project, code);
  };
  const text = h('input', { placeholder: 'A change to make, e.g. "warmer light, less shadow"', 'aria-label': 'New change', class: 'grow' });
  const from = h('input', { placeholder: 'From', 'aria-label': 'From', size: 8 });
  const add = () => text.value.trim() && edit({ action: 'add', change: text.value, from: from.value });
  text.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  return h('div', { class: 'card notes' },
    h('h3', {}, `Changes requested${notes.length ? ` · ${open} open` : ''}`),
    notes.length ? h('ul', {}, ...[...notes].reverse().map((n) => h('li', { class: n.done ? 'done' : '' },
      h('input', { type: 'checkbox', checked: n.done, 'aria-label': 'Done', onchange: () => edit({ action: n.done ? 'undone' : 'done', index: n.index }) }),
      h('span', { class: 'grow' }, n.change, h('small', { class: 'muted' }, ` ${[n.from, n.date].filter(Boolean).join(' · ')}`)),
      h('button', { class: 'x', 'aria-label': 'Remove', title: 'Remove', onclick: () => confirm('Remove this change?') && edit({ action: 'remove', index: n.index }) }, '×')))) : h('p', { class: 'muted' }, 'Nothing requested yet.'),
    h('div', { class: 'row' }, text, from, h('button', { onclick: add }, 'Add')));
}

// ---------- All images (flat board) ----------
async function allImages() {
  const s = await api(`state?status=${enc(ui.filter)}`);
  setMeta(s);
  crumbs({ label: 'Clients', href: '#/' }, { label: 'All images' });
  const filters = h('div', { class: 'filters' }, ...[['', 'All'], ...TABS.map((t) => [t, STATUS[t]])].map(([v, l]) => h('button', { 'aria-pressed': String(ui.filter === v), onclick: () => ((ui.filter = v), allImages()) }, l)));
  $('#view').replaceChildren(h('div', { class: 'row' }, filters),
    s.tiles.length ? h('div', { class: 'grid' }, ...s.tiles.map((t) => h('a', { class: 'tile', href: `#/image/${t.id}` }, thumb(t.sha, t.prompt ?? ''),
      h('div', { class: 'cap' }, h('span', {}, [t.client === '_scratch' ? null : t.client, t.deliverable, `v${t.version}`].filter(Boolean).join(' · ')), badge(t.status))))) : h('div', { class: 'empty' }, 'No images yet.'));
}

// ---------- Image ----------
async function imagePage(id, output = 0) {
  const { image, versions, shas } = await api(`image/${id}`);
  const out = image.outputs[output] ?? image.outputs[0];
  const sha = shas[id]?.[output]?.sha;
  const c = image.client;
  const back = image.deliverable ? `#/c/${enc(c)}/p/${enc(image.project)}/d/${enc(image.deliverable)}` : `#/c/${enc(c)}/p/${enc(image.project)}`;
  crumbs({ label: 'Clients', href: '#/' }, { label: c === '_scratch' ? 'No client' : c, href: `#/c/${enc(c)}` }, { label: image.project, href: `#/c/${enc(c)}/p/${enc(image.project)}` }, ...(image.deliverable ? [{ label: image.deliverable, href: back }] : []), { label: `${id.slice(-6)}${image.outputs.length > 1 ? ` · ${output + 1}` : ''}` });
  const act = (action, extra = {}) => async () => {
    await api('review', { id, output, action, ...extra });
    imagePage(id, output);
  };
  const comment = h('input', { placeholder: 'Comment', 'aria-label': 'Comment', class: 'grow' });
  const v = { id, output, sha, name: `${id.slice(-6)}${image.outputs.length > 1 ? ` · ${output + 1}` : ''}` };
  $('#view').replaceChildren(
    h('div', { class: 'image' },
      h('div', { class: 'stage' },
        h('img', { src: media(sha), alt: image.prompt ?? '' }),
        image.outputs.length > 1 ? h('div', { class: 'outs' }, ...image.outputs.map((o, i) => h('img', { src: media(shas[id][i].sha), class: i === output ? 'on' : '', alt: `Option ${i + 1}`, onclick: () => (location.hash = `#/image/${id}/${i}`) }))) : null),
      h('div', { class: 'side' },
        h('div', { class: 'card' },
          h('div', { class: 'row' }, h('b', {}, v.name), badge(out.status), h('span', { class: 'grow' }), h('a', { class: 'link', href: back }, 'Back to asset')),
          h('div', { class: 'row actions', style: 'margin-top:10px' }, ...actionsFor(out.status).map(([a, l, cls]) => h('button', { class: cls, onclick: act(a) }, l)), h('span', { class: 'grow' }), h('button', { onclick: () => changeDialog(v, { client: c, project: image.project }) }, 'Change…')),
          image.what_changed ? h('p', {}, h('span', { class: 'muted' }, 'What changed: '), image.what_changed) : null,
          image.instruction ? h('p', { class: 'muted' }, `“${image.instruction}”`) : null),
        h('div', { class: 'card' }, h('h3', {}, 'Comments'),
          ...(image.comments[output] ?? []).map((cm) => h('p', {}, h('b', {}, cm.author), ' ', cm.note)),
          h('div', { class: 'row' }, comment, h('button', { onclick: async () => { if (comment.value.trim()) await act('comment', { note: comment.value })(); } }, 'Add'))),
        versions.length > 1 ? h('div', { class: 'card' }, h('h3', {}, 'History'),
          h('div', { class: 'versions' }, ...[...versions].reverse().map((x) => h('a', { class: `version${x.id === id ? ' on' : ''}`, href: `#/image/${x.id}` },
            h('img', { src: media(shas[x.id]?.[0]?.sha), alt: '' }),
            h('span', {}, `v${x.version}${x.kind === 'upscale' ? ' · upscaled' : ''}`, h('small', {}, x.what_changed ?? (x.version === 1 ? 'First version' : ''))),
            badge(x.outputs[0]?.status ?? 'new'))))) : null,
        h('details', { class: 'card' }, h('summary', {}, 'Prompt and details'),
          h('pre', {}, [`Prompt: ${image.prompt ?? ''}`, `Model: ${image.provider} ${image.model ?? ''}`, `Settings: ${JSON.stringify(image.settings)}`, `Inputs: ${image.inputs.map((i) => `${i.role}${i.note ? ` (${i.note})` : ''}`).join(', ') || 'none'}`, `Cost: $${image.cost_usd ?? 0}`, `Id: ${image.id}`].join('\n'))))));
}

// ---------- Compare ----------
async function comparePage(spec) {
  const items = spec.split(',').map((s) => {
    const [id, o] = s.split(':');
    return { id, output: Number(o ?? 0) };
  });
  const r = await api('compare', { items });
  crumbs({ label: 'Clients', href: '#/' }, { label: 'Compare' });
  const diff = r.prompt_diff ? h('p', { class: 'diff' }, ...r.prompt_diff.map((d) => (d.op === '=' ? d.text : h(d.op === '-' ? 'del' : 'ins', {}, d.text)))) : null;
  $('#view').replaceChildren(
    h('div', { class: 'row head' }, h('h2', {}, 'Compare'), h('span', { class: 'grow' }), h('button', { onclick: () => { ui.picked.clear(); history.back(); } }, 'Done')),
    h('div', { class: 'compare' }, ...r.items.map((it) => h('div', { class: 'card' },
      h('a', { href: `#/image/${it.id}/${it.output}` }, h('img', { src: media(it.file?.match(/([0-9a-f]{64})/)?.[1]), alt: '' })),
      h('div', { class: 'row', style: 'margin-top:8px' }, h('b', {}, `${it.id.slice(-6)}${it.output ? ` · ${it.output + 1}` : ''}`), badge(it.status ?? 'new'), h('span', { class: 'grow' }),
        h('button', { class: 'ok', onclick: async () => { await api('review', { id: it.id, output: it.output, action: 'select' }); toast('Selected'); comparePage(spec); } }, 'Select'))))),
    diff ? h('div', { class: 'card', style: 'margin-top:16px' }, h('h3', {}, 'Prompt changes'), diff) : null);
}

// ---------- Runs ----------
const RUN_LABEL = { new: 'New image', refine: 'Edit', direction: 'New direction', regenerate: 'Regenerate', check: 'Check', organise: 'Organise inbox' };
function renderRuns(runs) {
  const recent = runs.filter((r) => ['queued', 'running'].includes(r.status) || Date.now() - new Date(r.finished ?? r.created).getTime() < 60_000);
  $('#runs').replaceChildren(...recent.slice(0, 4).map((r) => h('div', { class: `run ${r.status}` },
    h('div', { class: 'row' }, h('b', {}, RUN_LABEL[r.kind] ?? r.kind), h('span', { class: 'muted' }, r.status), h('span', { class: 'grow' }),
      ['queued', 'running'].includes(r.status) ? h('button', { onclick: async () => { await api(`runs/${r.id}/stop`, {}); poll(); } }, 'Stop') : null),
    r.text ? h('div', { class: 'muted' }, `“${r.text.slice(0, 80)}”`) : null,
    h('div', { class: 'step' }, r.message ?? r.steps.at(-1) ?? ''),
    r.images?.length ? h('a', { href: `#/image/${r.images.at(-1)}` }, 'Open') : null)));
  for (const r of runs) {
    if (['done', 'failed'].includes(r.status) && !ui.seenRuns.has(r.id)) {
      ui.seenRuns.add(r.id);
      if (ui.started) route();
    }
  }
  ui.started = true;
}
let timer = null;
function poll() {
  clearTimeout(timer);
  api('runs').then((runs) => {
    renderRuns(runs);
    if (runs.some((r) => ['queued', 'running'].includes(r.status))) timer = setTimeout(poll, 1500);
  });
}

// ---------- Routing ----------
function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  let render;
  if (parts[0] === 'c' && parts[2] === 'p' && parts[4] === 'd') render = deliverableView(parts[1], parts[3], parts[5]);
  else if (parts[0] === 'c' && parts[2] === 'p') render = projectView(parts[1], parts[3]);
  else if (parts[0] === 'c' && parts[1]) render = clientView(parts[1]);
  else if (parts[0] === 'image') render = imagePage(parts[1], Number(parts[2] ?? 0));
  else if (parts[0] === 'compare') render = comparePage(parts[1]);
  else if (parts[0] === 'all') render = allImages();
  else render = home();
  render.catch((err) => $('#view').replaceChildren(h('div', { class: 'empty' }, err.message)));
}
window.addEventListener('hashchange', () => {
  ui.filter = '';
  route();
});
route();
poll();
