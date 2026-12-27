/**
 * Solves a person's body shape: blends the MakeHuman macro targets (sex, age, build, ancestry) and the
 * detailed facial feature targets onto the base mesh. Everything here is in decimetres, as the source data is.
 */
import type { Look } from '../../shared/spec';
import { loadPack, type Pack } from './pack';

export interface BoneDef { name: string; parent: number; head: number[]; tail: number[] }
interface TargetTable { table: Record<string, [number, number, number]> }

export interface Base {
  bones: BoneDef[];
  eyeJoints: { eyeL: number[]; eyeR: number[] };
  positions: Float32Array; uvs: Float32Array;
  skinIndex: Uint8Array; skinWeight: Float32Array;
  /** Quads as (vertex, uv) pairs, 8 numbers a face. */
  body: Uint32Array; tights: Uint32Array; skirt: Uint32Array;
}

export interface Body {
  base: Base;
  /** Morphed positions of every base vertex, helpers included. */
  p: Float32Array;
  joint(indices: number[]): [number, number, number];
  bone(name: string): { head: [number, number, number]; tail: [number, number, number] };
  boneIndex: Map<string, number>;
  faceTargets: Pack<TargetTable>;
}

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

const POS = ['incr', 'up', 'out', 'forward', 'convex', 'compress', 'square', 'pointed'];
const NEG = ['decr', 'down', 'in', 'backward', 'concave', 'uncompress', 'round', 'triangle'];

/** Names a feature slider's targets: "nose-hump" at 0.5 -> nose-hump-incr, "eye-bag" -> l-eye-bag-incr and r-eye-bag-incr. */
export function featureTargets(name: string, value: number, has: (t: string) => boolean): string[] {
  const out: string[] = [];
  for (const stem of [name, `l-${name}`, `r-${name}`]) {
    if (value > 0 && has(stem)) { out.push(stem); continue; }
    const suffix = (value > 0 ? POS : NEG).find((s) => has(`${stem}-${s}`));
    if (suffix) out.push(`${stem}-${suffix}`);
  }
  return out;
}

/** Weights of the macro targets, following MakeHuman's own blending rules. */
export function macroWeights(look: Look): Map<string, number> {
  const y = look.age;
  const age = y < 25 ? (y - 1) / 48 : clamp(0.5 + (y - 25) / 130);
  const ages: Record<string, number> = { child: 0, young: 0, old: 0 };
  if (age < 0.5) {
    ages.young = clamp((age - 0.1875) * 3.2);
    ages.child = 1 - ages.young;
  } else {
    ages.old = clamp(age * 2 - 1);
    ages.young = 1 - ages.old;
  }
  const three = (x: number, k: string): [string, number][] =>
    [[`max${k}`, clamp(x * 2 - 1)], [`min${k}`, clamp(1 - x * 2)], [`average${k}`, 1 - Math.abs(x * 2 - 1)]];
  const male = look.sex === 'male' ? 1 : look.sex === 'female' ? 0 : 0.5;
  const sexes: [string, number][] = [['male', male], ['female', 1 - male]];
  const r = look.ancestry;
  const sum = r.african + r.asian + r.caucasian || 1;
  const out = new Map<string, number>();
  const add = (k: string, w: number) => { if (w > 1e-4) out.set(k, (out.get(k) ?? 0) + w); };
  for (const [sex, ws] of sexes)
    for (const [a, wa] of Object.entries(ages)) {
      for (const race of ['african', 'asian', 'caucasian'] as const) add(`${race}-${sex}-${a}`, ws * wa * (r[race] / sum));
      for (const [m, wm] of three(look.muscle, 'muscle'))
        for (const [w, ww] of three(look.weight, 'weight')) add(`universal-${sex}-${a}-${m}-${w}`, ws * wa * wm * ww);
      const b = `${sex}-${a}-averagemuscle-averageweight`;
      // The full targets make giants and dwarfs; people run from about 1.5 to 2 metres.
      add(`${b}-maxheight`, ws * wa * clamp(look.height * 2 - 1) * 0.36);
      add(`${b}-minheight`, ws * wa * clamp(1 - look.height * 2) * 0.55);
    }
  return out;
}

export function applyTarget(t: Pack<TargetTable>, name: string, w: number, p: Float32Array) {
  const e = t.meta.table[name];
  if (!e) return;
  const [start, count, scale] = e;
  const { idx, val } = t.a as { idx: Uint16Array; val: Int16Array };
  const k = scale * w;
  for (let i = start; i < start + count; i++) {
    const v = idx[i] * 3;
    p[v] += val[i * 3] * k; p[v + 1] += val[i * 3 + 1] * k; p[v + 2] += val[i * 3 + 2] * k;
  }
}

export async function solveBody(look: Look): Promise<Body> {
  const [b, macro, detail, faceTargets] = await Promise.all([
    loadPack('base.bin'), loadPack<TargetTable>('macro.bin'), loadPack<TargetTable>('detail.bin'), loadPack<TargetTable>('face.bin')]);
  const base = { ...b.meta, ...b.a } as Base;
  const p = Float32Array.from(base.positions);
  for (const [name, w] of macroWeights(look)) applyTarget(macro, name, w, p);
  const has = (t: string) => t in detail.meta.table;
  for (const [f, v] of Object.entries(look.features ?? {})) {
    if (!v) continue;
    for (const t of featureTargets(f, v, has)) applyTarget(detail, t, clamp(Math.abs(v)), p);
  }
  const joint = (idx: number[]): [number, number, number] => {
    let x = 0, y = 0, z = 0;
    for (const i of idx) { x += p[i * 3]; y += p[i * 3 + 1]; z += p[i * 3 + 2]; }
    return [x / idx.length, y / idx.length, z / idx.length];
  };
  const boneIndex = new Map(base.bones.map((x, i) => [x.name, i]));
  return {
    base, p, joint, boneIndex, faceTargets,
    bone(name) {
      const d = base.bones[boneIndex.get(name)!];
      return { head: joint(d.head), tail: joint(d.tail) };
    },
  };
}
