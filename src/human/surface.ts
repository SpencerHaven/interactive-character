/** Catmull-Clark subdivision of the base mesh, so faces and shoulders have smooth outlines instead of facets. */
export interface Source { p: Float32Array; uvs: ArrayLike<number>; skinIndex: Uint8Array; skinWeight: Float32Array }

export interface Surface extends Source {
  /** (vertex, uv) quads. */
  faces: Uint32Array;
  /** Carries per-base-vertex offsets (three numbers each) onto this surface. */
  carry(d: Float32Array): Float32Array;
}

export function smoothSurface(src: Source, faces: ArrayLike<number>): Surface {
  const nF = faces.length / 8;
  const local = new Map<number, number>(), old: number[] = [];
  const loc = (v: number) => {
    let i = local.get(v);
    if (i === undefined) { i = old.length; local.set(v, i); old.push(v); }
    return i;
  };
  const q = new Uint32Array(nF * 4);
  for (let f = 0; f < nF; f++) for (let k = 0; k < 4; k++) q[f * 4 + k] = loc(faces[f * 8 + k * 2]);
  const nV = old.length;

  // Edges, keyed by their two vertices.
  const edgeId = new Map<number, number>(), ea: number[] = [], eb: number[] = [], ef: number[][] = [];
  const faceEdges = new Uint32Array(nF * 4);
  for (let f = 0; f < nF; f++) for (let k = 0; k < 4; k++) {
    const a = q[f * 4 + k], b = q[f * 4 + ((k + 1) & 3)];
    const key = a < b ? a * nV + b : b * nV + a;
    let e = edgeId.get(key);
    if (e === undefined) { e = ea.length; edgeId.set(key, e); ea.push(a); eb.push(b); ef.push([]); }
    ef[e].push(f);
    faceEdges[f * 4 + k] = e;
  }
  const nE = ea.length, total = nV + nE + nF;

  // Every new vertex is a weighted sum of old ones; keeping the weights lets any other quantity follow the same rule.
  const vFaces: number[][] = Array.from({ length: nV }, () => []), vEdges: number[][] = Array.from({ length: nV }, () => []);
  for (let f = 0; f < nF; f++) for (let k = 0; k < 4; k++) vFaces[q[f * 4 + k]].push(f);
  for (let e = 0; e < nE; e++) { vEdges[ea[e]].push(e); vEdges[eb[e]].push(e); }
  const start = new Uint32Array(total + 1), idx: number[] = [], w: number[] = [];
  const row = new Map<number, number>();
  const add = (v: number, x: number) => row.set(v, (row.get(v) ?? 0) + x);
  const addFace = (f: number, x: number) => { for (let k = 0; k < 4; k++) add(q[f * 4 + k], x / 4); };
  const flush = (i: number) => {
    for (const [v, x] of row) { idx.push(old[v]); w.push(x); }
    row.clear();
    start[i + 1] = idx.length;
  };
  for (let v = 0; v < nV; v++) {
    const border = vEdges[v].filter((e) => ef[e].length === 1);
    if (border.length >= 2) {
      add(v, 0.75);
      for (const e of border.slice(0, 2)) add(ea[e] === v ? eb[e] : ea[e], 0.125);
    } else {
      const n = vEdges[v].length, m = vFaces[v].length;
      for (const f of vFaces[v]) addFace(f, 1 / (m * n));
      for (const e of vEdges[v]) { add(ea[e], 1 / (n * n)); add(eb[e], 1 / (n * n)); }
      add(v, (n - 3) / n);
    }
    flush(v);
  }
  for (let e = 0; e < nE; e++) {
    if (ef[e].length === 2) { add(ea[e], 0.25); add(eb[e], 0.25); for (const f of ef[e]) addFace(f, 0.25); }
    else { add(ea[e], 0.5); add(eb[e], 0.5); }
    flush(nV + e);
  }
  for (let f = 0; f < nF; f++) { addFace(f, 1); flush(nV + nE + f); }

  const carry = (d: Float32Array) => {
    const out = new Float32Array(total * 3);
    for (let i = 0; i < total; i++) {
      let x = 0, y = 0, z = 0;
      for (let k = start[i]; k < start[i + 1]; k++) {
        const v = idx[k] * 3;
        x += d[v] * w[k]; y += d[v + 1] * w[k]; z += d[v + 2] * w[k];
      }
      out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
    }
    return out;
  };

  const skinIndex = new Uint8Array(total * 4), skinWeight = new Float32Array(total * 4);
  for (let i = 0; i < total; i++) {
    const m = new Map<number, number>();
    for (let k = start[i]; k < start[i + 1]; k++) for (let j = 0; j < 4; j++) {
      const b = src.skinIndex[idx[k] * 4 + j], x = src.skinWeight[idx[k] * 4 + j] * w[k];
      if (x) m.set(b, (m.get(b) ?? 0) + x);
    }
    const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((s, x) => s + x[1], 0) || 1;
    top.forEach(([b, x], j) => { skinIndex[i * 4 + j] = b; skinWeight[i * 4 + j] = x / sum; });
  }

  // Texture coordinates subdivide face by face, so seams stay where they are.
  const uvs: number[] = [], out = new Uint32Array(nF * 32), uvId = new Map<string, number>();
  const uv = (key: string, a: number[]) => {
    let i = uvId.get(key);
    if (i === undefined) {
      i = uvs.length / 2; uvId.set(key, i);
      let u = 0, v = 0;
      for (const t of a) { u += src.uvs[t * 2]; v += src.uvs[t * 2 + 1]; }
      uvs.push(u / a.length, v / a.length);
    }
    return i;
  };
  for (let f = 0; f < nF; f++) {
    const t = [0, 1, 2, 3].map((k) => faces[f * 8 + k * 2 + 1]);
    const c = uv(`f${f}`, t);
    const mid = t.map((a, k) => { const b = t[(k + 1) & 3]; return uv(a < b ? `${a},${b}` : `${b},${a}`, [a, b]); });
    for (let k = 0; k < 4; k++) {
      const prev = (k + 3) & 3;
      out.set([q[f * 4 + k], uv(`${t[k]}`, [t[k]]), nV + faceEdges[f * 4 + k], mid[k], nV + nE + f, c,
        nV + faceEdges[f * 4 + prev], mid[prev]], f * 32 + k * 8);
    }
  }
  return { p: carry(src.p), uvs: Float32Array.from(uvs), skinIndex, skinWeight, faces: out, carry };
}
