import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Blender is Z-up, three.js is Y-up. glTF export maps (x, y, z) -> (x, z, -y).
// Objects: three = C · blender · C⁻¹.  Cameras (both look down local -Z, Y up): three = C · blender.
const C = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
const Ci = C.clone().invert();
const DEG = 180 / Math.PI;
const $ = (s) => document.querySelector(s);
const status = (t) => ($('#status').textContent = t);
const sanitize = (n) => THREE.PropertyBinding.sanitizeNodeName(n);

const data = await (await fetch('/api/scene')).json();
$('#name').textContent = data.name;
const [RW, RH] = data.resolution;
const ASPECT = RW / RH;

const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(devicePixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fc4ea);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(-1, 2, 1);
scene.add(sun, new THREE.AmbientLight(0xffffff, 0.3));

// The shot camera, from Blender.
const fromRows = (r) => new THREE.Matrix4().set(...r);
function vfov(lens) {
  const s = data.camera.sensor_mm;
  const fit = data.camera.sensor_fit === 'AUTO' ? (ASPECT >= 1 ? 'HORIZONTAL' : 'VERTICAL') : data.camera.sensor_fit;
  const half = Math.atan(s / 2 / lens);
  return 2 * (fit === 'VERTICAL' ? half : Math.atan(Math.tan(half) / ASPECT)) * DEG;
}
const shot = new THREE.PerspectiveCamera(vfov(data.camera.lens_mm), ASPECT, 0.005, 50);
let lens = data.camera.lens_mm;
function placeShot(mb) {
  C.clone().multiply(mb).decompose(shot.position, shot.quaternion, shot.scale);
  shot.updateMatrixWorld();
}
const shotStart = fromRows(data.camera.matrix);
placeShot(shotStart);
const free = new THREE.PerspectiveCamera(40, 1, 0.005, 50);
free.position.copy(shot.position).add(new THREE.Vector3(0.35, 0.3, 0.2));
const helper = new THREE.CameraHelper(shot);
scene.add(helper);

// Scene objects.
const gltf = await new GLTFLoader().loadAsync('/scene.glb');
scene.add(gltf.scene);
const movable = [];
for (const o of data.objects) {
  const obj = gltf.scene.getObjectByName(sanitize(o.name));
  if (!obj) continue;
  if (o.hidden) {
    obj.visible = false;
    continue;
  }
  obj.userData.blender = o.name;
  obj.userData.start = obj.matrix.clone();
  if (!/^(table|backdrop|floor|wall|ground)/i.test(o.name)) movable.push(obj);
}
const box = new THREE.Box3();
const centre = (o) => box.setFromObject(o).getCenter(new THREE.Vector3());

let mode = 'camera';
let selected = null;
const orbit = new OrbitControls(shot, canvas);
const tc = new TransformControls(shot, canvas);
tc.setSize(0.7);
scene.add(tc.getHelper());
tc.addEventListener('dragging-changed', (e) => (orbit.enabled = !e.value));
tc.addEventListener('objectChange', () => {
  if ($('#floor').checked && selected && tc.getMode() === 'translate') {
    const s = selected.userData.start;
    const y0 = new THREE.Vector3().setFromMatrixPosition(s).y;
    selected.position.y = y0;
  }
});

function aimOrbit() {
  // Orbit around the point the camera is looking at, at the distance of the nearest object.
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(shot.quaternion);
  let d = 0.4;
  if (movable.length) d = Math.min(...movable.map((o) => centre(o).sub(shot.position).dot(fwd)).filter((v) => v > 0.02), 2);
  orbit.target.copy(shot.position).addScaledVector(fwd, d);
}

function setMode(m) {
  mode = m;
  const cam = m === 'camera' ? shot : free;
  orbit.object = cam;
  tc.camera = cam;
  if (m === 'camera') aimOrbit();
  else orbit.target.copy(selected ? centre(selected) : orbit.target);
  orbit.update();
  helper.visible = m === 'free';
  $('#frame').style.display = m === 'camera' ? 'block' : 'none';
  $('#hint').textContent = m === 'camera' ? 'Drag to orbit the shot · right-drag to pan · scroll to move in' : 'Looking around · the shot camera is the outline';
  document.querySelectorAll('#mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === m));
  resize();
}

function select(o) {
  selected = o;
  if (o) tc.attach(o);
  else tc.detach();
  document.querySelectorAll('#objects li').forEach((li) => li.classList.toggle('on', li.dataset.n === o?.userData.blender));
}

// Panel.
for (const o of movable) {
  const li = document.createElement('li');
  li.textContent = o.userData.blender.replace(/_pivot$/, '').replace(/_/g, ' ');
  li.dataset.n = o.userData.blender;
  li.onclick = () => select(selected === o ? null : o);
  $('#objects').append(li);
}
document.querySelectorAll('#mode button').forEach((b) => (b.onclick = () => setMode(b.dataset.v)));
document.querySelectorAll('#tool button').forEach((b) => (b.onclick = () => tool(b.dataset.v)));
function tool(t) {
  tc.setMode(t);
  tc.showX = tc.showZ = true;
  tc.showY = t === 'rotate' || !$('#floor').checked;
  if (t === 'rotate') tc.showX = tc.showZ = false; // turn around the vertical only
  document.querySelectorAll('#tool button').forEach((b) => b.classList.toggle('on', b.dataset.v === t));
}
$('#floor').onchange = () => tool(tc.getMode());
function setLens(v) {
  lens = Number(v);
  if (mode !== 'camera') resize();
  $('#lens').value = lens;
  $('#lensv').textContent = `${lens} mm`;
}
$('#lens').oninput = (e) => setLens(e.target.value);
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  if (e.key === 'w') tool('translate');
  if (e.key === 'e') tool('rotate');
  if (e.key === 'Escape') select(null);
});

// Click to pick an object.
const ray = new THREE.Raycaster();
let down = null;
canvas.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
canvas.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || tc.dragging) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), mode === 'camera' ? shot : free);
  const hit = ray.intersectObjects(movable, true)[0];
  let o = hit?.object;
  while (o && !movable.includes(o)) o = o.parent;
  select(o ?? null);
});

// Moves in Blender's terms, for render.py.
function blenderTRS(mb) {
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  mb.decompose(p, q, s);
  const e = new THREE.Euler().setFromQuaternion(q, 'ZYX'); // = Blender's XYZ euler
  const r = (v, n = 5) => Number(v.toFixed(n));
  return { location: [r(p.x), r(p.y), r(p.z)], rotation_deg: [r(e.x * DEG, 3), r(e.y * DEG, 3), r(e.z * DEG, 3)], scale: [r(s.x, 4), r(s.y, 4), r(s.z, 4)] };
}
function moves() {
  const out = {};
  for (const o of movable) {
    o.updateMatrix();
    if (o.matrix.equals(o.userData.start)) continue;
    out[o.userData.blender] = blenderTRS(Ci.clone().multiply(o.matrix).multiply(C));
  }
  shot.updateMatrixWorld();
  const cam = blenderTRS(Ci.clone().multiply(shot.matrixWorld));
  delete cam.scale;
  out[data.camera.name] = { ...cam, lens_mm: lens };
  return out;
}
function applyMoves(m) {
  for (const [name, v] of Object.entries(m || {})) {
    const mb = new THREE.Matrix4().compose(
      new THREE.Vector3(...v.location),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...v.rotation_deg.map((d) => d / DEG), 'ZYX')),
      new THREE.Vector3(...(v.scale ?? [1, 1, 1])),
    );
    if (name === data.camera.name) {
      placeShot(mb);
      if (v.lens_mm) setLens(v.lens_mm);
      continue;
    }
    const o = movable.find((x) => x.userData.blender === name);
    if (o) C.clone().multiply(mb).multiply(Ci).decompose(o.position, o.quaternion, o.scale);
  }
}

$('#reset').onclick = () => {
  for (const o of movable) o.userData.start.decompose(o.position, o.quaternion, o.scale);
  placeShot(shotStart);
  setLens(data.camera.lens_mm);
  setMode(mode);
  status('Back to the scene as saved in Blender.');
};
$('#save').onclick = async () => {
  const r = await (await fetch('/api/layout', { method: 'POST', body: JSON.stringify({ moves: moves() }) })).json();
  status(r.ok ? `Saved: ${r.file}` : r.error);
};
$('#render').onclick = async () => {
  const b = $('#render');
  b.disabled = true;
  status('Rendering in Blender… (about a minute)');
  try {
    const r = await (await fetch('/api/render', { method: 'POST', body: JSON.stringify({ moves: moves(), preview: true }) })).json();
    if (r.error) throw new Error(r.error);
    const url = `/out/${r.file}?${Date.now()}`;
    $('#shotimg').src = url;
    $('#shotimg').style.display = 'block';
    $('#shot').href = url;
    status(`Rendered: ${r.file}`);
  } catch (err) {
    status(err.message);
  } finally {
    b.disabled = false;
  }
};

// Size: in Camera view the frame shows exactly what Blender will render.
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  free.aspect = w / h;
  free.updateProjectionMatrix();
  const f = $('#frame');
  let fw = w * 0.92, fh = fw / ASPECT;
  if (fh > h * 0.92) (fh = h * 0.92), (fw = fh * ASPECT);
  Object.assign(f.style, { width: `${fw}px`, height: `${fh}px`, left: `${(w - fw) / 2}px`, top: `${(h - fh) / 2}px` });
  // Shot camera fills the frame height; extend sideways so the view beyond the frame stays visible.
  if (mode === 'camera') return; // the loop keeps the shot camera frame-accurate
  shot.aspect = ASPECT; // in Free view, the outline shows the real frame
  shot.fov = vfov(lens);
  shot.updateProjectionMatrix();
  helper.update();
}
const baseUpdate = shot.updateProjectionMatrix.bind(shot);
addEventListener('resize', resize);

applyMoves(data.layout?.moves);
setLens(lens);
tool('translate');
setMode('camera');
renderer.setAnimationLoop(() => {
  if (mode === 'camera') {
    // keep the frame-accurate fov in step with the lens
    const w = canvas.clientWidth, h = canvas.clientHeight, fh = parseFloat($('#frame').style.height) || h;
    shot.fov = 2 * Math.atan(Math.tan((vfov(lens) * Math.PI) / 360) * (h / fh)) * DEG;
    shot.aspect = w / h;
    baseUpdate();
  }
  else helper.update();
  renderer.render(scene, mode === 'camera' ? shot : free);
});
status(data.layout ? `Loaded your saved layout (${data.layout.saved.slice(0, 16).replace('T', ' ')})` : '');
