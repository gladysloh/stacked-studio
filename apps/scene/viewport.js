import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { CopyShader } from 'three/addons/shaders/CopyShader.js';
import { ENVS, buildEnv } from './env.js';
import { Stand, cameraModel, studioRoom } from './studio.js';
import { createLightNode, updateLightNode } from './lights.js';
import { MM, RAD, DEG, PLATE_BG, b2w, w2b, r2, lensToFov, clamp, store, emit, setStatus, change, pushUndo, findItem, modesFor, select, getRig, setRig, focusMm, lightColor } from './doc.js';

// The 3D studio. One renderer draws, every frame:
//  - the main viewport: the studio (perspective or top/front/side), or the camera itself (Camera view);
//  - a small picture-in-picture: the camera preview (or, in Camera view, the studio).
// The studio view shows the equipment (camera on its tripod with its frustum, light stands and markers,
// the floor, grid, axes, bounds); the camera preview and renders never do. Moving around the studio
// never changes the shot.

RectAreaLightUniformsLib.init();

// ---------------------------------------------------------------- models

const draco = new DRACOLoader().setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
export const uploads = new Map(); // file name -> blob url (upload:<name> refs and .gltf side files)
const manager = new THREE.LoadingManager();
manager.setURLModifier((url) => {
  const name = decodeURIComponent(url.split(/[\\/]/).pop().split('?')[0]);
  return url.startsWith('blob:') || !uploads.has(name) ? url : uploads.get(name);
});
const loader = new GLTFLoader(manager).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
const modelCache = new Map(); // url -> Promise<gltf.scene>
const textureCache = new Map();

export function assetUrl(ref) {
  if (!ref) return null;
  if (ref.startsWith('upload:')) return uploads.get(ref.slice(7)) ?? null;
  return store.assets.find((a) => a.ref === ref)?.url ?? null;
}
export function fileUrl(ref) {
  if (!ref) return null;
  if (ref.startsWith('upload:')) return uploads.get(ref.slice(7)) ?? null;
  return store.files.find((f) => f.ref === ref)?.url ?? null;
}
export function loadModel(url) {
  if (!modelCache.has(url)) {
    store.loading++;
    emit();
    const p = loader
      .loadAsync(url)
      .then((g) => g.scene)
      .finally(() => {
        store.loading--;
        emit();
      });
    p.catch(() => modelCache.delete(url));
    modelCache.set(url, p);
  }
  return modelCache.get(url);
}
function loadTexture(url) {
  if (!textureCache.has(url)) {
    const t = new THREE.TextureLoader().load(url);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    textureCache.set(url, t);
  }
  return textureCache.get(url);
}
/** Which way the file points: standard glTF is Y-up; Blender exports with "+Y up" off are Z-up. */
export function guessUp(sceneObj) {
  const b = new THREE.Box3().setFromObject(sceneObj);
  const s = b.getSize(new THREE.Vector3());
  if (Math.abs(b.min.y) < 1e-4) return 'Y';
  if (Math.abs(b.min.z) < 1e-4) return 'Z';
  return s.z > s.y ? 'Z' : 'Y';
}
/** Model content in Blender space: Y-up files are turned +90° on X, like Blender's glTF import. Materials are copied so overrides stay per object. */
export function modelInner(sceneObj, up) {
  const g = new THREE.Group();
  g.add(sceneObj.clone(true));
  if (up === 'Y') g.rotation.x = Math.PI / 2;
  g.traverse((m) => {
    if (!m.isMesh) return;
    m.userData.pickable = true;
    m.castShadow = m.receiveShadow = true;
    const one = (mat) => {
      const c = mat.clone();
      c.userData.base = { color: c.color?.clone(), roughness: c.roughness, metalness: c.metalness, opacity: c.opacity, transparent: c.transparent };
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(one) : one(m.material);
  });
  return g;
}

// ---------------------------------------------------------------- shot rendering (camera preview, thumbnails, renders)

const copyQuad = new FullScreenQuad(
  new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), vertexShader: CopyShader.vertexShader, fragmentShader: CopyShader.fragmentShader, depthTest: false, depthWrite: false }),
);

/** Renders a camera into a texture with the photo look: tone mapping, exposure, optional depth of field. */
class ShotRenderer {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.w = this.h = 0;
  }
  setup(w, h) {
    this.dispose();
    const cam = new THREE.PerspectiveCamera();
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
    this.composer.renderToScreen = false;
    this.pass = new RenderPass(this.scene, cam);
    this.bokeh = new BokehPass(this.scene, cam, { focus: 1, aperture: 0.0001, maxblur: 0.02 });
    // depth for the blur: the backdrop colour/texture must not be drawn into the depth pass
    const render = this.bokeh.render.bind(this.bokeh);
    this.bokeh.render = (...a) => {
      const bg = this.scene.background;
      this.scene.background = null;
      render(...a);
      this.scene.background = bg;
    };
    this.output = new OutputPass();
    this.composer.addPass(this.pass);
    this.composer.addPass(this.bokeh);
    this.composer.addPass(this.output);
    this.w = w;
    this.h = h;
  }
  /** c: the camera document (dof, fstop, focus, lens). Returns the texture (display-ready colours). */
  render(camera, w, h, c) {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (!this.composer || w !== this.w || h !== this.h) this.setup(w, h);
    this.pass.camera = camera;
    this.bokeh.camera = camera;
    this.bokeh.enabled = Boolean(c.dof);
    if (c.dof) {
      // circle of confusion as a share of the frame height: f² / (N (s - f)) / sensor, per metre away from focus
      const s = Math.max(focusMm(c), c.lens + 1);
      const u = this.bokeh.uniforms;
      u.focus.value = s * MM;
      u.aperture.value = (1000 * c.lens * c.lens) / (Math.max(0.7, c.fstop) * (s - c.lens) * s * 36);
      u.maxblur.value = 0.025;
      u.aspect.value = w / h;
    }
    this.composer.render();
    return this.composer.readBuffer.texture;
  }
  dispose() {
    if (!this.composer) return;
    this.composer.dispose();
    this.bokeh.dispose();
    this.output.dispose();
    this.composer = null;
  }
}

const PLATE_MAT = new THREE.MeshStandardMaterial({ color: '#c4c4c6', roughness: 0.6, metalness: 0 });
const STUDIO_BG = new THREE.Color(0x121215);
const ORTHO = {
  top: { dir: [0, 1, 0], up: [0, 0, -1] },
  front: { dir: [0, 0, 1], up: [0, 1, 0] },
  side: { dir: [1, 0, 0], up: [0, 1, 0] },
};
export const VIEW_NAMES = { persp: 'Perspective', top: 'Top', front: 'Front', side: 'Side', camera: 'Camera' };
const isOrtho = (v) => v === 'top' || v === 'front' || v === 'side';

export class Editor {
  init(canvas) {
    this.canvas = canvas;
    const r = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true }));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.setPixelRatio(clamp(Math.min(devicePixelRatio, 2) * (store.doc.render.quality || 1), 0.5, 3));
    const scene = (this.scene = new THREE.Scene());
    this.pmrem = new THREE.PMREMGenerator(r);
    this.studioEnv = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = this.studioEnv;
    this.root = new THREE.Group();
    this.root.rotation.x = -Math.PI / 2;
    scene.add(this.root);
    this.root.updateMatrixWorld();
    this.rootInv = this.root.matrixWorld.clone().invert();
    this.envRoot = new THREE.Group();
    this.root.add(this.envRoot);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1);
    scene.add(this.hemi);

    // studio-view helpers
    this.overlay = new THREE.Group();
    scene.add(this.overlay);
    this.grid = new THREE.Group();
    const fine = new THREE.GridHelper(4, 80, 0x3b3d44, 0x303238);
    const coarse = new THREE.GridHelper(4, 8, 0x55575f, 0x45474e);
    for (const g of [fine, coarse]) Object.assign(g.material, { depthWrite: false, transparent: true, opacity: 0.55 });
    this.grid.add(fine, coarse);
    this.overlay.add(this.grid);
    this.axes = new THREE.AxesHelper(0.25); // Blender colours: X red, Y green, Z blue (up)
    this.axes.material.depthTest = false;
    this.axes.renderOrder = 9;
    this.root.add(this.axes);
    this.boundsGroup = new THREE.Group();
    this.overlay.add(this.boundsGroup);
    this.selBox = new THREE.BoxHelper(undefined, 0xe8a33d);
    this.selBox.visible = false;
    this.overlay.add(this.selBox);

    // cameras
    this.edCam = new THREE.PerspectiveCamera(35, 1, 0.01, 200);
    this.edCam.position.set(1.6, 1.1, 1.9);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -50, 50);
    this.shot = new THREE.PerspectiveCamera(30, 0.8, 0.01, 200);

    this.orbit = new OrbitControls(this.edCam, canvas);
    this.orbit.screenSpacePanning = true;
    this.orthoControls = new OrbitControls(this.ortho, canvas);
    this.orthoControls.enableRotate = false;
    this.orthoControls.screenSpacePanning = true;
    this.shotOrbit = new OrbitControls(this.shot, canvas);
    this.shotOrbit.screenSpacePanning = true;
    this.shotOrbit.addEventListener('start', () => pushUndo());
    this.shotOrbit.addEventListener('change', () => {
      if (store.view !== 'camera') return;
      const c = store.doc.camera;
      [c.x, c.y, c.z] = w2b(this.shot.position).map(r2);
      [c.tx, c.ty, c.tz] = w2b(this.shotOrbit.target).map(r2);
      this.syncMarkers();
      emit();
    });

    this.tc = new TransformControls(this.edCam, canvas);
    this.tc.setSize(0.8);
    scene.add(this.tc.getHelper());
    this.tc.addEventListener('dragging-changed', (e) => {
      this.enableControls(!e.value);
      if (e.value) pushUndo();
    });
    this.tc.addEventListener('objectChange', () => this.fromGizmo());

    this.nodes = new Map(); // id -> node

    // the camera on its tripod, its frustum, the aim point, the studio floor
    this.camNode = new THREE.Group();
    this.camNode.userData.nodeId = 'camera';
    this.camBody = cameraModel();
    this.camNode.add(this.camBody);
    this.tripod = new Stand({ spread: 0.36, r: 0.011 });
    this.frustum = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(16 * 3), 3)), new THREE.LineBasicMaterial({ color: 0xe8a33d, transparent: true, opacity: 0.7 }));
    this.frustum.frustumCulled = false;
    this.overlay.add(this.frustum);
    this.room = studioRoom();
    this.targetNode = new THREE.Group();
    const aim = new THREE.Mesh(new THREE.OctahedronGeometry(0.012), new THREE.MeshBasicMaterial({ color: 0xe8a33d, depthTest: false, transparent: true }));
    aim.renderOrder = 10;
    aim.userData.pickable = true;
    this.targetNode.add(aim);
    this.targetNode.userData.nodeId = 'target';
    this.root.add(this.camNode, this.targetNode, this.tripod.group, this.room);

    this.preview = new ShotRenderer(r, scene);
    this.thumbs = new ShotRenderer(r, scene);

    // picking
    let down = null;
    canvas.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || this.tc.dragging || this.tc.axis) return;
      this.pick(e);
    });
    canvas.addEventListener('dblclick', () => {
      if (store.view !== 'camera' && store.sel === 'camera') (this.setView('camera'), emit());
    });

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    this.sync();
    if (!store.doc.objects.some((o) => o.type === 'model')) {
      this.framed = true;
      this.frameStudio();
    }
    this.setView(store.view);
    const loop = () => {
      this.draw();
      requestAnimationFrame(loop);
    };
    loop();
    // keep the active shot's thumbnail current, a moment after edits stop
    this.lastThumb = '';
    setInterval(() => {
      if (this.tc.dragging || store.rendering) return;
      const key = JSON.stringify([store.doc, store.plate]);
      if (key !== this.lastThumb) {
        this.lastThumb = key;
        this.thumb(store.doc.activeShot);
      }
    }, 900);
  }

  setQuality(q) {
    this.renderer.setPixelRatio(clamp(Math.min(devicePixelRatio, 2) * (q || 1), 0.5, 3));
    if (this.canvas) this.resize();
  }

  get cam() {
    if (store.view === 'camera') return this.shot;
    return isOrtho(store.view) ? this.ortho : this.edCam;
  }

  enableControls(on = true) {
    const v = store.view;
    this.orbit.enabled = on && v === 'persp';
    this.orthoControls.enabled = on && isOrtho(v);
    this.shotOrbit.enabled = on && v === 'camera';
  }

  resize() {
    const el = this.canvas.parentElement;
    this.renderer.setSize(el.clientWidth, el.clientHeight, false);
    const a = el.clientWidth / Math.max(1, el.clientHeight);
    Object.assign(this.ortho, { left: -a, right: a, top: 1, bottom: -1 });
    this.ortho.updateProjectionMatrix();
    emit();
  }

  /** The render camera's frame inside the main viewport (letterboxed), CSS px from the top left. */
  frameRect() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const [aw, ah] = store.doc.render.aspect;
    const a = aw / ah;
    const pad = 18;
    let fw = w - pad * 2;
    let fh = fw / a;
    if (fh > h - pad * 2) {
      fh = h - pad * 2;
      fw = fh * a;
    }
    return { x: (w - fw) / 2, y: (h - fh) / 2, w: fw, h: fh, W: w, H: h };
  }

  /** The picture-in-picture box (CSS px from the top left): the camera preview, or the studio in Camera view. */
  pipRect() {
    const W = this.canvas?.clientWidth || 800;
    const H = this.canvas?.clientHeight || 600;
    const [aw, ah] = store.doc.render.aspect;
    const a = store.view === 'camera' ? 4 / 3 : aw / ah;
    let h = clamp(H * 0.36, 120, 340);
    let w = h * a;
    if (w > W * 0.38) (w = W * 0.38), (h = w / a);
    return { x: W - w - 12, y: H - h - 12, w, h };
  }

  /** Floor of the studio (metres, Blender Z): the set stands on a table at Z = 0; outdoors the ground is the floor. */
  floorZ() {
    return ENVS[store.doc.env.preset]?.lights === 'outdoor' ? 0 : -0.8;
  }

  /** photo = what the camera sees (no equipment, no helpers); otherwise the studio view. */
  look(photo) {
    const s = store.show;
    const studio = !photo;
    const eq = studio && s.equipment;
    this.grid.visible = studio && s.grid;
    this.axes.visible = studio && s.axes;
    this.boundsGroup.visible = studio && s.bounds;
    this.selBox.visible = studio && this.selOn;
    this.frustum.visible = this.camNode.visible = this.tripod.group.visible = this.targetNode.visible = eq;
    this.room.visible = eq && this.floorZ() < 0;
    for (const n of this.nodes.values()) {
      if (n.kind !== 'light') continue;
      n.marker.visible = eq;
      if (n.stand) n.stand.group.visible = eq;
      n.aimLine.visible = eq;
    }
    this.tc.getHelper().visible = studio && Boolean(this.tc.object);
    const e = this.env;
    const L = store.doc.env.look;
    const hd = L.hdri && this.hdri?.ref === L.hdri ? this.hdri : null;
    this.envRoot.visible = !store.plate;
    if (e?.board) e.board.visible = studio;
    if (e?.sky) e.sky.visible = !store.plate;
    if (e?.sun) e.sun.visible = !store.plate;
    let bg;
    if (store.plate) bg = new THREE.Color(PLATE_BG);
    else if (photo) bg = L.bg ? new THREE.Color(L.bg) : hd && L.hdri_background ? hd.tex : (e?.background ?? null);
    else bg = e?.sky ? null : hd && L.hdri_background ? hd.tex : STUDIO_BG;
    this.scene.background = bg;
    this.scene.environment = store.plate ? this.studioEnv : hd ? hd.env : (e?.envMap ?? this.studioEnv);
    this.scene.environmentIntensity = store.plate ? 0.35 : hd ? L.hdri_strength : (L.reflections ?? 0.35);
    this.scene.environmentRotation.set(0, (L.hdri_rotation || 0) * RAD, 0);
    this.scene.backgroundRotation.set(0, (L.hdri_rotation || 0) * RAD, 0);
    this.renderer.toneMappingExposure = photo ? 2 ** (store.doc.camera.exposure || 0) : 1;
  }

  setViewport(rect, H) {
    const r = this.renderer;
    r.setViewport(rect.x, H - rect.y - rect.h, rect.w, rect.h);
    r.setScissor(rect.x, H - rect.y - rect.h, rect.w, rect.h);
    r.setScissorTest(true);
  }

  drawTexture(tex, rect, H) {
    copyQuad.material.uniforms.tDiffuse.value = tex;
    this.renderer.setRenderTarget(null);
    this.setViewport(rect, H);
    copyQuad.render(this.renderer);
  }

  draw() {
    const r = this.renderer;
    const W = this.canvas.clientWidth;
    const H = this.canvas.clientHeight;
    if (!W || !H) return;
    if (this.selOn) this.selBox.update();
    if (store.show.bounds) for (const n of this.nodes.values()) if (n.bounds) n.bounds.update();
    r.shadowMap.needsUpdate = true;
    const big = store.view === 'camera';
    const pr = r.getPixelRatio();
    const pip = this.pipRect();
    const shotRect = big ? this.frameRect() : pip;

    // the shot, with the photo look
    this.look(true);
    const tex = this.preview.render(this.shot, shotRect.w * pr, shotRect.h * pr, store.doc.camera);
    r.shadowMap.needsUpdate = false;

    // main viewport
    r.setRenderTarget(null);
    this.setViewport({ x: 0, y: 0, w: W, h: H }, H);
    r.setClearColor(0x141518, 1);
    r.clear();
    if (big) this.drawTexture(tex, shotRect, H);
    else {
      this.look(false);
      const cam = this.cam;
      if (cam === this.edCam) {
        this.edCam.aspect = W / H;
        this.edCam.updateProjectionMatrix();
      }
      r.render(this.scene, cam);
    }

    // picture in picture
    if (big) {
      this.look(false);
      this.edCam.aspect = pip.w / pip.h;
      this.edCam.updateProjectionMatrix();
      this.setViewport(pip, H);
      r.setClearColor(0x121215, 1);
      r.clear();
      r.render(this.scene, this.edCam);
    } else this.drawTexture(tex, pip, H);
    r.setScissorTest(false);
  }

  /** The shot as a canvas at w×h (no equipment, no helpers), for renders and thumbnails. */
  shotCanvas(w, h, { camera = this.shot, cam = store.doc.camera, renderer = null } = {}) {
    const r = this.renderer;
    const sr = renderer || new ShotRenderer(r, this.scene);
    const aspect = camera.aspect;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    this.look(true);
    r.shadowMap.needsUpdate = true;
    const tex = sr.render(camera, w, h, cam);
    const rt = new THREE.WebGLRenderTarget(w, h);
    copyQuad.material.uniforms.tDiffuse.value = tex;
    r.setRenderTarget(rt);
    copyQuad.render(r);
    const buf = new Uint8Array(w * h * 4);
    r.readRenderTargetPixels(rt, 0, 0, w, h, buf);
    r.setRenderTarget(null);
    rt.dispose();
    if (!renderer) sr.dispose();
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) img.data.set(buf.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
    ctx.putImageData(img, 0, 0);
    return c;
  }

  maxRenderSize() {
    const gl = this.renderer.getContext();
    return Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  }

  thumb(id) {
    const d = store.doc;
    const s = id === d.activeShot ? { camera: d.camera, aspect: d.render.aspect } : d.shots.find((x) => x.id === id);
    if (!s || !this.renderer) return;
    const c = s.camera;
    const cam = new THREE.PerspectiveCamera(lensToFov(c.lens), s.aspect[0] / s.aspect[1], 0.01, 200);
    cam.position.copy(b2w(c.x, c.y, c.z));
    cam.lookAt(b2w(c.tx, c.ty, c.tz));
    cam.updateMatrixWorld();
    const h = 180;
    const w = Math.round((h * s.aspect[0]) / s.aspect[1]);
    store.thumbs[id] = this.shotCanvas(w, h, { camera: cam, cam: c, renderer: this.thumbs }).toDataURL('image/jpeg', 0.85);
    emit();
  }

  queueThumbs() {
    clearTimeout(this.tq);
    this.tq = setTimeout(() => {
      for (const s of store.doc.shots) if (!store.thumbs[s.id] || s.id === store.doc.activeShot) this.thumb(s.id);
    }, 150);
  }

  // -- document -> three
  sync() {
    if (!this.renderer) return;
    const doc = store.doc;
    const c = doc.camera;
    const [aw, ah] = doc.render.aspect;
    this.shot.aspect = aw / ah;
    this.shot.fov = lensToFov(c.lens);
    this.shot.position.copy(b2w(c.x, c.y, c.z));
    this.shot.up.set(0, 1, 0);
    this.shot.lookAt(b2w(c.tx, c.ty, c.tz));
    this.shot.updateProjectionMatrix();
    this.shot.updateMatrixWorld();
    this.shotOrbit.target.copy(b2w(c.tx, c.ty, c.tz));
    this.syncMarkers();
    this.syncEnv();
    this.syncHdri();

    this.hemi.color.set(doc.ambient.color);
    this.hemi.intensity = doc.ambient.strength * 1.6;
    const shadows = doc.render.shadows !== false;
    if (this.env?.sun) this.env.sun.castShadow = shadows;

    const alive = new Set();
    const aimAt = new THREE.Vector3(c.tx, c.ty, c.tz).multiplyScalar(MM);
    const floorZ = this.floorZ();
    for (const l of doc.lights) {
      alive.add(l.id);
      let n = this.nodes.get(l.id);
      if (n && n.type !== l.type) {
        this.dropNode(l.id, n);
        n = null;
      }
      if (!n) {
        n = createLightNode(l.type);
        n.holder.userData.nodeId = l.id;
        this.root.add(n.holder, n.aimLine);
        if (n.stand) this.root.add(n.stand.group);
        this.nodes.set(l.id, n);
      }
      updateLightNode(n, l, { aim: aimAt, floorZ, shadows, color: lightColor(l) });
    }

    // pedestals first, so things placed on them have somewhere to go
    const objects = [...doc.objects].sort((a, b) => (a.type === 'pedestal' ? 0 : 1) - (b.type === 'pedestal' ? 0 : 1));
    for (const o of objects) {
      alive.add(o.id);
      let n = this.nodes.get(o.id);
      const ped = o.pedestal || {};
      const key = o.type === 'pedestal' ? `pedestal|${ped.shape}|${ped.w}|${ped.d}|${ped.h}` : `${o.type}|${o.asset ?? ''}|${o.up ?? ''}`;
      if (n && n.key !== key) {
        this.dropNode(o.id, n);
        n = null;
      }
      if (!n) {
        const holder = new THREE.Group();
        holder.userData.nodeId = o.id;
        n = { holder, kind: 'object', key, bounds: new THREE.BoxHelper(undefined, 0x6d7cff) };
        this.boundsGroup.add(n.bounds);
        this.nodes.set(o.id, n);
        this.build(o, n);
      }
      const parent = o.parent && this.nodes.get(o.parent)?.turn;
      const container = parent || this.root;
      if (n.holder.parent !== container) container.add(n.holder);
      n.holder.position.set(o.x * MM, o.y * MM, o.z * MM);
      n.holder.rotation.set(o.rx * RAD, o.ry * RAD, o.rz * RAD, 'ZYX'); // = Blender XYZ Euler
      n.holder.scale.set(o.sx || 1e-4, o.sy || 1e-4, o.sz || 1e-4);
      n.holder.visible = o.visible;
      if (n.turn) n.turn.rotation.z = (ped.turn || 0) * RAD;
      this.applyMaterial(o, n);
      if (n.holder.children.length) n.bounds.setFromObject(n.inner || n.mesh || n.holder);
    }

    for (const [id, n] of this.nodes) if (!alive.has(id)) this.dropNode(id, n);
    this.applyPlate();
    this.attach();
  }

  dropNode(id, n) {
    n.holder.removeFromParent();
    n.aimLine?.removeFromParent();
    n.stand?.group.removeFromParent();
    n.bounds?.removeFromParent();
    this.nodes.delete(id);
  }

  syncEnv() {
    const e = store.doc.env;
    const key = JSON.stringify([e.preset, e.params, e.look?.finish]);
    if (key === this.envKey) return;
    this.envKey = key;
    if (this.env) {
      this.envRoot.remove(this.env.group);
      if (this.env.sky) this.scene.remove(this.env.sky);
      if (this.env.sun) this.scene.remove(this.env.sun, this.env.sun.target);
    }
    this.env = buildEnv(e.preset, e.params, this.renderer, e.look?.finish);
    this.envRoot.add(this.env.group);
    if (this.env.sky) this.scene.add(this.env.sky);
    if (this.env.sun) this.scene.add(this.env.sun, this.env.sun.target);
  }

  syncHdri() {
    const ref = store.doc.env.look?.hdri || null;
    if (ref === this.hdriRef) return;
    this.hdriRef = ref;
    if (!ref) return;
    const url = fileUrl(ref);
    if (!url) return;
    new RGBELoader().loadAsync(url).then(
      (tex) => {
        if (this.hdriRef !== ref) return tex.dispose();
        tex.mapping = THREE.EquirectangularReflectionMapping;
        if (this.hdri) (this.hdri.tex.dispose(), this.hdri.env.dispose());
        this.hdri = { ref, tex, env: this.pmrem.fromEquirectangular(tex).texture };
        emit();
      },
      (err) => {
        store.status = `Could not load the HDRI: ${err.message || err}`;
        emit();
      },
    );
  }

  /** Non-destructive material overrides: colour, roughness, metalness, opacity, texture. */
  applyMaterial(o, n) {
    const ov = o.material || {};
    const set = (mat, base) => {
      if (!mat || !base) return;
      if (mat.color) mat.color.set(ov.color ?? base.color);
      if ('roughness' in mat) mat.roughness = ov.roughness ?? base.roughness;
      if ('metalness' in mat) mat.metalness = ov.metalness ?? base.metalness;
      const opacity = ov.opacity ?? base.opacity ?? 1;
      const transparent = Boolean(base.transparent) || opacity < 1;
      if (mat.transparent !== transparent) (mat.transparent = transparent), (mat.needsUpdate = true);
      mat.opacity = opacity;
    };
    if (n.mat) {
      const base = { color: o.color || n.baseColor, roughness: n.baseRough, metalness: 0, opacity: 1, transparent: false };
      set(n.mat, base);
      const url = ov.texture ? fileUrl(ov.texture) : null;
      const map = url ? loadTexture(url) : null;
      if (n.mat.map !== map) (n.mat.map = map), (n.mat.needsUpdate = true);
      if (map) n.mat.color.set(ov.color ?? '#ffffff');
      return;
    }
    n.inner?.traverse((m) => {
      if (!m.isMesh) return;
      const mats = [m.userData.orig ?? m.material].flat();
      for (const mat of mats) set(mat, mat.userData.base && { ...mat.userData.base, color: mat.userData.base.color?.getHex() });
    });
  }

  /** First material's own values (before overrides), for the panel. */
  baseMaterial(id) {
    const n = this.nodes?.get(id);
    if (!n) return null;
    if (n.mat) return { color: '#' + new THREE.Color(findItem(id)?.item.color || n.baseColor).getHexString(), roughness: n.baseRough, metalness: 0, opacity: 1 };
    let out = null;
    n.inner?.traverse((m) => {
      if (out || !m.isMesh) return;
      const b = [m.userData.orig ?? m.material].flat()[0]?.userData.base;
      if (b) out = { color: '#' + (b.color?.getHexString() ?? 'ffffff'), roughness: b.roughness ?? 0.5, metalness: b.metalness ?? 0, opacity: b.opacity ?? 1 };
    });
    return out;
  }

  /** Layout plate: products a flat grey, set hidden (the background and set are swapped in look()). */
  applyPlate() {
    for (const n of this.nodes.values()) {
      const part = n.inner || n.mesh;
      if (n.kind !== 'object' || !part) continue;
      part.traverse((m) => {
        if (!m.isMesh) return;
        if (store.plate) {
          if (!m.userData.orig) m.userData.orig = m.material;
          m.material = PLATE_MAT;
        } else if (m.userData.orig) {
          m.material = m.userData.orig;
          delete m.userData.orig;
        }
      });
    }
  }

  syncMarkers() {
    const c = store.doc.camera;
    this.camNode.position.set(c.x * MM, c.y * MM, c.z * MM);
    this.targetNode.position.set(c.tx * MM, c.ty * MM, c.tz * MM);
    // point the camera body like the shot camera (root is turned, so undo its rotation)
    const q = this.root.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(this.shot.quaternion);
    this.camBody.quaternion.copy(q);
    const fz = this.floorZ();
    this.room.position.z = fz - 0.001;
    const a = getRig(c).around * RAD;
    this.tripod.update(new THREE.Vector3(c.x, c.y, c.z).multiplyScalar(MM).add(new THREE.Vector3(0, 0, -0.045)), fz, a + Math.PI / 2);
    // frustum: from the lens to the frame at the aim point's distance
    const D = Math.max(0.05, getRig(c).dist * MM);
    const hh = D * Math.tan((this.shot.fov * RAD) / 2);
    const hw = hh * this.shot.aspect;
    const pts = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => new THREE.Vector3(x, y, -D).applyMatrix4(this.shot.matrixWorld));
    const o = this.shot.position;
    const segs = [o, pts[0], o, pts[1], o, pts[2], o, pts[3], pts[0], pts[1], pts[1], pts[2], pts[2], pts[3], pts[3], pts[0]];
    const p = this.frustum.geometry.attributes.position;
    segs.forEach((v, i) => p.setXYZ(i, v.x, v.y, v.z));
    p.needsUpdate = true;
  }

  build(o, n) {
    if (o.type === 'model') {
      const url = assetUrl(o.asset);
      if (!url) {
        store.missing[o.id] = o.asset?.startsWith('upload:') ? 'File not attached' : 'Model not found';
        return;
      }
      delete store.missing[o.id];
      loadModel(url).then(
        (sceneObj) => {
          if (this.nodes.get(o.id) !== n) return;
          if (!o.up) o.up = guessUp(sceneObj);
          n.key = `${o.type}|${o.asset ?? ''}|${o.up}`;
          n.inner = modelInner(sceneObj, o.up);
          n.holder.add(n.inner);
          this.applyMaterial(o, n);
          this.applyPlate();
          this.attach();
          n.bounds.setFromObject(n.inner);
          const ready = store.doc.objects.every((x) => x.type !== 'model' || store.missing[x.id] || this.nodes.get(x.id)?.inner);
          if (ready && !this.framed) {
            this.framed = true;
            this.frameStudio();
            this.queueThumbs();
          }
          emit();
        },
        (err) => {
          store.missing[o.id] = `Could not load: ${err.message || err}`;
          emit();
        },
      );
      return;
    }
    let geo;
    if (o.type === 'pedestal') {
      const p = o.pedestal || {};
      const [w, d, h] = [p.w || 120, p.d || 120, p.h || 60].map((v) => Math.max(1, v) * MM);
      if (p.shape === 'box') geo = new THREE.BoxGeometry(w, d, h);
      else if (p.shape === 'rounded') geo = new RoundedBoxGeometry(w, d, h, 4, Math.min(w, d, h) * 0.12);
      else geo = new THREE.CylinderGeometry(w / 2, w / 2, h, 96).rotateX(Math.PI / 2);
      geo.translate(0, 0, h / 2);
      n.turn = new THREE.Group();
      n.turn.position.z = h;
      n.holder.add(n.turn);
      n.baseColor = '#efece6';
      n.baseRough = 0.6;
    } else {
      geo = o.type === 'sphere' ? new THREE.SphereGeometry(0.05, 64, 32) : o.type === 'plane' ? new THREE.PlaneGeometry(0.2, 0.2) : new THREE.BoxGeometry(0.1, 0.1, 0.1);
      n.baseColor = '#cccccc';
      n.baseRough = 0.45;
    }
    n.mat = new THREE.MeshStandardMaterial({ color: o.color || n.baseColor, roughness: n.baseRough, side: THREE.DoubleSide });
    n.mesh = new THREE.Mesh(geo, n.mat);
    n.mesh.userData.pickable = true;
    n.mesh.castShadow = n.mesh.receiveShadow = true;
    n.holder.add(n.mesh);
  }

  /** Size of an object at scale 1 along its own axes (mm), or null while it loads. */
  baseSize(id) {
    const n = this.nodes?.get(id);
    const part = n?.inner || n?.mesh;
    if (!part) return null;
    n.holder.updateMatrixWorld(true);
    const inv = n.holder.matrixWorld.clone().invert();
    const b = new THREE.Box3();
    part.traverse((m) => {
      if (!m.isMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      b.union(m.geometry.boundingBox.clone().applyMatrix4(inv.clone().multiply(m.matrixWorld)));
    });
    if (b.isEmpty()) return null;
    const s = b.getSize(new THREE.Vector3());
    return [s.x / MM, s.y / MM, s.z / MM];
  }

  selectedHolder() {
    const id = store.sel;
    if (!id) return null;
    if (id === 'camera') return this.camNode;
    if (id === 'target') return this.targetNode;
    return this.nodes.get(id)?.holder ?? null;
  }

  attach() {
    if (!this.tc) return;
    const h = this.selectedHolder();
    const f = findItem(store.sel);
    const blocked = !f || f.item.visible === false || f.item.locked || store.mode === 'select';
    const onCam = store.view === 'camera' && (f?.kind === 'camera' || f?.kind === 'target');
    const mode = modesFor(f).includes(store.mode) ? store.mode : 'translate';
    if (h && !blocked && !onCam && mode !== 'select') {
      if (this.tc.object !== h) this.tc.attach(h);
      this.tc.setMode(mode);
      this.tc.setSpace(f.kind === 'light' && mode === 'rotate' ? 'local' : 'world');
    } else this.tc.detach();
    this.selOn = Boolean(h && f?.kind === 'object' && h.children.length);
    if (this.selOn) this.selBox.setFromObject(h);
  }

  setView(v) {
    if (v !== 'camera') store.lastStudio = v;
    store.view = v;
    if (isOrtho(v)) this.placeOrtho(v);
    if (v === 'persp' && !this.perspFramed && this.framed) this.frameStudio();
    this.enableControls(true);
    this.tc.camera = this.cam;
    this.attach();
  }

  /** Top/front/side: an orthographic camera around the studio view's target, zoomed to fit everything. */
  placeOrtho(v, box = this.studioBox()) {
    const o = ORTHO[v];
    const t = box.isEmpty() ? this.orbit.target.clone() : box.getCenter(new THREE.Vector3());
    this.ortho.position.copy(t).add(new THREE.Vector3(...o.dir).multiplyScalar(10));
    this.ortho.up.set(...o.up);
    this.ortho.lookAt(t);
    this.orthoControls.target.copy(t);
    if (!box.isEmpty()) {
      const s = box.getSize(new THREE.Vector3());
      const dims = { top: [s.x, s.z], front: [s.x, s.y], side: [s.z, s.y] }[v];
      const a = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
      this.ortho.zoom = 1 / Math.max(0.05, (Math.max(dims[0] / a, dims[1]) / 2) * 1.15);
    }
    this.ortho.updateProjectionMatrix();
    this.orthoControls.update();
  }

  // -- gizmo -> document
  fromGizmo() {
    const f = findItem(store.sel);
    const h = this.selectedHolder();
    if (!f || !h) return;
    const p = [h.position.x / MM, h.position.y / MM, h.position.z / MM].map(r2);
    if (f.kind === 'camera') [f.item.x, f.item.y, f.item.z] = p;
    else if (f.kind === 'target') [f.item.tx, f.item.ty, f.item.tz] = p;
    else {
      [f.item.x, f.item.y, f.item.z] = p;
      if (f.kind === 'object' || (f.kind === 'light' && this.tc.mode === 'rotate')) {
        const e = new THREE.Euler().setFromQuaternion(h.quaternion, 'ZYX');
        [f.item.rx, f.item.ry, f.item.rz] = [e.x * DEG, e.y * DEG, e.z * DEG].map(r2);
        if (f.kind === 'light') f.item.aim = 'free';
      }
      if (f.kind === 'object') [f.item.sx, f.item.sy, f.item.sz] = [h.scale.x, h.scale.y, h.scale.z].map((v) => Math.round(v * 1000) / 1000);
    }
    if (f.kind !== 'object' || f.item.type === 'pedestal') this.sync();
    emit();
  }

  pick(e) {
    const rect = this.canvas.getBoundingClientRect();
    let x = e.clientX - rect.left;
    let y = e.clientY - rect.top;
    let w = rect.width;
    let h = rect.height;
    if (store.view === 'camera') {
      const f = this.frameRect();
      if (x < f.x || x > f.x + f.w || y < f.y || y > f.y + f.h) return select(null);
      x -= f.x;
      y -= f.y;
      w = f.w;
      h = f.h;
    }
    const cam = this.cam;
    if (cam === this.edCam) {
      this.edCam.aspect = w / h;
      this.edCam.updateProjectionMatrix();
    }
    this.look(store.view === 'camera');
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), cam);
    const hits = ray.intersectObjects(this.root.children, true).filter((i) => i.object.userData.pickable);
    for (const hit of hits) {
      let o = hit.object;
      let shown = true;
      while (o && !o.userData.nodeId) {
        if (!o.visible) shown = false;
        o = o.parent;
      }
      if (!o || !o.visible || !shown) continue;
      return select(o.userData.nodeId);
    }
    select(null);
  }

  /** Bounding box of the visible objects, in Blender mm: { min: [x,y,z], max: [x,y,z] } or null. */
  objectsBox(ids) {
    const b = new THREE.Box3();
    for (const [id, n] of this.nodes) if (n.kind === 'object' && n.holder.visible && (!ids || ids.includes(id))) b.expandByObject(n.inner || n.mesh || n.holder);
    if (b.isEmpty()) return null;
    const a = w2b(b.min);
    const z = w2b(b.max);
    return { min: [Math.min(a[0], z[0]), Math.min(a[1], z[1]), Math.min(a[2], z[2])], max: [Math.max(a[0], z[0]), Math.max(a[1], z[1]), Math.max(a[2], z[2])] };
  }

  /** Everything in the studio: products, set pieces, lights and the camera (three world space). */
  studioBox() {
    const b = new THREE.Box3();
    for (const n of this.nodes.values()) {
      if (n.kind === 'object' && n.holder.visible) b.expandByObject(n.inner || n.mesh || n.holder);
      if (n.kind === 'light') b.expandByPoint(n.holder.getWorldPosition(new THREE.Vector3()));
    }
    b.expandByPoint(this.shot.position);
    return b;
  }

  /** The studio view from over the photographer's shoulder: behind the camera, a little to the left, looking down. */
  frameStudio() {
    this.perspFramed = true;
    const a = (getRig(store.doc.camera).around - 25) * RAD;
    const e = 40 * RAD; // high enough to look over the lights
    const bd = [Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e)];
    const box = this.studioBox();
    this.orbit.target.copy(box.isEmpty() ? this.targetNode.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3()));
    this.edCam.position.copy(this.orbit.target).add(new THREE.Vector3(bd[0], bd[2], -bd[1]));
    this.frameBox(box);
  }

  frame() {
    const h = this.selectedHolder();
    const box = h ? new THREE.Box3().setFromObject(h) : this.studioBox();
    if (isOrtho(store.view)) return this.placeOrtho(store.view, box);
    if (store.view === 'camera') return frameProducts();
    this.frameBox(box);
  }

  frameBox(b) {
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3());
    const r = Math.max(b.getSize(new THREE.Vector3()).length() / 2, 0.02);
    this.edCam.aspect = this.canvas.clientWidth / Math.max(1, this.canvas.clientHeight);
    const fov = Math.min(this.edCam.fov, this.edCam.fov * this.edCam.aspect);
    const d = (r / Math.sin((fov * RAD) / 2)) * 1.05;
    const dir = this.edCam.position.clone().sub(this.orbit.target);
    if (dir.lengthSq() < 1e-9) dir.set(0.55, 0.45, 1);
    dir.normalize();
    this.orbit.target.copy(c);
    this.edCam.position.copy(c).addScaledVector(dir, d);
    this.orbit.update();
  }
}
export const editor = new Editor();

/** Aims the camera at the middle of the products and backs it off until they all fit, keeping its angle. */
export function frameProducts() {
  const b = editor.objectsBox(store.doc.objects.filter((o) => o.type !== 'pedestal').map((o) => o.id));
  if (!b) return setStatus('Nothing to frame yet.');
  change((d) => {
    const c = d.camera;
    const rig = getRig(c);
    [c.tx, c.ty, c.tz] = [0, 1, 2].map((i) => r2((b.min[i] + b.max[i]) / 2));
    const [aw, ah] = d.render.aspect;
    const t = Math.tan((lensToFov(c.lens) * RAD) / 2);
    const w = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1]);
    const h = b.max[2] - b.min[2];
    const dist = Math.max(150, (w * 1.15) / (2 * t * (aw / ah)), (h * 1.25) / (2 * t)) + (b.max[1] - b.min[1]) / 2;
    setRig(c, { ...rig, dist });
  });
}
