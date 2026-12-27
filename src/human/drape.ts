/**
 * How cloth hangs on a body. The torso is measured as a radius for every direction and height; cloth falls from
 * whatever sticks out furthest above it, and each layer sits outside the one before.
 */
import type { Body } from './body';
import { smoothSurface, type Surface } from './surface';

export type V3 = [number, number, number];
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
export const TAU = Math.PI * 2;

const A = 96, H = 150, Y0 = -8.6, Y1 = 6.6;
/** Horizontal centre of the torso, front to back. */
export const AXIS_Z = 0.2;

/** Radius of the clothed torso around its axis: 0 is the front, a quarter turn the character's left. */
export class Field {
  r = new Float32Array(A * H);
  clone() { const f = new Field(); f.r.set(this.r); return f; }
  at(angle: number, y: number) {
    const a = ((angle / TAU) % 1 + 1) % 1 * A, a0 = Math.floor(a) % A, a1 = (a0 + 1) % A, ta = a - Math.floor(a);
    const h = clamp(((y - Y0) / (Y1 - Y0)) * H - 0.5, 0, H - 1.001), h0 = Math.floor(h), th = h - h0;
    const g = (i: number) => lerp(this.r[i * A + a0], this.r[i * A + a1], ta);
    return lerp(g(h0), g(h0 + 1), th);
  }
  y(i: number) { return Y0 + ((i + 0.5) / H) * (Y1 - Y0); }
  /** Rounds off hollows: cloth stretched around a form bridges them. */
  smoothed(times: number) {
    const f = this.clone();
    for (let n = 0; n < times; n++) {
      const o = f.r.slice();
      for (let h = 0; h < H; h++) for (let a = 0; a < A; a++) {
        const up = o[Math.min(H - 1, h + 1) * A + a], dn = o[Math.max(0, h - 1) * A + a];
        const m = (o[h * A + (a + 1) % A] + o[h * A + (a + A - 1) % A] + up + dn) / 4;
        f.r[h * A + a] = Math.max(o[h * A + a] * 0.5 + m * 0.5, this.r[h * A + a]);
      }
    }
    return f;
  }
  /** Cloth stretched over everything beneath it, without the steps and edges of the layers below. */
  bridged(da = 5, dh = 4) {
    const f = this.clone();
    const pass = (n: number, step: number, mean: boolean) => {
      const o = f.r.slice();
      for (let h = 0; h < H; h++) for (let a = 0; a < A; a++) {
        let v = 0, c = 0;
        for (let k = -n; k <= n; k++) { const x = step ? o[h * A + (a + k + A) % A] : o[clamp(h + k, 0, H - 1) * A + a]; if (mean) { v += x; c++; } else v = Math.max(v, x); }
        f.r[h * A + a] = mean ? v / c : v;
      }
    };
    for (const mean of [false, true, true, true, true]) { pass(mean ? da + 2 : da, 1, mean); pass(dh, 0, mean); }
    return f;
  }
  /** Cloth falling from what is above, drawn in at a belt when there is one. `draw` is how much it narrows on the way down. */
  hang(amount: number, from = 5, belt?: number, draw = 0.004) {
    const f = this.clone();
    for (let a = 0; a < A; a++) {
      let max = 0;
      for (let h = H - 1; h >= 0; h--) {
        const y = this.y(h), own = this.r[h * A + a];
        if (y > from) continue;
        if (belt !== undefined && Math.abs(y - belt) < 0.1) max = own;
        max = Math.max(own, max - draw);
        f.r[h * A + a] = lerp(own, max, amount);
      }
    }
    if (belt !== undefined) for (let h = 0; h < H; h++) {
      // Cloth blouses a little above the belt and springs out below it.
      const d = this.y(h) - belt, k = smooth(0.55, 0.05, Math.abs(d));
      for (let a = 0; a < A; a++) f.r[h * A + a] = lerp(f.r[h * A + a], this.r[h * A + a], k * 0.9);
    }
    return f;
  }
  /** Raises this field so nothing underneath shows through. */
  cover(point: V3) {
    const x = point[0], z = point[2] - AXIS_Z, a = Math.round(((Math.atan2(x, z) / TAU + 1) % 1) * A) % A;
    const h = Math.floor(((point[1] - Y0) / (Y1 - Y0)) * H);
    if (h >= 0 && h < H) this.r[h * A + a] = Math.max(this.r[h * A + a], Math.hypot(x, z));
  }
  fill() {
    for (let n = 0; n < 14; n++) {
      const o = this.r.slice();
      for (let h = 0; h < H; h++) for (let a = 0; a < A; a++) if (!o[h * A + a]) {
        let s = 0, c = 0;
        for (const i of [h * A + (a + 1) % A, h * A + (a + A - 1) % A, Math.min(H - 1, h + 1) * A + a, Math.max(0, h - 1) * A + a]) if (o[i]) { s += o[i]; c++; }
        if (c) this.r[h * A + a] = s / c;
      }
    }
    return this;
  }
}
export const around = (angle: number, r: number, y: number): V3 => [Math.sin(angle) * r, y, AXIS_Z + Math.cos(angle) * r];
export const angleOf = (p: ArrayLike<number>, o = 0) => Math.atan2(p[o], p[o + 2] - AXIS_Z);

/** The body-hugging layer that clothes are cut from, with where each point lies on the body. */
export interface Shell {
  surf: Surface;
  /** The same points on the unmorphed body, where landmarks are fixed. */
  base: Float32Array;
  /** How much each point belongs to an arm, and how far along: 0 shoulder, 1 elbow, 2 wrist. */
  arm: Float32Array; along: Float32Array;
  /** Nearest point on the arm's axis. */
  axis: Float32Array;
  /** Topmost cloth at each horizontal position, for things lying on the shoulders. */
  top(x: number, z: number): number;
  field: Field;
  shoulder: number; neckY: number;
}

export function shellOf(body: Body): Shell {
  const { base } = body;
  const once = smoothSurface({ ...base, p: body.p }, base.tights);
  const surf = smoothSurface(once, once.faces);
  const baseOnce = once.carry(base.positions), at = surf.carry(baseOnce);
  const n = surf.p.length / 3;
  const isArm = base.bones.map((b) => /^(upperarm|lowerarm|wrist|finger)/.test(b.name));
  const arm = new Float32Array(n), along = new Float32Array(n), axis = new Float32Array(n * 3);
  const line = (src: Float32Array, side: string) => ['upperarm01', 'lowerarm01', 'wrist'].map((b) => {
    const idx = base.bones.find((x) => x.name === `${b}.${side}`)!.head;
    return [0, 1, 2].map((k) => idx.reduce((s, i) => s + src[i * 3 + k], 0) / idx.length) as V3;
  });
  const L = { L: line(body.p, 'L'), R: line(body.p, 'R') };
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) if (isArm[surf.skinIndex[i * 4 + j]]) arm[i] += surf.skinWeight[i * 4 + j];
    const q: V3 = [surf.p[i * 3], surf.p[i * 3 + 1], surf.p[i * 3 + 2]];
    let best = Infinity;
    const pts = L[q[0] >= 0 ? 'L' : 'R'];
    for (let s = 0; s < 2; s++) {
      const a = pts[s], b = pts[s + 1], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const raw = ((q[0] - a[0]) * d[0] + (q[1] - a[1]) * d[1] + (q[2] - a[2]) * d[2]) / (d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
      const t = clamp(raw, s ? 0 : -0.5, s ? 1.4 : 1);
      const c = [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
      const dist = Math.hypot(q[0] - c[0], q[1] - c[1], q[2] - c[2]);
      if (dist < best) { best = dist; along[i] = s + t; axis.set(c, i * 3); }
    }
  }
  // The inside of the elbow is near both halves of the arm: even out the jump from one to the other.
  for (const [data, size] of [[along, 1], [axis, 3]] as const) for (let pass = 0; pass < 7; pass++) {
    const sum = new Float32Array(data.length), count = new Float32Array(n), f = surf.faces;
    for (let i = 0; i < f.length; i += 8) for (let k = 0; k < 4; k++) {
      const a = f[i + k * 2], b = f[i + ((k + 1) & 3) * 2];
      for (let j = 0; j < size; j++) { sum[a * size + j] += data[b * size + j]; sum[b * size + j] += data[a * size + j]; }
      count[a]++; count[b]++;
    }
    for (let i = 0; i < n; i++) if (count[i] && arm[i] > 0.05) for (let j = 0; j < size; j++) data[i * size + j] = data[i * size + j] * 0.4 + (sum[i * size + j] / count[i]) * 0.6;
  }
  const field = new Field();
  // The shoulders are left out: they are wider than the chest, and cloth would hang from them clear of the ribs.
  for (let i = 0; i < n; i++) if (arm[i] < 0.1) field.cover([surf.p[i * 3], surf.p[i * 3 + 1], surf.p[i * 3 + 2]]);
  field.fill();

  const cell = 0.16, G = 48, hi = new Float32Array(G * G).fill(-9);
  const cellOf = (x: number, z: number) => [clamp(Math.round(x / cell + G / 2), 0, G - 1), clamp(Math.round((z - AXIS_Z) / cell + G / 2), 0, G - 1)];
  for (let i = 0; i < n; i++) { const [a, b] = cellOf(surf.p[i * 3], surf.p[i * 3 + 2]); hi[b * G + a] = Math.max(hi[b * G + a], surf.p[i * 3 + 1]); }
  const top = (x: number, z: number) => {
    const fx = clamp(x / cell + G / 2, 0, G - 1.01), fz = clamp((z - AXIS_Z) / cell + G / 2, 0, G - 1.01), a = Math.floor(fx), b = Math.floor(fz);
    let s = 0, w = 0;
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const v = hi[(b + j) * G + a + i], k = (i ? fx - a : 1 - fx + a) * (j ? fz - b : 1 - fz + b);
      if (v > -8) { s += v * k; w += k; }
    }
    return w > 0.05 ? s / w : -9;
  };
  return { surf, base: at, arm, along, axis, field, top, shoulder: body.bone('upperarm01.L').head[0], neckY: body.bone('neck01').head[1] };
}
