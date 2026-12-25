/** Turns base-mesh faces and fitted meshes into three.js geometry, with skinning and facial morph targets. */
import * as THREE from 'three';
import type { Body } from './body';
import type { Pack } from './pack';
import type { Surface } from './surface';

/** Decimetres to metres. */
export const S = 0.1;

/** Area-weighted vertex normals over quads given as vertex indices (4 per face). */
export function quadNormals(p: Float32Array, quads: ArrayLike<number>, stride = 4, step = 1): Float32Array {
  const n = new Float32Array(p.length);
  for (let f = 0; f < quads.length; f += stride) {
    const a = quads[f] * 3, b = quads[f + step] * 3, c = quads[f + 2 * step] * 3, d = quads[f + 3 * step] * 3;
    // The cross product of a quad's diagonals is twice its area normal.
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2];
    const vx = p[d] - p[b], vy = p[d + 1] - p[b + 1], vz = p[d + 2] - p[b + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const v of [a, b, c, d]) { n[v] += x; n[v + 1] += y; n[v + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

export interface FaceMorphs { names: string[]; deltas: Float32Array[] }

/** Every facial shape as offsets on the base mesh. */
export function faceMorphs(body: Body): FaceMorphs {
  const { table } = body.faceTargets.meta;
  const { idx, val } = body.faceTargets.a as { idx: Uint16Array; val: Int16Array };
  const names = Object.keys(table).filter((n) => n !== 'viseme_sil');
  const deltas = names.map((n) => {
    const [start, count, scale] = table[n];
    const d = new Float32Array(body.p.length);
    for (let i = start; i < start + count; i++)
      for (let k = 0; k < 3; k++) d[idx[i] * 3 + k] = val[i * 3 + k] * scale;
    return d;
  });
  return { names, deltas };
}

export interface Built { geometry: THREE.BufferGeometry; /** Render vertex -> base vertex. */ source: Uint32Array }

/** Geometry for a (subdivided) piece of the body, with the facial shapes carried onto it when given. */
export function surfaceGeometry(surf: Surface, morphs?: FaceMorphs, normals = quadNormals(surf.p, surf.faces, 8, 2)): Built {
  const { faces } = surf;
  const map = new Map<number, number>();
  const source: number[] = [], uvIdx: number[] = [], index: number[] = [];
  const at = (v: number, t: number) => {
    const key = v * 1048576 + t;
    let i = map.get(key);
    if (i === undefined) { i = source.length; map.set(key, i); source.push(v); uvIdx.push(t); }
    return i;
  };
  for (let f = 0; f < faces.length; f += 8) {
    const a = at(faces[f], faces[f + 1]), b = at(faces[f + 2], faces[f + 3]), c = at(faces[f + 4], faces[f + 5]), d = at(faces[f + 6], faces[f + 7]);
    index.push(a, b, c, a, c, d);
  }
  const n = source.length;
  const g = new THREE.BufferGeometry();
  const take = (a: ArrayLike<number>, size: number, k = 1) => {
    const out = new Float32Array(n * size);
    for (let i = 0; i < n; i++) for (let j = 0, v = source[i] * size; j < size; j++) out[i * size + j] = a[v + j] * k;
    return new THREE.BufferAttribute(out, size);
  };
  g.setAttribute('position', take(surf.p, 3, S));
  g.setAttribute('normal', take(normals, 3));
  const uv = new Float32Array(n * 2);
  uvIdx.forEach((t, i) => { uv[i * 2] = surf.uvs[t * 2]; uv[i * 2 + 1] = surf.uvs[t * 2 + 1]; });
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const si = new Uint8Array(n * 4);
  source.forEach((v, i) => { for (let j = 0; j < 4; j++) si[i * 4 + j] = surf.skinIndex[v * 4 + j]; });
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', take(surf.skinWeight, 4));
  g.setIndex(index);
  if (morphs) {
    g.morphTargetsRelative = true;
    g.morphAttributes.position = [];
    g.morphAttributes.normal = [];
    const q = new Float32Array(surf.p.length);
    const own = quadNormals(surf.p, faces, 8, 2);
    for (const base of morphs.deltas) {
      const d = surf.carry(base);
      for (let i = 0; i < q.length; i++) q[i] = surf.p[i] + d[i];
      const m = quadNormals(q, faces, 8, 2);
      for (let i = 0; i < m.length; i++) m[i] -= own[i];
      g.morphAttributes.position.push(take(d, 3, S));
      g.morphAttributes.normal.push(take(m, 3));
    }
  }
  return { geometry: g, source: Uint32Array.from(source) };
}

export interface Fitted extends Built {
  /** Positions of the fitted mesh's own vertices, decimetres. */
  p: Float32Array; quads: number[]; deleteVerts: Uint16Array;
}

/**
 * Fits a MakeHuman proxy (eyes, hair, clothes...) to the morphed body. Each proxy vertex hangs off three base
 * vertices, so it follows any body shape, and facial movement too when `morphs` is given.
 */
export function fitGeometry(body: Body, pack: Pack, morphs?: FaceMorphs, only?: string[], push = 0): Fitted {
  const { refs, weights, offsets, faceSizes, faceVerts, faceUVs, uvs, deleteVerts } = pack.a;
  const n = refs.length / 3;
  const scale = [0, 1, 2].map((k) => {
    const s = pack.meta.scale[k];
    return s ? Math.abs(body.p[s[0] * 3 + k] - body.p[s[1] * 3 + k]) / s[2] : 1;
  });
  const blend = (src: Float32Array, withOffset: boolean) => {
    const out = new Float32Array(n * 3);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) {
        let x = withOffset ? offsets[i * 3 + k] * scale[k] : 0;
        for (let j = 0; j < 3; j++) x += src[refs[i * 3 + j] * 3 + k] * weights[i * 3 + j];
        out[i * 3 + k] = x;
      }
    return out;
  };
  const p = blend(body.p, true);
  const quads: number[] = [], uvq: number[] = [];
  let o = 0;
  for (const size of faceSizes) {
    const at = (k: number) => o + Math.min(k, size - 1);
    for (let k = 0; k < 4; k++) { quads.push(faceVerts[at(k)]); uvq.push(faceUVs[at(k)]); }
    // Packs store every face with room for four corners.
    o += faceVerts.length / faceSizes.length;
  }
  const normals = quadNormals(p, quads);
  if (push) for (let i = 0; i < p.length; i++) p[i] += normals[i] * push;
  const map = new Map<number, number>();
  const source: number[] = [], uvIdx: number[] = [], index: number[] = [];
  for (let f = 0; f < quads.length; f += 4) {
    const c = [0, 1, 2, 3].map((k) => {
      const key = quads[f + k] * 65536 + uvq[f + k];
      let i = map.get(key);
      if (i === undefined) { i = source.length; map.set(key, i); source.push(quads[f + k]); uvIdx.push(uvq[f + k]); }
      return i;
    });
    index.push(c[0], c[1], c[2]);
    if (c[3] !== c[2]) index.push(c[0], c[2], c[3]);
  }
  const g = new THREE.BufferGeometry();
  const take = (a: Float32Array, k = 1) => {
    const out = new Float32Array(source.length * 3);
    source.forEach((v, i) => { for (let j = 0; j < 3; j++) out[i * 3 + j] = a[v * 3 + j] * k; });
    return new THREE.BufferAttribute(out, 3);
  };
  g.setAttribute('position', take(p, S));
  g.setAttribute('normal', take(normals));
  const uv = new Float32Array(source.length * 2);
  uvIdx.forEach((t, i) => { uv[i * 2] = uvs[t * 2]; uv[i * 2 + 1] = uvs[t * 2 + 1]; });
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // Skinning: the blend of the three base vertices' bones.
  const si = new Uint8Array(source.length * 4), sw = new Float32Array(source.length * 4);
  const { skinIndex, skinWeight } = body.base;
  source.forEach((v, i) => {
    const m = new Map<number, number>();
    for (let j = 0; j < 3; j++) {
      const r = refs[v * 3 + j], w = Math.max(0, weights[v * 3 + j]);
      for (let k = 0; k < 4; k++) m.set(skinIndex[r * 4 + k], (m.get(skinIndex[r * 4 + k]) ?? 0) + w * skinWeight[r * 4 + k]);
    }
    const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, x) => s + x[1], 0) || 1;
    top.forEach(([b, w], k) => { si[i * 4 + k] = b; sw[i * 4 + k] = w / sum; });
  });
  g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  g.setIndex(index);
  if (morphs) {
    g.morphTargetsRelative = true;
    g.morphAttributes.position = morphs.deltas.map((d, i) =>
      only && !only.some((s) => morphs.names[i].startsWith(s)) ? new THREE.BufferAttribute(new Float32Array(source.length * 3), 3) : take(blend(d, false), S));
  }
  return { geometry: g, source: Uint32Array.from(source), p, quads, deleteVerts };
}
