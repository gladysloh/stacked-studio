import { useSyncExternalStore } from 'react';
import * as THREE from 'three';
import { ENVS } from './env.js';

// The scene document, the store around it, and the maths every part shares.
// Every value the person sees and exports is Blender's: Z up, millimetres, degrees, XYZ Euler.
// In three.js, everything editable lives under `root`, a group turned -90° on X, so its local space IS
// Blender space (metres). Blender camera = C⁻¹ · three camera (both look down local -Z with Y up).

export const MM = 0.001;
export const RAD = Math.PI / 180;
export const DEG = 180 / Math.PI;
export const SENSOR = 36; // mm, vertical fit, as in the render scripts
export const C = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
export const Ci = C.clone().invert();
export const b2w = (x, y, z) => new THREE.Vector3(x, z, -y).multiplyScalar(MM); // Blender mm -> three world m
export const w2b = (v) => [v.x / MM, -v.z / MM, v.y / MM];
export const r2 = (v) => Math.round(v * 100) / 100;
export const lensToFov = (lens) => 2 * Math.atan(SENSOR / 2 / lens) * DEG;
export const fovToLens = (fov) => SENSOR / 2 / Math.tan((fov * RAD) / 2);
export const uid = () => Math.random().toString(36).slice(2, 9);
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const PLATE_BG = '#8d8e92';
export const LENSES = [24, 35, 50, 70, 85, 100];
export const FRAMES = [[4, 5], [1, 1], [9, 16], [3, 4], [2, 3], [16, 9]];
export const LONG_EDGES = [1340, 2000, 4000];
export const QUALITIES = [[0.5, 'Draft'], [1, 'Normal'], [1.5, 'Fine']];
export const FSTOPS = [1.4, 2.8, 4, 5.6, 8, 11, 16];

// ---------------------------------------------------------------- lights

export const LIGHT_TYPES = {
  softbox: { name: 'Softbox', energy: 6, size: 1.2 },
  strip: { name: 'Strip', energy: 5, size: 1.4 },
  spot: { name: 'Spot', energy: 10, size: 0.1 },
  point: { name: 'Point', energy: 8, size: 0.1 },
  directional: { name: 'Directional', energy: 2, size: 0.1 },
};
export const isRect = (t) => t === 'softbox' || t === 'strip';

/** Colour temperature (K) to an RGB hex (Tanner Helland's fit). */
export function kelvinHex(k) {
  const t = clamp(k, 1000, 40000) / 100;
  let r;
  let g;
  let b;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
export const lightColor = (l) => (l.temperature ? kelvinHex(l.temperature) : l.color || '#ffffff');

export function fixture(name, type, x, y, z, energy, size, color = '#ffffff', extra = {}) {
  return { id: uid(), name, type, x, y, z, energy, size, color, temperature: null, softness: 0.5, shadows: !isRect(type), aim: 'target', rx: 0, ry: 0, rz: 0, angle: 35, visible: true, ...extra };
}
export const LIGHT_PRESETS = {
  product: { name: 'Product: key 45°, fill opposite, rim behind', make: () => [fixture('Key', 'softbox', -640, -640, 400, 9, 1.2), fixture('Fill', 'softbox', 640, -640, 200, 4, 1.4, '#f4f6ff'), fixture('Rim', 'strip', 250, 700, 450, 5, 1.2)] },
  studio: { name: 'Studio soft', make: () => [fixture('Key', 'softbox', -550, -750, 350, 9, 1.4), fixture('Fill', 'strip', 650, -700, 150, 5, 1.2, '#f4f6ff'), fixture('Rim', 'softbox', 100, 600, 400, 3, 0.8)] },
  outdoor: { name: 'Outdoor: soft front fill', make: () => [fixture('Fill', 'softbox', 300, -900, 150, 3, 1.4, '#f4f6ff')] },
  backlit: { name: 'Backlit + front fill', make: () => [fixture('Back', 'softbox', -300, 700, 600, 12, 1.2, '#fff1dc'), fixture('Fill', 'softbox', 200, -900, 150, 4, 1.6, '#f4f6ff')] },
  single: { name: 'One soft key', make: () => [fixture('Key', 'softbox', -600, -700, 450, 10, 1.6)] },
  spot: { name: 'Hard spot + soft fill', make: () => [fixture('Spot', 'spot', -450, -550, 650, 14, 0.1, '#ffffff', { angle: 25, softness: 0.3 }), fixture('Fill', 'softbox', 600, -700, 150, 3, 1.4, '#f4f6ff')] },
};

// ---------------------------------------------------------------- document

export const blankCamera = () => ({ x: 0, y: -690, z: 60, tx: 0, ty: 0, tz: 60, lens: 70, focus_mm: null, fstop: 8, exposure: 0, dof: false });
export const blankLook = () => ({ bg: null, finish: null, reflections: 0.35, hdri: null, hdri_strength: 1, hdri_rotation: 0, hdri_background: false });
export function blankDoc(aspect = [4, 5]) {
  const shot = { id: uid(), name: 'Hero', camera: blankCamera(), aspect: [...aspect] };
  return {
    env: { preset: 'gradient', params: { ...ENVS.gradient.defaults }, look: blankLook() },
    ambient: { color: '#e6e8f4', strength: 0.55 },
    camera: { ...shot.camera },
    render: { aspect: [...shot.aspect], long_edge: 2000, quality: 1, shadows: true },
    shots: [shot],
    activeShot: shot.id,
    lights: LIGHT_PRESETS.product.make(),
    objects: [],
  };
}

/** Output size in pixels for the active shot (even numbers). */
export function renderSize(d) {
  const [aw, ah] = d.render.aspect;
  const long = clamp(Math.round(d.render.long_edge || 2000), 64, 8192);
  const even = (v) => Math.max(2, Math.round(v / 2) * 2);
  return aw >= ah ? [even(long), even((long * ah) / aw)] : [even((long * aw) / ah), even(long)];
}

// ---------------------------------------------------------------- store

const loadShow = () => {
  try {
    return { grid: true, axes: false, bounds: false, equipment: true, ...JSON.parse(localStorage.getItem('scene.show') || '{}') };
  } catch {
    return { grid: true, axes: false, bounds: false, equipment: true };
  }
};

export const store = {
  doc: blankDoc(),
  sel: null, // 'camera' | 'target' | 'env' | light id | object id
  view: 'persp', // persp | top | front | side | camera (the main viewport)
  lastStudio: 'persp',
  mode: 'translate', // select | translate | rotate | scale
  tab: 'object', // right panel: object | camera | set | render
  show: loadShow(),
  plate: false,
  status: '',
  assets: [],
  files: [], // textures and HDRIs: { id, name, kind, ref, url }
  renders: [],
  rendering: false,
  missing: {},
  loading: 0,
  offline: false,
  thumbs: {},
  deliverable: null,
  deliverables: [],
  saved: '',
  undo: [],
  redo: [],
  v: 0,
};
/** The viewport, set once it exists (doc changes call ed.current.sync()). */
export const ed = { current: null };

const listeners = new Set();
export const emit = () => {
  store.v++;
  listeners.forEach((l) => l());
};
export const useStore = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => store.v);
export const setStatus = (t) => ((store.status = t), emit());
export function setShow(k, v) {
  store.show = { ...store.show, [k]: v };
  localStorage.setItem('scene.show', JSON.stringify(store.show));
  emit();
}

export function pushUndo() {
  store.undo.push(JSON.stringify(store.doc));
  if (store.undo.length > 100) store.undo.shift();
  store.redo = [];
}
function restore(json) {
  store.doc = JSON.parse(json);
  if (store.sel && !findItem(store.sel)) store.sel = null;
  ed.current?.sync();
  emit();
}
export function undo() {
  if (!store.undo.length) return;
  store.redo.push(JSON.stringify(store.doc));
  restore(store.undo.pop());
}
export function redo() {
  if (!store.redo.length) return;
  store.undo.push(JSON.stringify(store.doc));
  restore(store.redo.pop());
}
/** One undoable change: fn mutates store.doc. */
export function change(fn, { undoable = true } = {}) {
  if (undoable) pushUndo();
  fn(store.doc);
  ed.current?.sync();
  emit();
}
/** Live edit from an input (the undo snapshot is taken on focus). */
export const live = (fn) => (v) => {
  fn(v);
  ed.current?.sync();
  emit();
};

export function findItem(id) {
  const d = store.doc;
  if (id === 'camera' || id === 'target') return { kind: id, item: d.camera };
  if (id === 'env') return { kind: 'env', item: d.env };
  const l = d.lights.find((x) => x.id === id);
  if (l) return { kind: 'light', item: l };
  const o = d.objects.find((x) => x.id === id);
  if (o) return { kind: 'object', item: o };
  return null;
}
export function uniqueName(base, list = [...store.doc.objects, ...store.doc.lights]) {
  const taken = new Set(list.map((x) => x.name));
  if (!taken.has(base)) return base;
  const stem = base.replace(/\.\d{3}$/, '');
  for (let i = 1; ; i++) {
    const n = `${stem}.${String(i).padStart(3, '0')}`;
    if (!taken.has(n)) return n;
  }
}
/** Which gizmo modes an item allows. */
export function modesFor(f) {
  if (!f) return ['select', 'translate', 'rotate', 'scale'];
  if (f.kind === 'object') return f.item.type === 'pedestal' ? ['select', 'translate', 'rotate'] : ['select', 'translate', 'rotate', 'scale'];
  if (f.kind === 'light') return ['select', 'translate', 'rotate'];
  return ['select', 'translate'];
}
export function select(id) {
  store.sel = id;
  const f = id && findItem(id);
  if (f && !modesFor(f).includes(store.mode)) store.mode = 'translate';
  if (f?.kind === 'camera' || f?.kind === 'target') store.tab = 'camera';
  else if (f?.kind === 'env') store.tab = 'set';
  else if (f) store.tab = 'object';
  ed.current?.attach();
  emit();
}

// ---------------------------------------------------------------- camera rig

/** Distance (mm), around (° from front, + = camera moves right), elevation (° above the aim point). */
export function getRig(c) {
  const o = [c.x - c.tx, c.y - c.ty, c.z - c.tz];
  const dist = Math.hypot(...o) || 1;
  return { dist, around: Math.atan2(o[0], -o[1]) * DEG, elev: Math.asin(clamp(o[2] / dist, -1, 1)) * DEG };
}
export function setRig(c, { dist, around, elev }) {
  const e = clamp(elev, -89.5, 89.5) * RAD;
  const a = around * RAD;
  c.x = r2(c.tx + dist * Math.cos(e) * Math.sin(a));
  c.y = r2(c.ty - dist * Math.cos(e) * Math.cos(a));
  c.z = r2(c.tz + dist * Math.sin(e));
}
export const focusMm = (c) => (Number.isFinite(c.focus_mm) && c.focus_mm > 0 ? c.focus_mm : getRig(c).dist);
const _cam = new THREE.PerspectiveCamera();
/** Blender rotation (XYZ Euler, degrees) of a camera at c looking at its target. */
export function cameraRotationDeg(c) {
  _cam.position.copy(b2w(c.x, c.y, c.z));
  _cam.up.set(0, 1, 0);
  _cam.lookAt(b2w(c.tx, c.ty, c.tz));
  _cam.updateMatrixWorld();
  const e = new THREE.Euler().setFromRotationMatrix(Ci.clone().multiply(_cam.matrixWorld), 'ZYX');
  return [e.x * DEG, e.y * DEG, e.z * DEG].map(r2);
}
/** Blender XYZ rotation (deg) that points an object's -Z from `from` at `to` with Z up (like track_quat('-Z', 'Y')). */
export function aimDeg(from, to) {
  const m = new THREE.Matrix4().lookAt(new THREE.Vector3(...from), new THREE.Vector3(...to), new THREE.Vector3(0, 0, 1));
  const e = new THREE.Euler().setFromRotationMatrix(m, 'ZYX');
  return [e.x * DEG, e.y * DEG, e.z * DEG].map(r2);
}
export const lightRotationDeg = (l, c) => (l.aim === 'free' ? [l.rx, l.ry, l.rz].map(r2) : aimDeg([l.x, l.y, l.z], [c.tx, c.ty, c.tz]));

// ---------------------------------------------------------------- objects: transforms and pedestals

const Z = new THREE.Vector3(0, 0, 1);
const ONE = new THREE.Vector3(1, 1, 1);
/** Object transform in its parent's space (Blender, metres). */
export function localMatrix(o) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(o.x, o.y, o.z).multiplyScalar(MM),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(o.rx * RAD, o.ry * RAD, o.rz * RAD, 'ZYX')),
    new THREE.Vector3(o.sx || 1e-4, o.sy || 1e-4, o.sz || 1e-4),
  );
}
/** A pedestal's turntable top: products placed on it live in this space. */
export function topMatrix(p) {
  const ped = p.pedestal || {};
  return new THREE.Matrix4().compose(new THREE.Vector3(0, 0, (ped.h || 0) * MM), new THREE.Quaternion().setFromAxisAngle(Z, (ped.turn || 0) * RAD), ONE);
}
export function worldMatrix(o, objects = store.doc.objects, depth = 0) {
  const m = localMatrix(o);
  const p = o.parent && depth < 8 && objects.find((x) => x.id === o.parent);
  if (!p) return m;
  return worldMatrix(p, objects, depth + 1).multiply(topMatrix(p)).multiply(m);
}
/** Blender values from a matrix: location (mm), rotation (XYZ °), scale. */
export function decompose(m) {
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  m.decompose(p, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX');
  return { x: r2(p.x / MM), y: r2(p.y / MM), z: r2(p.z / MM), rx: r2(e.x * DEG), ry: r2(e.y * DEG), rz: r2(e.z * DEG), sx: +s.x.toFixed(4), sy: +s.y.toFixed(4), sz: +s.z.toFixed(4) };
}
/** Puts o on a pedestal (or back on the floor) without moving it in the world. */
export function setParent(o, pid, objects = store.doc.objects) {
  const world = worldMatrix(o, objects);
  const p = pid && objects.find((x) => x.id === pid);
  o.parent = p ? p.id : null;
  const parentSpace = p ? worldMatrix(p, objects).multiply(topMatrix(p)) : new THREE.Matrix4();
  Object.assign(o, decompose(parentSpace.invert().multiply(world)));
}

// ---------------------------------------------------------------- shots

export function commitShot() {
  const d = store.doc;
  const s = d.shots.find((x) => x.id === d.activeShot);
  if (s) {
    s.camera = { ...d.camera };
    s.aspect = [...d.render.aspect];
  }
}
export function switchShot(id) {
  if (id === store.doc.activeShot) return;
  change((d) => {
    commitShot();
    const s = d.shots.find((x) => x.id === id);
    d.activeShot = id;
    d.camera = { ...blankCamera(), ...s.camera };
    d.render.aspect = [...s.aspect];
  });
  ed.current?.queueThumbs();
}
export function saveShot() {
  change((d) => {
    commitShot();
    const s = { id: uid(), name: uniqueName(`Shot ${d.shots.length + 1}`, d.shots), camera: { ...d.camera }, aspect: [...d.render.aspect] };
    d.shots.push(s);
    d.activeShot = s.id;
  });
  ed.current?.queueThumbs();
  setStatus('Saved the current camera as a new shot. Changes now go to that shot.');
}
export function deleteShot(id) {
  const d = store.doc;
  if (d.shots.length < 2) return;
  change(() => {
    commitShot();
    d.shots = d.shots.filter((s) => s.id !== id);
    if (d.activeShot === id) {
      d.activeShot = d.shots[0].id;
      d.camera = { ...blankCamera(), ...d.shots[0].camera };
      d.render.aspect = [...d.shots[0].aspect];
    }
  });
  delete store.thumbs[id];
}

// ---------------------------------------------------------------- scene.json (version 3)

const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v]));
const m3 = (a) => a.map((v) => +(v * MM).toFixed(5));
const camOut = (c) => ({ ...round(c), fov: r2(lensToFov(c.lens)), sensor_mm: SENSOR, sensor_fit: 'VERTICAL', rotation_deg: cameraRotationDeg(c), focus_distance_mm: r2(focusMm(c)) });

/** The scene; `shotId` picks which shot is the top-level camera (default: the active one). */
export function exportDoc(shotId) {
  commitShot();
  const d = store.doc;
  const s = d.shots.find((x) => x.id === (shotId || d.activeShot)) ?? d.shots[0];
  const c = { ...blankCamera(), ...s.camera };
  const nameOf = (id) => d.objects.find((x) => x.id === id)?.name ?? null;
  const [width, height] = renderSize({ render: { ...d.render, aspect: s.aspect } });
  const out = {
    version: 3,
    tool: 'stacked-studio 3d studio',
    saved: new Date().toISOString(),
    units: { length: 'mm', angle: 'deg', up: 'Z', rotation_order: 'XYZ', front: '-Y' },
    shot: s.name,
    render: { aspect: s.aspect, long_edge: d.render.long_edge, width, height, quality: d.render.quality, shadows: d.render.shadows !== false },
    environment: { preset: d.env.preset, ...d.env.params, studio: d.env.look },
    ambient: d.ambient,
    camera: camOut(c),
    lights: d.lights.map(({ id, ...l }) => ({ ...round(l), color_rgb: lightColor(l), rotation_deg: lightRotationDeg(l, c) })),
    objects: d.objects.map(({ id, parent, ...o }) => {
      const row = { ...round(o), parent: parent ? nameOf(parent) : null };
      if (parent) row.world = decompose(worldMatrix({ ...o, parent }, d.objects));
      return row;
    }),
    shots: d.shots.map((x) => ({ name: x.name, aspect: x.aspect, camera: camOut({ ...blankCamera(), ...x.camera }) })),
    hide: [...d.objects, ...d.lights].filter((o) => !o.visible).map((o) => o.name),
    moves: {},
  };
  for (const o of d.objects) {
    const w = decompose(worldMatrix(o, d.objects));
    out.moves[o.name] = { location: m3([w.x, w.y, w.z]), rotation_deg: [w.rx, w.ry, w.rz], scale: [w.sx, w.sy, w.sz] };
  }
  for (const l of d.lights) out.moves[l.name] = { location: m3([l.x, l.y, l.z]), rotation_deg: lightRotationDeg(l, c), energy: l.energy };
  out.moves.Camera = { location: m3([c.x, c.y, c.z]), rotation_deg: out.camera.rotation_deg, lens_mm: r2(c.lens) };
  return out;
}

const num = (v, d = 0) => (v !== null && v !== '' && Number.isFinite(+v) ? +v : d);
export const pickCam = (c = {}) => ({
  ...blankCamera(),
  x: num(c.x),
  y: num(c.y, -690),
  z: num(c.z),
  tx: num(c.tx),
  ty: num(c.ty),
  tz: num(c.tz),
  lens: num(c.lens, 50),
  focus_mm: Number.isFinite(+c.focus_mm) && c.focus_mm !== null ? +c.focus_mm : null,
  fstop: num(c.fstop, 8),
  exposure: num(c.exposure, 0),
  dof: Boolean(c.dof),
});
export function lightFromJson({ rotation_deg, color_rgb, ...l }) {
  const type = LIGHT_TYPES[l.type] ? l.type : 'softbox';
  return { ...fixture(l.name || 'Light', type, 0, 0, 0, 5, 1), ...l, type, size: num(l.size, 1), energy: num(l.energy, 5), id: uid(), visible: l.visible !== false };
}

/** A document from a saved scene (version 2 or 3). Returns null if it isn't one. */
export function docFromJson(j) {
  if (!j || !j.camera || !Array.isArray(j.objects)) return null;
  const base = blankDoc();
  const preset = ENVS[j.environment?.preset] ? j.environment.preset : 'gradient';
  const { preset: _p, studio, ...envParams } = j.environment || {};
  const aspect = Array.isArray(j.render?.aspect) ? j.render.aspect.map((v) => num(v, 1)) : [4, 5];
  const shots = Array.isArray(j.shots) && j.shots.length ? j.shots.map((s) => ({ id: uid(), name: s.name || 'Shot', camera: pickCam(s.camera), aspect: s.aspect || aspect })) : [{ id: uid(), name: j.shot || 'Hero', camera: pickCam(j.camera), aspect }];
  const active = shots.find((s) => s.name === j.shot) ?? shots[0];
  const objects = j.objects.map(({ world, ...o }) => ({ sx: 1, sy: 1, sz: 1, rx: 0, ry: 0, rz: 0, x: 0, y: 0, z: 0, visible: true, locked: false, material: {}, ...o, parent: o.parent ?? null, id: uid() }));
  // v3 stores the parent by name; v2 has none
  for (const o of objects) o.parent = o.parent ? (objects.find((x) => x.name === o.parent && x.type === 'pedestal')?.id ?? null) : null;
  return {
    env: { preset, params: { ...ENVS[preset].defaults, ...(j.environment ? envParams : j.background ? { a: j.background, b: j.background } : {}) }, look: { ...blankLook(), ...(studio || {}) } },
    ambient: { ...base.ambient, ...(j.ambient || {}) },
    camera: { ...active.camera },
    render: { ...base.render, aspect: [...active.aspect], long_edge: num(j.render?.long_edge, 2000), quality: num(j.render?.quality, 1), shadows: j.render?.shadows !== false },
    shots,
    activeShot: active.id,
    lights: Array.isArray(j.lights) ? j.lights.map(lightFromJson) : base.lights,
    objects,
  };
}
