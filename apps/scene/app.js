import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import htm from 'htm';
import * as THREE from 'three';
import { ENVS, swatch } from './env.js';
import {
  MM, RAD, r2, lensToFov, fovToLens, uid, clamp, LENSES, FRAMES, LONG_EDGES, QUALITIES, FSTOPS, LIGHT_TYPES, LIGHT_PRESETS, isRect, kelvinHex,
  store, ed, emit, useStore, setStatus, setShow, pushUndo, undo, redo, change, live, findItem, uniqueName, modesFor, select,
  getRig, setRig, focusMm, cameraRotationDeg, fixture, blankDoc, renderSize, worldMatrix, topMatrix, decompose, setParent,
  commitShot, switchShot, saveShot, deleteShot, exportDoc, docFromJson, b2w,
} from './doc.js';
import { editor, uploads, assetUrl, loadModel, guessUp, modelInner, frameProducts, VIEW_NAMES } from './viewport.js';

const html = htm.bind(React.createElement);
ed.current = editor;

// The 3D Studio for one asset: hierarchy on the left, the studio in the middle with the camera preview in
// the corner, properties on the right, shots along the bottom. The set saves to the asset's 3d/scene.json
// as you work; Render writes 3d/renders/<shot>-<time>.png plus the scene that made it.

// ---------------------------------------------------------------- actions

function newObject(type, extra = {}) {
  const base = { sphere: 'Sphere', plane: 'Plane', cube: 'Cube', model: 'Model', pedestal: 'Pedestal' }[type];
  const c = store.doc.camera;
  return {
    id: uid(),
    type,
    asset: null,
    x: r2(c.tx),
    y: r2(c.ty),
    z: type === 'sphere' || type === 'cube' ? 50 : 0,
    rx: 0,
    ry: 0,
    rz: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    visible: true,
    locked: false,
    parent: null,
    material: {},
    ...(type === 'model' || type === 'pedestal' ? {} : { color: type === 'plane' ? '#e9e6f2' : '#f2d25c' }),
    ...(type === 'pedestal' ? { pedestal: { shape: 'cylinder', w: 120, d: 120, h: 60, turn: 0 } } : {}),
    ...extra,
    name: uniqueName(extra.name || base),
  };
}
function addPrimitive(type) {
  const o = newObject(type);
  change((d) => d.objects.push(o));
  select(o.id);
  setStatus(type === 'pedestal' ? `Added ${o.name}. Put a product on it with "Place on" in its properties.` : `Added ${o.name}.`);
}
function addAsset(a) {
  const o = newObject('model', { name: a.name, asset: a.ref });
  change((d) => d.objects.push(o));
  select(o.id);
  setStatus(`Added ${o.name}. It stands at the aim point; drop it to the floor if it floats.`);
}
function addLight(type) {
  const c = store.doc.camera;
  const a = (getRig(c).around - 45) * RAD;
  const T = LIGHT_TYPES[type];
  const dist = type === 'directional' ? 1200 : 900;
  const l = fixture(uniqueName(T.name), type, r2(c.tx + dist * Math.sin(a)), r2(c.ty - dist * Math.cos(a)), r2(c.tz + (type === 'directional' ? 900 : 350)), T.energy, T.size);
  change((d) => d.lights.push(l));
  select(l.id);
}
function duplicate(id = store.sel) {
  const f = findItem(id);
  if (!f || (f.kind !== 'object' && f.kind !== 'light')) return;
  const copy = { ...structuredClone(f.item), id: uid(), name: uniqueName(f.item.name), x: f.item.x + 30, locked: false };
  change((d) => (f.kind === 'object' ? d.objects : d.lights).push(copy));
  select(copy.id);
  setStatus(`Duplicated as ${copy.name}.`);
}
function remove(id = store.sel) {
  const f = findItem(id);
  if (!f || (f.kind !== 'object' && f.kind !== 'light')) return;
  if (f.item.locked) return setStatus(`${f.item.name} is locked. Unlock it to delete it.`);
  change((d) => {
    for (const o of d.objects) if (o.parent === id) setParent(o, null, d.objects);
    d.objects = d.objects.filter((x) => x.id !== id);
    d.lights = d.lights.filter((x) => x.id !== id);
  });
  delete store.missing[id];
  if (store.sel === id) select(null);
  setStatus(`Deleted ${f.item.name}.`);
}
function toggleVisible(id = store.sel) {
  const f = findItem(id);
  if (!f || !('visible' in f.item)) return;
  change(() => (f.item.visible = !f.item.visible));
}
function toggleLock(id = store.sel) {
  const f = findItem(id);
  if (!f || (f.kind !== 'object' && f.kind !== 'light')) return;
  change(() => (f.item.locked = !f.item.locked));
  editor.attach();
}
function replaceAsset(id, ref) {
  const o = findItem(id)?.item;
  if (!o || !ref || o.asset === ref) return;
  change(() => {
    o.asset = ref;
    delete o.up;
  });
  setStatus(`${o.name} now uses ${ref.split('/').pop()}; it kept its place.`);
}
/** Top of a pedestal (Blender mm, world Z). */
const pedestalTop = (p) => decompose(worldMatrix(p).multiply(topMatrix(p))).z;
/** Stands the object on whatever it stands on: the floor (Z = 0) or its pedestal's top. */
function dropToFloor(id = store.sel, { undoable = true } = {}) {
  const o = findItem(id)?.item;
  if (!o || findItem(id).kind !== 'object') return;
  const b = editor.objectsBox([id]);
  if (!b) return;
  const p = o.parent && store.doc.objects.find((x) => x.id === o.parent);
  const floor = p ? pedestalTop(p) : 0;
  change(() => (o.z = r2(o.z - (b.min[2] - floor))), { undoable });
}
/** Puts an object on a pedestal (its centre, standing on the top), or back on the floor. */
function placeOn(id, pid) {
  const o = findItem(id)?.item;
  if (!o) return;
  pushUndo();
  setParent(o, pid || null);
  if (pid) o.x = o.y = 0;
  editor.sync();
  dropToFloor(id, { undoable: false });
  const p = pid && findItem(pid)?.item;
  setStatus(p ? `${o.name} is on ${p.name}: it turns with the turntable.` : `${o.name} is back on the floor.`);
}
function setEnv(preset) {
  const d = store.doc;
  if (d.env.preset === preset) return;
  const was = ENVS[d.env.preset]?.lights;
  const now = ENVS[preset].lights;
  change(() => {
    d.env = { ...d.env, preset, params: { ...ENVS[preset].defaults } };
    if (was !== now) d.lights = LIGHT_PRESETS[now === 'outdoor' ? 'outdoor' : 'product'].make();
  });
  setStatus(`Set: ${ENVS[preset].name}${was !== now ? `. Lights switched to ${now === 'outdoor' ? 'sun + soft fill' : 'studio'} (Undo keeps your old lights)` : ''}.`);
}
function applyLightPreset(key) {
  change((d) => (d.lights = LIGHT_PRESETS[key].make()));
  setStatus(`Lights: ${LIGHT_PRESETS[key].name}.`);
}
function focusOnSelected() {
  const f = findItem(store.sel);
  if (f?.kind !== 'object') return setStatus('Select a product first, then focus on it.');
  const b = editor.objectsBox([f.item.id]);
  if (!b) return;
  const c = store.doc.camera;
  const mid = [0, 1, 2].map((i) => (b.min[i] + b.max[i]) / 2);
  change(() => {
    c.focus_mm = r2(Math.hypot(mid[0] - c.x, mid[1] - c.y, mid[2] - c.z));
    c.dof = true;
  });
  setStatus(`Focus on ${f.item.name}: ${Math.round(c.focus_mm)} mm.`);
}
function setView(v) {
  editor.setView(v);
  emit();
}

// ---------------------------------------------------------------- files

const kindOf = (name) => (/\.glb$/i.test(name) ? 'glb' : /\.(png|jpe?g)$/i.test(name) ? 'texture' : /\.hdr$/i.test(name) ? 'hdri' : null);

/** Uses an uploaded texture or HDRI: a texture goes on the selected primitive or pedestal; an HDRI lights the set. */
function useFile(f) {
  if (f.kind === 'hdri') {
    change((d) => (d.env.look = { ...d.env.look, hdri: f.ref }));
    return `${f.name} now lights the set (Set → Environment light).`;
  }
  const o = findItem(store.sel);
  if (o?.kind === 'object' && o.item.type !== 'model') {
    change(() => (o.item.material = { ...(o.item.material || {}), texture: f.ref }));
    return `${f.name} is on ${o.item.name}.`;
  }
  return `${f.name} is ready: pick it as a texture on a primitive or pedestal.`;
}

async function importFiles(files) {
  files = [...files];
  const json = files.find((f) => f.name.toLowerCase().endsWith('.json'));
  if (json) return importScene(json);
  if (store.deliverable) {
    const saved = files.filter((f) => kindOf(f.name));
    for (const f of saved) {
      try {
        const r = await (await fetch(`/api/upload?d=${store.deliverable.id}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f })).json();
        if (!r.ok) throw new Error(r.error);
        if (r.asset) {
          store.assets.push(r.asset);
          const o = newObject('model', { name: f.name.replace(/\.glb$/i, ''), asset: r.asset.ref });
          change((d) => d.objects.push(o));
          select(o.id);
          setStatus(`Saved ${f.name} to ${store.deliverable.folder} and added it to the set.`);
        } else {
          store.files.push(r.file);
          setStatus(`Saved ${f.name} to the asset. ${useFile(r.file)}`);
        }
      } catch (e) {
        setStatus(`Could not save ${f.name}: ${e.message}`);
      }
    }
    files = files.filter((f) => !saved.includes(f));
    if (!files.length) return;
  }
  for (const f of files) uploads.set(f.name, URL.createObjectURL(f));
  for (const f of files.filter((x) => kindOf(x.name) === 'texture' || kindOf(x.name) === 'hdri')) {
    const file = { id: uid(), name: f.name, kind: kindOf(f.name), ref: `upload:${f.name}`, url: uploads.get(f.name) };
    store.files.push(file);
    setStatus(useFile(file));
  }
  const models = files.filter((f) => /\.(glb|gltf)$/i.test(f.name));
  if (!models.length) return;
  pushUndo();
  const added = [];
  for (const f of models) {
    const ref = `upload:${f.name}`;
    const waiting = store.doc.objects.filter((o) => o.asset === ref && store.missing[o.id]);
    if (waiting.length) {
      for (const o of waiting) {
        delete store.missing[o.id];
        editor.dropNode(o.id, editor.nodes.get(o.id));
      }
      continue;
    }
    const o = newObject('model', { name: f.name.replace(/\.(glb|gltf)$/i, ''), asset: ref });
    store.doc.objects.push(o);
    added.push(o);
  }
  editor.sync();
  if (added.length) select(added.at(-1).id);
  emit();
  setStatus(`Imported ${models.map((f) => f.name).join(', ')}.`);
}

function reattach(id, file) {
  const o = findItem(id)?.item;
  if (!o) return;
  uploads.set(file.name, URL.createObjectURL(file));
  change(() => (o.asset = `upload:${file.name}`));
  delete store.missing[id];
  const n = editor.nodes.get(id);
  if (n) editor.dropNode(id, n);
  editor.sync();
  emit();
}

const stamp = () => {
  const t = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}${p(t.getMonth() + 1)}${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}`;
};
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'shot';
function saveFile(name, href) {
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
}
function download(shotId) {
  const data = exportDoc(shotId);
  const name = `scene-${shotId ? slug(data.shot) + '-' : ''}${stamp()}.json`;
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  saveFile(name, url);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  setStatus(`Exported ${name}.`);
}

/** The final render: the active camera at full size, no equipment or helpers, saved under the asset with its scene. */
async function renderShot() {
  if (store.rendering) return;
  const d = store.doc;
  const [w, h] = renderSize(d);
  const max = editor.maxRenderSize();
  if (Math.max(w, h) > max) return setStatus(`${w}×${h} is bigger than this graphics card can render (${max} px). Pick a smaller size.`);
  const shot = d.shots.find((s) => s.id === d.activeShot)?.name ?? 'shot';
  const base = `${store.plate ? 'plate-' : ''}${slug(shot)}-${stamp()}`;
  store.rendering = true;
  setStatus(`Rendering ${w}×${h}…`);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const canvas = editor.shotCanvas(w, h);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    const scene = JSON.stringify(exportDoc(), null, 2);
    if (store.deliverable) {
      const id = store.deliverable.id;
      const a = await (await fetch(`/api/render?d=${id}&name=${base}.png`, { method: 'POST', body: blob })).json();
      if (!a.ok) throw new Error(a.error);
      const b = await (await fetch(`/api/render-scene?d=${id}&name=${base}.json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: scene })).json();
      if (!b.ok) throw new Error(b.error);
      await loadRenders();
      setStatus(`Rendered ${w}×${h}: ${a.file} (and the scene that made it).`);
    } else {
      saveFile(`${base}.png`, URL.createObjectURL(blob));
      saveFile(`${base}.json`, URL.createObjectURL(new Blob([scene], { type: 'application/json' })));
      setStatus(`Rendered ${w}×${h}: downloaded ${base}.png and its scene.`);
    }
  } catch (e) {
    setStatus(`Render failed: ${e.message}`);
  }
  store.rendering = false;
  emit();
}
async function loadRenders() {
  if (!store.deliverable) return;
  try {
    const j = await (await fetch(`/api/renders?d=${store.deliverable.id}`)).json();
    store.renders = j.renders || [];
    emit();
  } catch {}
}

// ---------------------------------------------------------------- asset folder: save, revert, copy a set, load

// Nothing is written until the person presses Save (⌘S): then 3d/scene.json is overwritten.
// Revert goes back to the last save (or to how the set opened, if it was never saved).
let lastSaved = ''; // the document as last saved / opened, to tell if there are changes
let savedScene = null; // that same state as scene JSON, for Revert
let hasFile = false; // 3d/scene.json exists
let saving = false;
const markClean = () => {
  lastSaved = JSON.stringify(store.doc);
  savedScene = exportDoc();
};
const dirty = () => Boolean(store.deliverable) && JSON.stringify(store.doc) !== lastSaved;
async function saveScene() {
  if (!store.deliverable || saving) return;
  const out = exportDoc();
  saving = true;
  try {
    const r = await fetch(`/api/scene?d=${store.deliverable.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(out, null, 2) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error);
    lastSaved = JSON.stringify(store.doc);
    savedScene = out;
    hasFile = true;
    store.saved = `Saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    setStatus(`Saved to ${store.deliverable.folder}/scene.json.`);
  } catch (e) {
    store.saved = '';
    setStatus(`Not saved: ${e.message}`);
  }
  saving = false;
  emit();
}
function revertScene() {
  if (!dirty() || !savedScene) return;
  loadSceneJson(savedScene, 'the last save');
  lastSaved = JSON.stringify(store.doc);
  setStatus(hasFile ? 'Back to the last save. Undo (⌘Z) brings your changes back.' : 'Back to how the set opened. Undo (⌘Z) brings your changes back.');
}
addEventListener('beforeunload', (e) => {
  if (dirty()) e.preventDefault(); // the browser asks before throwing changes away
});
function openAsset(id) {
  location.href = id ? `/?d=${id}` : '/?d=';
}
/** Takes another asset's set, lights, room light and shots; products it shares keep their places. */
async function copySetFrom(id) {
  const other = store.deliverables.find((x) => x.id === id);
  const j = await (await fetch(`/api/scene?d=${id}`)).json();
  const src = docFromJson(j.scene);
  if (!src) return setStatus(`${other?.code ?? 'That asset'} has no saved set yet.`);
  change((d) => {
    d.env = src.env;
    d.ambient = src.ambient;
    d.lights = src.lights;
    d.shots = src.shots;
    d.activeShot = src.activeShot;
    d.camera = { ...src.camera };
    d.render = { ...d.render, aspect: [...src.render.aspect] };
    const used = new Set();
    for (const o of d.objects) {
      const i = src.objects.findIndex((x, k) => x.asset && x.asset === o.asset && !used.has(k));
      if (i < 0) continue;
      used.add(i);
      for (const k of ['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz']) o[k] = src.objects[i][k];
      o.parent = null;
    }
  });
  store.thumbs = {};
  editor.queueThumbs();
  setStatus(`Copied the set, lights and shots from ${other?.code}. Shared products took their places.`);
}

async function importScene(file) {
  let j;
  try {
    j = JSON.parse(await file.text());
  } catch {
    return setStatus('That file is not valid JSON.');
  }
  loadSceneJson(j, file.name);
}

function loadSceneJson(j, label, { initial = false } = {}) {
  const doc = docFromJson(j);
  if (!doc) return setStatus('Not a scene file: it needs camera and objects.');
  if (!initial) pushUndo();
  store.doc = doc;
  store.missing = {};
  store.thumbs = {};
  if (editor.nodes) for (const [id, n] of [...editor.nodes]) editor.dropNode(id, n);
  store.sel = null;
  editor.sync();
  editor.queueThumbs();
  const miss = doc.objects.filter((o) => o.type === 'model' && !assetUrl(o.asset)).length;
  store.status = `${initial ? 'Opened' : 'Imported'} ${label}${miss ? ` · ${miss} model${miss > 1 ? 's' : ''} to re-attach` : ''}.`;
  emit();
}

async function boot() {
  await bootInner();
  if (!savedScene) markClean();
}
async function bootInner() {
  let d = new URLSearchParams(location.search).get('d');
  try {
    const r = await fetch('/api/deliverables');
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    store.deliverables = j.deliverables;
    if (d === null) d = j.current;
    const sc = await (await fetch(d ? `/api/scene?d=${encodeURIComponent(d)}` : '/api/scene')).json();
    if (sc.error) throw new Error(sc.error);
    store.assets = sc.assets;
    store.files = sc.files || [];
    store.deliverable = sc.deliverable;
    if (sc.deliverable) store.doc = blankDoc(sc.deliverable.aspect);
    if (sc.scene) {
      loadSceneJson(sc.scene, `${sc.deliverable.code} · 3d/scene.json`, { initial: true });
      hasFile = true;
      markClean();
      return;
    }
  } catch {
    store.offline = true;
    store.assets = [];
  }
  const auto = store.assets.filter((a) => a.autoload);
  if (!auto.length) {
    store.status = store.offline ? 'No model server: drop or import .glb/.gltf files.' : store.deliverable ? `No 3D models for ${store.deliverable.code}'s products yet: drop a .glb to add one.` : 'No models found: drop or import .glb/.gltf files.';
    return;
  }
  // load first, then line them up along X with a small gap, standing on the floor
  const loaded = await Promise.allSettled(auto.map((a) => loadModel(a.url).then((s) => ({ a, s }))));
  const items = [];
  let height = 0;
  for (const r of loaded) {
    if (r.status !== 'fulfilled') continue;
    const { a, s } = r.value;
    const up = guessUp(s);
    const b = new THREE.Box3().setFromObject(modelInner(s, up)); // Blender space, metres
    height = Math.max(height, (b.max.z - b.min.z) / MM);
    items.push({ a, up, w: (b.max.x - b.min.x) / MM, cx: (b.min.x + b.max.x) / 2 / MM, zmin: b.min.z / MM });
  }
  const gap = 25;
  const total = items.reduce((s, i) => s + i.w, 0) + gap * Math.max(0, items.length - 1);
  let x = -total / 2;
  for (const i of items) {
    store.doc.objects.push(newObject('model', { name: i.a.name, asset: i.a.ref, up: i.up, x: r2(x + i.w / 2 - i.cx), y: 0, z: r2(-i.zmin) }));
    x += i.w + gap;
  }
  const c = store.doc.camera;
  const [aw, ah] = store.doc.render.aspect;
  const t = Math.tan((lensToFov(c.lens) * RAD) / 2);
  const dist = Math.max(400, (total * 1.15) / (2 * t * (aw / ah)), (height * 1.3) / (2 * t));
  Object.assign(c, { tx: 0, ty: 0, tz: r2(height / 2) });
  setRig(c, { dist, around: 0, elev: 4 });
  commitShot();
  const failed = loaded.filter((r) => r.status === 'rejected').length;
  store.status = `On set: ${items.map((i) => i.a.name).join(', ')}${failed ? ` · ${failed} failed` : ''}${store.deliverable ? '. New set: press Save to keep it with the asset' : ''}.`;
}

// ---------------------------------------------------------------- UI pieces

const svg = (d, extra = {}) => html`<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" ...${extra}>${d}</svg>`;
const Icon = {
  eye: svg(html`<path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5Z" /><circle cx="8" cy="8" r="2" />`),
  eyeOff: svg(html`<path d="M2 2l12 12M6.5 3.3A7 7 0 0 1 8 3c4.5 0 7 5 7 5a12 12 0 0 1-2 2.6M4 4.6C2 6 1 8 1 8s2.5 5 7 5a6.6 6.6 0 0 0 3-.7" />`),
  lock: svg(html`<rect x="3.5" y="7" width="9" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />`),
  unlock: svg(html`<rect x="3.5" y="7" width="9" height="7" rx="1.5" /><path d="M5.5 7V5a2.5 2.5 0 0 1 4.9-.7" />`),
  copy: svg(html`<rect x="5" y="5" width="9" height="9" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5" />`),
  x: svg(html`<path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />`),
  expand: svg(html`<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />`),
};

function Num({ value, onChange, step = 1, ax, title, label, disabled, min, max }) {
  const [text, setText] = useState(null);
  const shown = text ?? (Number.isFinite(value) ? String(r2(value)) : '');
  return html`<div className=${'num' + (ax ? ' ax' : '')} title=${title}>
    ${ax && html`<span className=${'ax ' + ax}>${ax.toUpperCase()}</span>`}
    <input
      type="number"
      step=${step}
      min=${min}
      max=${max}
      value=${shown}
      disabled=${disabled}
      aria-label=${label || title || ax}
      onFocus=${() => pushUndo()}
      onChange=${(e) => {
        setText(e.target.value);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onChange(v);
      }}
      onBlur=${() => setText(null)}
      onKeyDown=${(e) => e.key === 'Enter' && e.target.blur()}
    />
  </div>`;
}

function Vec({ label, item, keys, step = 1, disabled }) {
  return html`<div className="vec">
    <label>${label}</label>
    ${keys.map((k, i) => html`<${Num} key=${k} ax=${'xyz'[i]} step=${step} value=${item[k]} disabled=${disabled} label=${`${label} ${'XYZ'[i]}`} onChange=${live((v) => (item[k] = v))} />`)}
  </div>`;
}

/** Slider + number for one value. */
function Slider({ label, value, min, max, step = 1, unit = '', onChange, disabled, hint }) {
  return html`<div className=${'slider' + (disabled ? ' off' : '')}>
    <div className="sl-head"><span title=${hint}>${label}</span><span className="sl-val"><${Num} step=${step} value=${value} label=${label} disabled=${disabled} onChange=${onChange} />${unit}</span></div>
    <input type="range" min=${min} max=${max} step=${step} value=${clamp(value, min, max)} disabled=${disabled} aria-label=${label} onPointerDown=${pushUndo} onChange=${(e) => onChange(+e.target.value)} />
  </div>`;
}

function Colour({ label, value, onChange, disabled }) {
  return html`<label className="vec one"><span>${label}</span><input type="color" value=${value} disabled=${disabled} onFocus=${pushUndo} onChange=${(e) => onChange(e.target.value)} /></label>`;
}
function Check({ label, checked, onChange, disabled, title }) {
  return html`<label className="check" title=${title}><input type="checkbox" checked=${Boolean(checked)} disabled=${disabled} onChange=${(e) => onChange(e.target.checked)} /> ${label}</label>`;
}
function Seg({ value, options, onChange, label, disabled }) {
  return html`<div className="seg" role="group" aria-label=${label}>
    ${options.map(([v, l, t]) => html`<button key=${v} className=${value === v ? 'on' : ''} aria-pressed=${value === v} title=${t} disabled=${disabled} onClick=${() => onChange(v)}>${l}</button>`)}
  </div>`;
}
function Section({ title, children, open = true }) {
  return html`<details className="group" open=${open}><summary>${title}</summary><div className="group-body">${children}</div></details>`;
}

// ---------------------------------------------------------------- toolbar

function TopBar() {
  useStore();
  const jsonInput = useRef();
  const f = findItem(store.sel);
  const setMode = (m) => {
    store.mode = m;
    editor.attach();
    emit();
  };
  return html`<header className="top">
    <h1>3D Studio</h1>
    <label className="asset-pick">
      <span className="sr">Asset</span>
      <select aria-label="Asset" value=${store.deliverable?.id ?? ''} onChange=${(e) => openAsset(e.target.value)}>
        <option value="">No asset (free scene)</option>
        ${store.deliverables.map((x) => html`<option key=${x.id} value=${x.id}>${x.name}</option>`)}
      </select>
    </label>
    ${store.deliverable &&
    html`<button className=${'btn' + (dirty() ? ' primary' : '')} title=${`Overwrite ${store.deliverable.folder}/scene.json (⌘S)`} disabled=${!dirty() && hasFile} onClick=${saveScene}>Save</button>
      <button className="btn" title=${hasFile ? 'Throw away the changes since the last save' : 'Back to how the set opened'} disabled=${!dirty()} onClick=${revertScene}>Revert</button>
      <span className=${'saved' + (dirty() ? ' unsaved' : '')} title=${`${store.deliverable.folder}/scene.json`}>${dirty() ? 'Unsaved changes' : hasFile ? store.saved || 'Saved' : 'Not saved yet'}</span>`}
    <span className="sep"></span>
    <${Seg} label="Tool" value=${store.mode} onChange=${setMode} options=${[['select', 'Select', 'Select only (Q)'], ['translate', 'Move', 'Move (W)'], ['rotate', 'Rotate', 'Rotate (E)'], ['scale', 'Scale', 'Scale (R)']].map(([m, l, t]) => [m, l, t])} />
    <${Seg} label="View" value=${store.view} onChange=${setView} options=${[['persp', '3D', 'Perspective studio view (5)'], ['top', 'Top', 'Top (7)'], ['front', 'Front', 'Front (1)'], ['side', 'Side', 'Side (3)'], ['camera', 'Camera', 'Through the active camera (0)']]} />
    <button className="btn" title="Frame the selection, or everything (F)" onClick=${() => editor.frame()}>Frame</button>
    <div className="seg toggles" role="group" aria-label="Show in the studio">
      ${[['grid', 'Grid'], ['axes', 'Axes'], ['bounds', 'Bounds'], ['equipment', 'Equipment']].map(
        ([k, l]) => html`<button key=${k} className=${store.show[k] ? 'on' : ''} aria-pressed=${store.show[k]} title=${`Show ${l.toLowerCase()} in the studio view`} onClick=${() => setShow(k, !store.show[k])}>${l}</button>`,
      )}
    </div>
    <button className="btn" title="Undo (⌘Z)" disabled=${!store.undo.length} onClick=${undo}>Undo</button>
    <button className="btn" title="Redo (⇧⌘Z)" disabled=${!store.redo.length} onClick=${redo}>Redo</button>
    <div className="grow"></div>
    <button className="btn" onClick=${() => jsonInput.current.click()}>Import</button>
    <input ref=${jsonInput} type="file" accept=".json,application/json" hidden onChange=${(e) => (e.target.files[0] && importScene(e.target.files[0]), (e.target.value = ''))} />
    <button className="btn" title="The scene as JSON: every shot, Blender-ready moves" onClick=${() => download()}>Export</button>
  </header>`;
}

// ---------------------------------------------------------------- left: asset + hierarchy

function AssetInfo() {
  useStore();
  const a = store.deliverable;
  if (!a) return null;
  return html`<section className="sec asset">
    <h2>${a.code}</h2>
    <p className="note">${a.products.length ? a.products.join(' · ') : 'No products named in the brief.'} · ${a.aspect.join(':')}</p>
    ${a.withoutModel.length > 0 && html`<p className="note warn-text">No 3D model yet: ${a.withoutModel.join(', ')}</p>`}
    ${a.unmatched.length > 0 && html`<p className="note warn-text">Not in products: ${a.unmatched.join(', ')}</p>`}
    <label className="copy-set">
      <span className="sr">Copy set from another asset</span>
      <select aria-label="Copy set from another asset" value="" onChange=${(e) => e.target.value && copySetFrom(e.target.value)}>
        <option value="">Copy set from another asset…</option>
        ${store.deliverables.filter((x) => x.id !== a.id).map((x) => html`<option key=${x.id} value=${x.id}>${x.name}</option>`)}
      </select>
    </label>
  </section>`;
}

function Row({ id, kind, name, meta, hidden, locked, warn, sub, acts = 'all' }) {
  const all = acts === 'all';
  return html`<li className=${[store.sel === id && 'sel', hidden && 'hidden', sub && 'sub'].filter(Boolean).join(' ')}>
    <button className="pick" onClick=${() => select(id)}>
      <span className=${'dot ' + kind}></span><span className="nm" title=${warn || name}>${name}</span>
      ${meta && html`<span className="meta">${meta}</span>`}
      ${warn && html`<span className="warn" title=${warn}>!</span>`}
      ${locked && html`<span className="lk" title="Locked">${Icon.lock}</span>`}
    </button>
    ${all &&
    html`<span className="acts">
      <button className="btn icon" aria-label=${hidden ? `Show ${name}` : `Hide ${name}`} title=${hidden ? 'Show (H)' : 'Hide (H)'} onClick=${() => toggleVisible(id)}>${hidden ? Icon.eyeOff : Icon.eye}</button>
      <button className="btn icon" aria-label=${locked ? `Unlock ${name}` : `Lock ${name}`} title=${locked ? 'Unlock (L)' : 'Lock: no moving or editing (L)'} onClick=${() => toggleLock(id)}>${locked ? Icon.lock : Icon.unlock}</button>
      <button className="btn icon" aria-label=${`Duplicate ${name}`} title="Duplicate (⌘D)" onClick=${() => duplicate(id)}>${Icon.copy}</button>
      <button className="btn icon" aria-label=${`Delete ${name}`} title="Delete (Del)" onClick=${() => remove(id)}>${Icon.x}</button>
    </span>`}
  </li>`;
}

function AddMenu() {
  const file = useRef();
  const pick = (v) => {
    if (!v) return;
    if (v === 'import') return file.current.click();
    if (v.startsWith('light:')) return addLight(v.slice(6));
    addPrimitive(v);
  };
  return html`<label className="add-menu">
    <span className="sr">Add to the scene</span>
    <select aria-label="Add to the scene" value="" onChange=${(e) => pick(e.target.value)}>
      <option value="">+ Add</option>
      <optgroup label="Staging"><option value="pedestal">Pedestal / turntable</option></optgroup>
      <optgroup label="Props"><option value="cube">Cube</option><option value="sphere">Sphere</option><option value="plane">Plane</option></optgroup>
      <optgroup label="Lights">${Object.entries(LIGHT_TYPES).map(([k, t]) => html`<option key=${k} value=${'light:' + k}>${t.name}</option>`)}</optgroup>
      <optgroup label="Files"><option value="import">Import GLB, texture or HDRI…</option></optgroup>
    </select>
    <input ref=${file} type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.ktx2,.hdr" multiple hidden onChange=${(e) => (importFiles(e.target.files), (e.target.value = ''))} />
  </label>`;
}

const isProduct = (o) => o.type === 'model' && Boolean(store.assets.find((a) => a.ref === o.asset)?.product || /(^|\/)products\//.test(o.asset || ''));

function Hierarchy() {
  useStore();
  const d = store.doc;
  const used = new Set(d.objects.map((o) => o.asset));
  const onWhat = (o) => (o.parent ? `on ${d.objects.find((x) => x.id === o.parent)?.name ?? '?'}` : null);
  const objRow = (o) => html`<${Row} key=${o.id} id=${o.id} kind=${o.type} name=${o.name} meta=${onWhat(o)} hidden=${!o.visible} locked=${o.locked} warn=${store.missing[o.id]} />`;
  const pedestals = d.objects.filter((o) => o.type === 'pedestal');
  const products = d.objects.filter(isProduct);
  const props = d.objects.filter((o) => o.type !== 'pedestal' && !isProduct(o));
  return html`<${React.Fragment}><section className="sec tree-sec">
    <div className="sec-head"><h2>Scene</h2><${AddMenu} /></div>
    <div className="tgroup">Set</div>
    <ul className="tree">
      <${Row} id="env" kind="env" name=${ENVS[d.env.preset]?.name ?? 'Set'} meta=${d.env.look?.hdri ? 'HDRI' : null} acts="none" />
      ${pedestals.map(objRow)}
    </ul>
    <div className="tgroup">Products</div>
    <ul className="tree">
      ${products.map(objRow)}
      ${!products.length && html`<li className="empty">None yet: add one from Products on disk, or drop a GLB.</li>`}
    </ul>
    ${props.length > 0 && html`<div className="tgroup">Props</div><ul className="tree">${props.map(objRow)}</ul>`}
    <div className="tgroup">Camera</div>
    <ul className="tree">
      <${Row} id="camera" kind="camera" name="Camera" meta=${`${Math.round(d.camera.lens)} mm`} acts="none" />
      <${Row} id="target" kind="target" name="Aim point" acts="none" />
    </ul>
    <div className="tgroup">Lights</div>
    <ul className="tree">
      ${d.lights.map((l) => html`<${Row} key=${l.id} id=${l.id} kind=${l.type} name=${l.name} meta=${LIGHT_TYPES[l.type]?.name} hidden=${!l.visible} locked=${l.locked} />`)}
      ${!d.lights.length && html`<li className="empty">No lights. + Add one, or pick a setup under Set.</li>`}
    </ul>
  </section>
  <details className="disk">
    <summary>Products on disk (${store.assets.length})</summary>
    <ul className="tree">
      ${store.assets.map(
        (a) => html`<li key=${a.id}><button className="pick" title=${`${a.ref}\nAdd to the scene`} onClick=${() => addAsset(a)}>
          <span className="dot add">${used.has(a.ref) ? '✓' : '+'}</span><span className="nm">${a.name}</span><span className="meta">${(a.size / 1e6).toFixed(1)} MB</span>
        </button></li>`,
      )}
      ${!store.assets.length && html`<li className="empty">${store.offline ? 'Opened without the model server. Use + Add → Import.' : 'None found.'}</li>`}
    </ul>
  </details><//>`;
}

// ---------------------------------------------------------------- right: properties

const ENV_FIELDS = {
  color: ['Colour', 'color'],
  surface: ['Table', 'color'],
  wall: ['Wall', 'color'],
  a: ['Top left', 'color'],
  b: ['Bottom right', 'color'],
  ground: ['Ground', 'color'],
  sun_elevation: ['Sun height °', 'num', 1, 2, 90],
  sun_azimuth: ['Sun direction °', 'num', 5, -180, 180],
  sun_strength: ['Sun strength', 'num', 0.1, 0, 10],
  haze: ['Haze', 'num', 0.5, 0, 20],
  water: ['Water', 'color'],
  waterline: ['Waterline (mm)', 'num', 1, -50, 400],
  sky: ['Sky', 'color'],
  floor: ['Floor', 'color'],
};

function SizeRow({ o, disabled }) {
  const base = editor.baseSize(o.id);
  const set = (i) =>
    live((v) => {
      const k = ['sx', 'sy', 'sz'][i];
      const s = Math.max(1e-4, v / base[i]);
      if (store.keepProps !== false) {
        const f = s / (o[k] || 1);
        for (const kk of ['sx', 'sy', 'sz']) o[kk] = +(o[kk] * f).toFixed(5);
      } else o[k] = +s.toFixed(5);
    });
  if (!base) return null;
  return html`<div className="vec">
    <label>Size mm</label>
    ${[0, 1, 2].map((i) => html`<${Num} key=${i} ax=${'xyz'[i]} step=${1} value=${base[i] * [o.sx, o.sy, o.sz][i]} disabled=${disabled || base[i] < 1e-3} label=${`Size ${'XYZ'[i]} in mm`} onChange=${set(i)} />`)}
  </div>`;
}
function ScaleRow({ o, disabled }) {
  const keep = store.keepProps !== false;
  const set = (k) =>
    live((v) => {
      if (keep) {
        const f = v / (o[k] || 1);
        for (const kk of ['sx', 'sy', 'sz']) o[kk] = +(o[kk] * f).toFixed(5);
      } else o[k] = v;
    });
  return html`<${React.Fragment}><div className="vec">
      <label>Scale</label>
      ${['sx', 'sy', 'sz'].map((k, i) => html`<${Num} key=${k} ax=${'xyz'[i]} step=${0.01} value=${o[k]} disabled=${disabled} label=${`Scale ${'XYZ'[i]}`} onChange=${set(k)} />`)}
    </div>
    <div className="indent"><${Check} label="Keep proportions" checked=${keep} onChange=${(v) => ((store.keepProps = v), emit())} /></div><//>`;
}

function MaterialPanel({ o, disabled }) {
  const base = editor.baseMaterial(o.id) || { color: '#cccccc', roughness: 0.5, metalness: 0, opacity: 1 };
  const m = o.material || {};
  const setM = (k) => live((v) => (o.material = { ...(o.material || {}), [k]: v }));
  const textures = store.files.filter((f) => f.kind === 'texture');
  const upload = useRef();
  const changed = (k) => (m[k] !== undefined && m[k] !== null ? ' set' : '');
  return html`<${Section} title="Material" open=${Object.keys(m).length > 0}>
    <label className=${'vec one' + changed('color')}><span>Colour</span><input type="color" value=${m.color ?? base.color} disabled=${disabled} onFocus=${pushUndo} onChange=${(e) => setM('color')(e.target.value)} /></label>
    <${Slider} label=${'Roughness' + (m.roughness !== undefined ? ' ·' : '')} value=${m.roughness ?? base.roughness} min=${0} max=${1} step=${0.01} disabled=${disabled} onChange=${setM('roughness')} hint="0 = mirror shine, 1 = matte" />
    <${Slider} label=${'Metallic' + (m.metalness !== undefined ? ' ·' : '')} value=${m.metalness ?? base.metalness} min=${0} max=${1} step=${0.01} disabled=${disabled} onChange=${setM('metalness')} />
    <${Slider} label=${'Opacity' + (m.opacity !== undefined ? ' ·' : '')} value=${m.opacity ?? base.opacity} min=${0} max=${1} step=${0.01} disabled=${disabled} onChange=${setM('opacity')} />
    ${o.type !== 'model' &&
    html`<div className="vec two"><label>Texture</label>
        <select aria-label="Texture" value=${m.texture || ''} disabled=${disabled} onChange=${(e) => change(() => (o.material = { ...m, texture: e.target.value || null }))}>
          <option value="">None</option>
          ${textures.map((t) => html`<option key=${t.ref} value=${t.ref}>${t.name}</option>`)}
        </select>
        <button className="btn" disabled=${disabled} onClick=${() => upload.current.click()}>Upload…</button>
        <input ref=${upload} type="file" accept=".png,.jpg,.jpeg" hidden onChange=${(e) => (importFiles(e.target.files), (e.target.value = ''))} />
      </div>`}
    <div className="row">
      <button className="btn" disabled=${disabled || !Object.keys(m).length} onClick=${() => change(() => (o.material = {}))}>Reset material</button>
      <span className="note">${o.type === 'model' ? 'The model file never changes: these apply in this scene only.' : ''}</span>
    </div>
  <//>`;
}

function PedestalPanel({ o, disabled }) {
  const p = o.pedestal;
  const setP = (k) => live((v) => ((p[k] = Math.max(k === 'turn' ? -360 : 1, v)), p.shape === 'cylinder' && k === 'w' && (p.d = p.w)));
  return html`<${Section} title="Pedestal and turntable">
    <div className="vec two"><label>Shape</label><${Seg} label="Pedestal shape" value=${p.shape} disabled=${disabled} onChange=${(v) => change(() => ((p.shape = v), v === 'cylinder' && (p.d = p.w)))} options=${[['cylinder', 'Round'], ['box', 'Box'], ['rounded', 'Soft box']]} /></div>
    <${Slider} label=${p.shape === 'cylinder' ? 'Diameter' : 'Width'} value=${p.w} min=${20} max=${1200} unit=" mm" disabled=${disabled} onChange=${setP('w')} />
    ${p.shape !== 'cylinder' && html`<${Slider} label="Depth" value=${p.d} min=${20} max=${1200} unit=" mm" disabled=${disabled} onChange=${setP('d')} />`}
    <${Slider} label="Height" value=${p.h} min=${2} max=${1200} unit=" mm" disabled=${disabled} onChange=${setP('h')} />
    <${Slider} label="Turntable" value=${p.turn} min=${-180} max=${180} unit="°" disabled=${disabled} onChange=${setP('turn')} hint="Turns everything placed on this pedestal" />
    <div className="row">
      ${[-45, -15, 15, 45].map((s) => html`<button key=${s} className="btn" disabled=${disabled} onClick=${() => change(() => (p.turn = r2(((p.turn + s + 540) % 360) - 180)))}>${s > 0 ? '+' : ''}${s}°</button>`)}
    </div>
    <p className="note">${store.doc.objects.filter((x) => x.parent === o.id).map((x) => x.name).join(', ') || 'Nothing on it yet: select a product and use Place on.'}</p>
  <//>`;
}

function LightPanel({ l, disabled }) {
  const c = store.doc.camera;
  const rect = isRect(l.type);
  return html`<${Section} title="Light">
    <div className="vec two"><label>Type</label><${Seg} label="Light type" value=${l.type} disabled=${disabled} onChange=${(v) => change(() => ((l.type = v), !isRect(v) && l.shadows === undefined && (l.shadows = true)))} options=${Object.entries(LIGHT_TYPES).map(([k, t]) => [k, t.name])} /></div>
    <${Slider} label=${l.type === 'directional' ? 'Strength' : 'Power'} value=${l.energy} min=${0} max=${l.type === 'directional' ? 10 : 60} step=${0.5} unit=${l.type === 'directional' ? '' : ' W'} disabled=${disabled} onChange=${live((v) => (l.energy = Math.max(0, v)))} />
    ${rect && html`<${Slider} label="Size" value=${l.size} min=${0.1} max=${3} step=${0.05} unit=" m" disabled=${disabled} onChange=${live((v) => (l.size = Math.max(0.05, v)))} />`}
    ${l.type === 'spot' && html`<${Slider} label="Beam angle" value=${l.angle ?? 35} min=${5} max=${80} unit="°" disabled=${disabled} onChange=${live((v) => (l.angle = v))} />`}
    ${!rect && html`<${Slider} label="Softness" value=${l.softness ?? 0.5} min=${0} max=${1} step=${0.05} disabled=${disabled} onChange=${live((v) => (l.softness = v))} hint="Shadow edge and spot falloff" />`}
    <div className="vec two"><label>Colour</label><${Seg} label="Colour by" value=${l.temperature ? 'k' : 'rgb'} disabled=${disabled} onChange=${(v) => change(() => (l.temperature = v === 'k' ? 5600 : null))} options=${[['rgb', 'Colour'], ['k', 'Temperature']]} /></div>
    ${l.temperature
      ? html`<div className="kelvin"><span className="sw" style=${{ background: kelvinHex(l.temperature) }}></span><${Slider} label="Temperature" value=${l.temperature} min=${1800} max=${12000} step=${100} unit=" K" disabled=${disabled} onChange=${live((v) => (l.temperature = clamp(v, 1000, 40000)))} hint="3200 K tungsten · 5600 K daylight · 6500 K overcast" /></div>`
      : html`<${Colour} label=" " value=${l.color} disabled=${disabled} onChange=${live((v) => (l.color = v))} />`}
    ${rect
      ? html`<p className="note">Softboxes and strips light the preview without shadows (a browser limit). Add a spot or directional light for a shadow.</p>`
      : html`<${Check} label="Casts shadows" checked=${l.shadows} disabled=${disabled} onChange=${(v) => change(() => (l.shadows = v))} />`}
    <div className="vec two"><label>Aim</label><${Seg} label="Aim" value=${l.aim === 'free' ? 'free' : 'target'} disabled=${disabled} onChange=${(v) => change(() => (l.aim = v))} options=${[['target', 'At aim point', 'Always faces the camera aim point'], ['free', 'Free', 'Rotate it yourself (E)']]} /></div>
    ${l.aim === 'free' && html`<${Vec} label="Rotation" item=${l} keys=${['rx', 'ry', 'rz']} disabled=${disabled} />`}
    ${l.aim !== 'free' && html`<p className="note">Faces the aim point (${Math.round(c.tx)}, ${Math.round(c.ty)}, ${Math.round(c.tz)}). Rotating it with the gizmo frees it.</p>`}
  <//>`;
}

function ObjectTab() {
  useStore();
  const f = findItem(store.sel);
  const reattachInput = useRef();
  if (!f || f.kind === 'camera' || f.kind === 'target' || f.kind === 'env')
    return html`<div className="tabbody"><p className="note">Click a product, prop, pedestal or light in the studio or in the list to edit it.</p></div>`;
  const item = f.item;
  const lockd = Boolean(item.locked);
  const isObj = f.kind === 'object';
  const asset = isObj && item.type === 'model' ? store.assets.find((a) => a.ref === item.asset) : null;
  const pedestals = store.doc.objects.filter((o) => o.type === 'pedestal' && o.id !== item.id);
  return html`<div className="tabbody">
    <div className="title">
      <input type="text" aria-label="Name" value=${item.name} disabled=${lockd} title="Name (the Blender object name in moves)" onFocus=${pushUndo} onChange=${(e) => live(() => (item.name = e.target.value))()} onBlur=${() => live(() => (item.name = item.name.trim() || 'Object'))()} />
    </div>
    <div className="row">
      <${Check} label="Visible" checked=${item.visible} onChange=${() => toggleVisible(item.id)} />
      <${Check} label="Locked" checked=${lockd} onChange=${() => toggleLock(item.id)} title="No moving or editing until unlocked" />
    </div>
    ${store.missing[item.id] &&
    html`<div className="warnbox">
      ${store.missing[item.id]}: <code>${item.asset}</code>
      <div className="row"><button className="btn" onClick=${() => reattachInput.current.click()}>Re-attach file…</button></div>
      <input ref=${reattachInput} type="file" accept=".glb,.gltf" hidden onChange=${(e) => e.target.files[0] && reattach(item.id, e.target.files[0])} />
    </div>`}
    ${isObj &&
    html`<div className="row">
      <button className="btn" disabled=${lockd} onClick=${() => dropToFloor(item.id)} title="Stand it on the floor, or on its pedestal">Drop down</button>
      ${item.type !== 'pedestal' && html`<button className="btn" disabled=${lockd} onClick=${() => change(() => (item.rz = r2(((item.rz + 180 + 15) % 360) - 180)))}>Turn 15°</button>`}
      <button className="btn" disabled=${lockd} onClick=${() => change(() => (item.rx = item.ry = 0))}>Stand straight</button>
    </div>`}
    <${Section} title="Transform">
      <${Vec} label="Location" item=${item} keys=${['x', 'y', 'z']} disabled=${lockd} />
      ${isObj && html`<${Vec} label="Rotation" item=${item} keys=${['rx', 'ry', 'rz']} disabled=${lockd} />`}
      ${isObj && item.type !== 'pedestal' && html`<${ScaleRow} o=${item} disabled=${lockd} /><${SizeRow} o=${item} disabled=${lockd} />`}
      ${isObj &&
      item.type !== 'pedestal' &&
      html`<div className="vec two"><label>Place on</label>
        <select aria-label="Place on" value=${item.parent || ''} disabled=${lockd} onChange=${(e) => placeOn(item.id, e.target.value)}>
          <option value="">The floor</option>
          ${pedestals.map((p) => html`<option key=${p.id} value=${p.id}>${p.name}</option>`)}
        </select></div>`}
      ${item.parent && html`<p className="note">Location and rotation are on the pedestal's top; exports also list the world values.</p>`}
    <//>
    ${isObj && item.type === 'pedestal' && html`<${PedestalPanel} o=${item} disabled=${lockd} />`}
    ${isObj &&
    item.type === 'model' &&
    html`<${Section} title="Model" open=${false}>
      <div className="vec two"><label>Replace with</label>
        <select aria-label="Replace model" value=${item.asset || ''} disabled=${lockd} onChange=${(e) => replaceAsset(item.id, e.target.value)}>
          ${!asset && html`<option value=${item.asset || ''}>${(item.asset || '').split('/').pop()}</option>`}
          ${store.assets.map((a) => html`<option key=${a.id} value=${a.ref}>${a.name}</option>`)}
        </select></div>
      <div className="vec two"><label>Up axis</label>
        <${Seg} label="Up axis" value=${item.up} disabled=${lockd} onChange=${(u) => change(() => (item.up = u))} options=${[['Y', 'Y up', 'Standard glTF: turned +90° on X like Blender import'], ['Z', 'Z up', 'File is already Z up']]} /></div>
      ${asset?.real_mm && html`<p className="note">Real size: ${['width', 'depth', 'height'].map((k) => asset.real_mm[k] ?? '?').join(' × ')} mm (product.yaml)</p>`}
      <p className="note" title=${item.asset}>${item.asset}</p>
    <//>`}
    ${isObj && html`<${MaterialPanel} o=${item} disabled=${lockd} />`}
    ${f.kind === 'light' && html`<${LightPanel} l=${item} disabled=${lockd} />`}
    <div className="row">
      <button className="btn" onClick=${() => duplicate(item.id)}>Duplicate</button>
      <button className="btn danger" disabled=${lockd} onClick=${() => remove(item.id)}>Delete</button>
    </div>
  </div>`;
}

function CameraTab() {
  useStore();
  const d = store.doc;
  const c = d.camera;
  const rig = getRig(c);
  const setR = (k) => live((v) => setRig(c, { ...getRig(c), [k]: v }));
  const [aw, ah] = d.render.aspect;
  const auto = !(Number.isFinite(c.focus_mm) && c.focus_mm > 0);
  return html`<div className="tabbody">
    <${Section} title="Lens">
      <div className="chips">
        ${LENSES.map((l) => html`<button key=${l} className=${'chip' + (Math.abs(c.lens - l) < 0.5 ? ' on' : '')} onClick=${() => change(() => (c.lens = l))}>${l === 100 ? '100 macro' : l + ' mm'}</button>`)}
      </div>
      <${Slider} label="Focal length" value=${c.lens} min=${14} max=${200} unit=" mm" onChange=${live((v) => (c.lens = clamp(v, 5, 500)))} />
      <div className="vec two"><label>Field of view</label><${Num} step=${0.1} value=${lensToFov(c.lens)} label="Vertical field of view in degrees" onChange=${live((v) => (c.lens = fovToLens(clamp(v, 1, 170))))} /><span className="note">° vertical</span></div>
    <//>
    <${Section} title="Position and angle">
      <${Slider} label="Distance" value=${r2(rig.dist)} min=${100} max=${3000} step=${5} unit=" mm" onChange=${setR('dist')} />
      <${Slider} label="Around" value=${r2(rig.around)} min=${-180} max=${180} unit="°" onChange=${setR('around')} />
      <${Slider} label="Angle (up / down)" value=${r2(rig.elev)} min=${-60} max=${89.5} step=${0.5} unit="°" onChange=${setR('elev')} />
      <${Slider} label="Aim height" value=${c.tz} min=${-100} max=${600} unit=" mm" onChange=${live((v) => {
        const r = getRig(c);
        c.tz = v;
        setRig(c, r);
      })} />
      <div className="row">
        <button className="btn" onClick=${frameProducts} title="Aim at the products and back off until they all fit">Frame products</button>
        <button className="btn" onClick=${() => change(() => setRig(c, { ...getRig(c), elev: 0 }))}>Eye level</button>
        <button className="btn" onClick=${() => change(() => setRig(c, { ...getRig(c), around: 0, elev: 89.5 }))}>Top down</button>
      </div>
    <//>
    <${Section} title="Frame">
      <div className="chips">
        ${FRAMES.map(([w, h]) => html`<button key=${w + ':' + h} className=${'chip' + (aw === w && ah === h ? ' on' : '')} onClick=${() => change(() => (d.render.aspect = [w, h]))}>${w}:${h}</button>`)}
      </div>
    <//>
    <${Section} title="Focus and exposure">
      <${Check} label="Depth of field" checked=${c.dof} onChange=${(v) => change(() => (c.dof = v))} />
      <div className="chips">
        ${FSTOPS.map((n) => html`<button key=${n} className=${'chip' + (Math.abs(c.fstop - n) < 0.05 ? ' on' : '')} disabled=${!c.dof} onClick=${() => change(() => (c.fstop = n))}>f/${n}</button>`)}
      </div>
      <${Slider} label="Aperture f/" value=${c.fstop} min=${1} max=${22} step=${0.1} disabled=${!c.dof} onChange=${live((v) => (c.fstop = clamp(v, 0.7, 64)))} />
      <${Check} label="Focus on the aim point" checked=${auto} disabled=${!c.dof} onChange=${(v) => change(() => (c.focus_mm = v ? null : r2(rig.dist)))} />
      <${Slider} label="Focus distance" value=${r2(focusMm(c))} min=${50} max=${3000} step=${5} unit=" mm" disabled=${!c.dof || auto} onChange=${live((v) => (c.focus_mm = Math.max(10, v)))} />
      <div className="row"><button className="btn" onClick=${focusOnSelected} title="Focus on the selected product">Focus on selected</button></div>
      <${Slider} label="Exposure" value=${c.exposure} min=${-3} max=${3} step=${0.1} unit=" EV" onChange=${live((v) => (c.exposure = clamp(v, -6, 6)))} />
    <//>
    <${Section} title="Exact values (Blender: Z up, mm, °)" open=${false}>
      <${Vec} label="Camera" item=${c} keys=${['x', 'y', 'z']} />
      <${Vec} label="Aim" item=${c} keys=${['tx', 'ty', 'tz']} />
      <div className="vec two"><label>Aspect W:H</label>
        <${Num} step=${1} value=${aw} label="Aspect width" onChange=${live((v) => (d.render.aspect[0] = Math.max(0.1, v)))} />
        <${Num} step=${1} value=${ah} label="Aspect height" onChange=${live((v) => (d.render.aspect[1] = Math.max(0.1, v)))} />
      </div>
      <p className="note">Rotation ${cameraRotationDeg(c).join(', ')}° · 36 mm vertical sensor</p>
    <//>
    <p className="note">In Camera view, drag to orbit around the aim point, right-drag to slide, scroll to dolly. In the studio, drag the camera or its aim point.</p>
  </div>`;
}

function SetTab() {
  useStore();
  const d = store.doc;
  const p = d.env.params;
  const L = d.env.look;
  const def = ENVS[d.env.preset];
  const hdris = store.files.filter((f) => f.kind === 'hdri');
  const hdrUpload = useRef();
  const setL = (k) => live((v) => (d.env.look = { ...d.env.look, [k]: v }));
  return html`<div className="tabbody">
    <${Section} title="Backdrop">
      <div className="envs">
        ${Object.entries(ENVS).map(
          ([k, e]) => html`<button key=${k} className=${'env' + (d.env.preset === k ? ' on' : '')} aria-pressed=${d.env.preset === k} onClick=${() => setEnv(k)}>
            <span className="sw" style=${{ background: swatch[k] }}></span><span>${e.name}</span>
          </button>`,
        )}
      </div>
      <p className="note">${def.note}</p>
      ${Object.keys(def.defaults).map((k) => {
        const [label, kind, step, min, max] = ENV_FIELDS[k] || [k, 'num'];
        return kind === 'color'
          ? html`<${Colour} key=${k} label=${label} value=${p[k]} onChange=${live((v) => (p[k] = v))} />`
          : html`<${Slider} key=${k} label=${label} value=${p[k]} min=${min} max=${max} step=${step} onChange=${live((v) => (p[k] = v))} />`;
      })}
    <//>
    <${Section} title="Surfaces and background">
      <${Check} label="Own background colour" checked=${Boolean(L.bg)} onChange=${(v) => change(() => (d.env.look = { ...L, bg: v ? '#d9d9de' : null }))} />
      ${L.bg && html`<${Colour} label="Background" value=${L.bg} onChange=${setL('bg')} />`}
      <${Check} label="One finish for every surface" checked=${Number.isFinite(L.finish)} onChange=${(v) => change(() => (d.env.look = { ...L, finish: v ? 0.6 : null }))} />
      ${Number.isFinite(L.finish) && html`<${Slider} label="Surface roughness" value=${L.finish} min=${0} max=${1} step=${0.01} onChange=${setL('finish')} hint="0 = glossy, 1 = matte" />`}
    <//>
    <${Section} title="Environment light">
      <div className="vec two"><label>HDRI</label>
        <select aria-label="HDRI" value=${L.hdri || ''} onChange=${(e) => change(() => (d.env.look = { ...L, hdri: e.target.value || null }))}>
          <option value="">Studio (built in)</option>
          ${hdris.map((h) => html`<option key=${h.ref} value=${h.ref}>${h.name}</option>`)}
        </select>
        <button className="btn" onClick=${() => hdrUpload.current.click()}>Upload .hdr…</button>
        <input ref=${hdrUpload} type="file" accept=".hdr" hidden onChange=${(e) => (importFiles(e.target.files), (e.target.value = ''))} />
      </div>
      ${L.hdri
        ? html`<${Slider} label="HDRI strength" value=${L.hdri_strength} min=${0} max=${3} step=${0.05} onChange=${setL('hdri_strength')} />
            <${Slider} label="HDRI rotation" value=${L.hdri_rotation} min=${-180} max=${180} unit="°" onChange=${setL('hdri_rotation')} />
            <${Check} label="Show the HDRI as the background" checked=${L.hdri_background} onChange=${(v) => change(() => (d.env.look = { ...L, hdri_background: v }))} />`
        : html`<${Slider} label="Reflections" value=${L.reflections ?? 0.35} min=${0} max=${2} step=${0.05} onChange=${setL('reflections')} hint="How strongly the studio shows in glossy surfaces" />`}
    <//>
    <${Section} title="Room light and setups">
      <${Colour} label="Room light" value=${d.ambient.color} onChange=${live((v) => (d.ambient.color = v))} />
      <${Slider} label="Room light strength" value=${d.ambient.strength} min=${0} max=${2} step=${0.05} onChange=${live((v) => (d.ambient.strength = Math.max(0, v)))} />
      <label className="sel-wrap">
        <span className="sr">Lighting setup</span>
        <select aria-label="Lighting setup" value="" onChange=${(e) => e.target.value && applyLightPreset(e.target.value)}>
          <option value="">Replace the lights with a setup…</option>
          ${Object.entries(LIGHT_PRESETS).map(([k, x]) => html`<option key=${k} value=${k}>${x.name}</option>`)}
        </select>
      </label>
    <//>
  </div>`;
}

function RenderTab() {
  useStore();
  const d = store.doc;
  const [w, h] = renderSize(d);
  const [aw, ah] = d.render.aspect;
  const shot = d.shots.find((s) => s.id === d.activeShot)?.name ?? 'Shot';
  return html`<div className="tabbody">
    <${Section} title="Output">
      <div className="chips">
        ${FRAMES.map(([fw, fh]) => html`<button key=${fw + ':' + fh} className=${'chip' + (aw === fw && ah === fh ? ' on' : '')} onClick=${() => change(() => (d.render.aspect = [fw, fh]))}>${fw}:${fh}</button>`)}
      </div>
      <div className="chips">
        ${LONG_EDGES.map((n) => html`<button key=${n} className=${'chip' + (d.render.long_edge === n ? ' on' : '')} onClick=${() => change(() => (d.render.long_edge = n))}>${n === 1340 ? '1340 (1K)' : n === 2000 ? '2000 (2K)' : '4000 (4K)'}</button>`)}
      </div>
      <div className="vec two"><label>Long edge</label><${Num} step=${10} value=${d.render.long_edge} label="Long edge in pixels" onChange=${live((v) => (d.render.long_edge = clamp(Math.round(v), 64, 8192)))} /><span className="note">${w} × ${h} px</span></div>
      <${Check} label="Shadows" checked=${d.render.shadows !== false} onChange=${(v) => change(() => (d.render.shadows = v))} />
      <${Check} label="Depth of field (Camera tab)" checked=${d.camera.dof} onChange=${(v) => change(() => (d.camera.dof = v))} />
      <${Check} label="Grey layout plate" checked=${store.plate} title="Products a flat grey and the set hidden: a clean layout input" onChange=${(v) => ((store.plate = v), editor.applyPlate(), emit())} />
    <//>
    <${Section} title="Viewport">
      <div className="vec two"><label>Preview quality</label><${Seg} label="Preview quality" value=${d.render.quality} onChange=${(q) => (change(() => (d.render.quality = q)), editor.setQuality(q))} options=${QUALITIES.map(([q, l]) => [q, l])} /></div>
      <p className="note">Only changes how sharp the studio and the preview look while you work.</p>
    <//>
    <button className="btn primary big" disabled=${store.rendering} onClick=${renderShot}>${store.rendering ? 'Rendering…' : `Render ${shot} · ${w}×${h}`}</button>
    <p className="note">${store.deliverable ? `Saved to ${store.deliverable.folder}/renders/ with the scene that made it.` : 'Downloads the PNG and its scene (no asset open).'} The render is the camera preview at full size: no stands, grid or gizmos.</p>
    ${store.deliverable &&
    html`<div className="gh">Renders</div>
      <ul className="renders">
        ${store.renders.map(
          (r) => html`<li key=${r.name}><a href=${r.url} target="_blank" rel="noopener"><img src=${r.url} alt="" loading="lazy" /></a>
            <div><a href=${r.url} target="_blank" rel="noopener">${r.name}</a><div className="note">${new Date(r.time).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}${r.json ? ' · with scene' : ''}</div></div></li>`,
        )}
        ${!store.renders.length && html`<li className="empty">No renders yet.</li>`}
      </ul>`}
  </div>`;
}

function RightPanel() {
  useStore();
  const f = findItem(store.sel);
  const named = f && (f.kind === 'object' || f.kind === 'light') ? f.item.name : 'Object';
  const tabs = [['object', named], ['camera', 'Camera'], ['set', 'Set'], ['render', 'Render']];
  return html`<aside className="right">
    <div className="tabs" role="tablist">
      ${tabs.map(([k, l]) => html`<button key=${k} role="tab" aria-selected=${store.tab === k} className=${store.tab === k ? 'on' : ''} title=${l} onClick=${() => ((store.tab = k), emit())}>${l}</button>`)}
    </div>
    ${store.tab === 'camera' ? html`<${CameraTab} />` : store.tab === 'set' ? html`<${SetTab} />` : store.tab === 'render' ? html`<${RenderTab} />` : html`<${ObjectTab} />`}
  </aside>`;
}

// ---------------------------------------------------------------- shots + viewport

function Shots() {
  useStore();
  const d = store.doc;
  const [editing, setEditing] = useState(null);
  return html`<div className="shots">
    <div className="shots-head"><h2>Shots</h2><span className="note">Same set, different cameras.</span></div>
    <div className="shots-row">
      ${d.shots.map((s) => {
        const on = s.id === d.activeShot;
        const c = on ? d.camera : s.camera;
        const a = on ? d.render.aspect : s.aspect;
        const rig = getRig(c);
        return html`<div key=${s.id} className=${'shot' + (on ? ' on' : '')}>
          <button className="thumb" onClick=${() => switchShot(s.id)} aria-label=${`Use shot ${s.name}`}>
            ${store.thumbs[s.id] ? html`<img src=${store.thumbs[s.id]} alt="" />` : html`<span className="ph"></span>`}
          </button>
          <div className="shot-meta">
            ${editing === s.id
              ? html`<input type="text" aria-label="Shot name" autoFocus defaultValue=${s.name} onBlur=${(e) => (change(() => (s.name = e.target.value.trim() || s.name)), setEditing(null))} onKeyDown=${(e) => e.key === 'Enter' && e.target.blur()} />`
              : html`<button className="shot-name" title="Rename" onClick=${() => setEditing(s.id)}>${s.name}</button>`}
            <div className="note">${Math.round(c.lens)} mm · ${Math.round(rig.dist / 10)} cm · ${a[0]}:${a[1]}</div>
            <div className="shot-acts">
              <button className="btn icon" title="Export this shot as JSON" onClick=${() => download(s.id)}>JSON</button>
              ${d.shots.length > 1 && html`<button className="btn icon" aria-label=${`Delete shot ${s.name}`} title="Delete shot" onClick=${() => deleteShot(s.id)}>${Icon.x}</button>`}
            </div>
          </div>
        </div>`;
      })}
      <button className="shot add" onClick=${saveShot}>+ Save as new shot</button>
    </div>
  </div>`;
}

function Viewport() {
  useStore();
  const ref = useRef();
  const [drag, setDrag] = useState(false);
  const pick = useRef();
  useEffect(() => {
    editor.init(ref.current);
    emit();
  }, []);
  const c = store.doc.camera;
  const rig = getRig(c);
  const big = store.view === 'camera';
  const pip = editor.canvas ? editor.pipRect() : null;
  return html`<main className="view">
    <div
      className="canvas-wrap"
      onDragOver=${(e) => (e.preventDefault(), setDrag(true))}
      onDragLeave=${(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop=${(e) => (e.preventDefault(), setDrag(false), importFiles(e.dataTransfer.files))}
    >
      <canvas ref=${ref} tabIndex="0" aria-label=${big ? 'Camera view' : 'Studio view'}></canvas>
      <div className="badge">${big
        ? `Camera · ${Math.round(c.lens)} mm · ${Math.round(rig.dist)} mm away · ${r2(rig.elev)}° ${rig.elev >= 0 ? 'above' : 'below'} · ${store.doc.render.aspect.join(':')}${c.dof ? ` · f/${c.fstop}` : ''}${store.plate ? ' · layout plate' : ''}`
        : `Studio · ${VIEW_NAMES[store.view]}`}</div>
      ${pip &&
      html`<div className="pip" style=${{ left: pip.x, top: pip.y, width: pip.w, height: pip.h }} title=${big ? 'Back to the studio (0)' : 'Look through the camera (0)'} onClick=${() => setView(big ? store.lastStudio : 'camera')}>
        <span className="pip-label">${big ? `Studio` : `Camera preview`}</span>
        <span className="pip-btn" aria-hidden="true">${Icon.expand}</span>
      </div>`}
      ${!store.doc.objects.length &&
      !store.loading &&
      html`<div className="blank"><div>
        Drop .glb / .gltf files here<br /><span className="note">or a scene .json to restore it</span><br />
        <button className="btn primary" onClick=${() => pick.current.click()}>Import model</button>
        <input ref=${pick} type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.hdr" multiple hidden onChange=${(e) => (importFiles(e.target.files), (e.target.value = ''))} />
      </div></div>`}
      ${drag && html`<div className="drop">Drop to add to the scene</div>`}
      <div className="statusline" role="status">${store.loading ? `Loading ${store.loading} model${store.loading > 1 ? 's' : ''}…` : store.status}</div>
      <div className="help">⌘S save · Click to select · Q/W/E/R tool · F frame · 5 3D · 7 top · 1 front · 3 side · 0 camera · H hide · L lock · ⌘D duplicate · Del delete</div>
    </div>
    <${Shots} />
  </main>`;
}

function App() {
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 's') return e.preventDefault(), e.target?.blur?.(), saveScene();
      if (e.target?.closest?.('input, textarea, select')) return;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') return e.preventDefault(), e.shiftKey ? redo() : undo();
      if (mod && k === 'y') return e.preventDefault(), redo();
      if (mod && k === 'd') return e.preventDefault(), duplicate();
      if (mod) return;
      const f = findItem(store.sel);
      const modes = { q: 'select', w: 'translate', e: 'rotate', r: 'scale' };
      const views = { 5: 'persp', 7: 'top', 1: 'front', 3: 'side' };
      if (modes[k]) {
        if (!modesFor(f).includes(modes[k])) return;
        store.mode = modes[k];
        editor.attach();
        emit();
      } else if (views[k]) setView(views[k]);
      else if (k === '0') setView(store.view === 'camera' ? store.lastStudio : 'camera');
      else if (k === 'delete' || k === 'backspace') remove();
      else if (k === 'h') toggleVisible();
      else if (k === 'l') toggleLock();
      else if (k === 'escape') select(null);
      else if (k === 'f') editor.frame();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return html`<div className="shell"><${TopBar} /><aside className="left"><${AssetInfo} /><${Hierarchy} /></aside><${Viewport} /><${RightPanel} /></div>`;
}

await boot();
loadRenders();
window.sceneEditor = { store, editor, exportDoc, actions: { addPrimitive, addLight, placeOn, renderShot, change, select, setView, dropToFloor, focusOnSelected } }; // handy in the console
createRoot(document.getElementById('app')).render(html`<${App} />`);
