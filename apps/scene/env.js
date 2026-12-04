import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

// Photo-set environments. Everything is built in Blender space (Z up, metres) and added under the
// editor's root group; the floor top is always Z = 0 so products stand on it.

const MM = 0.001;
const RAD = Math.PI / 180;

export const ENVS = {
  sweep: { name: 'Studio sweep', note: 'Seamless paper backdrop that curves up behind the products.', lights: 'studio', grid: false, defaults: { color: '#e9e9ec' } },
  table: { name: 'Tabletop', note: 'A table the products stand on, with a wall behind.', lights: 'studio', grid: false, defaults: { surface: '#d8c3a1', wall: '#efe9e1' } },
  gradient: { name: 'Gradient backdrop', note: 'Flat backdrop, upper-left to lower-right, like ABC025.', lights: 'studio', grid: true, defaults: { a: '#a9d2f5', b: '#cdb6ee' } },
  outdoor: { name: 'Outdoor', note: 'Open sky and sand. The sun is part of the set: set its height and direction.', lights: 'outdoor', grid: false, defaults: { ground: '#e8d3ad', sun_elevation: 35, sun_azimuth: -45, sun_strength: 3, haze: 3 } },
  water: { name: 'Water', note: 'Waterline across the frame, like an aquarium front.', lights: 'studio', grid: false, defaults: { water: '#4aa6d2', waterline: 40, sky: '#cdebf8', floor: '#bfe3ee' } },
  empty: { name: 'Empty', note: 'A plain colour behind everything.', lights: 'studio', grid: true, defaults: { color: '#5a5b61' } },
};

export const swatch = {
  sweep: 'linear-gradient(#f3f3f5, #c9cacf)',
  table: 'linear-gradient(#efe9e1 55%, #cdb490 55%)',
  gradient: 'linear-gradient(135deg, #a9d2f5, #cdb6ee)',
  outdoor: 'linear-gradient(#8fc8f0 60%, #e5cf9f 60%)',
  water: 'linear-gradient(#cdebf8 45%, #4aa6d2 45%)',
  empty: '#5a5b61',
};

function gradientTexture(stops, diagonal) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const grad = diagonal ? g.createLinearGradient(0, 0, 256, 256) : g.createLinearGradient(0, 0, 0, 256);
  stops.forEach(([t, col]) => grad.addColorStop(t, col));
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, side: THREE.DoubleSide, ...extra });

/** Cyclorama: floor from the front, a curve, then a wall behind (profile in Y/Z, extruded along X). */
function sweepGeometry({ width = 2.4, front = -1.05, back = 0.6, radius = 0.4, height = 1.5, seg = 24 } = {}) {
  const prof = [[front, 0]];
  for (let i = 0; i <= seg; i++) {
    const a = -Math.PI / 2 + (i / seg) * (Math.PI / 2);
    prof.push([back - radius + radius * Math.cos(a), radius + radius * Math.sin(a)]);
  }
  prof.push([back, height]);
  const pos = [];
  const idx = [];
  prof.forEach(([y, z]) => pos.push(-width / 2, y, z, width / 2, y, z));
  for (let i = 0; i < prof.length - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** For flat backdrops (gradient, plain colour): a board behind the products, seen only in the set overview. */
function backdropBoard(map, color = '#ffffff') {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.8), new THREE.MeshBasicMaterial({ map, color: map ? '#ffffff' : color, side: THREE.DoubleSide, toneMapped: false }));
  m.rotation.x = Math.PI / 2;
  m.position.set(0, 0.9, 0.1);
  return m;
}

/** Direction from the set towards the sun, Blender space. Azimuth 0 = from the camera side (-Y), -90 = from the left, 180 = behind. */
export function sunDirection(elevation, azimuth) {
  const e = elevation * RAD;
  const a = azimuth * RAD;
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), -Math.cos(a) * Math.cos(e), Math.sin(e));
}

/**
 * Builds a preset. Returns { group (Blender space), background, sky (world-space mesh or null),
 * sun (world-space DirectionalLight or null), envMap, board (backdrop seen only in the studio view) }.
 */
export function buildEnv(preset, params, renderer, finish = null) {
  const def = ENVS[preset] ?? ENVS.empty;
  const p = { ...def.defaults, ...(params || {}) };
  const group = new THREE.Group();
  const out = { group, background: null, sky: null, sun: null, envMap: null, grid: def.grid };
  const add = (mesh, receive = true) => {
    mesh.receiveShadow = receive;
    mesh.userData.env = true;
    group.add(mesh);
    return mesh;
  };

  if (preset === 'sweep') {
    add(new THREE.Mesh(sweepGeometry(), mat(p.color)));
    const table = add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.65, 0.77), mat('#2a2a2e', { roughness: 0.6 })));
    table.position.set(0, -0.225, -0.3885); // the sweep sits on a table; the studio floor is 0.8 m down
    out.background = new THREE.Color(p.color).multiplyScalar(0.92);
  } else if (preset === 'table') {
    const top = add(new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.7, 0.03), mat(p.surface, { roughness: 0.7 })));
    top.position.set(0, 0, -0.015);
    const wall = add(new THREE.Mesh(new THREE.PlaneGeometry(4, 2.2), mat(p.wall)));
    wall.rotation.x = Math.PI / 2;
    wall.position.set(0, 0.6, 0.35);
    for (const [x, y] of [[-0.56, -0.31], [0.56, -0.31], [-0.56, 0.31], [0.56, 0.31]]) {
      const leg = add(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.77), mat('#6b5a44', { roughness: 0.7 })));
      leg.position.set(x, y, -0.415);
    }
    out.background = new THREE.Color(p.wall);
  } else if (preset === 'gradient') {
    out.background = gradientTexture([[0, p.a], [1, p.b]], true);
    out.board = backdropBoard(gradientTexture([[0, p.a], [1, p.b]], true));
  } else if (preset === 'outdoor') {
    const ground = add(new THREE.Mesh(new THREE.CircleGeometry(30, 64), mat(p.ground)));
    ground.position.z = -0.0005;
    const sky = new Sky();
    sky.scale.setScalar(150);
    const u = sky.material.uniforms;
    u.turbidity.value = p.haze;
    u.rayleigh.value = 1.2;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.85;
    const d = sunDirection(p.sun_elevation, p.sun_azimuth);
    const dw = new THREE.Vector3(d.x, d.z, -d.y); // Blender -> three world
    u.sunPosition.value.copy(dw);
    out.sky = sky;
    if (renderer) {
      const s = new THREE.Scene();
      s.add(sky.clone());
      out.envMap = new THREE.PMREMGenerator(renderer).fromScene(s, 0.02).texture;
    }
    const sun = new THREE.DirectionalLight(0xfff3e2, p.sun_strength);
    sun.position.copy(dw.multiplyScalar(3));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -0.8;
    sc.right = sc.top = 0.8;
    sc.near = 0.1;
    sc.far = 8;
    sun.shadow.bias = -0.0004;
    sun.shadow.radius = 4;
    out.sun = sun;
  } else if (preset === 'water') {
    const floor = add(new THREE.Mesh(new THREE.PlaneGeometry(4, 2.4), mat(p.floor)));
    floor.position.set(0, 0.9, -0.0005); // only inside the tank, so the water reaches the bottom of the frame
    const wl = p.waterline * MM;
    const depth = wl + 0.76; // the tank stands on the studio floor
    const tank = add(
      new THREE.Mesh(
        new THREE.BoxGeometry(4, 2.4, depth),
        new THREE.MeshPhysicalMaterial({ color: p.water, transparent: true, opacity: 0.45, roughness: 0.05, metalness: 0, depthWrite: false, side: THREE.DoubleSide }),
      ),
      false,
    );
    tank.position.set(0, 0.9, wl - depth / 2); // front face at y = -0.3, in front of the products
    tank.renderOrder = 5;
    const line = add(new THREE.Mesh(new THREE.PlaneGeometry(4, 0.0015), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8 })), false);
    line.rotation.x = Math.PI / 2;
    line.position.set(0, -0.3005, wl);
    out.background = gradientTexture([[0, p.sky], [1, new THREE.Color(p.sky).lerp(new THREE.Color(p.water), 0.35).getStyle()]], false);
  } else {
    out.background = new THREE.Color(p.color);
    out.board = backdropBoard(null, p.color);
  }
  if (out.board) group.add(out.board);
  // surface finish: one roughness for every set surface (null = each preset's own)
  if (Number.isFinite(finish)) group.traverse((m) => m.isMesh && m.material.isMeshStandardMaterial && (m.material.roughness = finish));
  return out;
}
