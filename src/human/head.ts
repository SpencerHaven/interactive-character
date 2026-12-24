/** Hats, hoods, veils, crowns and glasses. Everything here is rigid and hangs from the head bone, in decimetres. */
import * as THREE from 'three';
import type { Look } from '../../shared/spec';
import type { Body } from './body';
import { clothMaterial, clothShadow, type ClothOptions } from './cloth';
import { lerp, smooth, TAU, type V3 } from './drape';
import { fitGeometry, S } from './mesh';
import { loadTexture } from './materials';
import { loadIndex, loadPack } from './pack';

type Type = Look['headwear']['type'];
/** What each kind of headwear does to the hair beneath it. */
export function hairUnder(type: Type): 'none' | 'covers' | 'cap' {
  if (['none', 'laurel', 'diadem', 'crown', 'feather_headdress'].includes(type)) return 'none';
  return ['hood_up', 'turban', 'veil', 'wimple', 'headscarf', 'coif', 'nemes', 'helmet'].includes(type) ? 'covers' : 'cap';
}

/** Size of the head: half-widths at the brim, its centre, brow line and crown. */
function measure(body: Body) {
  const b = body.base.positions, p = body.p;
  const m = { w: 0, front: -9, back: 9, top: -9, brow: 0, eye: body.joint(body.base.eyeJoints.eyeL)[1] };
  for (let f = 0; f < body.base.body.length; f += 2) {
    const v = body.base.body[f] * 3, y = b[v + 1];
    if (y > 7.75 && y < 8.1) { m.w = Math.max(m.w, Math.abs(p[v])); m.front = Math.max(m.front, p[v + 2]); m.back = Math.min(m.back, p[v + 2]); }
    if (y > 7) m.top = Math.max(m.top, p[v + 1]);
  }
  return { ...m, z: (m.front + m.back) / 2, d: (m.front - m.back) / 2, h: m.top - m.eye };
}

export async function headwear(look: Look, body: Body): Promise<THREE.Object3D[]> {
  const out: THREE.Object3D[] = [], h = measure(body), t = look.headwear;
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, cut = true) => {
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('cut')) g.setAttribute('cut', new THREE.BufferAttribute(new Float32Array(n).fill(9), 1));
    if (!g.getAttribute('pat')) { const uv = g.getAttribute('uv'); g.setAttribute('pat', new THREE.BufferAttribute(Float32Array.from(uv ? uv.array : new Float32Array(n * 2), (x) => x * 6), 2)); }
    g.scale(S, S, S);
    const o = new THREE.Mesh(g, m);
    if (cut) o.customDepthMaterial = clothShadow();
    o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
    out.push(o);
    return o;
  };
  const cloth = (o: Partial<ClothOptions> = {}) => clothMaterial({ color: t.color, color2: t.color2, fabric: 'wool', creases: 0.4, ...o });
  const metal = (color = t.color) => clothMaterial({ color, fabric: 'metal' });

  /** A surface from a grid of points, seen from outside. */
  const grid = (nu: number, nv: number, closed: boolean, at: (u: number, v: number) => V3, m: THREE.Material, cutAt?: (u: number, v: number) => number, flip = false, turn = false) => {
    const cols = nu + 1, pos: number[] = [], pat: number[] = [], cut: number[] = [], ix: number[] = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { pos.push(...at(closed && i === nu ? 0 : i / nu, j / nv)); turn ? pat.push(j / nv * 4, i / nu * 2) : pat.push(i / nu * 6, j / nv * 4); cut.push(cutAt?.(i / nu, j / nv) ?? 9); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = j * cols + i, b = a + 1, c = a + cols, d = c + 1; flip ? ix.push(a, b, c, b, d, c) : ix.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('pat', new THREE.Float32BufferAttribute(pat, 2)); g.setAttribute('cut', new THREE.Float32BufferAttribute(cut, 1));
    g.setIndex(ix); g.computeVertexNormals();
    if (closed) { const n = g.getAttribute('normal'); for (let j = 0; j <= nv; j++) { const a = j * cols, b = a + nu; const v = new THREE.Vector3().fromBufferAttribute(n, a).add(new THREE.Vector3().fromBufferAttribute(n, b)).normalize(); n.setXYZ(a, v.x, v.y, v.z); n.setXYZ(b, v.x, v.y, v.z); } }
    return mesh(g, m);
  };
  const line = h.eye + h.h * 0.45;
  /** A hat turned on an oval lathe. Profile points are (radius as a multiple of the head, height above the hat line). */
  const lathe = (profile: [number, number][], m: THREE.Material, o: { y?: number; tilt?: number; shape?: (a: number, r: number, y: number) => V3 | undefined; back?: number } = {}) => {
    const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)), false, 'centripetal', 0.4);
    const pts = curve.getPoints(56), y0 = o.y ?? line, tilt = o.tilt ?? 0.09;
    return grid(80, 56, true, (u, v) => {
      const a = u * TAU, { x: r, y } = pts[Math.round(v * 56)];
      const s = o.shape?.(a, r, y);
      const q: V3 = s ?? [Math.sin(a) * r * (h.w + 0.07), y, Math.cos(a) * r * (h.d + 0.07)];
      return [q[0], y0 + q[1] * Math.cos(tilt) + q[2] * Math.sin(tilt), h.z + q[2] * Math.cos(tilt) - q[1] * Math.sin(tilt) + (o.back ?? 0)];
    }, m, undefined, true);
  };
  const band = (m: THREE.Material, height = 0.3, r = 1.03, y = 0, tilt = 0.09) => lathe([[r, y], [r + 0.015, y + 0.02], [r + 0.01, y + height * 0.5], [r, y + height]], m, { tilt });
  const K = (h.top - line) + 0.1;
  /** Cloth round the head with an opening for the face. */
  const hood = (m: THREE.Material, o: { open: number; gap: number; down: number; back?: number; tall?: number; peak?: number; under?: boolean; folds?: number }) => {
    const c: V3 = [0, h.eye + 0.05, h.z - 0.02], up = h.top - c[1];
    return grid(120, 56, true, (u, v) => {
      const f = u * TAU, pol = lerp(o.open, Math.PI, Math.pow(v, 0.9)), sp = Math.sin(pol), cp = Math.cos(pol);
      const x = Math.sin(f) * sp, y = Math.cos(f) * sp, z = cp;
      const low = smooth(0.1, -0.9, y), wave = (o.folds ?? 0.5) * 0.05 * Math.sin(f * 9 + v * 5) * v;
      const R = [h.w + 0.13 + o.gap + wave + low * 0.25, y > 0 ? up + 0.12 + o.gap * (o.tall ?? 1) : (o.under ? 1.15 : o.down), h.d + 0.12 + o.gap + (z < 0 ? (o.back ?? 0) + (o.peak ?? 0) * smooth(0.2, 1, -z) : 0)];
      const q: V3 = [c[0] + x * R[0], c[1] + y * R[1], c[2] + z * R[2]];
      // The rim stands forward of the brow and turns in a little.
      if (v < 0.06) { const k = 1 - 0.035 * (1 - v / 0.06); q[0] *= k; q[1] = c[1] + (q[1] - c[1]) * k; }
      return q;
    }, m, undefined, true);
  };

  switch (t.type) {
    case 'none': break;
    case 'hood_up': hood(cloth({ creases: 0.8 }), { open: 0.95, gap: 0.22, down: 1.75, peak: 0.5, tall: 1.3 }); break;
    case 'coif': hood(cloth({ fabric: 'linen' }), { open: 0.98, gap: 0.0, down: 1.1, under: true, folds: 0.3 }); break;
    case 'wimple': hood(cloth({ fabric: 'linen', color: t.color }), { open: 0.86, gap: 0.03, down: 1.75, folds: 0.6 });
      if (t.color2 !== t.color) hood(cloth({ color: t.color2 }), { open: 1.35, gap: 0.12, down: 1.9, back: 0.1 }); break;
    case 'veil': hood(cloth({ fabric: 'linen' }), { open: 1.32, gap: 0.09, down: 2.1, back: 0.12, folds: 1 }); break;
    case 'headscarf': hood(cloth({ fabric: 'cotton', pattern: 'plain' }), { open: 1.02, gap: 0.04, down: 1.25, folds: 0.7 }); break;
    case 'nemes': hood(cloth({ fabric: 'linen', pattern: 'stripes' }), { open: 1.28, gap: 0.12, down: 1.7, back: 0.1, folds: 0 }); band(metal(t.color2), 0.2, 1.08, -0.08);
      for (const s of [1, -1]) grid(10, 24, false, (u, v) => [s * (h.w + 0.1 + (u - 0.5) * 0.65 * (0.8 + v * 0.3) - v * 0.18), h.eye - 0.3 - v * 2.2, h.z + 0.55 + v * 0.55 + 0.1 * Math.sin(u * Math.PI)], cloth({ fabric: 'linen', pattern: 'stripes' }), undefined, false, true);
      break;
    case 'skullcap': lathe([[1.0, 0.18], [0.98, 0.35], [0.85, K * 0.75], [0.5, K * 0.99], [0.01, K * 1.04]], cloth(), { tilt: 0.25 }); break;
    case 'crown': band(metal(), 0.42, 1.04, 0.05);
      for (let i = 0; i < 8; i++) { const a = i / 8 * TAU, g = new THREE.ConeGeometry(0.15, 0.42, 4); g.scale(1, 1, 0.35); g.rotateY(a); g.translate(Math.sin(a) * (h.w + 0.12), line + 0.66 + Math.cos(a) * h.d * 0.09, h.z + Math.cos(a) * (h.d + 0.12)); mesh(g, metal());
        const j = new THREE.SphereGeometry(0.07, 12, 8); j.translate(Math.sin(a) * (h.w + 0.15), line + 0.27 + Math.cos(a) * h.d * 0.09, h.z + Math.cos(a) * (h.d + 0.15)); mesh(j, clothMaterial({ color: t.color2, fabric: 'silk', creases: 0 })); }
      break;
    case 'diadem': band(metal(), 0.13, 1.05, 0.12); { const j = new THREE.SphereGeometry(0.1, 14, 10); j.translate(0, line + 0.25, h.front + 0.14); mesh(j, clothMaterial({ color: t.color2, fabric: 'silk', creases: 0 })); } break;
    case 'laurel': for (const s of [1, -1]) for (let i = 0; i < 15; i++) for (const k of [0, 1]) {
      const a = s * (0.12 + i / 15 * 2.6), g = new THREE.SphereGeometry(0.2, 8, 6); g.scale(0.42, 0.14, 1.1);
      g.rotateX(k ? 0.55 : -0.35); g.rotateY(a + s * (Math.PI / 2) * -1 + s * (k ? 0.35 : -0.2));
      g.translate(Math.sin(a) * (h.w + 0.14), line + 0.12 + k * 0.1 + Math.cos(a) * h.d * 0.12, h.z + Math.cos(a) * (h.d + 0.14)); mesh(g, clothMaterial({ color: t.color, fabric: t.color === '#3b3027' ? 'silk' : 'leather', creases: 0 }));
    } break;
    case 'turban':
      lathe([[1.0, 0], [0.98, K * 0.7], [0.5, K * 1.1], [0.01, K * 1.14]], cloth({ fabric: 'cotton', creases: 1 }), { tilt: 0.12 });
      for (let k = 0; k < 7; k++) { const tw = (k % 2 ? 1 : -1) * 0.32, y = 0.08 + k * 0.13, R = 1.06 + 0.12 * Math.sin((k / 6) * Math.PI) - k * 0.035;
        grid(90, 14, true, (u, v) => { const a = u * TAU, b = v * TAU, r = 0.2 * (1 + 0.12 * Math.sin(a * 7 + k)); return [Math.sin(a) * ((h.w + 0.1) * R + Math.cos(b) * r), line + y + Math.sin(b) * r * 0.85 + tw * 0.45 * Math.sin(a + k * 0.8) + 0.1 * Math.cos(a), h.z + Math.cos(a) * ((h.d + 0.1) * R + Math.cos(b) * r)]; }, cloth({ fabric: 'cotton', creases: 1 }), undefined, true); }
      break;
    case 'beret': lathe([[1.0, 0.05], [1.05, 0.2], [1.42, 0.42], [1.35, 0.66], [0.7, 0.8], [0.01, 0.8]], cloth({ creases: 0.7 }), { back: -0.1, shape: (a, r, y) => [Math.sin(a) * r * h.w + (y > 0.3 ? 0.16 : 0), y - (y > 0.3 ? 0.16 * Math.sin(a) : 0), Math.cos(a) * r * h.d] }); break;
    case 'scholar_hat': lathe([[1.0, 0], [1.02, 0.3], [1.1, 0.55], [1.22, 0.75], [0.9, 0.92], [0.01, 0.92]], cloth({ fabric: 'velvet' }), { shape: (a, r, y) => { const k = y > 0.5 ? 1 + 0.12 * Math.abs(Math.cos(a * 2)) : 1; return [Math.sin(a) * r * k * (h.w + 0.07), y, Math.cos(a) * r * k * (h.d + 0.07)]; } }); break;
    case 'flat_cap': lathe([[1.0, 0], [1.08, 0.15], [1.22, 0.34], [1.05, 0.62], [0.01, 0.74]], cloth(), { tilt: 0.02 });
      grid(24, 6, false, (u, v) => { const a = (u - 0.5) * 1.9; return [Math.sin(a) * (h.w + 0.1) * (1 + v * 0.14), line + 0.12 - v * 0.18, h.z + Math.cos(a) * (h.d + 0.1 + v * 0.55)]; }, cloth(), undefined, false); break;
    case 'top_hat': case 'bowler': case 'wide_brim': {
      const m = cloth({ fabric: t.type === 'top_hat' ? 'silk' : 'wool', creases: 0 });
      const crown: [number, number][] = t.type === 'top_hat' ? [[1.0, 0.03], [0.98, 0.6], [1.0, 1.35], [1.03, 1.5], [0.97, 1.53], [0.01, 1.53]] : [[1.0, 0.03], [1.0, 0.4], [0.94, 0.75], [0.7, 0.98], [0.01, 1.06]];
      const wide = t.type === 'wide_brim' ? 2.05 : 1.38, rise = t.type === 'wide_brim' ? 0.05 : 0.2;
      lathe([[wide, rise], [wide * 1.01, rise + 0.03], [wide * 0.92, 0.05], [1.12, 0], ...crown], m, { shape: (a, r, y) => { const e = smooth(1.05, wide, r); return [Math.sin(a) * r * (h.w + 0.07), y + e * 0.16 * Math.abs(Math.sin(a)) - e * 0.08 * Math.abs(Math.cos(a)), Math.cos(a) * r * (h.d + 0.07)]; } });
      band(cloth({ color: t.color2, fabric: 'silk', creases: 0 }), 0.24, 1.02, 0.05); break;
    }
    case 'tricorn': case 'bicorne': {
      const n = t.type === 'tricorn' ? 3 : 2, m = cloth({ creases: 0.2 });
      lathe([[1.0, 0.03], [1.0, 0.45], [0.85, 0.85], [0.01, 0.98]], m);
      grid(120, 16, true, (u, v) => {
        const a = u * TAU, corner = n === 3 ? Math.pow(Math.abs(Math.cos(a * 1.5)), 1.4) : Math.pow(Math.abs(Math.sin(a)), 1.6);
        const r = 1 + v * lerp(0.3, n === 3 ? 0.95 : 1.1, corner), up = v * lerp(n === 3 ? 0.95 : 1.25, 0.28, corner);
        return [Math.sin(a) * r * (h.w + 0.08), line + up + Math.cos(a) * 0.1, h.z + Math.cos(a) * r * (h.d + 0.08)];
      }, cloth({ creases: 0.2, trim: 0.09 }), (_, v) => (1 - v) * 1.0 + 0.001, true); break;
    }
    case 'fedora': {
      const [index, pack] = await Promise.all([loadIndex(), loadPack('fit/hat_fedora01.bin')]), maps = index.fit.hat_fedora01;
      const g = fitGeometry(body, pack).geometry; g.deleteAttribute('skinIndex'); g.deleteAttribute('skinWeight'); g.scale(10, 10, 10);
      const [map, normalMap] = await Promise.all([loadTexture(maps.map!), loadTexture(maps.normal!, false)]);
      mesh(g, new THREE.MeshPhysicalMaterial({ map, normalMap, color: new THREE.Color(t.color).lerp(new THREE.Color('#ffffff'), 0.25), roughness: 0.85, side: THREE.DoubleSide }), false); break;
    }
    case 'fur_hat': lathe([[1.0, -0.12], [1.2, 0.0], [1.26, 0.35], [1.2, 0.8], [0.9, 1.0], [0.01, 1.02]], cloth({ fabric: 'fur' })); break;
    case 'pillbox': lathe([[1.0, 0.1], [1.01, 0.6], [0.95, 0.68], [0.01, 0.68]], cloth({ pattern: 'trim', trim: 0.1 })); band(cloth({ color: t.color2, fabric: 'silk' }), 0.12, 1.03, 0.1); break;
    case 'phrygian': lathe([[1.0, 0], [1.05, 0.35], [0.95, 0.85], [0.6, 1.25], [0.3, 1.42], [0.01, 1.45]], cloth({ creases: 1 }), { shape: (a, r, y) => { const k = smooth(0.7, 1.45, y); return [Math.sin(a) * r * h.w * 1.08, y - k * 0.2, Math.cos(a) * r * h.d * 1.08 + k * 0.75]; } }); break;
    case 'bandana': lathe([[1.0, 0], [1.02, 0.3], [0.88, K * 0.75], [0.5, K], [0.01, K * 1.05]], cloth({ fabric: 'cotton', creases: 1 })); break;
    case 'mitre': grid(80, 30, true, (u, v) => { const a = u * TAU, peak = 1.15 + 0.95 * Math.pow(Math.abs(Math.cos(a)), 0.8); return [Math.sin(a) * (h.w + 0.1) * (1 + 0.12 * Math.sin(v * Math.PI)) , line + v * peak, h.z + Math.cos(a) * (h.d + 0.1) * lerp(1, 0.42, v * v)]; }, cloth({ fabric: 'silk', pattern: 'trim', trim: 0.14 }), (_, v) => Math.min(1 - v, v) * 1.6 + 0.001, true);
      band(clothMaterial({ color: t.color2, fabric: 'silk' }), 0.2, 1.06, 0.02); break;
    case 'helmet': lathe([[1.1, -0.35], [1.1, 0], [1.08, 0.4], [0.9, K * 0.85], [0.5, K * 1.12], [0.01, K * 1.2]], metal(), { shape: (a, r, y) => (y < 0.05 && Math.cos(a) > 0.35 ? [Math.sin(a) * r * h.w * 1.1, Math.max(y, 0.05), Math.cos(a) * r * h.d * 1.12] : [Math.sin(a) * r * h.w * 1.1, y - (y < 0 && Math.cos(a) < 0 ? 0.4 : 0), Math.cos(a) * r * h.d * 1.12]) });
      grid(40, 10, false, (u, v) => { const a = lerp(1.2, -1.9, u); return [(v - 0.5) * 0.12, line + 0.1 + (K * 1.1 + 0.42 * Math.sin(v * Math.PI)) * Math.cos(a), h.z + (h.d * 1.12 + 0.42 * Math.sin(v * Math.PI)) * Math.sin(a)]; }, cloth({ color: t.color2, fabric: 'fur' })); break;
    case 'feather_headdress': band(cloth({ color: t.color2, pattern: 'embroidered' }), 0.32, 1.05, 0);
      for (let i = 0; i < 27; i++) { const a = lerp(-2.0, 2.0, i / 26), L = 1.9 + 0.35 * Math.cos(a), g = new THREE.PlaneGeometry(0.3, L, 4, 14), p = g.getAttribute('position');
        for (let j = 0; j < p.count; j++) { const y = p.getY(j) / L + 0.5, x = p.getX(j); p.setXYZ(j, x * (0.35 + 0.95 * Math.sin(Math.min(1, y * 1.05) * Math.PI * 0.86)), y * L, -y * y * 0.65 - Math.abs(x) * 0.25); }
        g.computeVertexNormals(); g.rotateY(a); g.translate(Math.sin(a) * (h.w + 0.12), line + 0.2, h.z + Math.cos(a) * (h.d + 0.12)); mesh(g, clothMaterial({ color: i % 9 === 4 ? t.color2 : t.color, fabric: 'silk', creases: 0.2 })); }
      break;
  }

  if (look.glasses !== 'none') {
    const [ex, ey, ez] = body.joint(body.base.eyeJoints.eyeL), m = clothMaterial({ color: look.glasses === 'square' ? '#1c1815' : '#b08d4a', fabric: look.glasses === 'square' ? 'leather' : 'metal' });
    const lens = new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.09, roughness: 0.02, envMapIntensity: 1.4, depthWrite: false });
    const z = ez + 0.42, rx = look.glasses === 'pince_nez' ? 0.19 : 0.235, ry = look.glasses === 'oval' ? 0.16 : look.glasses === 'square' ? 0.18 : rx, thick = look.glasses === 'square' ? 0.03 : 0.014;
    const pow = look.glasses === 'square' ? 0.45 : 1, bend = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), pow);
    const wire = (pts: V3[], closed = false) => mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), 60, thick, 8, closed), m);
    for (const s of [1, -1]) {
      const cx = s * Math.max(ex, 0.3), cy = ey - 0.03;
      wire(Array.from({ length: 24 }, (_, i) => { const a = i / 24 * TAU; return [cx + bend(Math.cos(a)) * rx, cy + bend(Math.sin(a)) * ry, z - Math.abs(cx + Math.cos(a) * rx) * 0.1] as V3; }), true);
      const g = new THREE.CircleGeometry(1, 32); g.scale(rx, ry, 1); g.translate(cx, cy, z - ex * 0.1); mesh(g, lens, false).castShadow = false;
      if (look.glasses !== 'pince_nez') wire([[cx + s * rx, cy + 0.03, z - 0.06], [s * (h.w + 0.02), cy + 0.05, z - 0.42], [s * (h.w + 0.04), cy + 0.03, 0.55], [s * (h.w + 0.0), cy - 0.2, 0.32]]);
    }
    wire([[-Math.max(ex, 0.3) + rx, ey, z], [0, ey + 0.07, z + 0.05], [Math.max(ex, 0.3) - rx, ey, z]]);
  }
  return out;
}
