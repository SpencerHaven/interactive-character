/** Cuts and drapes clothes: shells grown from the body, hanging skirts and capes, and things worn over them. */
import * as THREE from 'three';
import type { Garment, Look } from '../../shared/spec';
import type { Body } from './body';
import { clothMaterial, clothShadow, type ClothOptions } from './cloth';
import { angleOf, around, AXIS_Z, clamp, lerp, norm, shellOf, smooth, TAU, type Field, type Shell, type V3 } from './drape';
import { fitGeometry, S } from './mesh';
import { loadTexture } from './materials';
import { loadIndex, loadPack } from './pack';
import { poseMatrices, Settler, type Soft } from './settle';

export interface Piece {
  geometry: THREE.BufferGeometry; material: THREE.Material; depth?: THREE.Material;
  /** Cloth that falls into place on the posed body; other things go along with the cloth they are fastened to. */
  soft?: Soft; carried?: 'loose' | 'still' | /** Separate rigid parts. */ number;
}

/** The shape a garment is cut to. Heights are on the unmorphed body: shoulders 5.3, waist 2.2, hips 0.5, floor -8.2. */
interface Pattern {
  neck?: number; collar?: number; vee?: number; veeSlope?: number;
  arms: number; wide?: number; hem: number; open?: (y: number) => number; panel?: number;
  loose: number; hang?: number; belt?: number; folds?: number; skirt?: number; flare?: number;
  /** One shoulder bare: cloth runs from the left shoulder to under the right arm. */
  oneShoulder?: boolean; padded?: number; gather?: number;
  /** Tailored to keep its shape rather than hang, 0 to 1. */
  firm?: number;
  /** How closely a tailored sleeve keeps to the arm. */
  close?: number;
}

/** Undergarments first. */
const ORDER: Garment['type'][] = ['shirt', 'tunic', 'mycenaean_tunic', 'robe', 'habit', 'gown', 'flapper_dress', 'ruffled_dress', 'kimono', 'waistcoat', 'cravat', 'doublet',
  'mail', 'breastplate', 'suit', 'double_breasted_suit', 'dinner_jacket', 'bow_tie_suit', 'womens_suit', 'coat', 'belt', 'sash', 'scapular', 'toga', 'himation', 'collar',
  'ruff', 'cloak', 'shawl', 'stole', 'cowl', 'fur_collar', 'epaulettes', 'necklace', 'chain', 'cross', 'rosary', 'medals'];
const FITTED: Partial<Record<Garment['type'], string>> = { kimono: 'mindfront_kimono', suit: 'male_elegantsuit01', double_breasted_suit: 'toigo_male_double-breasted_suit',
  dinner_jacket: 'toigo_suit_with_dinner_jacket', bow_tie_suit: 'toigo_suit_with_jacket_and_bowtie', womens_suit: 'female_elegantsuit01', flapper_dress: 'aethelraed_flapper_dress',
  ruffled_dress: 'toigo_bodice_dress_with_lace_ruffle_skirt', mycenaean_tunic: 'wdg_mycenaean_tunic' };

interface How { carried?: Piece['carried']; soft?: (src: Uint32Array, quads: Uint32Array) => Soft }
const STIFF: Record<Garment['fabric'], number> = { wool: 0.5, linen: 0.4, cotton: 0.35, silk: 0.12, velvet: 0.6, brocade: 0.8, leather: 1, metal: 0.6, fur: 1 };

const fold = (a: number, n: number, seed: number) =>
  Math.sin(a * n + 1.4 * Math.sin(a * 2 + seed) + seed * 3) * 0.62 + Math.sin(a * Math.round(n * 1.73) + 2 * Math.sin(a * 3 + seed * 2)) * 0.38;

export class Wardrobe {
  readonly pieces: Piece[] = [];
  readonly shell: Shell;
  /** The outside of everything put on so far. */
  outer: Field;
  /** The same, without cloaks and capes, which part for the hands. */
  inner: Field;
  thick = 0.035;
  private covers: ((b: V3, arm: number, along: number, worn?: number) => number)[] = [];
  private hidden?: Uint8Array;
  private seed = 1;
  private legs = false;
  private heights: [number, number][];

  constructor(readonly body: Body, readonly look: Look) {
    this.shell = shellOf(body);
    this.inner = this.outer = this.shell.field.clone();
    const ref = (n: string, k = 1) => { const d = body.base.bones.find((b) => b.name === n)!.head; return d.reduce((s, i) => s + body.base.positions[i * 3 + k], 0) / d.length; };
    let floor = Infinity;
    for (let f = 0; f < body.base.body.length; f += 2) floor = Math.min(floor, body.p[body.base.body[f] * 3 + 1]);
    this.heights = [[-8.17, floor], ...['foot.L', 'lowerleg01.L', 'upperleg01.L', 'spine03', 'spine01', 'neck01', 'head'].map((n) => [ref(n), body.bone(n).head[1]] as [number, number]).sort((a, b) => a[0] - b[0])];
  }

  /** A height on the standard body, on this one. */
  y(h: number) {
    const t = this.heights;
    let i = 1;
    while (i < t.length - 1 && h > t[i][0]) i++;
    return lerp(t[i - 1][1], t[i][1], (h - t[i - 1][0]) / (t[i][0] - t[i - 1][0]));
  }

  /** A point just outside the clothes so far. */
  on(angle: number, y: number, gap = 0.03): V3 { return around(angle, this.outer.at(angle, y) + gap, y); }

  private cloth(g: Partial<Garment>, extra: Partial<ClothOptions> = {}) {
    return clothMaterial({ color: g.color ?? '#6b5a48', color2: g.color2, fabric: g.fabric ?? 'wool', pattern: g.pattern, creases: 0.5, ...extra });
  }

  // ---- Shells: anything that follows the body ----------------------------------------------------------

  private cutOf(c: Pattern) {
    const neckY = 5.95;
    return (b: V3, arm: number, along: number, worn = b[0]): number => {
      const [x, y, z] = b, ax = Math.abs(worn);
      let d = 9;
      if (c.collar !== undefined) d = Math.min(d, 6.0 + c.collar - y);
      else d = Math.min(d, Math.hypot(x, (y - neckY) * 1.05, z - 0.25) - (c.neck ?? 0.66));
      if (c.vee !== undefined && z > 0.25) d = Math.min(d, (c.vee + ax * (c.veeSlope ?? 3) - y) / Math.hypot(1, c.veeSlope ?? 3));
      if (arm > 0.3) d = Math.min(d, (c.arms - along) * 2.1);
      d = Math.min(d, y - c.hem);
      if (c.open && z > 0.2) d = Math.min(d, ax - c.open(y));
      if (c.panel) d = Math.min(d, c.panel - ax);
      if (c.oneShoulder) d = Math.min(d, (x + 1.25 - (y - 3.6) * 0.72) / 1.23);
      return d;
    };
  }

  /** The surface used for a hanging garment: how far out it sits at every angle and height. */
  private hanging(c: Pattern) {
    const base = c.padded ? this.outer.smoothed(10) : this.outer.smoothed(3);
    const hang = c.hang ?? 0.8;
    return base.hang(hang, this.y(this.look.sex === 'female' ? 4.9 : 4.5), c.belt === undefined ? undefined : this.y(c.belt), this.look.sex === 'female' ? 0.004 : 0.004 + 0.012 * (1 - hang));
  }

  wear(g: Garment, c: Pattern, opts: Partial<ClothOptions> = {}) {
    const { shell } = this, { surf, base, arm, along, axis } = shell;
    const n = surf.p.length / 3, p = new Float32Array(n * 3), cut = new Float32Array(n), pat = new Float32Array(n * 2);
    const cutAt = this.cutOf(c), hang = this.hanging(c), seed = this.seed++;
    const nrm = this.shellNormals ??= normalsOf(surf.p, surf.faces);
    const loose = c.loose, foldN = 15 + Math.round((c.folds ?? 0.5) * 6), wide = c.wide ?? 0;
    const beltY = c.belt === undefined ? undefined : this.y(c.belt);
    const hemY = c.skirt === undefined ? c.hem : 0.45;
    for (let i = 0; i < n; i++) {
      const q: V3 = [surf.p[i * 3], surf.p[i * 3 + 1], surf.p[i * 3 + 2]], b: V3 = [base[i * 3], base[i * 3 + 1], base[i * 3 + 2]];
      const wa = smooth(0.25, 0.8, arm[i]), th = this.thick + loose * 0.03;
      // Torso
      const a = angleOf(q), k = smooth(5.05, 3.7, b[1]) * smooth(c.skirt === undefined ? -0.6 : -3, 0.4, b[1]);
      let r = hang.at(a, q[1]) + th * 0.8;
      const drop = smooth(4.6, 1.2, b[1]) * (beltY === undefined ? 1 : 0.35 + 0.65 * smooth(0, 0.5, Math.abs(q[1] - beltY)));
      r += (fold(a, foldN, seed) * 0.5 + 0.5) * (c.folds ?? 0.4) * (0.02 + 0.24 * drop);
      const straight = around(a, r, q[1]);
      const near: V3 = [0, 1, 2].map((j) => q[j] + nrm[i * 3 + j] * th) as V3;
      if (wa < 0.6 && b[1] < 5.7) {
        // Stay outside whatever is already worn; from the shoulders down this comes in gradually, or it would make a ledge.
        const rn = Math.hypot(near[0], near[2] - AXIS_Z), need = lerp(rn, this.outer.at(a, near[1]) + 0.05, smooth(5.7, 4.5, b[1]));
        if (rn < need) { near[0] *= need / rn; near[2] = AXIS_Z + (near[2] - AXIS_Z) * (need / rn); }
      }
      const torso = [0, 1, 2].map((j) => lerp(near[j], straight[j], k));
      if (c.padded) { const s = c.padded * smooth(4.7, 5.2, b[1]) * smooth(0.9, 1.6, Math.abs(b[0])); torso[1] += s; torso[0] += Math.sign(b[0]) * s * 0.6; }
      // Sleeve
      let out = torso;
      if (wa > 0) {
        const c0 = [axis[i * 3], axis[i * 3 + 1], axis[i * 3 + 2]], v = [q[0] - c0[0], q[1] - c0[1], q[2] - c0[2]];
        const len = Math.hypot(v[0], v[1], v[2]) || 1, s = along[i];
        const ring = Math.atan2(v[1], v[2]);
        const puff = (c.gather ?? 0) * smooth(0, 0.35, s) * smooth(0.95, 0.5, s);
        const slack = th + loose * 0.11 * smooth(0, 0.5, s) * (0.75 + 0.25 * Math.sin(s * 19 + Math.sin(ring * 2) * 2 + seed)) + wide * 0.2 * smooth(0.2, 1.9, s) + puff
          + (c.folds ?? 0.4) * 0.05 * fold(ring, 5, seed + s) * smooth(0.2, 1, s) * (0.4 + wide);
        const under = clamp(-v[1] / len * 0.9 - 0.05);
        const sag = wide * 1.5 * smooth(0.7, 1.95, s) * under;
        const fuller = slack + Math.max(0, 0.34 - len);
        const sl = [0, 1, 2].map((j) => q[j] + (nrm[i * 3 + j] * 0.8 + (v[j] / len) * 0.2) * fuller);
        sl[1] -= sag; sl[2] -= sag * 0.45;
        out = [0, 1, 2].map((j) => lerp(torso[j], sl[j], wa));
      }
      // Edges are ruled on the cloth before it is folded, so they come out straight.
      const d = cutAt(b, arm[i], along[i], lerp(b[0], lerp(q[0], Math.sin(a) * hang.at(a, q[1]), k), 1 - wa));
      // Cut edges turn in toward the body, so cloth has some thickness.
      cut[i] = Math.min(d, (b[1] - hemY) * (c.skirt === undefined ? 1 : 20));
      const curl = smooth(0.09, 0, d) * th * 0.75;
      for (let j = 0; j < 3; j++) p[i * 3 + j] = out[j] - nrm[i * 3 + j] * curl;
      if (wa > 0.5) { pat[i * 2] = Math.atan2(q[1] - axis[i * 3 + 1], q[2] - axis[i * 3 + 2]) * 0.5; pat[i * 2 + 1] = along[i] * 2.2; }
      else { pat[i * 2] = a * 1.45; pat[i * 2 + 1] = q[1]; }
    }
    // Cloth is even across the upper chest, whatever is beneath; beaten plate is so all over.
    const plate = g.type === 'breastplate', even = Float32Array.from(arm, (w, i) => { const y = base[i * 3 + 1]; return (1 - smooth(0.05, 0.3, w)) * (plate ? 1 : smooth(5.7, 5.2, y) * smooth(3.2, 4, y)); });
    for (let pass = 0; pass < 24; pass++) {
      const sum = new Float32Array(n * 3), of = new Float32Array(n);
      for (let f = 0; f < surf.faces.length; f += 8) {
        const v = [surf.faces[f], surf.faces[f + 2], surf.faces[f + 4], surf.faces[f + 6]];
        for (let j = 0; j < 3; j++) { const m = v.reduce((t, x) => t + p[x * 3 + j], 0) / 4; for (const x of v) sum[x * 3 + j] += m; }
        for (const x of v) of[x]++;
      }
      for (let i = 0; i < n; i++) if (of[i] && even[i]) for (let j = 0; j < 3; j++) p[i * 3 + j] = lerp(p[i * 3 + j], sum[i * 3 + j] / of[i], even[i]);
    }
    const keep: number[] = [];
    for (let f = 0; f < surf.faces.length; f += 8) {
      const v = [surf.faces[f], surf.faces[f + 2], surf.faces[f + 4], surf.faces[f + 6]];
      if (v.some((x) => cut[x] > 0)) keep.push(...v);
    }
    const fabric = opts.fabric ?? g.fabric, hold = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const y = base[i * 3 + 1], w = arm[i];
      // Held at the neck, at a belt, and where the skirt takes over.
      hold[i] = Math.max(y < 0.95 ? 1 : 0, w < 0.3 ? c.firm ?? 0 : 0, c.belt !== undefined && w < 0.3 && y < c.belt ? 0.7 : 0, w < 0.3 ? Math.max(smooth(4.9, 5.7, y) * 0.8, smooth(2.2, 1, y) * 0.5, y > 3 ? smooth(0.6, 0.1, cut[i]) * 0.5 : 0) : 0, beltY !== undefined && w < 0.3 && Math.abs(surf.p[i * 3 + 1] - beltY) < 0.13 ? 1 : 0,
        // A tailored sleeve keeps its shape on the arm; only a wide one hangs.
        c.close !== undefined ? c.close * smooth(0.3, 0.6, w) : 0);
    }
    const stiff = c.firm ? 1 : STIFF[fabric], ease = c.firm ? 1.035 : 1.03 + Math.min(0.22, 0.05 + loose * 0.09 + (c.folds ?? 0.4) * 0.08 + wide * 0.05);
    this.emit(p, keep, cut, pat, this.cloth(g, opts), surf.skinIndex, surf.skinWeight, fabric === 'metal' && opts.pattern !== 'mail' ? { carried: 'still' } : { soft: (src, quads) => ({
      quads, stiff, hold: Float32Array.from(src, (v) => hold[v]), from: src, worn: Uint8Array.from(src, (v) => +(cut[v] > 0)), deep: Uint8Array.from(src, (v) => +(cut[v] > (arm[v] > 0.4 ? 0.5 + wide * 3 : 0.3))), sleeve: Float32Array.from(src, (v) => arm[v]), slip: c.firm ? 0.1 : 0.12 + loose * 0.3, thick: 0.05,
      length: (a, b, now) => { const i = src[a] * 3, j = src[b] * 3, down = arm[src[a]] > 0.5 ? Math.abs(along[src[a]] - along[src[b]]) * 2.6 / (now || 1) : Math.abs(p[i + 1] - p[j + 1]) / (now || 1); return now * lerp(ease * (arm[src[a]] > 0.5 ? (c.firm ? 0.7 : 0.88) : 1), 1 + (ease - 1) * 0.45, clamp(down)); } }) });
    this.covers.push(c.skirt !== undefined ? (b, a, s) => Math.min(cutAt(b, a, s), 9) : cutAt);
    if (c.skirt !== undefined) this.skirt(g, c, hang, seed, foldN, opts);
    for (let i = 0; i < n; i++) if (cut[i] > 0 && arm[i] < 0.1 && !c.panel) this.outer.cover([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    if (c.panel) for (let i = 0; i < n; i++) if (cut[i] > 0 && arm[i] < 0.1) this.outer.cover([p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    this.thick += 0.05 + loose * 0.03 + (fabric === 'fur' ? 0.08 : 0);
  }
  private shellNormals?: Float32Array;

  /** The part of a robe, gown or coat that falls below the hips. */
  private skirt(g: Garment, c: Pattern, hang: Field, seed: number, foldN: number, opts: Partial<ClothOptions>) {
    const top = this.y(0.75), hem = this.y(c.skirt!), flare = c.flare ?? 0.25, legs = this.outer;
    this.legs ||= c.skirt! < -3;
    this.sheet(220, 46, true, (u, v) => {
      const a = u * TAU - Math.PI, y = lerp(top, hem, v), down = top - y;
      const grow = fold(a, foldN, seed) * 0.5 + 0.5;
      const r = Math.max(hang.at(a, Math.max(y, this.y(-1.2))) + down * flare * 0.22, legs.at(a, y)) + (this.thick + c.loose * 0.03) * 0.8
        + grow * (c.folds ?? 0.4) * (0.26 + 0.05 * down);
      const p = around(a, r, y), x = Math.abs(p[0]);
      let cut = y - hem;
      if (c.open && p[2] > 0) cut = Math.min(cut, x - c.open(lerp(0.75, c.skirt!, v)));
      if (c.panel) cut = Math.min(cut, c.panel - x);
      return { p, cut, pat: [a * 1.45, y] };
    }, this.cloth(g, opts), 'spine05', false, { carried: 'still' });
  }

  // ---- Free sheets ----------------------------------------------------------------------------------------

  private sheet(nu: number, nv: number, closed: boolean, at: (u: number, v: number) => { p: V3; cut?: number; pat?: number[] }, material: THREE.Material, bone?: string, flip = false, how: How = {}) {
    const cols = closed ? nu : nu + 1, n = cols * (nv + 1);
    const p = new Float32Array(n * 3), cut = new Float32Array(n), pat = new Float32Array(n * 2);
    for (let j = 0; j <= nv; j++) for (let i = 0; i < cols; i++) {
      const o = at(i / nu, j / nv), k = j * cols + i;
      p.set(o.p, k * 3); cut[k] = o.cut ?? 9; pat.set(o.pat ?? [i / nu * 6, j / nv * 6], k * 2);
    }
    const quads: number[] = [];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * cols + i, b = j * cols + (i + 1) % cols;
      const q = flip ? [a, b, b + cols, a + cols] : [a, a + cols, b + cols, b];
      if (q.some((x) => cut[x] > 0)) quads.push(...q);
    }
    const [si, sw] = this.weights(p, bone);
    this.emit(p, quads, cut, pat, material, si, sw, how);
    return p;
  }

  private emit(p: Float32Array, quads: number[], cut: Float32Array, pat: Float32Array, material: THREE.Material, si: Uint8Array, sw: Float32Array, how: How = {}) {
    const g = new THREE.BufferGeometry(), nor = normalsOf(p, quads, 4, 1);
    // Only the vertices in use.
    const map = new Map<number, number>(), src: number[] = [];
    const id = (v: number) => { let i = map.get(v); if (i === undefined) { i = src.length; map.set(v, i); src.push(v); } return i; };
    const index: number[] = [];
    for (let f = 0; f < quads.length; f += 4) { const [a, b, c, d] = [0, 1, 2, 3].map((k) => id(quads[f + k])); index.push(a, b, c, a, c, d); }
    const take = (a: ArrayLike<number>, size: number, k = 1) => { const o = new Float32Array(src.length * size); src.forEach((v, i) => { for (let j = 0; j < size; j++) o[i * size + j] = a[v * size + j] * k; }); return new THREE.BufferAttribute(o, size); };
    g.setAttribute('position', take(p, 3, S)); g.setAttribute('normal', take(nor, 3));
    g.setAttribute('cut', take(cut, 1)); g.setAttribute('pat', take(pat, 2));
    const six = new Uint8Array(src.length * 4); src.forEach((v, i) => { for (let j = 0; j < 4; j++) six[i * 4 + j] = si[v * 4 + j]; });
    g.setAttribute('skinIndex', new THREE.BufferAttribute(six, 4)); g.setAttribute('skinWeight', take(sw, 4));
    g.setIndex(index);
    const from = Uint32Array.from(src);
    this.pieces.push({ geometry: g, material, depth: clothShadow(), carried: how.carried, soft: how.soft?.(from, Uint32Array.from(quads, id)) });
  }

  /** Bones for loose cloth: those of the nearest part of the torso, never the arms. */
  private weights(p: Float32Array, bone?: string): [Uint8Array, Float32Array] {
    const n = p.length / 3, si = new Uint8Array(n * 4), sw = new Float32Array(n * 4);
    if (bone) { const b = this.body.boneIndex.get(bone)!; for (let i = 0; i < n; i++) { si[i * 4] = b; sw[i * 4] = 1; } return [si, sw]; }
    const { base } = this.body;
    const ref = this.torso ??= (() => {
      const isArm = base.bones.map((b) => /^(upperarm|lowerarm|wrist|finger|upperleg|lowerleg|foot)/.test(b.name));
      const out: { v: number; w: [number, number][] }[] = [];
      for (const v of new Set(Array.from(base.tights).filter((_, i) => i % 2 === 0))) {
        const w = [0, 1, 2, 3].map((j) => [base.skinIndex[v * 4 + j], base.skinWeight[v * 4 + j]] as [number, number]).filter(([b, x]) => x > 0 && !isArm[b]);
        const s = w.reduce((t, x) => t + x[1], 0);
        if (s > 0.15) out.push({ v, w: w.map(([b, x]) => [b, x / s]) });
      }
      return out;
    })();
    for (let i = 0; i < n; i++) {
      let best = Infinity, bw = ref[0].w;
      for (const r of ref) {
        const dx = this.body.p[r.v * 3] - p[i * 3], dy = this.body.p[r.v * 3 + 1] - p[i * 3 + 1], dz = this.body.p[r.v * 3 + 2] - p[i * 3 + 2], d = dx * dx + dy * dy + dz * dz;
        if (d < best) { best = d; bw = r.w; }
      }
      bw.forEach(([b, x], j) => { si[i * 4 + j] = b; sw[i * 4 + j] = x; });
    }
    return [si, sw];
  }
  private torso?: { v: number; w: [number, number][] }[];

  /**
   * Cloth lying over the shoulders and falling from them. `front` gives the half-opening at the front, as an
   * angle, for a depth below the neck; `length` is how far down it comes.
   */
  cape(g: Garment, o: { hem: number; front: (t: number) => number; width: number; folds: number; neck?: number; point?: number }, opts: Partial<ClothOptions> = {}) {
    const sh = this.shell.shoulder + o.width, neckR = o.neck ?? 0.68, yN = this.y(5.92), hem = this.y(o.hem);
    if (this.inner === this.outer) this.inner = this.outer.clone();
    const seed = this.seed++, th = this.thick + 0.05, outer = this.outer.bridged().hang(0.9, this.y(4.6)), whole = o.front(0.5) === 0;
    const across = 0.2, nu = 200, nv = o.hem > 2 ? 30 : 66, cols = whole ? nu : nu + 1;
    // The cloth it is cut from: how far down each row is, and how far round, laid flat.
    const down: number[] = [], round = (s: number) => TAU * neckR * 0.95 + 3.7 * Math.min(s, 2.1) + (0.7 + 1.1 * o.folds) * Math.max(0, s - 2.1);
    const p = this.sheet(nu, nv, whole, (u, v) => {
      const open = o.front(v), a = lerp(open, TAU - open, u);
      const s = Math.sin(a), c = Math.cos(a);
      // The chest and back slope away from the neck; the shoulders carry the cloth higher.
      const yS = this.y((c > 0 ? 4.2 : 4.75) + ((c > 0 ? 0.85 : 0.3) * Math.pow(Math.abs(s), 1.4)));
      // Outline from above at the shoulder line: an oval as wide as the shoulders, following the chest and back.
      const depth = Math.max(outer.at(c > 0 ? 0 : Math.PI, this.y(4.2)) + th, 0.9);
      const edge = Math.max(outer.at(a, yS) + th, 0.1) * (1 - Math.abs(s)) + Math.abs(s) * 1 / Math.pow(Math.pow(Math.abs(s) / sh, 2.4) + Math.pow(Math.abs(c) / depth, 2.4), 1 / 2.4);
      let r: number, y: number;
      if (v < across) {
        const t = v / across;
        r = lerp(neckR, edge, Math.pow(t, c > 0 ? lerp(0.5, 0.9, Math.abs(s)) : 0.8));
        const x = s * r, z = AXIS_Z + c * r, line = lerp(yN, yS + 0.12 * Math.abs(s), Math.pow(t, c > 0 ? lerp(1.15, 1.7, Math.abs(s)) : 1.6)), on = this.shell.top(x, z);
        y = lerp(line, Math.max(line, on > -8 ? Math.min(on + th, yN + 0.12) : -9), smooth(0.1, 0.45, t));
        // Never cut into the layers beneath: swell softly to clear them.
        const need = outer.at(a, y) + th, gap = clamp((need - r) / 0.3 + 0.5, 0, 1);
        r = lerp(r, lerp(r, need, gap) + 0.3 * gap * (1 - gap), smooth(0.2, 0.55, t) * smooth(this.y(5.3), this.y(4.9), y));
        r += fold(a, 13, seed) * o.folds * 0.03 * t;
      } else {
        const t = (v - across) / (1 - across);
        const drop = Math.pow(t, 1.15) * (1 + (o.point ?? 0) * Math.max(0, -c));
        y = lerp(yS, hem + (o.hem > 2 ? 0.75 * s * s * (yS - hem) * 0.6 : 0), drop) + 0.12 * Math.abs(s) * (1 - t);
        const fall = yS - y;
        r = edge + 0.16 * Math.sin(Math.min(1, fall * 1.2) * Math.PI / 2) + fall * 0.045 + (fold(a, 13, seed) * 0.5 + 0.5) * o.folds * Math.min(0.42, 0.05 + 0.11 * fall);
        r = Math.max(r, outer.at(a, y) + th);
      }
      const e = Math.min(u, 1 - u) * (TAU - 2 * open) * Math.max(0.6, r);
      return { p: around(a, r, y), cut: open > 0.001 ? Math.min(e + 0.001, (1 - v) * 4 + 0.001) : (1 - v) * 4 + 0.001, pat: [a * 1.6, y] };
    }, this.cloth(g, opts), undefined, false, { soft: (src, quads) => ({
      quads, rides: this.body.base.bones.map((b) => /^(spine|clavicle|shoulder|upperarm|neck)/.test(b.name)), below: this.y(4.9), stiff: STIFF[g.fabric], thick: 0.07, hold: Float32Array.from(src, (i) => (i < cols ? 1 : i < cols * 3 ? 0.5 : 0)),
      length: (a, b) => {
        const i = src[a], j = src[b], ri = Math.floor(i / cols), rj = Math.floor(j / cols), dv = Math.abs(ri - rj);
        let du = Math.abs((i % cols) - (j % cols)); if (whole) du = Math.min(du, nu - du);
        return Math.hypot(dv * (down[i] + down[j]) / (ri + rj || 1), du / nu * round((down[i] + down[j]) / 2));
      } }) });
    for (let i = 0; i < (nv + 1) * cols; i++) { const j = i - cols; down[i] = j < 0 ? 0 : down[j] + 1.02 * Math.hypot(p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]); }
    // Over a stout figure the way down is longer than the cloth.
    for (let c = 0; c < cols; c++) { const k = Math.min(1, ((yN - hem) * 1.2) / down[nv * cols + c]); const L = down[nv * cols + c] * k;
      for (let r = 0; r <= nv; r++) down[r * cols + c] = o.hem > 2 ? (L * r) / nv : down[r * cols + c] * k; }
    if (!o.front(0.5)) for (let i = 0; i < 200; i++) for (let y = hem; y < this.y(4.8); y += 0.05) this.outer.cover(around(i / 200 * TAU, sh * 0.6, y));
    this.thick += 0.07;
  }

  /** A hood lying on the back and shoulders. */
  hoodDown(g: Garment, size = 1) {
    const yF = this.y(5.42), yB = this.y(5.85), seed = this.seed++, th = this.thick;
    this.sheet(120, 28, true, (u, v) => {
      const a = u * TAU - Math.PI, back = Math.pow((1 - Math.cos(a)) / 2, 1.5), f = v * TAU;
      const tube = lerp(0.17, 0.4 * size, back), ring = lerp(0.6, 0.66, back);
      const cy = lerp(yF, yB, Math.pow((1 - Math.cos(a)) / 2, 0.7)) - 0.34 * size * back;
      const roll = tube * (1 + 0.16 * fold(a, 6, seed + Math.sin(f) * 0.5));
      // The roll lies over: taller than it is wide, and sagging at the back.
      const r = ring + tube * 0.72 + Math.cos(f) * roll * 0.85, y = cy + Math.sin(f) * roll * (1 + 0.55 * back) - back * 0.28 * size * smooth(-0.2, -1, Math.sin(f));
      const x = Math.sin(a) * r * 1.02, z = AXIS_Z + 0.1 + Math.cos(a) * r, floor = this.shell.top(x, z);
      return { p: [x, Math.max(y, floor > -8 && Math.sin(f) < 0 ? floor + th * 0.6 : -9), z - back * 0.12], pat: [a * 1.2, f * tube] };
    }, this.cloth(g, { creases: 1 }));
  }

  /** A tube along a path. */
  tube(path: V3[], radius: number | ((t: number) => number), material: THREE.Material, closed = false, flat = 1, sides = 10, bone?: string) {
    const pts = path.map((p) => new THREE.Vector3(...p)), curve = new THREE.CatmullRomCurve3(pts, closed);
    const n = Math.max(24, path.length * 4), frames = curve.computeFrenetFrames(n, closed), at = curve.getSpacedPoints(n);
    this.sheet(sides, n, true, (u, v) => {
      const i = Math.round(v * n), a = u * TAU, r = typeof radius === 'number' ? radius : radius(v), c = at[i];
      // Flat things lie against the body: thin along the outward direction.
      const out = new THREE.Vector3(c.x, 0, c.z - AXIS_Z).normalize(), T = frames.tangents[i];
      const N = flat === 1 ? frames.normals[i] : out.sub(T.clone().multiplyScalar(out.dot(T))).normalize(), B = new THREE.Vector3().crossVectors(T, N);
      const p = c.clone().addScaledVector(N, Math.cos(a) * r * flat).addScaledVector(B, Math.sin(a) * r);
      return { p: [p.x, p.y, p.z], pat: [a * r, v * n * 0.1] };
    }, material, bone, true, { carried: 'loose' });
  }

  /** Beads or links along a path. */
  beads(path: V3[], size: number, spacing: number, material: THREE.Material, closed = true, stretch = 1) {
    const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p)), closed), len = curve.getLength(), n = Math.floor(len / spacing);
    const unit = new THREE.SphereGeometry(1, 9, 7), up = unit.getAttribute('position');
    const p: number[] = [], quads: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / (closed ? n : n - 1), c = curve.getPointAt(Math.min(1, t)), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), curve.getTangentAt(Math.min(1, t)));
      const o = p.length / 3, v = new THREE.Vector3();
      for (let j = 0; j < up.count; j++) { v.set(up.getX(j), up.getY(j) * stretch, up.getZ(j)).multiplyScalar(size).applyQuaternion(q).add(c); p.push(v.x, v.y, v.z); }
      const ix = unit.getIndex()!;
      for (let j = 0; j < ix.count; j += 3) quads.push(o + ix.getX(j), o + ix.getX(j + 1), o + ix.getX(j + 2), o + ix.getX(j + 2));
    }
    const P = Float32Array.from(p), m = P.length / 3, [si, sw] = this.weights(P);
    this.emit(P, quads, new Float32Array(m).fill(9), new Float32Array(m * 2), material, si, sw, { carried: n });
  }

  /** Any three.js shape, placed on the body. */
  solid(geo: THREE.BufferGeometry, m: THREE.Matrix4, material: THREE.Material, bone?: string) {
    const g = (geo.index ? geo.toNonIndexed() : geo).applyMatrix4(m), P = Float32Array.from(g.getAttribute('position').array), n = P.length / 3;
    const quads: number[] = [];
    for (let i = 0; i < n; i += 3) quads.push(i, i + 1, i + 2, i + 2);
    const c = new Float32Array(3);
    for (let i = 0; i < P.length; i++) c[i % 3] += P[i] / n;
    const [one, w] = this.weights(c, bone), si = new Uint8Array(n * 4), sw = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) { si.set(one, i * 4); sw.set(w, i * 4); }
    this.emit(P, quads, new Float32Array(n).fill(9), new Float32Array(n * 2), material, si, sw, { carried: 1 });
  }

  /** A loop round the neck, hanging to `drop` at the front. */
  loop(drop: number, gap = 0.04, back = 5.75, tight = 1): V3[] {
    return Array.from({ length: 48 }, (_, i) => {
      const a = (i / 48) * TAU, c = Math.cos(a), x = Math.sin(a) * lerp(0.62, 0.74, clamp(c));
      // Lying on the shoulders round the neck, then hanging in a curve down the chest.
      const z = AXIS_Z + c * 0.6, on = this.shell.top(x, z) + this.thick + gap, y = lerp(this.y(back), this.y(drop), Math.pow(clamp(c), tight));
      if (c < 0.25 || y > on) return [x, Math.min(on, this.y(back) + 0.3), z] as V3;
      let turn = Math.asin(clamp(x / 1.2, -1, 1));
      for (let k = 0; k < 6; k++) turn = Math.asin(clamp(x / (this.outer.at(turn, y) + gap), -1, 1));
      return this.on(turn, y, gap);
    });
  }

  /** Lets everything fall into place on the body in its present pose. */
  settle(bones: THREE.Bone[], inverses: THREE.Matrix4[], frame: THREE.Object3D) {
    if (!this.pieces.some((x) => x.soft)) return;
    const s = new Settler(this.shell.surf, this.shell.arm, poseMatrices(bones, inverses, frame, S), this.hands());
    for (const [i, { geometry: g, soft, carried }] of this.pieces.entries()) {
      const at = g.getAttribute('position') as THREE.BufferAttribute, p = Float32Array.from(at.array, (x) => x / S);
      const array = (n: string) => g.getAttribute(n).array;
      if (carried === 'still') { s.add(p, array('normal') as Float32Array, array('skinIndex') as Uint8Array, array('skinWeight') as Float32Array); continue; }
      if (soft) (array('normal') as Float32Array).set(s.drop(p, array('skinIndex') as Uint8Array, array('skinWeight') as Float32Array, soft, this.pieces.slice(i + 1).flatMap((x) => x.soft ?? [])));
      else if (carried) s.carry(p, typeof carried === 'number' ? p.length / 3 / carried : 0);
      else continue;
      for (let i = 0; i < p.length; i++) at.array[i] = p[i] * S;
      for (const n of ['position', 'normal', 'skinIndex', 'skinWeight']) g.getAttribute(n).needsUpdate = true;
    }
    this.trimHidden();
  }

  private hands() {
    const { base, p } = this.body, n = normalsOf(p, base.body), isHand = base.bones.map((b) => /^(wrist|finger|metacarpal)/.test(b.name)), at: number[] = [];
    for (const v of new Set(Array.from(base.body).filter((_, i) => i % 2 === 0))) { let w = 0; for (let j = 0; j < 4; j++) if (isHand[base.skinIndex[v * 4 + j]]) w += base.skinWeight[v * 4 + j]; if (w > 0.6) at.push(v); }
    const take = (a: ArrayLike<number>, k: number) => at.flatMap((v) => Array.from({ length: k }, (_, j) => a[v * k + j]));
    return { p: Float32Array.from(take(p, 3)), n: Float32Array.from(take(n, 3)), si: Uint8Array.from(take(base.skinIndex, 4)), sw: Float32Array.from(take(base.skinWeight, 4)) };
  }

  /** Cloth wholly hidden by a later garment is not drawn, so it can never show through. */
  private trimHidden() {
    const over = new Uint8Array(this.shell.surf.p.length / 3);
    for (const { geometry: g, soft } of [...this.pieces].reverse()) {
      if (!soft?.from) continue;
      const { from, deep } = soft, ix = g.getIndex()!, keep: number[] = [];
      for (let i = 0; i < ix.count; i += 3) { const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)]; if (!t.every((v) => over[from[v]])) keep.push(...t); }
      g.setIndex(keep);
      from.forEach((v, i) => { if (deep![i]) over[v] = 1; });
    }
  }

  // ---- Hiding skin -------------------------------------------------------------------------------------------

  /** Body vertices that no one can see under the clothes. */
  hides(): Uint8Array {
    const { base } = this.body, n = base.positions.length / 3, out = this.hidden?.slice() ?? new Uint8Array(n);
    const isArm = base.bones.map((b) => /^(upperarm|lowerarm|wrist|finger)/.test(b.name));
    const at = (name: string) => { const d = base.bones.find((b) => b.name === name)!.head; return [0, 1, 2].map((k) => d.reduce((s, i) => s + base.positions[i * 3 + k], 0) / d.length); };
    const line = ['upperarm01.L', 'lowerarm01.L', 'wrist.L'].map(at);
    for (let v = 0; v < n; v++) {
      const b: V3 = [base.positions[v * 3], base.positions[v * 3 + 1], base.positions[v * 3 + 2]];
      if (this.legs && b[1] < 0.6 && b[1] > -7) { out[v] = 1; continue; }
      let arm = 0;
      for (let j = 0; j < 4; j++) if (isArm[base.skinIndex[v * 4 + j]]) arm += base.skinWeight[v * 4 + j];
      let along = 0, best = Infinity;
      if (arm > 0.05) for (let s = 0; s < 2; s++) {
        const a = line[s], c = line[s + 1], q = [Math.abs(b[0]), b[1], b[2]], d = [0, 1, 2].map((k) => c[k] - a[k]);
        const t = clamp(d.reduce((x, y, k) => x + y * (q[k] - a[k]), 0) / d.reduce((x, y) => x + y * y, 0), 0, s ? 2 : 1);
        const e = Math.hypot(...d.map((y, k) => a[k] + y * t - q[k]));
        if (e < best) { best = e; along = s + t; }
      }
      if (b[1] < 6.05) for (const c of this.covers) if (c(b, arm, along) > 0.22) { out[v] = 1; break; }
    }
    return out;
  }

  // ---- The garments ---------------------------------------------------------------------------------------------

  /** Whether a tailored sleeve goes over the shirt, which then lies flat. */
  under = false;
  /** Whether a mail shirt goes over the tunic. */
  mailed = false;

  async put(g: Garment) {
    const f = g.fullness, w = g.sleeves;
    const metal = (color: string) => clothMaterial({ color, fabric: 'metal' });
    // The fronts of a coat fall nearly straight from the neck; drawn together at the waist, each half would look rounded.
    const coatOpen = (gap: number) => (y: number) => gap + 0.07 * Math.max(0, y - 4) + 0.12 * smooth(2.4, 0, y);
    const fitted = FITTED[g.type];
    if (fitted) return this.fit(g, fitted);
    switch (g.type) {
      case 'robe': return this.wear(g, { arms: 1.94, wide: w, hem: -9, neck: 0.64, vee: 4.7, veeSlope: 4, loose: 0.6 + f * 0.6, hang: 0.9, belt: f < 0.45 ? 2.35 : undefined, folds: 0.4 + f * 0.6, skirt: -7.7, flare: 0.2 + f * 0.25 });
      case 'habit': return this.wear(g, { arms: 1.94, wide: w, hem: -9, neck: 0.58, loose: 0.7 + f * 0.5, hang: 1, folds: 0.5 + f * 0.6, skirt: -7.8, flare: 0.25 + f * 0.2 });
      case 'tunic': return this.wear(g, { arms: 0.35 + w * 1.6, wide: w * 0.3, hem: -9, neck: 0.7, loose: 0.5 + f * 0.5, hang: 0.85, belt: 2.25, folds: this.mailed ? 0.1 : 0.4 + f * 0.6, skirt: this.mailed ? -3.2 : -4.2, flare: this.mailed ? 0.02 : 0.3 });
      case 'gown': return this.wear(g, { arms: 0.4 + w * 1.55, wide: w * 0.7, hem: -9, neck: 0.95, vee: 4.6, veeSlope: 1.5, loose: 0.15, hang: 0.15, firm: 0.02, belt: 2.4, folds: 0.25 + f * 0.6, skirt: -7.8, flare: 0.5 + f * 1.3, gather: 0.12 * f });
      case 'shirt': return this.wear(g, { arms: 1.97, wide: this.under ? 0 : w * 0.35, close: this.under ? 0.6 : undefined, hem: -0.3, collar: 0.02, loose: this.under ? 0.12 : 0.5 + f * 0.6, hang: 0.6, belt: 1.2, folds: 0.4 });
      case 'doublet': this.wear(g, { arms: 1.95, wide: 0, close: 0.35, hem: -0.2, collar: 0.05, loose: 0.25, hang: 0.1, padded: 0.12, firm: 0.06, folds: 0.05, gather: 0.18 * f }, { creases: 0.25 });
        this.seam(g, 5.6, 0);
        return this.buttons(5.4, 0.4, g.color2, 13, 0);
      case 'waistcoat': this.wear(g, { arms: 0.02, hem: 0.1, neck: 0.72, vee: 4.1, veeSlope: 2.3, loose: 0.15, hang: 0.25, firm: 0.06, folds: 0.05 }, { creases: 0.3 });
        this.seam(g, 4.05, 0.2);
        return this.buttons(3.9, 1, g.color2, 6, 0.09);
      case 'coat': this.wear(g, { arms: 1.93, wide: w * 0.14, close: 0.3 * (1 - w), hem: -9, collar: 0, loose: 0.35 + f * 0.3, hang: 0.35, padded: 0.08, firm: 0.04, folds: 0.15 + f * 0.25, skirt: -4.6, flare: 0.5, open: coatOpen(0.4) }, { creases: 0.35 });
        return this.buttons(3.9, 1.2, g.color2, 6, 0.6);
      case 'breastplate': this.wear(g, { arms: 0.02, hem: 1.5, neck: 0.72, loose: 1.4, hang: 0.75, padded: 0.03, folds: 0 }, { fabric: 'metal' });
        return;
      case 'mail': return this.wear(g, { arms: 1.2 + w * 0.6, hem: -9, neck: 0.6, loose: 0.45, hang: 0.6, belt: 2.2, folds: 0.15, skirt: -3.6, flare: 0.6 }, { fabric: 'metal', pattern: 'mail' });
      case 'scapular': return this.wear(g, { arms: 0.3, hem: -9, neck: 0.62, panel: 1.12, loose: 0.5, hang: 1, folds: 0.35, skirt: -7.2, flare: 0.2 });
      case 'toga': case 'himation': return this.toga(g);
      case 'cloak': return this.cape(g, { hem: -7.4, width: 0.78, folds: 0.6 + f * 0.6, front: (t) => 0.16 + 1.02 * smooth(0.04, 0.32, t), neck: 0.66 });
      case 'shawl': return this.cape(g, { hem: 1.8, width: 0.62, folds: 0.7, front: (t) => 0.1 + 0.75 * smooth(0.05, 0.9, t), point: 0.4 });
      case 'cowl': this.cape(g, { hem: 4.35, width: 0.42, folds: 0.4, front: () => 0, neck: 0.6 }); if (this.look.headwear.type !== 'hood_up') this.hoodDown(g); return;
      case 'fur_collar': return this.cape({ ...g, fabric: 'fur' }, { hem: 4.2, width: 0.62, folds: 0.15, front: (t) => 0.12 + 0.3 * t, neck: 0.62 });
      case 'belt': case 'sash': {
        const y = this.y(2.3), wide = g.type === 'sash' ? 0.42 : 0.2;
        this.tube(ringOf((a) => this.on(a, y + (g.type === 'sash' ? 0.12 * Math.cos(a * 2) : 0), 0.03)), wide, this.cloth(g), true, 0.18, 12, 'spine03');
        if (g.type === 'belt') this.solid(new THREE.BoxGeometry(0.36, 0.44, 0.06), at(this.on(0, y, 0.09)), metal(g.color2), 'spine03');
        return;
      }
      case 'stole': {
        const run = (s: number): V3[] => [...[5.8, 5.6, 5.3, 4.8, 4, 3, 2, 1, 0, -1.5, -3].map((y, i) => {
          const yy = this.y(y);
          if (i < 3) { const x = s * [0.42, 0.62, 0.66][i], z = [0.0, 0.32, 0.7][i]; return [x, Math.max(yy, this.shell.top(x, z) + this.thick), z] as V3; }
          const r = this.outer.at(0.6 * s, yy); return this.on(Math.asin(clamp(0.7 / Math.max(r, 0.71))) * s, yy, 0.06);
        })];
        for (const s of [1, -1]) this.tube(run(s), 0.42, this.cloth(g, { trim: 0 }), false, 0.09, 12);
        return;
      }
      case 'collar': return this.neckband(g, 0.34, 0.09);
      case 'ruff': return this.ruff(g);
      case 'cravat': this.neckband(g, 0.42, 0.06);
        this.tube([this.on(0, this.y(5.55), 0.1), this.on(0.05, this.y(5.2), 0.16), this.on(0, this.y(4.75), 0.14), this.on(-0.04, this.y(4.2), 0.08)], (t) => 0.12 + 0.24 * smooth(0, 0.6, t), this.cloth(g, { creases: 1.4 }), false, 0.35);
        return this.solid(new THREE.SphereGeometry(0.2, 16, 12), at(this.on(0, this.y(5.6), 0.12), [1.2, 0.8, 0.7]), this.cloth(g, { creases: 1.4 }));
      case 'necklace': return this.beads(this.loop(4.75), 0.07, 0.15, clothMaterial({ color: g.color, fabric: g.fabric === 'metal' ? 'metal' : 'silk' }));
      case 'chain': this.beads(this.loop(4.1, 0.05, 5.7), 0.09, 0.15, metal(g.color), true, 1.25);
        return this.solid(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 28), at(this.on(0, this.y(3.95), 0.08), [1, 1, 1], Math.PI / 2), metal(g.color2));
      case 'cross': case 'rosary': {
        const y = g.type === 'cross' ? 3.7 : 3.3, m = g.fabric === 'metal' ? metal(g.color) : this.cloth({ ...g, fabric: 'leather' });
        if (g.type === 'cross') this.tube(this.loop(y + 0.25, 0.05, 5.7), 0.022, m, true, 1, 6); else this.beads(this.loop(y + 0.25, 0.06, 5.7), 0.055, 0.14, m);
        const c = this.on(0, this.y(y), 0.1);
        this.solid(new THREE.BoxGeometry(0.1, 0.72, 0.07), at([c[0], c[1] - 0.12, c[2]]), m);
        return this.solid(new THREE.BoxGeometry(0.44, 0.1, 0.07), at(c), m);
      }
      case 'medals':
        for (let i = 0; i < 4; i++) {
          const c = this.on(0.42 + i * 0.16, this.y(4.25), 0.05), t = Math.atan2(c[0], c[2] - AXIS_Z);
          this.solid(new THREE.BoxGeometry(0.2, 0.3, 0.03), at(c, [1, 1, 1], 0, t), this.cloth({ color: i % 2 ? g.color : g.color2, fabric: 'silk' }));
          this.solid(new THREE.CylinderGeometry(0.12, 0.12, 0.04, 20), at([c[0], c[1] - 0.26, c[2]], [1, 1, 1], Math.PI / 2, t), metal('#c9a24a'));
        }
        return;
      case 'epaulettes':
        for (const s of [1, -1]) {
          const x = s * (this.shell.shoulder - 0.05), z = 0.25, y = this.shell.top(x, z) + this.thick + 0.06;
          this.solid(new THREE.CylinderGeometry(0.5, 0.52, 0.09, 30), at([x, y, z], [1, 1, 0.85], 0, 0, -s * 0.35), metal(g.color), s > 0 ? 'shoulder01.L' : 'shoulder01.R');
          for (let i = 0; i < 22; i++) {
            const a = (i / 21 - 0.5) * 3.4, px = x + s * Math.cos(a) * 0.5, pz = z + Math.sin(a) * 0.44;
            this.solid(new THREE.CylinderGeometry(0.035, 0.03, 0.42, 6), at([px, y - 0.32 - Math.cos(a) * 0.12, pz]), metal(g.color), s > 0 ? 'shoulder01.L' : 'shoulder01.R');
          }
        }
        return;
    }
  }

  /** The dark line where a closed front meets. */
  private seam(g: Garment, from: number, to: number) {
    const color = '#' + new THREE.Color(g.color).multiplyScalar(0.35).getHexString();
    this.tube(Array.from({ length: 14 }, (_, i) => this.on(0, this.y(lerp(from, to, i / 13)), 0.004)), 0.016, clothMaterial({ color, fabric: 'wool', creases: 0 }), false, 1, 5);
  }

  private buttons(from: number, to: number, color: string, n: number, side: number) {
    const m = clothMaterial({ color, fabric: 'metal' });
    for (let i = 0; i < n; i++) {
      const y = this.y(lerp(from, to, i / (n - 1))), r = this.outer.at(0, y);
      this.solid(new THREE.SphereGeometry(0.075, 12, 8), at(this.on(side / r, y, 0.0), [1, 1, 0.6]), m);
    }
  }

  private neckband(g: Garment, height: number, lean: number) {
    const y = this.y(5.62), N = this.shell.field;
    this.sheet(72, 6, false, (u, v) => {
      const a = lerp(0.05, TAU - 0.05, u), yy = y + v * height + 0.14 * (1 - Math.cos(a)) / 2;
      return { p: around(a, clamp(N.at(a, this.y(5.95)), 0.5, 0.66) + 0.06 + this.thick * 0.3 + lean * (1 - v), yy), cut: Math.min((1 - v) * height, Math.min(u, 1 - u) * 4) + 0.001 };
    }, this.cloth(g, { creases: 0.2, trim: 0 }), undefined, true);
    this.covers.push((b) => (b[1] < 5.75 && b[1] > 5.4 && Math.hypot(b[0], b[2] - 0.25) < 0.55 ? 1 : -1));
  }

  private ruff(g: Garment) {
    const y = this.y(5.93), R = 1.25 + g.fullness * 0.75;
    for (const layer of [0, 1]) this.sheet(720, 8, true, (u, v) => {
      const a = u * TAU, t = 0.1 + 0.9 * v, wave = Math.sin(a * 34 + layer * Math.PI) * 0.15 * smooth(0, 0.35, v);
      const r = lerp(0.52, R, t);
      return { p: [Math.sin(a) * r, y - 0.02 + wave - layer * 0.12 - Math.cos(a) * r * 0.16 + 0.05, AXIS_Z + 0.1 + Math.cos(a) * r], cut: (1 - v) * 0.6 + 0.001 };
    }, this.cloth({ ...g, fabric: 'linen' }, { creases: 0 }));
  }

  /** A great cloth over the left shoulder, wrapped round under the right arm. */
  private toga(g: Garment) {
    this.wear(g, { arms: 0.55, wide: 0.2, hem: -9, neck: 0.66, loose: 1, hang: 0.95, folds: 1, skirt: -7.4, flare: 0.3, oneShoulder: true }, { creases: 1.2 });
    // The rolled edge that crosses the chest and back, in several heavy folds.
    const m = this.cloth(g, { creases: 1.4 });
    for (let k = 0; k < 4; k++) {
      const path = ringOf((a) => {
        const s = Math.sin(a), y = this.y(3.72 + s * 1.72 - k * 0.3 * (1 + 0.5 * Math.cos(a)) - 0.12 * Math.cos(a * 2));
        const p = this.on(a, y, 0.05 - k * 0.01);
        if (s > 0.55) { const t = this.shell.top(Math.min(p[0], 1.25), p[2]); return [lerp(p[0], Math.min(p[0], 1.2 - k * 0.12), smooth(0.55, 0.9, s)), Math.max(p[1], t + this.thick), p[2]]; }
        return p;
      }, 56);
      this.tube(path, (t) => 0.15 + 0.045 * Math.sin(t * 31 + k * 2), m, true, 0.75, 12);
    }
  }

  /** A complete modelled outfit, dyed. */
  private async fit(g: Garment, name: string) {
    const [index, pack] = await Promise.all([loadIndex(), loadPack(`fit/outfit_${name}.bin`)]);
    const maps = index.fit[`outfit_${name}`], built = fitGeometry(this.body, pack, undefined, undefined, 0.02);
    const [map, normalMap] = await Promise.all([loadTexture(maps.map!), maps.normal ? loadTexture(maps.normal, false) : undefined]);
    const m = new THREE.MeshPhysicalMaterial({ map, normalMap: normalMap ?? null, color: g.color, roughness: g.fabric === 'silk' ? 0.45 : maps.roughness ?? 0.85, side: THREE.DoubleSide,
      alphaTest: maps.alpha ? 0.4 : 0, sheen: g.fabric === 'silk' ? 0.4 : 0.2, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffffff'), envMapIntensity: 0.8 });
    dye(m, map);
    this.pieces.push({ geometry: built.geometry, material: m });
    this.hidden ??= new Uint8Array(this.body.p.length / 3);
    for (const v of built.deleteVerts) this.hidden[v] = 1;
    for (let i = 0; i < built.p.length; i += 3) if (Math.abs(built.p[i]) < this.shell.shoulder * 0.95) this.outer.cover([built.p[i], built.p[i + 1], built.p[i + 2]]);
    this.thick += 0.12;
  }
}

/** Colours a photographed cloth: its own folds and weave stay, its colour gives way, and white linen stays white. */
function dye(m: THREE.MeshPhysicalMaterial, map: THREE.Texture) {
  const c = document.createElement('canvas'), n = (c.width = c.height = 64), x = c.getContext('2d', { willReadFrequently: true })!;
  x.drawImage(map.image as CanvasImageSource, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data, lum: number[] = [];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { const l = (0.2126 * (d[i] / 255) ** 2.2 + 0.7152 * (d[i + 1] / 255) ** 2.2 + 0.0722 * (d[i + 2] / 255) ** 2.2); if (l > 0.0015) lum.push(l); }
  const usual = lum.sort((a, b) => a - b)[lum.length >> 1] ?? 0.2;
  m.onBeforeCompile = (s) => {
    s.uniforms.usual = { value: usual };
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float usual;').replace('#include <map_fragment>', `
      vec4 cloth = texture2D(map, vMapUv); float lit = dot(cloth.rgb, vec3(.2126, .7152, .0722));
      vec3 dyed = diffuseColor.rgb * clamp(pow(lit / usual, .7), .3, 1.8);
      diffuseColor = vec4(mix(dyed, cloth.rgb * .85, smoothstep(.3, .55, lit) * step(usual, .22)), diffuseColor.a * cloth.a);`);
  };
}

const ringOf = (f: (a: number) => V3, n = 48) => Array.from({ length: n }, (_, i) => f((i / n) * TAU));
const at = (p: V3, s: V3 = [1, 1, 1], rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(...s));

function normalsOf(p: Float32Array, quads: ArrayLike<number>, stride = 8, step = 2) {
  const n = new Float32Array(p.length);
  for (let f = 0; f < quads.length; f += stride) {
    const a = quads[f] * 3, b = quads[f + step] * 3, c = quads[f + 2 * step] * 3, d = quads[f + 3 * step] * 3;
    const u = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]], v = [p[d] - p[b], p[d + 1] - p[b + 1], p[d + 2] - p[b + 2]];
    const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0];
    for (const i of [a, b, c, d]) { n[i] += x; n[i + 1] += y; n[i + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) { const q = norm([n[i], n[i + 1], n[i + 2]]); n[i] = q[0]; n[i + 1] = q[1]; n[i + 2] = q[2]; }
  return n;
}

export async function dress(look: Look, body: Body): Promise<Wardrobe> {
  const w = new Wardrobe(body, look);
  let outfit = [...look.outfit];
  // Nobody appears undressed: something with a body to it is always worn.
  const whole = ['robe', 'habit', 'tunic', 'gown', 'shirt', 'doublet', 'coat', ...Object.keys(FITTED)];
  if (!outfit.some((g) => whole.includes(g.type))) outfit.unshift({ type: 'tunic', color: '#b9a789', color2: '#6b4a2a', fabric: 'linen', pattern: 'plain', sleeves: 0.6, fullness: 0.4 });
  // A ready-made suit or dress comes with what is worn beneath it.
  if (outfit.some((g) => FITTED[g.type])) outfit = outfit.filter((g) => !['robe', 'habit', 'tunic', 'gown', 'shirt', 'waistcoat', 'doublet', 'cravat', 'collar'].includes(g.type));
  w.mailed = outfit.some((g) => g.type === 'mail');
  w.under = outfit.some((g) => g.type === 'doublet' || g.type === 'coat');
  outfit.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));
  if (!outfit.some((g) => ['robe', 'habit', 'gown', 'tunic', 'coat', ...Object.keys(FITTED)].includes(g.type)) || outfit.some((g) => ['shirt', 'doublet', 'coat'].includes(g.type) && !outfit.some((o) => ['robe', 'habit', 'gown'].includes(o.type))))
    w.wear({ type: 'shirt', color: '#2f2a26', color2: '#2f2a26', fabric: 'wool', pattern: 'plain', sleeves: 0, fullness: 0 },
      { arms: -1, hem: -7.4, neck: 4.2, loose: 0.2, hang: 0, folds: 0 }, { creases: 0.6 });
  for (const g of outfit) await w.put(g);
  return w;
}
