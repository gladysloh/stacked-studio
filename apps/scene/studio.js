import * as THREE from 'three';

// Studio equipment for the studio view: the camera body on its tripod, stands under the lights, the floor.
// None of it is ever in the camera preview or a render.

const UP = new THREE.Vector3(0, 1, 0);
const ROD = new THREE.CylinderGeometry(1, 1, 1, 10);
export const metal = new THREE.MeshStandardMaterial({ color: 0x3a3b40, roughness: 0.45, metalness: 0.6 });
export const black = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.7, metalness: 0.1 });
const pickable = (m) => ((m.userData.pickable = true), m);

function rod(r) {
  const m = new THREE.Mesh(ROD, metal);
  m.userData.r = r;
  return m;
}
function setRod(m, a, b) {
  const d = b.clone().sub(a);
  const len = d.length();
  m.visible = len > 1e-4;
  if (!m.visible) return;
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(UP, d.normalize());
  m.scale.set(m.userData.r, len, m.userData.r);
}

/** A tripod / light stand: a column from the head down to a joint, then three legs to the floor (Blender space, metres). */
export class Stand {
  constructor({ spread = 0.3, r = 0.008 } = {}) {
    this.group = new THREE.Group();
    this.spread = spread;
    this.column = rod(r);
    this.legs = [rod(r * 0.8), rod(r * 0.8), rod(r * 0.8)];
    this.group.add(this.column, ...this.legs);
  }
  update(head, floorZ, turn = 0) {
    const h = head.z - floorZ;
    this.ok = h > 0.05;
    for (const m of [this.column, ...this.legs]) m.visible = this.ok;
    if (!this.ok) return;
    const joint = new THREE.Vector3(head.x, head.y, floorZ + Math.min(0.5, h * 0.45));
    setRod(this.column, head, joint);
    const s = Math.min(this.spread, h * 0.5);
    this.legs.forEach((leg, i) => {
      const a = turn + (i * Math.PI * 2) / 3;
      setRod(leg, joint, new THREE.Vector3(head.x + Math.cos(a) * s, head.y + Math.sin(a) * s, floorZ));
    });
  }
}

/** A small camera body in three.js camera space (looks down -Z, Y up). */
export function cameraModel() {
  const g = new THREE.Group();
  const body = pickable(new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.06), black));
  const hump = pickable(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.025, 0.045), black));
  hump.position.set(0, 0.048, 0);
  const lens = pickable(new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.08, 28), metal));
  lens.rotation.x = Math.PI / 2;
  lens.position.z = -0.07;
  const ring = pickable(new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.012, 28), new THREE.MeshBasicMaterial({ color: 0xe8a33d })));
  ring.rotation.x = Math.PI / 2;
  ring.position.z = -0.106;
  g.add(body, hump, lens, ring);
  return g;
}

/** The studio floor, so the studio view reads as a room. */
export function studioRoom() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ color: 0x1c1c20, roughness: 0.55, metalness: 0.05 }));
  floor.receiveShadow = true;
  g.add(floor);
  return g;
}
