/**
 * Lets clothes hang. Garments are first cut to rough shape on the standing body; here each one is treated as real
 * cloth, with a little more material than it covers, and falls onto the person in the pose they rest in. The folds
 * at a bent elbow, over a shoulder or down a cloak come from that. It happens once, when the person is built.
 */
import * as THREE from 'three';
import type { Surface } from './surface';

/** What a garment is like as cloth. Lengths are in decimetres, on the unposed body. */
export interface Soft {
  quads: Uint32Array;
  /** How firmly each point is held where it was cut: 1 does not move. */
  hold: Float32Array;
  /** Natural length between two neighbouring points. */
  length(a: number, b: number, now: number): number;
  /** Resistance to bending, 0 limp to 1 stiff. */
  stiff: number;
  /** For a garment grown from the body: the surface point each vertex came from, and whether it is really there. */
  from?: Uint32Array; worn?: Uint8Array;
  /** How much each point belongs to a sleeve. Sleeves start close round the arm; everything else starts as cut. */
  sleeve?: Float32Array;
  /** Parts well inside the garment's edges, which hide what is beneath. */
  deep?: Uint8Array;
  /** Loose cloth, which follows whatever it lies on: which bones may move it. */
  rides?: boolean[];
  /** Height, unposed, under which loose cloth starts outside the arms. */
  below?: number;
  /** How far the parts on the trunk may slip from where they were cut. */
  slip?: number;
  thick: number;
}

type M = Float64Array;
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Bone transforms from the unposed body to the current pose, in decimetres. */
export function poseMatrices(bones: THREE.Bone[], inverses: THREE.Matrix4[], frame: THREE.Object3D, scale: number): M {
  const out = new Float64Array(bones.length * 12), inv = frame.matrixWorld.clone().invert(), m = new THREE.Matrix4();
  bones.forEach((b, i) => {
    m.multiplyMatrices(inv, b.matrixWorld).multiply(inverses[i]);
    const e = m.elements;
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) out[i * 12 + r * 4 + c] = e[c * 4 + r]; out[i * 12 + r * 4 + 3] = e[12 + r] / scale; }
  });
  return out;
}
const blend = (m: M, si: ArrayLike<number>, sw: ArrayLike<number>, i: number, t: M) => {
  t.fill(0);
  for (let j = 0; j < 4; j++) { const w = sw[i * 4 + j], b = si[i * 4 + j] * 12; if (w) for (let k = 0; k < 12; k++) t[k] += m[b + k] * w; }
};
const apply = (t: M, a: Float32Array, i: number, o: Float32Array, w = 1) => {
  const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
  for (let r = 0; r < 3; r++) o[i * 3 + r] = t[r * 4] * x + t[r * 4 + 1] * y + t[r * 4 + 2] * z + t[r * 4 + 3] * w;
};
const unapply = (t: M, a: Float32Array, i: number, o: Float32Array, w = 1) => {
  const x = a[i * 3] - t[3] * w, y = a[i * 3 + 1] - t[7] * w, z = a[i * 3 + 2] - t[11] * w;
  const c0 = t[5] * t[10] - t[6] * t[9], c1 = t[6] * t[8] - t[4] * t[10], c2 = t[4] * t[9] - t[5] * t[8], d = t[0] * c0 + t[1] * c1 + t[2] * c2;
  const k = Math.abs(d) < 1e-3 ? 1e3 * Math.sign(d || 1) : 1 / d;
  o[i * 3] = (c0 * x + (t[2] * t[9] - t[1] * t[10]) * y + (t[1] * t[6] - t[2] * t[5]) * z) * k;
  o[i * 3 + 1] = (c1 * x + (t[0] * t[10] - t[2] * t[8]) * y + (t[2] * t[4] - t[0] * t[6]) * z) * k;
  o[i * 3 + 2] = (c2 * x + (t[1] * t[8] - t[0] * t[9]) * y + (t[0] * t[5] - t[1] * t[4]) * z) * k;
};

export function normals(p: Float32Array, q: ArrayLike<number>, stride = 4, step = 1) {
  const n = new Float32Array(p.length);
  for (let f = 0; f < q.length; f += stride) {
    const a = q[f] * 3, b = q[f + step] * 3, c = q[f + 2 * step] * 3, d = q[f + 3 * step] * 3;
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], vx = p[d] - p[b], vy = p[d + 1] - p[b + 1], vz = p[d + 2] - p[b + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    n[a] += x; n[a + 1] += y; n[a + 2] += z; n[b] += x; n[b + 1] += y; n[b + 2] += z; n[c] += x; n[c + 1] += y; n[c + 2] += z; n[d] += x; n[d + 1] += y; n[d + 2] += z;
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}

/** Points in a grid, for finding what is nearest. */
class Near {
  private start: Uint32Array; private items: Uint32Array;
  private lo = [Infinity, Infinity, Infinity]; private size = [1, 1, 1];
  constructor(private p: Float32Array, count: number, private cell: number, keep?: (i: number) => boolean) {
    const hi = [-Infinity, -Infinity, -Infinity];
    const use: number[] = []; for (let i = 0; i < count; i++) if (!keep || keep(i)) use.push(i);
    for (const i of use) for (let k = 0; k < 3; k++) { const v = p[i * 3 + k]; if (v < this.lo[k]) this.lo[k] = v; if (v > hi[k]) hi[k] = v; }
    this.size = hi.map((h, k) => Math.max(1, Math.floor((h - this.lo[k]) / cell) + 1));
    const total = this.size[0] * this.size[1] * this.size[2], at = new Uint32Array(count);
    this.start = new Uint32Array(total + 1); this.items = new Uint32Array(count);
    for (const i of use) { at[i] = this.index(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); this.start[at[i] + 1]++; }
    for (let i = 0; i < total; i++) this.start[i + 1] += this.start[i];
    const fill = this.start.slice();
    for (const i of use) this.items[fill[at[i]]++] = i;
  }
  private index(x: number, y: number, z: number) { return (Math.floor((z - this.lo[2]) / this.cell) * this.size[1] + Math.floor((y - this.lo[1]) / this.cell)) * this.size[0] + Math.floor((x - this.lo[0]) / this.cell); }
  /** Nearest point to (x, y, z) within `reach` cells, or -1. */
  find(x: number, y: number, z: number, reach = 2, skip?: (i: number) => boolean) {
    const { size: s, lo, cell, p } = this, cx = Math.floor((x - lo[0]) / cell), cy = Math.floor((y - lo[1]) / cell), cz = Math.floor((z - lo[2]) / cell);
    let best = -1, bd = Infinity;
    for (let r = 0; r <= reach; r++) {
      if (best >= 0 && bd <= (r - 1) * (r - 1) * cell * cell) break;
      for (let k = Math.max(0, cz - r); k <= Math.min(s[2] - 1, cz + r); k++) for (let j = Math.max(0, cy - r); j <= Math.min(s[1] - 1, cy + r); j++) {
        const shell = Math.abs(k - cz) === r || Math.abs(j - cy) === r;
        for (let i = cx - r; i <= cx + r; i += shell || !r ? 1 : 2 * r) {
          if (i < 0 || i >= s[0]) continue;
          const c = (k * s[1] + j) * s[0] + i;
          for (let o = this.start[c]; o < this.start[c + 1]; o++) {
            const v = this.items[o], dx = p[v * 3] - x, dy = p[v * 3 + 1] - y, dz = p[v * 3 + 2] - z, d = dx * dx + dy * dy + dz * dz;
            if (d < bd && !skip?.(v)) { bd = d; best = v; }
          }
        }
      }
    }
    return best;
  }
}

/** The person as something for cloth to rest on; each garment, once settled, becomes part of it. */
export class Settler {
  private p: Float32Array; private n: Float32Array; private skinI: Uint8Array; private skinW: Float32Array; private count: number;
  /** Where every point was before its garment fell, for buttons and belts that go along with it. */
  private was: Float32Array; private now: Float32Array;
  private moved = false;

  /** Points on the arms below the shoulder, which lie over the clothes on the trunk. */
  private forearm = (i: number) => i < this.arm.length && this.arm[i] > 0.6;
  private onArm(i: number) { return i < this.arm.length && this.arm[i] > 0.4; }

  constructor(private body: Surface, private arm: Float32Array, private pose: M, hands: { p: Float32Array; n: Float32Array; si: Uint8Array; sw: Float32Array }, extra = 60000) {
    const n = body.p.length / 3, cap = n + extra;
    this.p = new Float32Array(cap * 3); this.n = new Float32Array(cap * 3); this.was = new Float32Array(cap * 3); this.now = new Float32Array(cap * 3);
    this.skinI = new Uint8Array(cap * 4); this.skinW = new Float32Array(cap * 4); this.count = n;
    this.skinI.set(body.skinIndex); this.skinW.set(body.skinWeight); this.was.set(body.p); this.now.set(body.p);
    const t = new Float64Array(12);
    for (let i = 0; i < n; i++) { blend(pose, body.skinIndex, body.skinWeight, i, t); apply(t, body.p, i, this.p); }
    this.renormal();
    // Smoothing has thinned the arms a little: give that back.
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) this.p[i * 3 + k] += this.n[i * 3 + k] * 0.07 * smooth(0.2, 0.6, arm[i]);
    this.add(hands.p, hands.n, hands.si, hands.sw);
    this.arm = new Float32Array(this.count).fill(1); this.arm.set(arm);
  }
  private renormal() { const n = this.body.p.length; 
    // Evened out, so cloth rests on the form beneath and not on its every crease.
    const f = this.body.faces, v = normals(this.p.subarray(0, n), f, 8, 2);
    for (let pass = 0; pass < 4; pass++) { const o = v.slice(); for (let i = 0; i < f.length; i += 2) { const a = f[i] * 3, b = f[(i & ~7) | ((i + 2) & 7)] * 3; for (let k = 0; k < 3; k++) { v[a + k] += o[b + k] * 0.5; v[b + k] += o[a + k] * 0.5; } } for (let i = 0; i < n; i += 3) { const l = Math.hypot(v[i], v[i + 1], v[i + 2]) || 1; v[i] /= l; v[i + 1] /= l; v[i + 2] /= l; } }
    this.n.set(v);
  }

  /** Drops one garment onto everything beneath it. The arrays are changed in place; returns new normals. */
  drop(p: Float32Array, si: Uint8Array, sw: Float32Array, s: Soft, above: Soft[] = []): Float32Array {
    const n = p.length / 3, x = new Float32Array(p.length), was = p.slice(), t = new Float64Array(12), { pose } = this;
    for (let i = 0; i < n; i++) { blend(pose, si, sw, i, t); apply(t, p, i, x); }
    const { from, worn, sleeve } = s, P = this.p, N = s.rides ? this.outward(s.below ?? 9) : this.n;
    if (from) {
      // What another garment hides stays close and smooth, and gives that one something even to lie on.
      const hidden = new Uint8Array(P.length / 3); for (const o of above) o.from?.forEach((v, i) => { if (o.deep![i]) hidden[v] = 1; });
      s.hold = s.hold.map((h, i) => (hidden[from[i]] ? 1 : h));
      for (let i = 0; i < n; i++) { const w = hidden[from[i]] ? 1 : smooth(0.35, 0.75, sleeve![i]), v = from![i] * 3; if (w) for (let k = 0; k < 3; k++) x[i * 3 + k] += (P[v + k] + N[v + k] * s.thick * 1.2 - x[i * 3 + k]) * w; }
    }
    let span: ((x: Float32Array) => void) | undefined;
    if (s.rides) {
      this.outline(s.thick, s.below ?? 9, false, () => true)(x);
      const main = (i: number) => { let b = 0; for (let j = 1; j < 4; j++) if (this.skinW[i * 4 + j] > this.skinW[i * 4 + b]) b = j; return this.skinI[i * 4 + b]; };
      span = this.outline(-0.08, (s.below ?? 9) + 0.2, true, (i) => s.rides![main(i)]);
    }
    const home = x.slice(), prev = x.slice();

    // Springs along the threads, across the squares, and over each fold.
    const q = s.quads, seen = new Set<number>(), pairs: number[] = [], len: number[] = [], kind: number[] = [];
    const along = (a: number, b: number) => s.length(a, b, Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]));
    const spring = (a: number, b: number, k: number) => {
      const key = a < b ? a * n + b : b * n + a;
      if (a === b || (s.hold[a] >= 1 && s.hold[b] >= 1) || seen.has(key)) return; seen.add(key);
      pairs.push(a, b); len.push(along(a, b)); kind.push(k);
    };
    const next: number[][] = Array.from({ length: n }, () => []);
    for (let f = 0; f < q.length; f += 4) for (let k = 0; k < 4; k++) { const a = q[f + k], b = q[f + ((k + 1) & 3)]; spring(a, b, 1); if (!next[a].includes(b)) next[a].push(b); if (!next[b].includes(a)) next[b].push(a); }
    for (let f = 0; f < q.length; f += 4) { spring(q[f], q[f + 2], 0.35); spring(q[f + 1], q[f + 3], 0.35); }
    // Opposite neighbours: the straightest way through each point.
    for (let i = 0; i < n; i++) if (next[i].length === 4) {
      const v = next[i]; let best = 0, far = Infinity;
      for (let k = 1; k < 4; k++) { const a = v[0] * 3, b = v[k] * 3, c = i * 3, dot = (p[a] - p[c]) * (p[b] - p[c]) + (p[a + 1] - p[c + 1]) * (p[b + 1] - p[c + 1]) + (p[a + 2] - p[c + 2]) * (p[b + 2] - p[c + 2]); if (dot < far) { far = dot; best = k; } }
      const rest = [1, 2, 3].filter((k) => k !== best);
      for (const [a, b] of [[v[0], v[best]], [v[rest[0]], v[rest[1]]]]) {
        const key = a < b ? a * n + b : b * n + a;
        if (seen.has(key)) continue; seen.add(key);
        pairs.push(a, b); len.push(along(a, i) + along(i, b)); kind.push(-s.stiff);
      }
    }
    // From the top down, so each row hangs from the one above it.
    const m = len.length, order = Uint32Array.from(len, (_, i) => i), high = Float32Array.from(len, (_, i) => Math.max(home[pairs[i * 2] * 3 + 1], home[pairs[i * 2 + 1] * 3 + 1]));
    order.sort((a, b) => high[b] - high[a]);
    const A = new Uint32Array(m * 2), L = new Float32Array(m), K = new Float32Array(m), slip = s.slip;
    order.forEach((o, i) => { A[i * 2] = pairs[o * 2]; A[i * 2 + 1] = pairs[o * 2 + 1]; L[i] = len[o]; K[i] = kind[o]; });
    const free = Float32Array.from(s.hold, (h) => (h >= 1 ? 0 : 1)), gap = s.thick;
    const touch = new Int32Array(n).fill(-1), steps = 90, G = s.rides ? 0.009 : 0.013;
    const near = new Near(P, this.count, 0.22), nearArm = from && new Near(P, this.arm.length, 0.22, (i) => this.arm[i] > 0.4);
    const hit = (friction: number) => {
      for (let i = 0; i < n; i++) {
        const o = touch[i]; if (o < 0 || !free[i]) continue;
        const i3 = i * 3, o3 = o * 3, nx = N[o3], ny = N[o3 + 1], nz = N[o3 + 2], d = (x[i3] - P[o3]) * nx + (x[i3 + 1] - P[o3 + 1]) * ny + (x[i3 + 2] - P[o3 + 2]) * nz;
        // Sleeves resting on the front leave room for what else is worn there.
        const g = sleeve && sleeve[i] > 0.6 && !this.onArm(o) ? gap + 0.09 : gap;
        if (d >= g) continue;
        const c = g - d; x[i3] += nx * c; x[i3 + 1] += ny * c; x[i3 + 2] += nz * c;
        // Cloth that touches slides reluctantly.
        const vx = x[i3] - prev[i3], vy = x[i3 + 1] - prev[i3 + 1], vz = x[i3 + 2] - prev[i3 + 2], vn = vx * nx + vy * ny + vz * nz;
        x[i3] -= (vx - vn * nx) * friction; x[i3 + 1] -= (vy - vn * ny) * friction; x[i3 + 2] -= (vz - vn * nz) * friction;
      }
    };
    /** Finds what each point would rest on. */
    const feel = () => {
      for (let i = 0; i < n; i++) {
        if (!free[i]) continue;
        const a = x[i * 3], b = x[i * 3 + 1], c = x[i * 3 + 2];
        // A sleeve belongs round its own arm; only what hangs clear of the arm can rest on the trunk.
        const own = nearArm && sleeve![i] > 0.4 ? nearArm.find(a, b, c, 2) : -1;
        touch[i] = own >= 0 && Math.hypot(P[own * 3] - a, P[own * 3 + 1] - b, P[own * 3 + 2] - c) < 0.4 ? own : near.find(a, b, c, 4, from && sleeve![i] < 0.35 ? this.forearm : undefined);
      }
    };
    for (let step = 0; step < steps; step++) {
      const calm = step > steps * 0.7 ? 0.8 : 0.94;
      if (step % 9 === 0) feel();
      for (let i = 0; i < n; i++) if (free[i]) for (let k = 0; k < 3; k++) {
        const j = i * 3 + k, v = Math.max(-0.12, Math.min(0.12, (x[j] - prev[j]) * calm)); prev[j] = x[j]; x[j] += v - (k === 1 ? G : 0);
        if (s.hold[i]) x[j] += (home[j] - x[j]) * s.hold[i] * 0.5;
      }
      for (let it = 0; it < 3; it++) {
        // Alternate directions, so pulls travel both up and down the cloth.
        for (let e0 = 0; e0 < m; e0++) {
          const e = it & 1 ? m - 1 - e0 : e0, a = A[e * 2], b = A[e * 2 + 1], wa = free[a], wb = free[b];
          if (!wa && !wb) continue;
          const a3 = a * 3, b3 = b * 3, dx = x[b3] - x[a3], dy = x[b3 + 1] - x[a3 + 1], dz = x[b3 + 2] - x[a3 + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, l = L[e];
          let k = K[e];
          // Cloth resists stretching far more than being pushed together.
          if (k < 0) { if (d > l) continue; k = -k * 0.12; } else if (d < l) k *= 0.45;
          const c = ((d - l) / d) * k / (wa + wb);
          x[a3] += dx * c * wa; x[a3 + 1] += dy * c * wa; x[a3 + 2] += dz * c * wa;
          x[b3] -= dx * c * wb; x[b3 + 1] -= dy * c * wb; x[b3 + 2] -= dz * c * wb;
        }
        if (slip) for (let i = 0; i < n; i++) if (free[i] && sleeve![i] < 0.6) {
          const j = i * 3, dx = x[j] - home[j], dy = x[j + 1] - home[j + 1], dz = x[j + 2] - home[j + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz), most = slip * (1 + 4 * sleeve![i]);
          if (d > most) { const k = most / d; x[j] = home[j] + dx * k; x[j + 1] = home[j + 1] + dy * k; x[j + 2] = home[j + 2] + dz * k; }
        }
        hit(0.18);
      }
      span?.(x);
    }
    // Take the crispness of single threads off.
    for (let pass = 0; pass < 2; pass++) { const o = x.slice(); for (let i = 0; i < n; i++) { const v = next[i]; if (!free[i] || v.length < 4) continue; for (let k = 0; k < 3; k++) { let a = 0; for (const j of v) a += o[j * 3 + k]; x[i * 3 + k] = o[i * 3 + k] * 0.6 + (a / v.length) * 0.4; } } span?.(x); feel(); hit(0); hit(0); }

    if (s.rides) this.ride(x, si, sw, next, s);
    const nor = normals(x, q);
    // The body gains this layer.
    if (from) { for (let i = 0; i < n; i++) if (worn![i]) { const v = from[i]; for (let k = 0; k < 3; k++) this.p[v * 3 + k] = x[i * 3 + k]; } this.renormal(); }
    else this.append(x, nor, si, sw);
    // Back to the unposed body, for the skeleton to carry.
    const back = nor.slice();
    for (let i = 0; i < n; i++) {
      blend(pose, si, sw, i, t); unapply(t, x, i, p); unapply(t, back, i, nor, 0);
      const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1; for (let k = 0; k < 3; k++) nor[i * 3 + k] /= l;
    }
    if (from) { for (let i = 0; i < n; i++) if (worn![i]) for (let k = 0; k < 3; k++) { this.was[from[i] * 3 + k] = was[i * 3 + k]; this.now[from[i] * 3 + k] = p[i * 3 + k]; } }
    else for (let i = 0, c = this.count - n; i < n; i++, c++) for (let k = 0; k < 3; k++) { this.was[c * 3 + k] = was[i * 3 + k]; this.now[c * 3 + k] = p[i * 3 + k]; }
    this.moved = true;
    return nor;
  }

  private append(x: Float32Array, nor: Float32Array, si: Uint8Array, sw: Float32Array) {
    const n = Math.min(x.length / 3, this.p.length / 3 - this.count), c = this.count;
    this.p.set(x.subarray(0, n * 3), c * 3); this.n.set(nor.subarray(0, n * 3), c * 3); this.skinI.set(si.subarray(0, n * 4), c * 4); this.skinW.set(sw.subarray(0, n * 4), c * 4);
    this.count += n;
  }
  /** Adds something that keeps its shape, such as the skirt of a robe, for other cloth to lie on. */
  add(p: Float32Array, nor: Float32Array, si: Uint8Array, sw: Float32Array) {
    const x = new Float32Array(p.length), m = new Float32Array(p.length), t = new Float64Array(12), at = this.count;
    for (let i = 0; i < p.length / 3; i++) { blend(this.pose, si, sw, i, t); apply(t, p, i, x); apply(t, nor, i, m, 0); }
    this.append(x, m, si, sw); this.was.set(p.subarray(0, (this.count - at) * 3), at * 3); this.now.set(p.subarray(0, (this.count - at) * 3), at * 3);
  }

  /** For loose cloth every push has an outward part, so it is never caught between arm and chest. */
  private outward(below: number) {
    const n = this.n.slice(0, this.count * 3);
    for (let i = 0; i < this.count; i++) {
      const j = i * 3, k = 0.9 * smooth(below + 0.6, below - 0.4, this.p[j + 1]), X = this.p[j], Z = this.p[j + 2] - 0.2, r = Math.hypot(X, Z) || 1, back = i >= this.arm.length && n[j] * X + n[j + 2] * Z < 0 && k ? 0 : 1;
      const x = n[j] * back + (X / r) * k, y = n[j + 1] * back, z = n[j + 2] * back + (Z / r) * k, l = Math.hypot(x, y, z) || 1;
      n[j] = x / l; n[j + 1] = y / l; n[j + 2] = z / l;
    }
    return n;
  }

  /** How far out the clothed person comes, all round: a tool that moves cloth out to there. `keep` picks what counts. */
  private outline(gap: number, below: number, fill: boolean, keep: (i: number) => boolean) {
    const A = 72, H = 90, y0 = -8, dy = 0.17, z0 = 0.2, f = new Float32Array(A * H);
    for (let i = 0; i < this.count; i++) {
      if (!keep(i)) continue;
      const X = this.p[i * 3], Z = this.p[i * 3 + 2] - z0, h = Math.floor((this.p[i * 3 + 1] - y0) / dy), a = Math.floor(((Math.atan2(X, Z) / Math.PI + 1) / 2) * A) % A;
      if (h >= 0 && h < H) f[h * A + a] = Math.max(f[h * A + a], Math.hypot(X, Z));
    }
    const spread = (m: Float32Array, n: number, v: number, sign: number) => {
      const o = new Float32Array(A * H).fill(-Infinity);
      for (let h = 0; h < H; h++) for (let a = 0; a < A; a++) for (let i = -v; i <= v; i++) for (let j = -n; j <= n; j++) { const k = Math.max(0, Math.min(H - 1, h + i)); o[h * A + a] = Math.max(o[h * A + a], sign * m[k * A + ((a + j + A) % A)]); }
      return o.map((x) => x * sign);
    };
    // Filling spans hollows, such as the one between arm and chest, the way cloth does.
    const w = fill ? spread(spread(f, 6, 1, 1), 6, 1, -1) : spread(f, 2, 2, 1);
    return (x: Float32Array) => {
      for (let i = 0; i < x.length; i += 3) {
        const part = smooth(below, below - 0.9, x[i + 1]); if (!part) continue;
        const X = x[i], Z = x[i + 2] - z0, r = Math.hypot(X, Z) || 1e-6, h = (x[i + 1] - y0) / dy - 0.5, h0 = Math.max(0, Math.min(H - 2, Math.floor(h))), th = Math.max(0, Math.min(1, h - h0));
        const a = ((Math.atan2(X, Z) / Math.PI + 1) / 2) * A - 0.5, a0 = (Math.floor(a) + A) % A, a1 = (a0 + 1) % A, ta = a - Math.floor(a);
        const at = (k: number) => w[k * A + a0] * (1 - ta) + w[k * A + a1] * ta, need = at(h0) * (1 - th) + at(h0 + 1) * th + gap;
        if (r < need) { const k = 1 + (need / r - 1) * part; x[i] = X * k; x[i + 2] = z0 + Z * k; }
      }
    };
  }

  /** Loose cloth takes its movement from whatever it lies on. */
  private ride(x: Float32Array, si: Uint8Array, sw: Float32Array, next: number[][], s: Soft) {
    // Weights are kept per bone in one table, since only a few bones matter.
    const n = x.length / 3, near = new Near(this.p, this.count, 0.3), slot = new Map<number, number>(), bones: number[] = [];
    const col = (b: number) => { let c = slot.get(b); if (c === undefined) { slot.set(b, c = bones.length); bones.push(b); } return c; };
    si.forEach((b, i) => { if (sw[i]) col(b); }); s.rides!.forEach((ok, b) => { if (ok) col(b); });
    const B = bones.length; let cur = new Float32Array(n * B);
    for (let i = 0; i < n; i++) {
      const o = near.find(x[i * 3], x[i * 3 + 1], x[i * 3 + 2], 3);
      const d = o < 0 ? 1 : Math.hypot(x[i * 3] - this.p[o * 3], x[i * 3 + 1] - this.p[o * 3 + 1], x[i * 3 + 2] - this.p[o * 3 + 2]), k = s.hold[i] >= 1 ? 0 : Math.max(0, 1 - d / 0.9);
      for (let j = 0; j < 4; j++) {
        if (sw[i * 4 + j]) cur[i * B + col(si[i * 4 + j])] += sw[i * 4 + j] * (1 - k);
        if (o >= 0 && k && this.skinW[o * 4 + j] && s.rides![this.skinI[o * 4 + j]]) cur[i * B + col(this.skinI[o * 4 + j])] += this.skinW[o * 4 + j] * k;
      }
    }
    for (let pass = 0; pass < 14; pass++) {
      const o = cur.slice();
      for (let i = 0; i < n; i++) { const v = next[i]; if (!v.length) continue; for (let b = 0; b < B; b++) { let t = 0; for (let j = 0; j < v.length; j++) t += cur[v[j] * B + b]; o[i * B + b] = cur[i * B + b] * 0.4 + (t * 0.6) / v.length; } }
      cur = o;
    }
    for (let i = 0; i < n; i++) {
      const top = bones.map((b, c) => [b, cur[i * B + c]]).filter((t) => t[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((a, b) => a + b[1], 0) || 1;
      for (let j = 0; j < 4; j++) { si[i * 4 + j] = top[j]?.[0] ?? 0; sw[i * 4 + j] = (top[j]?.[1] ?? 0) / sum; }
    }
  }

  /** Things fastened to clothes go where the cloth went. `piece` is how many points move as one: all, for something rigid. */
  carry(p: Float32Array, piece = 0) {
    if (!this.moved) return;
    const near = new Near(this.was, this.count, 0.3), n = p.length / 3, d = new Float32Array(p.length);
    const shift = (x: number, y: number, z: number, o: number[]) => { const i = near.find(x, y, z, 5); for (let k = 0; k < 3; k++) o[k] = i < 0 ? 0 : this.now[i * 3 + k] - this.was[i * 3 + k]; };
    const o = [0, 0, 0];
    if (piece) for (let from = 0; from < n; from += piece) {
      const c = [0, 0, 0], end = Math.min(n, from + piece); for (let i = from * 3; i < end * 3; i++) c[i % 3] += p[i] / (end - from);
      const s = [0, 0, 0]; for (const [a, b] of [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1], [0, -0.1]]) { shift(c[0] + a, c[1] + b, c[2], o); for (let k = 0; k < 3; k++) s[k] += o[k] / 5; }
      for (let i = from * 3; i < end * 3; i++) p[i] += s[i % 3];
    }
    if (piece) return;
    // Strings and belts: an average over the neighbourhood, so they stay even.
    const each = Math.max(1, Math.floor(n / 600)), at: number[] = [];
    for (let i = 0; i < n; i += each) { shift(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], o); at.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], ...o); }
    for (let i = 0; i < n; i++) {
      let s = 1e-9; for (let j = 0; j < at.length; j += 6) { const r = (at[j] - p[i * 3]) ** 2 + (at[j + 1] - p[i * 3 + 1]) ** 2 + (at[j + 2] - p[i * 3 + 2]) ** 2, w = Math.exp(-r * 14); if (w < 1e-4) continue; s += w; for (let k = 0; k < 3; k++) d[i * 3 + k] += at[j + 3 + k] * w; }
      for (let k = 0; k < 3; k++) d[i * 3 + k] /= s;
    }
    for (let i = 0; i < p.length; i++) p[i] += d[i];
  }
}
