import * as THREE from 'three';
import { Stand, black } from './studio.js';
import { MM, RAD, clamp, isRect } from './doc.js';

// One light: the three.js light that lights the scene, plus its equipment for the studio view (a small
// marker, a stand to the floor, an aim line). The holder sits at the light in Blender space; the light
// shines down the holder's -Z (like a Blender lamp).

const pick = (o) => (o.traverse((m) => (m.userData.pickable = true)), o);
const glow = (color = 0xffffff, opacity = 0.65) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, toneMapped: false, depthWrite: false });
const shell = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.7, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false });

/** Open box behind a softbox face: wide at the face (z = 0), narrow behind (+Z). Unit size; scaled to w × h × depth. */
const HOUSING = (() => {
  const g = new THREE.CylinderGeometry(0.12, Math.SQRT1_2, 1, 4, 1, true);
  g.rotateY(Math.PI / 4);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, 0.5);
  return g;
})();
const SPOT_BODY = (() => {
  const g = new THREE.CylinderGeometry(0.045, 0.028, 0.11, 24);
  g.rotateX(-Math.PI / 2); // wide end forward (-Z)
  g.translate(0, 0, 0.02);
  return g;
})();

export function createLightNode(type) {
  const holder = new THREE.Group();
  const marker = new THREE.Group();
  const parts = {};
  let light;
  if (isRect(type)) {
    light = new THREE.RectAreaLight(0xffffff, 1, 1, 1);
    parts.face = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glow(0xffffff, 0.3));
    parts.face.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), new THREE.LineBasicMaterial({ color: 0xffd36b })));
    parts.housing = new THREE.Mesh(HOUSING, shell);
    marker.add(parts.face, parts.housing);
  } else if (type === 'spot') {
    light = new THREE.SpotLight(0xffffff, 1, 0, 35 * RAD, 0.5, 2);
    light.target.position.set(0, 0, -1);
    holder.add(light.target);
    parts.body = new THREE.Mesh(SPOT_BODY, black);
    parts.face = new THREE.Mesh(new THREE.CircleGeometry(0.043, 24), glow(0xffffff, 0.9));
    parts.face.position.z = -0.036;
    parts.face.rotation.y = Math.PI;
    marker.add(parts.body, parts.face);
  } else if (type === 'point') {
    light = new THREE.PointLight(0xffffff, 1, 0, 2);
    parts.face = new THREE.Mesh(new THREE.SphereGeometry(0.025, 24, 12), glow(0xffffff, 0.95));
    marker.add(parts.face);
  } else {
    light = new THREE.DirectionalLight(0xffffff, 1);
    light.target.position.set(0, 0, -1);
    holder.add(light.target);
    parts.face = new THREE.Mesh(new THREE.CircleGeometry(0.05, 32), glow(0xffe08a, 0.95));
    parts.arrow = new THREE.ArrowHelper(new THREE.Vector3(0, 0, -1), new THREE.Vector3(), 0.3, 0xffd36b, 0.07, 0.045);
    marker.add(parts.face, parts.arrow);
  }
  if (light.shadow) {
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.002;
    const sc = light.shadow.camera;
    sc.near = 0.02;
    sc.far = 12;
    if (type === 'directional') sc.left = sc.bottom = -0.7;
    if (type === 'directional') sc.right = sc.top = 0.7;
  }
  holder.add(light, marker);
  pick(marker);
  const stand = type === 'directional' ? null : new Stand({ spread: 0.28, r: 0.008 });
  const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffd36b, transparent: true, opacity: 0.35 }));
  return { kind: 'light', type, holder, light, marker, parts, stand, aimLine };
}

/** Applies a light document to its node. aim: the camera's aim point (Blender metres). */
export function updateLightNode(n, l, { aim, floorZ, shadows, color }) {
  const pos = new THREE.Vector3(l.x * MM, l.y * MM, l.z * MM);
  n.holder.position.copy(pos);
  if (l.aim === 'free') n.holder.rotation.set(l.rx * RAD, l.ry * RAD, l.rz * RAD, 'ZYX');
  else n.holder.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(pos, aim, new THREE.Vector3(0, 0, 1)));
  n.holder.updateMatrixWorld();
  const col = new THREE.Color(color);
  const soft = clamp(l.softness ?? 0.5, 0, 1);
  const L = n.light;
  L.color.copy(col);
  L.visible = l.visible;
  if (isRect(n.type)) {
    const w = n.type === 'strip' ? l.size * 0.25 : l.size;
    const h = l.size;
    L.width = w;
    L.height = h;
    L.intensity = (l.energy * 0.35) / (w * h); // same power spread over the panel
    n.parts.face.scale.set(w, h, 1);
    n.parts.housing.scale.set(w, h, clamp(0.3 * Math.min(w, h), 0.08, 0.3));
  } else if (n.type === 'directional') {
    L.intensity = l.energy;
  } else {
    L.intensity = l.energy * 0.35;
  }
  if (n.type === 'spot') {
    L.angle = clamp(l.angle ?? 35, 1, 89) * RAD;
    L.penumbra = soft;
  }
  if (L.shadow) {
    L.castShadow = Boolean(shadows && l.shadows && l.visible);
    L.shadow.radius = 1 + soft * 8;
  }
  n.parts.face.material.color.copy(l.visible ? col : new THREE.Color('#555555'));
  n.marker.traverse((m) => m.material && m.material !== shell && m.material.transparent && (m.material.opacity = (m.userData.op ??= m.material.opacity) * (l.visible ? 1 : 0.35)));
  if (n.stand) n.stand.update(pos.clone().add(new THREE.Vector3(0, 0, -0.03)), floorZ, 0.5);
  const end = l.aim === 'free' ? pos.clone().add(new THREE.Vector3(0, 0, -0.6).applyQuaternion(n.holder.quaternion)) : aim;
  const p = n.aimLine.geometry.attributes.position;
  p.setXYZ(0, pos.x, pos.y, pos.z);
  p.setXYZ(1, end.x, end.y, end.z);
  p.needsUpdate = true;
  n.aimLine.geometry.computeBoundingSphere();
}
