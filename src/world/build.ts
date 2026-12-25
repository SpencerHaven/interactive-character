/** Collects simple shapes into a few merged meshes, with texture coordinates in metres. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { plain, surface, type Surface } from './surfaces';

export type Mat = THREE.MeshStandardMaterial;
export interface Flame { at: THREE.Vector3; size: number; light: number }
type Rot = [number, number, number];
const TAU = Math.PI * 2;

/** Lays texture coordinates out in metres, with the grain running along the longer side. */
function metres(g: THREE.BufferGeometry, tile: number) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = new Float32Array(p.count * 2);
  g.computeBoundingBox();
  const s = g.boundingBox!.getSize(new THREE.Vector3()).toArray(), get = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number, k: number) => (k ? k === 1 ? a.getY(i) : a.getZ(i) : a.getX(i));
  for (let i = 0; i < p.count; i += 3) {
    const m = [0, 1, 2].map((k) => Math.abs(get(n, i, k) + get(n, i + 1, k) + get(n, i + 2, k))), out = m.indexOf(Math.max(...m));
    let [a, b] = [[2, 1], [0, 2], [0, 1]][out];
    if (s[a] > s[b] * 1.3) [a, b] = [b, a];
    for (let k = 0; k < 3; k++) { uv[(i + k) * 2] = get(p, i + k, a) / tile + 0.13; uv[(i + k) * 2 + 1] = get(p, i + k, b) / tile + 0.29; }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

export class Build {
  private parts = new Map<Mat, THREE.BufferGeometry[]>();
  readonly flames: Flame[] = [];
  readonly extras: THREE.Object3D[] = [];
  /** Current placement; every shape is added relative to it. */
  at = new THREE.Matrix4();

  mat(kind: Surface, color: string): Mat { return surface(kind, color); }
  color(c: string, o?: Partial<THREE.MeshStandardMaterialParameters>): Mat { return plain(c, o); }

  add(geo: THREE.BufferGeometry, mat: Mat, x = 0, y = 0, z = 0, rot: Rot = [0, 0, 0], keepUv = false) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (mat.userData.tile && !keepUv) metres(g, mat.userData.tile);
    else if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot, 'YXZ')).setPosition(x, y, z)).applyMatrix4(this.at);
    const list = this.parts.get(mat);
    if (list) list.push(g); else this.parts.set(mat, [g]);
    return this;
  }
  /** Boxes stand on their base at (x, y, z). */
  box(w: number, h: number, d: number, m: Mat, x = 0, y = 0, z = 0, rot?: Rot) { return this.add(new THREE.BoxGeometry(w, h, d), m, x, y + h / 2, z, rot); }
  cyl(r0: number, r1: number, h: number, m: Mat, x = 0, y = 0, z = 0, rot?: Rot, sides = 20) { return this.add(new THREE.CylinderGeometry(r1, r0, h, sides), m, x, y + h / 2, z, rot); }
  ball(r: number, m: Mat, x = 0, y = 0, z = 0, scale: Rot = [1, 1, 1]) { const g = new THREE.SphereGeometry(r, 20, 14); g.scale(...scale); return this.add(g, m, x, y, z); }
  ring(r: number, t: number, m: Mat, x = 0, y = 0, z = 0, rot?: Rot, arc = TAU) { return this.add(new THREE.TorusGeometry(r, t, 10, 40, arc), m, x, y, z, rot); }
  /** Turned on a lathe: points are (radius, height). */
  turned(points: [number, number][], m: Mat, x = 0, y = 0, z = 0, sides = 28, smooth = true) {
    const pts = points.map(([r, h]) => new THREE.Vector2(r, h));
    return this.add(new THREE.LatheGeometry(smooth ? new THREE.SplineCurve(pts).getPoints(points.length * 5).map((p) => new THREE.Vector2(Math.max(0.0001, p.x), p.y)) : pts, sides), m, x, y, z);
  }
  rod(a: Rot, b: Rot, r: number, m: Mat, r2 = r) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), g = new THREE.CylinderGeometry(r2, r, d.length(), 10);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    const c = A.add(B).multiplyScalar(0.5);
    return this.add(g, m, c.x, c.y, c.z);
  }
  /** A flat outline given thickness, facing +z. */
  cut(shape: THREE.Shape, depth: number, m: Mat, x = 0, y = 0, z = 0, rot?: Rot, bevel = 0) {
    return this.add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 16 }), m, x, y, z, rot);
  }
  /** A bent sheet: cloth, sails, maps, pages. */
  sheet(w: number, h: number, m: Mat, x: number, y: number, z: number, bend: (u: number, v: number) => [number, number, number], rot?: Rot, n = 24) {
    const g = new THREE.PlaneGeometry(w, h, n, n), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) { const [a, b, c] = bend(p.getX(i) / w + 0.5, p.getY(i) / h + 0.5); p.setXYZ(i, p.getX(i) + a, p.getY(i) + b, p.getZ(i) + c); }
    g.computeVertexNormals();
    return this.add(g, m, x, y, z, rot, !m.userData.tile);
  }
  flame(x: number, y: number, z: number, size = 1, light = 1) { this.flames.push({ at: new THREE.Vector3(x, y, z).applyMatrix4(this.at), size: size * this.at.getMaxScaleOnAxis(), light }); return this; }

  finish(): THREE.Group {
    const out = new THREE.Group();
    for (const [m, list] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(list, false), m);
      mesh.castShadow = !m.transparent; mesh.receiveShadow = true;
      out.add(mesh);
      for (const g of list) g.dispose();
    }
    for (const e of this.extras) out.add(e);
    return out;
  }
}
