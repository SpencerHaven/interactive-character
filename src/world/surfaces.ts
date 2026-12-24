/** Building materials painted in code: a height field and a colour for each, turned into tiling textures. */
import * as THREE from 'three';
import type { MATERIALS } from '../../shared/spec';

export type Surface = (typeof MATERIALS)[number];
const N = 512;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const step = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const hash = (x: number, y: number, s = 0) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
/** Value noise that repeats every `p` cells. */
const noise = (x: number, y: number, p: number, s = 0, py = p) => {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const h = (a: number, b: number) => hash(((a % p) + p) % p, ((b % py) + py) % py, s);
  return mix(mix(h(xi, yi), h(xi + 1, yi), u), mix(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
};
const fbm = (u: number, v: number, f: number, s = 0, oct = 5) => { let a = 0, w = 0.5, t = 0; for (let i = 0; i < oct; i++) { a += noise(u * f, v * f, f, s + i) * w; t += w; w *= 0.5; f *= 2; } return a / t; };

/** One texel: height 0..1, brightness multiplier, roughness, and a tint toward warm (+) or cool (-). */
type Texel = [h: number, tone: number, rough: number, warm?: number];
interface Recipe { size: number; bump: number; metal?: number; at: (u: number, v: number) => Texel }

const blocks = (u: number, v: number, cols: number, rows: number, gap: number, jitter = 0, wob = 0.01) => {
  u += (fbm(u, v, 8, 3, 3) - 0.5) * wob; v += (fbm(u, v, 8, 9, 3) - 0.5) * wob;
  const r = Math.floor(v * rows), off = (r % 2) * 0.5 + (jitter ? hash(r, 0, 5) * jitter : 0), x = u * cols + off, c = Math.floor(x);
  const fx = (x - c), fy = v * rows - r, d = Math.min(Math.min(fx, 1 - fx) / cols, Math.min(fy, 1 - fy) / rows);
  return { edge: step(gap * 0.3, gap, d), id: hash(((c % cols) + cols) % cols, ((r % rows) + rows) % rows, 11), fx, fy };
};
const plank = (u: number, v: number, n: number, seed = 0): Texel => {
  const x = u * n, c = Math.floor(x), fx = x - c, id = hash(((c % n) + n) % n, 0, seed + 3);
  const grain = noise(u * 96 + noise(u * 4, v * 2, 4, 2, 2) * 5, v * 3 + id * 7, 96, seed, 3), fine = noise(u * 256, v * 12, 256, seed + 1, 12);
  const knot = Math.pow(noise(u * n * 1.5 + id * 9, v * 4, 64, seed + 7, 4), 9);
  const gap = step(0.004, 0.022, Math.min(fx, 1 - fx)), butt = step(0.0008, 0.003, Math.abs(((v + id) % 1) - 0.5));
  const edge = gap * butt;
  return [edge * (0.75 + grain * 0.2 + fine * 0.05), edge * (0.62 + id * 0.4 + grain * 0.28 - knot * 0.5) + 0.12, 0.62 + grain * 0.25, id * 0.25 - 0.1];
};
const RECIPES: Record<Surface, Recipe> = {
  stone_block: { size: 2.2, bump: 6, at: (u, v) => { const b = blocks(u, v, 5, 9, 0.007, 0.5, 0.03), n = fbm(u, v, 12), f = fbm(u, v, 48, 4, 3); return [b.edge * (0.7 + b.id * 0.12 + n * 0.25) + f * 0.12, mix(0.5, 0.66 + b.id * 0.34 + (n - 0.5) * 0.6 + (f - 0.5) * 0.3, b.edge), 0.93, b.id - 0.5]; } },
  rough_stone: { size: 2.2, bump: 9, at: (u, v) => { const b = blocks(u, v, 5, 8, 0.011, 0.7, 0.05), n = fbm(u, v, 10), f = fbm(u, v, 32, 2, 4); return [b.edge * (0.45 + b.id * 0.25 + n * 0.45) + f * 0.18, mix(0.5, 0.68 + b.id * 0.36 + (n - 0.5) * 0.6, b.edge), 0.96, b.id - 0.5]; } },
  marble: { size: 1.8, bump: 0.5, at: (u, v) => { const n = fbm(u, v, 3, 1), m = Math.abs(Math.sin((u * 2 + n * 2.6 + fbm(u, v, 6, 8) * 0.8) * Math.PI)), vein = 1 - Math.pow(m, 0.28); return [0.5, 1.02 - vein * 0.5 - (fbm(u, v, 5, 5) - 0.5) * 0.18, 0.22 + vein * 0.15, -vein * 0.3]; } },
  brick: { size: 1.3, bump: 7, at: (u, v) => { const b = blocks(u, v, 6, 18, 0.005, 0, 0.006), n = fbm(u, v, 24); return [b.edge * (0.75 + n * 0.25), mix(1.35, 0.62 + b.id * 0.55 + (n - 0.5) * 0.4, b.edge), 0.95, (1 - b.edge) * -0.6]; } },
  mud_brick: { size: 1.8, bump: 6, at: (u, v) => { const b = blocks(u, v, 4, 12, 0.008, 0.2, 0.03), n = fbm(u, v, 14), f = fbm(u, v, 64, 3, 2); return [b.edge * 0.5 + n * 0.4 + f * 0.15, 0.72 + b.edge * 0.14 + b.id * 0.12 + (n - 0.5) * 0.35, 1]; } },
  plaster: { size: 3, bump: 2.2, at: (u, v) => { const n = fbm(u, v, 5), f = fbm(u, v, 40, 3, 3); return [n * 0.6 + f * 0.3, 0.88 + (n - 0.5) * 0.3 + (f - 0.5) * 0.1, 0.95]; } },
  whitewash: { size: 2.6, bump: 5, at: (u, v) => { const n = fbm(u, v, 5), f = fbm(u, v, 20, 3, 4), l = fbm(u, v, 3, 9); return [n * 0.75 + f * 0.25, 0.93 + (n - 0.5) * 0.2 - step(0.62, 0.78, l) * 0.16, 0.95, step(0.6, 0.8, l) * 0.5]; } },
  wood_plank: { size: 1.6, bump: 3, at: (u, v) => plank(u, v, 8) },
  wood_panel: { size: 1.4, bump: 5, at: (u, v) => { const fx = (u * 2) % 1, d = Math.min(Math.min(fx, 1 - fx), Math.min(v, 1 - v) * 2), f = step(0.1, 0.12, d) - 0.6 * step(0.15, 0.2, d), w = plank(u, v, 1, 5); return [0.6 - f * 0.4 + w[0] * 0.1, w[1] * (1 - step(0.09, 0.105, d) * step(0.15, 0.125, d) * 0.4), 0.42 + w[2] * 0.2, 0.1]; } },
  flagstone: { size: 2.6, bump: 4, at: (u, v) => { const b = blocks(u, v, 4, 5, 0.006, 0.6, 0.03), n = fbm(u, v, 9), f = fbm(u, v, 40, 4, 3); return [b.edge * (0.75 + n * 0.2) + f * 0.08, mix(0.42, 0.66 + b.id * 0.34 + (n - 0.5) * 0.36, b.edge), 0.72 + n * 0.25 - b.edge * 0.08, b.id - 0.5]; } },
  tile: { size: 1.2, bump: 3, at: (u, v) => { const x = (u * 6) % 1, y = (v * 6) % 1, e = step(0.015, 0.05, Math.min(x, 1 - x, y, 1 - y)), id = hash(Math.floor(u * 6), Math.floor(v * 6), 2), n = fbm(u, v, 16); return [e, mix(0.6, 0.82 + id * 0.24 + (n - 0.5) * 0.16, e), 0.4 + n * 0.2]; } },
  checker: { size: 1.6, bump: 0.8, at: (u, v) => { const a = Math.floor(u * 4), b = Math.floor(v * 4), x = (u * 4) % 1, y = (v * 4) % 1, e = step(0.006, 0.014, Math.min(x, 1 - x, y, 1 - y)), n = fbm(u, v, 6), d = (a + b) % 2; return [e, e * (d ? 0.2 : 1.1) + (n - 0.5) * 0.16 + 0.05, 0.24 + n * 0.14]; } },
  parquet: { size: 1.2, bump: 1, at: (u, v) => { const a = Math.floor(u * 4), b = Math.floor(v * 4), x = u * 4 - a, y = v * 4 - b, f = (a + b) % 2, s = f ? x : y, l = f ? y : x, k = Math.floor(s * 4), e = step(0.01, 0.05, Math.min((s * 4) % 1, 1 - ((s * 4) % 1))) * step(0.003, 0.012, Math.min(l, 1 - l)); const id = hash(a * 4 + k, b, 4 + f), g = noise(s * 60 + id * 40, l * 3, 64); return [e, (0.66 + id * 0.3 + g * 0.2) * mix(0.5, 1, e), 0.36 + g * 0.15]; } },
  earth: { size: 3, bump: 5, at: (u, v) => { const n = fbm(u, v, 6), f = fbm(u, v, 36, 3, 4), p = step(0.66, 0.74, noise(u * 60, v * 60, 60, 8)); return [n * 0.5 + f * 0.35 + p * 0.2, 0.68 + n * 0.4 + (f - 0.5) * 0.35 + p * 0.1, 1]; } },
  sand: { size: 3, bump: 3, at: (u, v) => { const n = fbm(u, v, 4), w = Math.sin((v * 18 + fbm(u, v, 4, 5) * 5) * Math.PI * 2) * 0.5 + 0.5, f = noise(u * 256, v * 256, 256); return [n * 0.5 + w * 0.3 + f * 0.08, 0.88 + (n - 0.5) * 0.16 + w * 0.05 + (f - 0.5) * 0.12, 1]; } },
  grass: { size: 2, bump: 7, at: (u, v) => { const n = fbm(u, v, 5), b = noise(u * 180 + noise(u * 8, v * 8, 8) * 6, v * 60, 180, 1, 60), c = noise(u * 60, v * 190, 60, 2, 190), h = Math.max(b, c * 0.9); return [h * 0.8 + n * 0.2, 0.42 + h * 0.5 + (n - 0.5) * 0.45, 1, n - 0.35]; } },
  snow: { size: 4, bump: 2, at: (u, v) => { const n = fbm(u, v, 4), f = noise(u * 256, v * 256, 256); return [n + f * 0.06, 0.95 + (n - 0.5) * 0.1 + f * 0.05, 0.8, -0.2]; } },
  carpet: { size: 1.6, bump: 2, at: (u, v) => { const x = Math.abs(((u * 2) % 1) - 0.5), y = Math.abs(((v * 2) % 1) - 0.5), r = Math.hypot(x, y), a = Math.atan2(y, x), f = step(0.02, 0, Math.abs(r - 0.3 - 0.07 * Math.cos(a * 8))) + step(0.02, 0, Math.abs(r - 0.15 - 0.04 * Math.cos(a * 4))) + step(0.03, 0.01, Math.abs(x + y - 0.5)), w = noise(u * 256, v * 256, 256); return [w * 0.5, 0.72 + f * 0.5 + (w - 0.5) * 0.24, 1, f * 0.8]; } },
  wallpaper: { size: 0.9, bump: 0.3, at: (u, v) => { const row = Math.floor(v * 4), x = ((u * 3 + (row % 2) * 0.5) % 1) - 0.5, y = ((v * 4) % 1) - 0.5, r = Math.hypot(x * 1.2, y), a = Math.atan2(y, x), f = step(0.02, -0.01, r - 0.26 - 0.1 * Math.cos(a * 4)) - step(0.02, -0.01, r - 0.14 - 0.05 * Math.cos(a * 4 + 3.1)) + step(0.01, -0.01, r - 0.05), n = fbm(u, v, 4); return [0.5, 0.86 + clamp(f) * 0.17 + (n - 0.5) * 0.08, 0.85, clamp(f) * 0.4]; } },
  canvas: { size: 0.8, bump: 1.5, at: (u, v) => { const a = Math.sin(u * 110 * Math.PI * 2), b = Math.sin(v * 110 * Math.PI * 2), n = fbm(u, v, 5); return [(a * b) * 0.25 + 0.5 + n * 0.3, 0.86 + a * b * 0.06 + (n - 0.5) * 0.25, 0.95]; } },
  metal: { size: 1, bump: 0.7, metal: 1, at: (u, v) => { const n = fbm(u, v, 6), s = noise(u * 200, v * 4, 200, 1, 4); return [n * 0.6 + s * 0.1, 0.85 + (n - 0.5) * 0.4, 0.34 + n * 0.32]; } },
  gold: { size: 1, bump: 0.6, metal: 1, at: (u, v) => { const n = fbm(u, v, 8); return [n, 0.95 + (n - 0.5) * 0.2, 0.22 + n * 0.22]; } },
  water: { size: 6, bump: 3, at: (u, v) => { const n = fbm(u + fbm(u, v, 3, 7) * 0.1, v, 8, 1, 4); return [n, 0.8 + n * 0.25, 0.07]; } },
  thatch: { size: 1.5, bump: 8, at: (u, v) => { const n = noise(u * 160 + noise(u * 6, v * 6, 6) * 4, v * 9, 160, 1, 9), r = (v * 6) % 1; return [n * 0.7 + r * 0.3, 0.55 + n * 0.5 + r * 0.16, 1]; } },
  paper: { size: 0.4, bump: 0.4, at: (u, v) => { const n = fbm(u, v, 6), f = noise(u * 200, v * 200, 200); return [f, 0.92 + (n - 0.5) * 0.16 + (f - 0.5) * 0.04, 0.95, n - 0.4]; } },
};

interface Maps { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }
const cache = new Map<Surface, Maps>();
function paint(kind: Surface): Maps {
  const hit = cache.get(kind);
  if (hit) return hit;
  const r = RECIPES[kind], H = new Float32Array(N * N), color = new Uint8Array(N * N * 4), rough = new Uint8Array(N * N * 4), normal = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, [h, tone, ro, warm = 0] = r.at(x / N, y / N);
    H[i] = h;
    // Half brightness in the texture leaves headroom for highlights; the material colour doubles it back.
    const t = clamp(tone, 0, 2) * 127;
    color[i * 4] = clamp(t * (1 + warm * 0.07), 0, 255); color[i * 4 + 1] = clamp(t, 0, 255); color[i * 4 + 2] = clamp(t * (1 - warm * 0.1), 0, 255); color[i * 4 + 3] = 255;
    rough[i * 4 + 1] = clamp(ro) * 255; rough[i * 4 + 3] = 255;
  }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = (H[y * N + ((x + 1) % N)] - H[y * N + ((x + N - 1) % N)]) * r.bump, dy = (H[((y + 1) % N) * N + x] - H[((y + N - 1) % N) * N + x]) * r.bump, l = Math.hypot(dx, dy, 1);
    normal[i * 4] = (-dx / l * 0.5 + 0.5) * 255; normal[i * 4 + 1] = (-dy / l * 0.5 + 0.5) * 255; normal[i * 4 + 2] = (1 / l * 0.5 + 0.5) * 255; normal[i * 4 + 3] = 255;
  }
  const tex = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d, N, N);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
    return t;
  };
  const out = { map: tex(color), normalMap: tex(normal), roughnessMap: tex(rough) };
  cache.set(kind, out);
  return out;
}

export const tileSize = (k: Surface) => RECIPES[k].size;
const mats = new Map<string, THREE.MeshStandardMaterial>();

/** A material whose textures are laid out in metres: geometry carries metre coordinates in its uv. */
export function surface(kind: Surface, color: string): THREE.MeshStandardMaterial {
  const key = kind + color;
  let m = mats.get(key);
  if (!m) {
    const r = RECIPES[kind];
    // The tone maps are stored linear, so the chosen colour comes through as chosen.
    m = new THREE.MeshStandardMaterial({ ...paint(kind), color: new THREE.Color(color).multiplyScalar(2.1), metalness: r.metal ?? 0, roughness: 1, normalScale: new THREE.Vector2(1, 1) });
    m.userData.tile = r.size;
    if (kind === 'water') { m.roughness = 0.6; m.transparent = true; m.opacity = 0.92; }
    mats.set(key, m);
  }
  return m;
}
const plains = new Map<string, THREE.MeshStandardMaterial>();
export function plain(color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}): THREE.MeshStandardMaterial {
  const key = color + JSON.stringify(o);
  let m = plains.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o }); plains.set(key, m); }
  return m;
}
