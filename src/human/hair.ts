/**
 * Hair, beards and eyebrows grown as individual strands.
 *
 * A few hundred guide hairs are walked over the head (following a combing direction, falling under gravity and
 * kept outside the skull), and thousands of strands are then grouped around them. Where hair grows is decided on
 * the unmorphed base head, whose landmarks are known, so every style fits every face.
 */
import * as THREE from 'three';
import type { Look } from '../../shared/spec';
import type { Body } from './body';
import { S, type FaceMorphs } from './mesh';
import type { Surface } from './surface';

type V3 = [number, number, number];
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const DEG = 180 / Math.PI;

/** Small fast random numbers, the same every time for the same seed. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ramp = (table: [number, number][], x: number) => {
  for (let i = 1; i < table.length; i++)
    if (x <= table[i][0]) return lerp(table[i - 1][1], table[i][1], (x - table[i - 1][0]) / (table[i][0] - table[i - 1][0]));
  return table[table.length - 1][1];
};

// ---- Where hair grows, in base-head decimetres --------------------------------------------------------

/** Height of the hairline around the head: 0 degrees is the middle of the forehead, 180 the nape. */
const HAIRLINE: [number, number][] = [[0, 8.0], [28, 8.0], [46, 7.93], [58, 7.62], [68, 7.3], [84, 7.16], [100, 7.2], [116, 6.95], [138, 6.62], [180, 6.5]];
const RECEDING: [number, number][] = [[0, 8.16], [16, 8.2], [34, 8.36], [50, 8.2], [62, 7.72], [72, 7.32], [84, 7.16], [100, 7.2], [116, 6.95], [138, 6.62], [180, 6.5]];
const HIGH: [number, number][] = [[0, 8.12], [28, 8.12], [46, 8.05], [58, 7.72], [68, 7.34], [84, 7.18], [100, 7.2], [116, 6.95], [138, 6.62], [180, 6.5]];
const azimuth = (p: V3) => Math.atan2(Math.abs(p[0]), p[2] - 0.5) * DEG;
const overLine = (p: V3, line: [number, number][]) => smooth(-0.05, 0.05, p[1] - ramp(line, azimuth(p)));
const CROWN: V3 = [0, 8.5, 0.35];
const fromCrown = (p: V3) => Math.hypot(p[0] - CROWN[0], p[1] - CROWN[1], p[2] - CROWN[2]);

interface Style {
  mask: (p: V3) => number;
  /** Length in decimetres. */
  length: (p: V3, r: number) => number;
  /** The way the hair is combed, from the position and outward normal. */
  comb: (p: V3, n: V3) => V3;
  /** How far roots stand up from the scalp, and how much of the comb direction is kept as the strand falls. */
  lift: number; hold: number; gravity: number;
  curl?: number; curlFreq?: number; clump: number;
  /** Greatest distance from the scalp, for hair that lies close. */
  close?: number;
  count: number; points: number; width?: number; frizz?: number;
  /** Where the hair is drawn together and tied, in base coordinates. */
  tie?: V3;
  /** Where hair is parted: no strand follows its neighbours across this line. */
  part?: number;
}

/** Straight down the head, away from the crown. */
const fall = (p: V3): V3 => norm([p[0] - CROWN[0], (p[1] - CROWN[1]) * 0.6 - 0.25, p[2] - CROWN[2]]);
const forwardFall = (p: V3): V3 => { const f = fall(p); return p[2] > 0.3 && p[1] > 7.7 ? norm([f[0] * 0.5, f[1] * 0.3, 1]) : f; };
const back = (p: V3): V3 => norm([p[0] * 0.25, p[1] > 7.9 ? 0.05 : -0.45, -1]);
const parted = (at: number, sweep = 1) => (p: V3): V3 => {
  const side = p[0] > at ? 1 : -1;
  return p[2] < -0.05 ? [side * 0.15, -1, -0.1] : norm([side * sweep, -0.35 - Math.abs(p[0] - at) * 0.7, -0.35]);
};
/** Combed across from a parting on top, and down and back at the sides. */
const sidePart = (at: number) => (p: V3): V3 =>
  p[1] < 7.75 ? norm([0, -0.8, -0.7]) : p[2] < 0 ? norm([p[0] * 0.3, -1, -0.3]) : norm([p[0] > at ? 0.8 : -1, -0.25, -0.75]);
const outward = (_: V3, n: V3): V3 => n;
const line = (l: [number, number][]) => (p: V3) => overLine(p, l);
const even = (l: number) => (_: V3, r: number) => l * (0.85 + 0.3 * r);

const BASE = { lift: 0.5, hold: 0.5, gravity: 0.25, clump: 0.45, count: 16000, points: 7 };

const BACK: V3 = [0, 7.85, -0.42], UP: V3 = [0, 8.56, 0.16], NAPE: V3 = [0, 7.5, -0.42];
const far = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const toward = (p: V3, q: V3): V3 => { const d = far(p, q); return d < 0.05 ? [0, 0, 0] : [(q[0] - p[0]) / d, (q[1] - p[1]) / d, (q[2] - p[2]) / d]; };

const STYLES: Record<string, Style> = {
  tonsure: { ...BASE, mask: (p) => overLine(p, HIGH) * smooth(0.77, 0.83, fromCrown(p)), length: even(0.3), comb: fall, lift: 0.5, clump: 0.5, count: 17000, close: 0.13 },
  fringe_of_hair: { ...BASE, mask: (p) => overLine(p, HAIRLINE) * smooth(8.0, 7.8, p[1] + (p[2] > 0.5 ? (p[2] - 0.5) * 0.4 : 0)), length: even(0.34), comb: back, lift: 0.5, count: 10000, close: 0.12 },
  receding: { ...BASE, mask: (p) => overLine(p, RECEDING), length: even(0.42), comb: back, lift: 0.5, close: 0.12 },
  shaved: { ...BASE, mask: line(HAIRLINE), length: even(0.03), comb: fall, lift: 0.9, points: 2, count: 14000, clump: 0 },
  cropped: { ...BASE, mask: line(HAIRLINE), length: even(0.16), comb: forwardFall, lift: 0.8, points: 4, count: 16000, clump: 0.35 },
  short: { ...BASE, mask: line(HAIRLINE), length: (p, r) => (p[1] > 7.9 ? 0.5 : 0.25) * (0.8 + 0.4 * r), comb: sidePart(0.36), part: 0.36, lift: 0.6, close: 0.17 },
  caesar: { ...BASE, mask: line(HIGH), length: (p, r) => (p[1] > 7.8 ? 0.36 : 0.24) * (0.8 + 0.4 * r), comb: forwardFall, lift: 0.45, close: 0.12, clump: 0.7, curl: 0.02, curlFreq: 5 },
  side_part: { ...BASE, mask: line(HAIRLINE), length: (p, r) => (p[1] > 7.8 ? 0.95 : 0.28) * (0.85 + 0.3 * r), comb: sidePart(0.38), part: 0.38, lift: 0.5, gravity: 0.25, points: 10, close: 0.2 },
  swept_back: { ...BASE, mask: line(HIGH), length: (p, r) => (p[1] > 7.7 ? 1.0 : 0.45) * (0.85 + 0.3 * r), comb: back, lift: 0.6, hold: 0.8, gravity: 0.25, points: 10, close: 0.2 },
  medium: { ...BASE, mask: line(HAIRLINE), length: (p, r) => (p[2] > 0.9 ? 0.95 : 1.15) * (0.85 + 0.3 * r), comb: parted(0.05), part: 0.05, lift: 0.5, gravity: 0.6, points: 12, curl: 0.05, curlFreq: 2.4, count: 12000 },
  shoulder_length: { ...BASE, mask: line(HAIRLINE), length: (_, r) => 2.3 * (0.88 + 0.24 * r), comb: parted(0.02), part: 0.02, lift: 0.45, gravity: 0.8, points: 18, curl: 0.06, curlFreq: 1.6, count: 10000 },
  long: { ...BASE, mask: line(HAIRLINE), length: (_, r) => 4.2 * (0.88 + 0.24 * r), comb: parted(0), part: 0, lift: 0.42, gravity: 0.9, points: 24, curl: 0.07, curlFreq: 1.1, count: 9000 },
  wild: { ...BASE, mask: line(HIGH), length: (p, r) => (p[1] > 8.1 ? 0.95 : 1.05) * (0.6 + 0.8 * r), comb: (p, n) => norm([n[0] * 1.3, n[1] * 0.5 + 0.12, n[2] * 0.4 - 0.75]), lift: 0.9, hold: 0.85, gravity: 0.12, points: 11, curl: 0.09, curlFreq: 2.2, clump: 0.72, frizz: 0.6, count: 11000 },
  short_curls: { ...BASE, mask: line(HAIRLINE), length: even(0.62), comb: (p, n) => norm([n[0] + fall(p)[0], n[1] - 0.1, n[2] + fall(p)[2]]), lift: 0.8, hold: 0.6, gravity: 0.2, points: 12, curl: 0.13, curlFreq: 4.5, clump: 0.86 },
  long_curls: { ...BASE, mask: line(HAIRLINE), length: (_, r) => 2.6 * (0.85 + 0.3 * r), comb: parted(0.02), part: 0.02, lift: 0.6, gravity: 0.7, points: 26, curl: 0.17, curlFreq: 2.4, clump: 0.86, count: 9000 },
  afro: { ...BASE, mask: line(HAIRLINE), length: even(0.75), comb: outward, lift: 1, hold: 1, gravity: 0, points: 10, curl: 0.07, curlFreq: 9, clump: 0.5, frizz: 0.8, count: 15000 },
  powdered_wig: { ...BASE, mask: line(HAIRLINE), length: (p, r) => (p[1] > 7.6 ? 1.25 : 0.5) * (0.9 + 0.2 * r), comb: back, lift: 0.95, hold: 0.85, gravity: 0.12, points: 10, clump: 0.6, count: 15000 },
  long_wig: { ...BASE, mask: line(HAIRLINE), length: (_, r) => 3.6 * (0.9 + 0.2 * r), comb: parted(0, 1.3), part: 0, lift: 0.95, gravity: 0.6, points: 28, curl: 0.2, curlFreq: 2.1, clump: 0.9, count: 11000 },
  // Hair drawn tightly back, for a bun, braid, ponytail or topknot made separately.
  drawn_back: { ...BASE, mask: line(HAIRLINE), length: (p) => far(p, BACK) * 1.12, comb: (p) => toward(p, BACK), tie: BACK, lift: 0.2, hold: 1, gravity: 0, points: 14, clump: 0.6, count: 13000, close: 0.09 },
  drawn_up: { ...BASE, mask: line(HIGH), length: (p) => far(p, UP) * 1.1, comb: (p) => toward(p, UP), tie: UP, lift: 0.2, hold: 1, gravity: 0, points: 12, clump: 0.6, count: 13000, close: 0.09 },
  centre_drawn: { ...BASE, mask: line(HAIRLINE), length: (p) => far(p, NAPE) * 1.2, tie: NAPE, part: 0, lift: 0.22, hold: 1, gravity: 0, points: 16, clump: 0.6, count: 13000, close: 0.12,
    // Down to either side of a middle parting, over the ears, then back.
    comb: (p) => { const t = toward(p, NAPE), f = smooth(0.1, 0.8, p[2]) * smooth(7.3, 7.7, p[1]); return norm([t[0] * (1 - f) + (p[0] > 0 ? 1.3 : -1.3) * f, t[1] - 0.5 * f, t[2] * (1 - f * 0.4)]); } },
};

/** Hairstyles that are the strands above plus another piece. */
const FROM: Record<string, string> = { bun: 'centre_drawn', braid: 'centre_drawn', ponytail: 'drawn_back', topknot: 'drawn_up', bob: 'medium' };

/** Beard growth areas in base-head decimetres. The mouth is at y 6.68, the chin ends at 6.17, the nose at 6.85. */
const LIP = { y: 6.685 };
function beardMask(style: string, p: V3): number {
  const x = Math.abs(p[0]), [, y, z] = p;
  if (y > 7.25 || z < 0.05) return 0;
  // Lips stay clear: a lens shape around the mouth opening.
  const lip = smooth(0.95, 1.25, Math.hypot(x / 0.33, (y - LIP.y) / (y > LIP.y ? 0.085 : 0.105)));
  const upper = smooth(6.72, 6.76, y) * smooth(6.92, 6.85, y + x * 0.12) * smooth(0.44, 0.36, x) * smooth(1.2, 1.3, z);
  // Cheek line: from the sideburn down towards the corner of the mouth.
  const cheek = smooth(0.05, -0.05, y - (6.62 + smooth(0.36, 0.78, x) * 0.5));
  const under = smooth(5.95, 6.1, y + (1.1 - z) * 0.12);
  const jaw = cheek * under;
  const chin = smooth(0.34, 0.26, x) * smooth(6.6, 6.54, y) * smooth(1.05, 1.2, z) * under;
  const soul = smooth(0.09, 0.06, x) * smooth(6.6, 6.55, y) * smooth(6.4, 6.45, y);
  const side = smooth(0.42, 0.52, x) * jaw;
  switch (style) {
    case 'moustache': case 'walrus_moustache': case 'handlebar': return upper * lip;
    case 'goatee': return chin * lip;
    case 'van_dyke': return Math.max(upper, chin * smooth(0.26, 0.2, x), soul) * lip;
    case 'chin_curtain': return jaw * Math.max(smooth(6.45, 6.35, y), side) * lip;
    case 'mutton_chops': return Math.max(side, upper) * lip;
    case 'stubble': case 'short': case 'full': case 'long': return Math.max(jaw, upper) * lip;
    default: return 0;
  }
}
const BEARD_LENGTH: Record<string, (p: V3) => number> = {
  stubble: () => 0.02, moustache: () => 0.1, walrus_moustache: () => 0.26, handlebar: () => 0.4,
  goatee: (p) => 0.35 + (6.55 - p[1]) * 0.5, van_dyke: (p) => (p[1] > 6.7 ? 0.24 : 0.5),
  short: (p) => (p[1] > 6.7 ? 0.12 : 0.17), full: (p) => (p[1] > 6.7 ? 0.2 : 0.2 + smooth(0.6, 1.2, p[2]) * (0.2 + (6.7 - p[1]) * 0.7)),
  long: (p) => (p[1] > 6.7 ? 0.26 : 0.4 + smooth(0.75, 1.35, p[2]) * 1.9), chin_curtain: () => 0.42, mutton_chops: (p) => (p[1] > 6.72 && Math.abs(p[0]) < 0.4 ? 0.2 : 0.38),
};

/** Brow band: an arc over the eye. */
function browMask(p: V3, thick: number) {
  const x = Math.abs(p[0]);
  if (p[2] < 0.95 || x < 0.1 || x > 0.56) return 0;
  const mid = 7.485 + Math.sin(clamp((x - 0.08) / 0.5) * 2.5) * 0.045 - smooth(0.36, 0.56, x) * 0.045;
  const half = lerp(0.02, 0.046, thick) * (1 - smooth(0.3, 0.58, x) * 0.65);
  return smooth(1, 0.3, Math.abs(p[1] - mid) / half) * (0.25 + 0.75 * smooth(0.1, 0.2, x)) * (1 - 0.8 * smooth(0.34, 0.55, x));
}

// ---- Growing -------------------------------------------------------------------------------------------

/** How far the head and shoulders reach in every direction, so strands can be kept outside them. */
export function bodyRadius(surf: Surface, base: Float32Array, centre: V3) {
  const A = 72, E = 48, R = new Float32Array(A * E);
  const Y0 = -2, YN = 64, CY = new Float32Array(A * YN);
  for (let i = 0; i < surf.p.length; i += 3) {
    const by = base[i + 1], ear = Math.abs(base[i]) > 0.74 && by < 7.3 && by > 6.4;
    const x = surf.p[i] - centre[0], y = surf.p[i + 1] - centre[1], z = surf.p[i + 2] - centre[2];
    const a = Math.floor(((Math.atan2(x, z) / Math.PI + 1) / 2) * A) % A;
    if (by > 6.1 && !ear) {
      const r = Math.hypot(x, y, z), e = Math.min(E - 1, Math.floor(((Math.asin(y / r) / Math.PI) + 0.5) * E));
      R[e * A + a] = Math.max(R[e * A + a], r);
    }
    const arm = Math.abs(base[i]) > 1.75;
    if (by < 6.5 && !arm) {
      const k = Math.floor(((y + centre[1] - Y0) / 10) * YN);
      if (k >= 0 && k < YN) CY[k * A + a] = Math.max(CY[k * A + a], Math.hypot(x, z));
    }
  }
  // Fill the gaps between vertices from their neighbours.
  for (const [M, H] of [[R, E], [CY, YN]] as const) for (let pass = 0; pass < 6; pass++) {
    const old = M.slice();
    for (let e = 0; e < H; e++) for (let a = 0; a < A; a++) if (!old[e * A + a]) {
      let s = 0, n = 0;
      for (const [de, da] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ee = e + de; if (ee < 0 || ee >= H) continue;
        const v = old[ee * A + ((a + da + A) % A)]; if (v) { s += v; n++; }
      }
      if (n) M[e * A + a] = s / n;
    }
  }
  /** Moves a point outside the body by at least `gap`. */
  return (p: V3, gap: number, cloth = 0.12, close = 0) => {
    const x = p[0] - centre[0], y = p[1] - centre[1], z = p[2] - centre[2];
    const r = Math.hypot(x, y, z) || 1e-6;
    const af = ((Math.atan2(x, z) / Math.PI + 1) / 2) * A - 0.5, a0 = (Math.floor(af) + A) % A, a1 = (a0 + 1) % A, ta = af - Math.floor(af);
    const ef = clamp(((Math.asin(clamp(y / r, -1, 1)) / Math.PI) + 0.5) * E - 0.5, 0, E - 1.001), e0 = Math.floor(ef), te = ef - e0;
    const at = (M: Float32Array, i: number) => lerp(lerp(M[i * A + a0], M[i * A + a1], ta), lerp(M[(i + 1) * A + a0], M[(i + 1) * A + a1], ta), i === e0 ? te : 0);
    const skin = at(R, e0), need = r < skin + gap ? skin + gap : close && r > skin + close ? lerp(r, skin + close, 0.7) : r;
    if (r !== need) { const k = need / r; p[0] = centre[0] + x * k; p[1] = centre[1] + y * k; p[2] = centre[2] + z * k; }
    const kf = ((p[1] - Y0) / 10) * YN - 0.5, k0 = Math.floor(kf);
    if (cloth >= 0 && k0 >= 0 && k0 < YN - 1 && p[1] < 6.45) {
      const t = kf - k0, get = (k: number) => lerp(CY[k * A + a0], CY[k * A + a1], ta);
      const nr = lerp(get(k0), get(k0 + 1), t) + gap + cloth * smooth(6.1, 5.7, p[1]);
      const dx = p[0] - centre[0], dz = p[2] - centre[2], d = Math.hypot(dx, dz) || 1e-6;
      if (d < nr) { p[0] = centre[0] + (dx * nr) / d; p[2] = centre[2] + (dz * nr) / d; }
    }
  };
}

interface Roots { p: V3[]; base: V3[]; n: V3[]; /** Surface vertices and weights, to follow the face. */ tri: Uint32Array; w: Float32Array }

/** Scatters roots over a surface in proportion to area and the growth mask. */
function scatter(surf: Surface, base: Float32Array, normals: Float32Array, mask: (p: V3) => number, count: number, rand: () => number): Roots {
  const f = surf.faces, area: number[] = [], pick: number[] = [];
  let total = 0;
  for (let i = 0; i < f.length; i += 8) {
    const v = [f[i], f[i + 2], f[i + 4], f[i + 6]];
    const c: V3 = [0, 1, 2].map((k) => (base[v[0] * 3 + k] + base[v[1] * 3 + k] + base[v[2] * 3 + k] + base[v[3] * 3 + k]) / 4) as V3;
    if (c[1] < 5.8) continue;
    const m = Math.max(mask(c), ...v.map((x) => mask([base[x * 3], base[x * 3 + 1], base[x * 3 + 2]])));
    if (m <= 0) continue;
    const P = surf.p, d = (a: number, b: number) => [0, 1, 2].map((k) => P[v[b] * 3 + k] - P[v[a] * 3 + k]);
    const [x1, y1, z1] = d(0, 2), [x2, y2, z2] = d(1, 3);
    total += Math.hypot(y1 * z2 - z1 * y2, z1 * x2 - x1 * z2, x1 * y2 - y1 * x2) / 2;
    area.push(total); pick.push(i);
  }
  const out: Roots = { p: [], base: [], n: [], tri: new Uint32Array(count * 3), w: new Float32Array(count * 3) };
  if (!area.length) return out;
  for (let tries = 0; out.p.length < count && tries < count * 12; tries++) {
    const t = rand() * total;
    let lo = 0, hi = area.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (area[m] < t) lo = m + 1; else hi = m; }
    const i = pick[lo], half = rand() < 0.5;
    const v = half ? [f[i], f[i + 2], f[i + 4]] : [f[i], f[i + 4], f[i + 6]];
    let a = rand(), b = rand();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    const w = [1 - a - b, a, b];
    const at = (A: Float32Array) => [0, 1, 2].map((k) => A[v[0] * 3 + k] * w[0] + A[v[1] * 3 + k] * w[1] + A[v[2] * 3 + k] * w[2]) as V3;
    const q = at(base);
    if (rand() > mask(q)) continue;
    const j = out.p.length * 3;
    out.tri.set(v, j); out.w.set(w, j);
    out.p.push(at(surf.p)); out.base.push(q); out.n.push(norm(at(normals)));
  }
  return out;
}

export interface Strands {
  mesh: THREE.Mesh;
  /** Moves the roots with the face. */
  follow?(weights: Record<string, number>): void;
}

interface Grow { roots: Roots; style: Style; seed: number; color: string; grey: number; width: number; out: ReturnType<typeof bodyRadius>; centre: V3; halfWidth: number; beard?: boolean }

function grow({ roots, style, seed, color, grey, width, out, centre, halfWidth, beard }: Grow): THREE.BufferGeometry {
  const rand = rng(seed), P = style.points, n = roots.p.length;
  const curl = style.curl ?? 0, freq = style.curlFreq ?? 3;
  const long = !beard && style.points > 11 && !style.close;
  const aside = (p: V3, from: number) => {
    if (!long || p[2] < centre[2] + 0.1 || p[1] > centre[1] + 0.62) return;
    const keep = halfWidth * (0.92 + 0.1 * Math.abs(Math.sin(from * 40))) * smooth(centre[1] + 0.62, centre[1] + 0.05, p[1]);
    if (Math.abs(p[0]) < keep) p[0] = from < 0 ? -keep : keep;
  };
  // Guides.
  const nG = Math.max(1, Math.min(n, Math.round(n / 26)));
  const guides = Array.from({ length: nG }, (_, g) => {
    const root = roots.p[g], b = roots.base[g], nrm = roots.n[g];
    const L = style.length(b, rand()), step = L / (P - 1);
    let comb = style.comb(b, nrm);
    const pts: V3[] = [[...root]];
    const d = norm([0, 1, 2].map((k) => nrm[k] * style.lift + comb[k] * (1 - style.lift * 0.6)) as V3);
    const p: V3 = [...root];
    const phase = rand() * 6.28, spin = rand() < 0.5 ? 1 : -1;
    for (let i = 1; i < P; i++) {
      const t = i / (P - 1);
      if (style.tie) comb = style.comb([p[0] - root[0] + b[0], p[1] - root[1] + b[1], p[2] - root[2] + b[2]], nrm);
      const pull = style.hold * (1 - t * (1 - style.hold));
      for (let k = 0; k < 3; k++) d[k] = d[k] * 0.62 + comb[k] * pull * 0.38;
      d[1] -= style.gravity * (0.35 + t);
      const u = norm(d); d[0] = u[0]; d[1] = u[1]; d[2] = u[2];
      for (let k = 0; k < 3; k++) p[k] += d[k] * step;
      // Long hair falls beside the face rather than over it.
      aside(p, root[0]);
      out(p, 0.015 + 0.05 * Math.min(1, style.lift * t * 2), beard ? -1 : 0.12, style.close);
      pts.push([...p]);
    }
    if (curl) {
      let s = 0;
      for (let i = 1; i < P; i++) {
        s += step;
        const q = pts[i], a = phase + s * freq * 6.28 * 0.5 * spin, k = curl * smooth(0, 0.35, s);
        q[0] += Math.cos(a) * k; q[2] += Math.sin(a) * k; q[1] += Math.sin(a * 1.0 + 1) * k * 0.4;
        out(q, 0.02);
      }
    }
    return pts;
  });
  // Nearest guides through a coarse grid.
  const cell = 0.35, grid = new Map<string, number[]>();
  const key = (p: V3) => p.map((x) => Math.floor(x / cell)).join();
  for (let g = 0; g < nG; g++) { const k = key(roots.p[g]); (grid.get(k) ?? grid.set(k, []).get(k)!).push(g); }
  const side = (b: V3) => style.part !== undefined && b[0] > style.part;
  const nearest = (p: V3, own: boolean) => {
    let best = -1, bd = Infinity, second = -1, sd = Infinity;
    const c = p.map((x) => Math.floor(x / cell));
    for (let r = 1; r <= 3 && best < 0; r++)
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++)
        for (const g of grid.get([c[0] + x, c[1] + y, c[2] + z].join()) ?? []) {
          if (style.part !== undefined && side(roots.base[g]) !== own) continue;
          const q = roots.p[g], d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          if (d < bd) { second = best; sd = bd; best = g; bd = d; } else if (d < sd) { second = g; sd = d; }
        }
    return [Math.max(0, best), second < 0 ? Math.max(0, best) : second];
  };

  const made = strandBuffers(n, P, color, grey, width, rand);
  const pts = Array.from({ length: P }, () => [0, 0, 0] as V3);
  for (let s = 0; s < n; s++) {
    const root = roots.p[s], [g1, g2] = nearest(root, side(roots.base[s]));
    const A = guides[g1], B = guides[g2], ra = A[0], rb = B[0];
    // Neighbouring guides may part ways (at a parting, say): then follow only the closest.
    const split = Math.hypot(A[P - 1][0] - ra[0] - (B[P - 1][0] - rb[0]), A[P - 1][1] - ra[1] - (B[P - 1][1] - rb[1]), A[P - 1][2] - ra[2] - (B[P - 1][2] - rb[2]));
    const mixB = !(long && ra[0] * rb[0] < 0) && split < 0.8 * Math.hypot(A[P - 1][0] - ra[0], A[P - 1][1] - ra[1], A[P - 1][2] - ra[2]) ? rand() * 0.45 : 0;
    const len = 0.78 + rand() * 0.3;
    const wob = [rand() - 0.5, rand() - 0.5, rand() - 0.5], stray = !beard && !style.tie && rand() < 0.04 && root[2] < 0.7 ? (long ? 1.8 : 3) : style.tie && rand() < 0.03 ? 2.2 : 1, frizz = (style.frizz ?? 0.25) * 0.09 * stray;
    const f1 = 2 + rand() * 4, ph = rand() * 6.28;
    for (let i = 0; i < P; i++) {
      const t = i / (P - 1), at = t * len * (P - 1), i0 = Math.min(P - 2, Math.floor(at)), ti = at - i0;
      const pull = style.clump * smooth(0, 0.9, t);
      for (let k = 0; k < 3; k++) {
        const a = lerp(A[i0][k], A[i0 + 1][k], ti) - ra[k], b = lerp(B[i0][k], B[i0 + 1][k], ti) - rb[k];
        const spread = root[k] + (ra[k] - root[k]) * pull;
        pts[i][k] = spread + lerp(a, b, mixB) + (wob[k] * 1.2 + Math.sin(ph + t * f1 * 3 + k * 2)) * frizz * t;
      }
      if (i) { aside(pts[i], root[0]); out(pts[i], 0.008 + 0.012 * t, beard ? -1 : 0.12); }
    }
    made.put(pts, roots.n[s]);
  }
  return made.geometry();
}

function strandBuffers(n: number, P: number, color: string, grey: number, width: number, rand: () => number) {
  const verts = n * P * 2, pos = new Float32Array(verts * 3), tan = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), info = new Float32Array(verts * 4), col = new Float32Array(verts * 3);
  const index = new Uint32Array(n * (P - 1) * 6), tone = new THREE.Color(color), white = new THREE.Color('#cfcac2'), c = new THREE.Color();
  let s = 0, ii = 0;
  return {
    /** Adds one strand; `normal` is the way it faces, for the whole strand or at each point. `tied` keeps its end thick. */
    put(pts: V3[], normal: V3 | ((i: number) => V3), tied = false) {
      c.copy(tone);
      const isGrey = rand() < grey;
      if (isGrey) c.lerp(white, 0.2 + grey * 0.55 + rand() * 0.25);
      const v = isGrey ? 0.9 + rand() * 0.2 : 0.72 + rand() * 0.56, w = width * (0.75 + rand() * 0.5);
      for (let i = 0; i < P; i++) {
        const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(P - 1, i + 1)], T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
        const t = i / (P - 1), N = typeof normal === 'function' ? normal(i) : normal;
        for (let e = 0; e < 2; e++) {
          const j = (s * P + i) * 2 + e;
          for (let k = 0; k < 3; k++) { pos[j * 3 + k] = p[k] * S; tan[j * 3 + k] = T[k]; nor[j * 3 + k] = N[k]; }
          info[j * 4] = (e ? 1 : -1) * w * (tied ? 1 : 1 - smooth(0.55, 1, t) * 0.85);
          info[j * 4 + 1] = tied ? 0.5 + t * 0.5 : t; info[j * 4 + 2] = s; info[j * 4 + 3] = rand();
          col[j * 3] = c.r * v; col[j * 3 + 1] = c.g * v; col[j * 3 + 2] = c.b * v;
        }
        if (i < P - 1) { const j = (s * P + i) * 2; index.set([j, j + 1, j + 2, j + 1, j + 3, j + 2], ii); ii += 6; }
      }
      s++;
    },
    geometry() {
      const geo = new THREE.BufferGeometry();
      for (const [name, a, size] of [['position', pos, 3], ['normal', nor, 3], ['along', tan, 3], ['info', info, 4], ['color', col, 3]] as const) geo.setAttribute(name, new THREE.BufferAttribute(a, size));
      geo.setIndex(new THREE.BufferAttribute(index, 1));
      return geo;
    },
  };
}

/** The tied part of drawn-back hair: a wound knot, a plait or a loose tail. `at` is where it is tied. */
function tiedHair(kind: string, at: V3, o: { color: string; grey: number; seed: number; out: ReturnType<typeof bodyRadius> }): THREE.BufferGeometry | undefined {
  const rand = rng(o.seed), P = 22, knot = kind === 'bun' || kind === 'topknot', n = knot ? 2600 : kind === 'braid' ? 2400 : 2200;
  if (!knot && kind !== 'braid' && kind !== 'ponytail') return;
  const made = strandBuffers(n, P, o.color, o.grey, 0.0006, rand);
  for (let s = 0; s < n; s++) {
    const u = rand() * 6.283, r = Math.sqrt(rand()), pts: V3[] = [], facing: V3[] = [];
    if (knot) {
      // Wound round and round: each strand circles the knot while creeping over it.
      const R = kind === 'bun' ? 0.37 : 0.27, lat = Math.asin(rand() * 1.9 - 0.95), creep = 0.35 + rand() * 0.3, turn = 2.2 + rand() * 1.6, shell = 0.9 + 0.1 * r;
      for (let i = 0; i < P; i++) {
        const t = i / (P - 1), a = u + t * turn, l = lat + (t - 0.5) * creep, groove = 1 - 0.07 * Math.abs(Math.sin(a * 1.0 + l * 4)), q: V3 = [Math.cos(l) * Math.cos(a), Math.cos(l) * Math.sin(a), Math.sin(l) * 0.72], d = R * shell * groove;
        const v: V3 = kind === 'bun' ? [q[0], q[1], -q[2]] : [q[0], q[2] * 1.25, q[1]];
        pts.push([at[0] + v[0] * d, at[1] + v[1] * d + (kind === 'bun' ? -0.05 : R * 0.6), at[2] + v[2] * d - (kind === 'bun' ? R * 0.35 : 0)]); facing.push(norm(v));
      }
    } else {
      const L = kind === 'braid' ? 3.3 : 2.7 * (0.8 + 0.3 * rand()), strand = s % 3, p: V3 = [...at];
      for (let i = 0; i < P; i++) {
        const t = i / (P - 1), c: V3 = [at[0], at[1] - t * L, at[2] - 0.1 - 0.35 * Math.sin(Math.min(1, t * 2.2) * 1.57)];
        if (kind === 'braid') {
          const a = t * L * 5.2 + strand * 2.094, thin = 1 - t * 0.5, k = 0.085 * thin;
          p[0] = c[0] + Math.sin(a) * 0.12 * thin + Math.cos(u) * r * k; p[1] = c[1] + Math.sin(u) * r * k * 0.5; p[2] = c[2] + Math.sin(a * 2) * 0.06 * thin + Math.sin(u) * r * k;
        } else { const k = 0.06 + 0.24 * Math.sin(Math.min(1, t * 1.5) * 1.57); p[0] = c[0] + Math.cos(u) * r * k; p[1] = c[1]; p[2] = c[2] + Math.sin(u) * r * k * 0.8; }
        const q: V3 = [...p]; if (t > 0.1) o.out(q, 0.1, 0.12);
        pts.push(q); facing.push(norm([q[0] - c[0], 0.1, q[2] - c[2] - 0.05]));
      }
    }
    made.put(pts, (i) => facing[i], knot);
  }
  return made.geometry();
}

/** Size of a pixel at a distance of one metre, kept up to date by whoever draws the picture. */
export const PIXEL = { value: 0.0005 };

/** How many of the strands are drawn, 0 to 1, and how much broader each is to make up for the missing ones. */
const SHARE = { value: 1 }, BROAD = { value: 1 }, SHADOW_BROAD = { value: 2.2 };
export function setHairDetail(share: number) { SHARE.value = share; BROAD.value = 1 / Math.sqrt(share); }

/** Strands come in no order, so the first of them are an even sample. Shadows need only a few, drawn broader. `always` counts index entries never left out. */
function thin(mesh: THREE.Mesh, always = 0) {
  const g = mesh.geometry, all = g.getIndex()!.count, draw = (share: number) => g.setDrawRange(0, Math.min(all, Math.max(always, Math.ceil((all * share) / 6) * 6)));
  mesh.onBeforeRender = () => draw(SHARE.value); mesh.onBeforeShadow = () => draw(0.22);
}

/** Widens each strand toward the camera, and lights it as a thin cylinder rather than a flat strip. */
function strandMaterial(offsets?: THREE.DataTexture): { material: THREE.Material; depth: THREE.Material } {
  const vertex = (s: { vertexShader: string; uniforms: any }, broad: { value: number }) => {
    s.uniforms.pixel = PIXEL; s.uniforms.broad = broad;
    // Beards and brows are coarser and duller than the hair of the head.
    s.uniforms.gloss = { value: offsets ? 0.35 : 1 };
    if (offsets) s.uniforms.offsets = { value: offsets };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 along; attribute vec4 info; varying vec3 vAlong; varying float vT; varying float vCover; uniform float pixel, broad;
        ${offsets ? 'uniform sampler2D offsets;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        ${offsets ? 'int root = int(info.z + .5); transformed += texelFetch(offsets, ivec2(root % 128, root / 128), 0).xyz;' : ''}
        vAlong = normalize((modelViewMatrix * vec4(along, 0.)).xyz); vT = info.y;`)
      .replace('#include <project_vertex>', `vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.);
        vec3 sideways = cross(vAlong, isPerspective() ? normalize(-mvPosition.xyz) : vec3(0., 0., 1.));
        // A strand is never drawn thinner than a pixel, which would break it into dots: it turns fainter instead.
        float half_ = abs(info.x) * broad, least = isPerspective() ? -mvPosition.z * pixel * .55 : half_; vCover = clamp(half_ / max(least, 1e-7), 0., 1.);
        mvPosition.xyz += normalize(sideways + vec3(1e-5)) * sign(info.x) * max(half_, least);
        gl_Position = projectionMatrix * mvPosition;`)
      .replace('void main() {', 'bool isPerspective(){ return projectionMatrix[2][3] == -1.; }\nvoid main() {');
  };
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.5, side: THREE.DoubleSide, envMapIntensity: 0.55, specularIntensity: offsets ? 0.3 : 0.8, alphaToCoverage: true });
  material.onBeforeCompile = (s) => {
    vertex(s, BROAD);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAlong; varying float vT; varying float vCover; uniform float gloss;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(.42, 1.08, smoothstep(0., .6, vT));\ndiffuseColor.a = clamp(pow(vCover, gloss > .5 ? .5 : .85) * 1.4 * (1. - smoothstep(.8, 1., vT) * .6) * (.4 + .6 * smoothstep(0., .035, vT)), 0., 1.);')
      .replace('#include <normal_fragment_begin>', `vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;
        { vec3 T = normalize(vAlong); vec3 V = normalize(vViewPosition); vec3 r = normalize(V - T * dot(V, T)); normal = normalize(mix(normal, r, .45)); }`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment
        .replace('vec3 irradiance = dotNL * directLight.color;', `vec3 hairT = normalize(vAlong);
          float tl = dot(hairT, directLight.direction), th = dot(hairT, normalize(directLight.direction + geometryViewDir));
          float wrap = clamp(dot(geometryNormal, directLight.direction) * .6 + .4, 0., 1.);
          float round = sqrt(max(0., 1. - tl * tl)) * wrap;
          vec3 irradiance = round * directLight.color;
          float s1 = pow(sqrt(max(0., 1. - (th + .06) * (th + .06))), 90.), s2 = pow(sqrt(max(0., 1. - (th - .1) * (th - .1))), 24.);
          reflectedLight.directSpecular += directLight.color * wrap * gloss * (s1 * .028 + s2 * .4 * material.diffuseColor);`)
        .replace('reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;', ''));
  };
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.onBeforeCompile = (s) => vertex(s, SHADOW_BROAD);
  return { material, depth };
}

export interface HairSet { scalp: THREE.Object3D[]; face?: Strands; /** Darkens skin under hair, per surface vertex. */ tint: Float32Array; /** Where blood shows, and where skin shines. */ flush: Float32Array; oil: Float32Array }

/** Everything that grows on this head. `surf` is the smoothed body surface, and `carried` the base head on it. */
export function growHair(look: Look, body: Body, surf: Surface, normals: Float32Array, morphs: FaceMorphs, hat: 'none' | 'covers' | 'cap'): HairSet {
  const base = surf.carry(body.base.positions);
  const eye = body.joint(body.base.eyeJoints.eyeL), top = body.bone('head').head;
  const centre: V3 = [0, eye[1] + 0.22, top[2] + 0.34];
  const out = bodyRadius(surf, base, centre);
  const name = look.hair.style;
  const style = STYLES[FROM[name] ?? name];
  const scalp: THREE.Object3D[] = [];
  const halfWidth = body.bone('head').head[1] ? Math.abs(eye[0]) * 2.45 : 0.75;
  const shape = { out, centre, halfWidth };
  const seed = 7 + Math.round(look.age * 13 + look.weight * 100);
  // Ears and anything under a hat stay clear.
  const clear = (p: V3) => {
    const ear = Math.abs(p[0]) > 0.735 && p[1] < 7.26 && p[1] > 6.4 && p[2] > -0.05 && p[2] < 0.85;
    return ear ? 0 : hat === 'covers' ? 0 : hat === 'cap' ? smooth(7.98, 7.85, p[1]) : 1;
  };
  const mask = style ? (p: V3) => style.mask(p) * clear(p) : () => 0;
  if (style) {
    const color = name.endsWith('wig') && look.hair.color === '#3a2a1e' ? '#d8d2c6' : look.hair.color;
    const roots = scatter(surf, base, normals, mask, Math.round(style.count * (hat === 'cap' ? 0.55 : 1.05)), rng(seed));
    if (roots.p.length) {
      const width = style.width ?? (style.points > 14 ? 0.00042 : 0.00028), geos = [grow({ roots, style, seed: seed + 1, color, grey: look.hair.grey, width, ...shape })];
      if (style.tie && hat !== 'cap') {
        const k = roots.p[0], q = roots.base[0], tied = tiedHair(name, style.tie.map((x, i) => x + k[i] - q[i]) as V3, { color, grey: look.hair.grey, seed: seed + 6, out });
        if (tied) geos.push(tied);
      }
      for (const geo of geos) {
        const { material, depth } = strandMaterial(), mesh = new THREE.Mesh(geo, material);
        thin(mesh); mesh.customDepthMaterial = depth; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
        scalp.push(mesh);
      }
    }
  }

  // Beard and brows share one mesh that follows the moving face.
  const bearded = look.beard.style;
  const parts: { roots: Roots; geo: THREE.BufferGeometry }[] = [];
  const bLen = BEARD_LENGTH[bearded]; let brows = 0;
  if (bLen) {
    const count = { stubble: 8000, short: 14000, full: 15000, long: 13000, mutton_chops: 9000, chin_curtain: 9000 }[bearded as string] ?? 6000;
    const roots = scatter(surf, base, normals, (p) => beardMask(bearded, p), count, rng(seed + 2));
    const long = bearded === 'long';
    const comb = (p: V3): V3 => {
      const side = Math.sign(p[0]) || 1;
      if (p[1] > 6.72 && Math.abs(p[0]) < 0.45)
        return bearded === 'handlebar' ? norm([side, Math.abs(p[0]) > 0.2 ? 0.35 : -0.3, -0.05]) : norm([side * (0.5 + Math.abs(p[0])), -0.8, 0.15]);
      return norm([p[0] * (long ? -0.12 : 0.2), -1, long ? 0.12 : 0.28]);
    };
    const geo = grow({ roots, seed: seed + 3, color: look.beard.color, grey: look.beard.grey, width: long ? 0.00026 : 0.00019, ...shape, beard: true,
      style: { mask: () => 1, length: (p, r) => bLen(p) * (0.75 + 0.5 * r), comb, lift: bearded === 'stubble' ? 0.9 : 0.42, hold: 0.7, gravity: long ? 0.35 : 0.12,
        curl: long ? 0.07 : bearded === 'full' ? 0.045 : 0.01, curlFreq: 2.6, clump: long ? 0.7 : 0.5, count, points: long ? 14 : bearded === 'stubble' ? 2 : 7, frizz: 0.3, close: long ? undefined : bearded === 'full' ? 0.3 : bearded === 'walrus_moustache' ? 0.13 : 0.09 } });
    parts.push({ roots, geo });
  }
  if (look.brows > 0) {
    const roots = scatter(surf, base, normals, (p) => browMask(p, look.brows), Math.round(lerp(600, 1500, look.brows)), rng(seed + 4));
    const tone = new THREE.Color(look.hair.style === 'bald' ? look.beard.color : look.hair.color).lerp(new THREE.Color(look.skinTone), 0.07);
    // White hair seldom reaches the brows.
    const pale = 0.3 * tone.r + 0.6 * tone.g + 0.1 * tone.b; if (pale > 0.25) tone.lerp(new THREE.Color('#6b5a48'), 0.75);
    else tone.multiplyScalar(0.85);
    const browColor = '#' + tone.getHexString();
    const geo = grow({ roots, seed: seed + 5, color: name.endsWith('wig') ? '#5a4636' : browColor, grey: look.hair.grey * 0.5, width: 0.00015, ...shape, beard: true,
      style: { mask: () => 1, length: (p, r) => (Math.abs(p[0]) < 0.14 ? 0.07 : 0.1) * (0.7 + 0.5 * r) * (0.8 + look.brows * 0.5) * (1 - 0.45 * smooth(0.34, 0.54, Math.abs(p[0]))),
        comb: (p) => norm([Math.sign(p[0]), Math.abs(p[0]) < 0.17 ? 0.9 : Math.abs(p[0]) < 0.36 ? 0.18 : -0.45, 0]), lift: 0.22, hold: 0.9, gravity: 0, clump: 0.25, count: 0, points: 4, frizz: 0.08 } });
    // First, so they are the last to be thinned out.
    parts.unshift({ roots, geo }); brows = geo.getIndex()!.count;
  }
  const face = parts.length ? faceStrands(parts, surf, morphs, brows) : undefined;

  const tint = new Float32Array(surf.p.length / 3);
  const beardShade = { none: 0, stubble: 0.4 }[bearded as string] ?? 0.6;
  for (let i = 0; i < tint.length; i++) {
    const q: V3 = [base[i * 3], base[i * 3 + 1], base[i * 3 + 2]];
    if (q[1] < 5.9) continue;
    tint[i] = Math.max(mask(q) * (name === 'shaved' ? 0.45 : 0.75), beardMask(bearded, q) * beardShade, browMask(q, look.brows) * 0.2 * Math.min(1, look.brows * 3));
  }
  const flush = new Float32Array(tint.length), oil = new Float32Array(tint.length), near = (q: V3, x: number, y: number, z: number, r: number) => Math.exp(-((Math.abs(q[0]) - x) ** 2 + (q[1] - y) ** 2 + (q[2] - z) ** 2) / (r * r));
  const shaven = bearded === 'none' && look.sex !== 'female' && look.age > 17 ? 0.2 : 0;
  for (let i = 0; i < tint.length; i++) {
    const q: V3 = [base[i * 3], base[i * 3 + 1], base[i * 3 + 2]];
    if (q[1] < 5.6) { oil[i] = 0; continue; }
    if (shaven) tint[i] = Math.max(tint[i], beardMask('full', q) * shaven);
    flush[i] = clamp(near(q, 0, 6.93, 1.62, 0.2) + 0.75 * near(q, 0.46, 6.85, 1.15, 0.3) + (Math.abs(q[0]) > 0.76 && q[1] > 6.6 && q[1] < 7.4 ? 0.8 : 0) + 0.35 * near(q, 0, 6.25, 1.35, 0.22));
    oil[i] = clamp(near(q, 0, LIP.y, 1.5, 0.24) + 0.5 * near(q, 0, 6.98, 1.62, 0.2) + 0.35 * near(q, 0, 7.8, 1.35, 0.45));
  }
  return { scalp, face, tint, flush, oil };
}

function faceStrands(parts: { roots: Roots; geo: THREE.BufferGeometry }[], surf: Surface, morphs: FaceMorphs, brows: number): Strands {
  const n = parts.reduce((s, p) => s + p.roots.p.length, 0);
  const rows = Math.ceil(n / 128), data = new Float32Array(rows * 128 * 4);
  const tex = new THREE.DataTexture(data, 128, rows, THREE.RGBAFormat, THREE.FloatType);
  const group = new Map<string, Float32Array>();
  morphs.names.forEach((name, m) => {
    const d = surf.carry(morphs.deltas[m]);
    const o = new Float32Array(n * 3);
    let r = 0, any = false;
    for (const { roots } of parts) for (let i = 0; i < roots.p.length; i++, r++)
      for (let k = 0; k < 3; k++) {
        let x = 0;
        for (let j = 0; j < 3; j++) x += d[roots.tri[i * 3 + j] * 3 + k] * roots.w[i * 3 + j];
        o[r * 3 + k] = x * S;
        any ||= Math.abs(x) > 1e-5;
      }
    if (any) group.set(name, o);
  });
  // Join the parts, renumbering their roots.
  const geo = new THREE.BufferGeometry();
  const names = ['position', 'normal', 'along', 'info', 'color'];
  const index: number[] = [];
  let vBase = 0, rBase = 0;
  for (const { roots, geo: g } of parts) {
    const info = g.getAttribute('info') as THREE.BufferAttribute;
    for (let i = 0; i < info.count; i++) info.setZ(i, info.getZ(i) + rBase);
    for (const x of g.getIndex()!.array) index.push(x + vBase);
    vBase += info.count; rBase += roots.p.length;
  }
  for (const a of names) {
    const arrays = parts.map((p) => p.geo.getAttribute(a).array as Float32Array);
    const all = new Float32Array(arrays.reduce((s, x) => s + x.length, 0));
    let o = 0;
    for (const x of arrays) { all.set(x, o); o += x.length; }
    geo.setAttribute(a, new THREE.BufferAttribute(all, parts[0].geo.getAttribute(a).itemSize));
  }
  geo.setIndex(index);
  const { material, depth } = strandMaterial(tex);
  const mesh = new THREE.Mesh(geo, material);
  mesh.customDepthMaterial = depth; thin(mesh, brows);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return {
    mesh,
    follow(weights) {
      data.fill(0);
      for (const [name, w] of Object.entries(weights)) {
        const o = group.get(name);
        if (!o || Math.abs(w) < 0.002) continue;
        for (let i = 0; i < n; i++) { data[i * 4] += o[i * 3] * w; data[i * 4 + 1] += o[i * 3 + 1] * w; data[i * 4 + 2] += o[i * 3 + 2] * w; }
      }
      tex.needsUpdate = true;
    },
  };
}
