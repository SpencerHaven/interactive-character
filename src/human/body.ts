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

const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/**
 * The modelled men stand with their chests thrown out in two rounded halves, which under cloth looks like a bust.
 * This sets the chest back until it is level across and no further forward than the belly, and draws in the sides below
 * the armpits, which otherwise swell out past the arms.
 */
function flattenChest(p: Float32Array, amount: number) {
  for (let i = 0; i < p.length; i += 3) {
    const x = Math.abs(p[i]), y = p[i + 1], z = p[i + 2];
    const k = ease(3.7, 4.5, y) * ease(5.5, 4.8, y) * ease(0.3, 1.1, z) * ease(1.9, 1.2, x);
    const side = ease(2.6, 3.7, y) * ease(5, 4.5, y) * ease(0.6, 1.4, x) * ease(2.2, 1.6, x);
    if (side) p[i] -= Math.sign(p[i]) * amount * 0.26 * side;
    if (k) p[i + 2] -= amount * k * (0.06 + 0.16 * ease(0.1, 0.7, x));
  }
}

/**
 * As modelled, the skin round the armpit partly follows the arm, so lowering the arm pinches the chest in there and leaves
 * the ribs below standing out. This makes the change from trunk to arm sharper, so the trunk keeps its shape.
 */
function freeChest({ bones, positions: q, skinIndex, skinWeight }: Base) {
  const isArm = bones.map((b) => /^(upperarm|lowerarm)/.test(b.name)), out = skinWeight.slice();
  for (let i = 0; i < q.length / 3; i++) {
    const at = ease(5.7, 5.2, q[i * 3 + 1]); if (!at) continue;
    let arm = 0, all = 0; for (let j = 0; j < 4; j++) { const w = skinWeight[i * 4 + j]; all += w; if (isArm[skinIndex[i * 4 + j]]) arm += w; }
    if (arm < 1e-4 || arm > all - 1e-4) continue;
    const a = arm / all, to = a + (ease(0.25, 0.85, a) - a) * at;
    for (let j = 0; j < 4; j++) out[i * 4 + j] *= isArm[skinIndex[i * 4 + j]] ? to / a : (1 - to) / (1 - a);
  }
  return out;
}

export async function solveBody(look: Look): Promise<Body> {
  const [b, macro, detail, faceTargets] = await Promise.all([
    loadPack('base.bin'), loadPack<TargetTable>('macro.bin'), loadPack<TargetTable>('detail.bin'), loadPack<TargetTable>('face.bin')]);
  const base = { ...b.meta, ...b.a } as Base;
  base.skinWeight = freeChest(base);
  const p = Float32Array.from(base.positions);
  for (const [name, w] of macroWeights(look)) applyTarget(macro, name, w, p);
  const has = (t: string) => t in detail.meta.table;
  for (const [f, v] of Object.entries(look.features ?? {})) {
    if (!v) continue;
    for (const t of featureTargets(f, v, has)) applyTarget(detail, t, clamp(Math.abs(v)), p);
  }
  if (look.sex !== 'female') flattenChest(p, look.sex === 'male' ? 1 : 0.5);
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
