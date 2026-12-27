// Converts the CC0 MakeHuman source data into the compact files under public/assets/human.
// You only need this to change which shapes, clothes or textures ship with the app:
//   node tools/build-assets.mjs <makehuman checkout> <mhdata dir (catalog.json, proxies, textures)> <facial targets dir>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [mhRoot, packRoot, faceDir] = process.argv.slice(2);
if (!faceDir) {
  console.error('usage: build-assets.mjs <makehuman> <mhdata> <face targets>');
  process.exit(1);
}
const DATA = path.join(mhRoot, 'makehuman/data');
const OUT = path.resolve(import.meta.dirname, '../public/assets/human');
fs.mkdirSync(path.join(OUT, 'fit'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'tex'), { recursive: true });

function writePack(file, meta, arrays) {
  const list = [];
  let offset = 0;
  for (const [name, a] of Object.entries(arrays)) {
    list.push({ name, type: a.constructor.name, offset, length: a.length });
    offset += (a.byteLength + 3) & ~3;
  }
  let head = Buffer.from(JSON.stringify({ meta, arrays: list }));
  head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 32)]);
  const body = Buffer.alloc(offset);
  Object.values(arrays).forEach((a, i) =>
    Buffer.from(a.buffer, a.byteOffset, a.byteLength).copy(body, list[i].offset));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  fs.writeFileSync(path.join(OUT, file), zlib.gzipSync(Buffer.concat([len, head, body]), { level: 9 }));
}

function readSourcePack(file) {
  let b = fs.readFileSync(file);
  if (b[0] === 0x1f) b = zlib.gunzipSync(b);
  const n = b.readUInt32LE(4);
  const head = JSON.parse(b.subarray(8, 8 + n).toString().replace(/\0+$/, ''));
  const start = 8 + n;
  const arrays = {};
  const types = { Uint32Array, Float32Array, Uint8Array, Uint16Array, Int16Array };
  for (const a of head.arrays) {
    const T = types[a.type];
    const s = start + a.offset;
    arrays[a.name] = new T(b.buffer.slice(b.byteOffset + s, b.byteOffset + s + a.length * T.BYTES_PER_ELEMENT));
  }
  return { meta: head.meta, arrays };
}

// ---- base mesh -------------------------------------------------------------------------------
const verts = [], uvs = [], groups = {};
let g = '';
for (const line of fs.readFileSync(path.join(DATA, '3dobjs/base.obj'), 'utf8').split('\n')) {
  const p = line.trim().split(/\s+/);
  if (p[0] === 'v') verts.push(+p[1], +p[2], +p[3]);
  else if (p[0] === 'vt') uvs.push(+p[1], +p[2]);
  else if (p[0] === 'g') g = p[1];
  else if (p[0] === 'f') {
    const c = p.slice(1).map((s) => s.split('/').map((x) => +x - 1));
    if (c.length === 3) c.push(c[2]);
    (groups[g] ??= []).push(...c.flatMap(([v, t]) => [v, t]));
  }
}

const skel = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/default.mhskel'), 'utf8'));
const FINGER = /^finger[1-5]-[1-3]\.[LR]$/;
const KEEP = new Set(['root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head']);
for (const s of ['L', 'R'])
  for (const b of ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist',
    'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot']) KEEP.add(`${b}.${s}`);
const kept = (b) => KEEP.has(b) || FINGER.test(b);
const up = (b) => { while (b && !kept(b)) b = skel.bones[b].parent; return b; };
const order = [];
const visit = (b) => {
  if (order.includes(b)) return;
  const parent = up(skel.bones[b].parent);
  if (parent) visit(parent);
  order.push(b);
};
Object.keys(skel.bones).filter(kept).forEach(visit);
const bones = order.map((name) => ({
  name,
  parent: skel.bones[name].parent ? order.indexOf(up(skel.bones[name].parent)) : -1,
  head: skel.joints[skel.bones[name].head],
  tail: skel.joints[skel.bones[name].tail],
}));

const nV = verts.length / 3;
const acc = Array.from({ length: nV }, () => new Map());
const mhw = JSON.parse(fs.readFileSync(path.join(DATA, 'rigs/default_weights.mhw'), 'utf8')).weights;
for (const [bone, list] of Object.entries(mhw)) {
  const target = order.indexOf(up(bone) ?? 'root');
  for (const [v, w] of list) acc[v].set(target, (acc[v].get(target) ?? 0) + w);
}
const skinIndex = new Uint8Array(nV * 4), skinWeight = new Float32Array(nV * 4);
acc.forEach((m, v) => {
  const top = [...m].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((s, [, w]) => s + w, 0) || 1;
  top.forEach(([b, w], i) => { skinIndex[v * 4 + i] = b; skinWeight[v * 4 + i] = w / sum; });
  if (!top.length) skinWeight[v * 4] = 1;
});
const eyeJoints = { eyeL: skel.joints['eye.L____head'], eyeR: skel.joints['eye.R____head'] };
writePack('base.bin', { bones, eyeJoints }, {
  positions: new Float32Array(verts), uvs: new Float32Array(uvs), skinIndex, skinWeight,
  body: new Uint32Array(groups.body), tights: new Uint32Array(groups['helper-tights']),
  skirt: new Uint32Array(groups['helper-skirt']),
});
console.log('bones', bones.length, 'verts', nV);

// ---- shape targets ---------------------------------------------------------------------------
function readTarget(file) {
  const idx = [], d = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const p = line.trim().split(/\s+/).map(Number);
    if (p.length < 4 || (!p[1] && !p[2] && !p[3])) continue;
    idx.push(p[0]);
    d.push(p[1], p[2], p[3]);
  }
  return { idx, d };
}
function packTargets(file, entries) {
  const table = {}, idx = [], val = [];
  for (const [name, src] of entries) {
    const t = readTarget(src);
    if (!t.idx.length) continue;
    let max = 0;
    for (const x of t.d) max = Math.max(max, Math.abs(x));
    const scale = max / 32767;
    table[name] = [idx.length, t.idx.length, scale];
    for (const i of t.idx) idx.push(i);
    for (const x of t.d) val.push(Math.round(x / scale));
  }
  writePack(file, { table }, { idx: Uint16Array.from(idx), val: Int16Array.from(val) });
  console.log(file, Object.keys(table).length, 'targets');
}
const T = path.join(DATA, 'targets');
const list = (dir) => fs.readdirSync(path.join(T, dir)).filter((f) => f.endsWith('.target'));
const macro = [];
for (const dir of ['macrodetails', 'macrodetails/height', 'macrodetails/proportions'])
  for (const f of list(dir)) {
    if (f.includes('baby')) continue;
    // Height and proportions barely depend on build, so the average build stands in for all nine.
    if (dir !== 'macrodetails' && !f.includes('averagemuscle-averageweight')) continue;
    macro.push([f.slice(0, -7), path.join(T, dir, f)]);
  }
packTargets('macro.bin', macro);
const detail = [];
for (const dir of ['head', 'forehead', 'eyebrows', 'neck', 'eyes', 'nose', 'mouth', 'ears', 'chin', 'cheek', 'torso', 'stomach', 'hip'])
  for (const f of list(dir)) if (!f.includes('pregnant')) detail.push([f.slice(0, -7), path.join(T, dir, f)]);
packTargets('detail.bin', detail);
packTargets('face.bin', fs.readdirSync(faceDir).filter((f) => f.endsWith('.target') && !f.startsWith('.'))
  .map((f) => [f.slice(0, -7), path.join(faceDir, f)]));

// ---- fitted meshes (eyes, teeth, brows, lashes, hair, clothes) and textures ---------------------
const catalog = JSON.parse(fs.readFileSync(path.join(packRoot, 'catalog.json'), 'utf8'));
const tex = (n) => { if (n) fs.copyFileSync(path.join(packRoot, 'textures', n), path.join(OUT, 'tex', n)); };
const index = { skins: {}, eyes: {}, fit: {} };
for (const s of catalog.skins) { index.skins[s.id] = s.material.bare; tex(s.material.bare); }
for (const e of catalog.eyes) { index.eyes[e.id] = e.material.diffuse; tex(e.material.diffuse); }
const fit = (id, file, material) => {
  const p = readSourcePack(path.join(packRoot, file));
  // Small vertex references fit in 16 bits.
  const { refs, weights, offsets, faceSizes, faceVerts, faceUVs, uvs: uv, deleteVerts } = p.arrays;
  writePack(`fit/${id}.bin`, { scale: p.meta.scale, zDepth: p.meta.zDepth }, {
    refs: Uint16Array.from(refs), weights, offsets, faceSizes, faceVerts: Uint16Array.from(faceVerts),
    faceUVs: Uint16Array.from(faceUVs), uvs: uv, deleteVerts: Uint16Array.from(deleteVerts),
  });
  const m = material ?? {};
  // Dyeable greyscale copies let one hairstyle or outfit take any colour.
  const map = m.solid ?? m.dye ?? m.diffuse;
  index.fit[id] = { map, normal: m.normal, natural: m.diffuse, alpha: m.alpha === 'mask', roughness: m.roughness };
  tex(map); tex(m.normal); if (/^(hat|outfit)/.test(id)) tex(m.diffuse); else index.fit[id].natural = undefined;
};
fit('eyes', catalog.eyeMesh);
fit('teeth', 'proxies/teeth_teeth_base.pack', catalog.teeth[0].material);
fit('tongue', catalog.tongue.file, catalog.tongue.material);
for (const id of ['eyebrow001', 'eyebrow003', 'eyebrow006', 'eyebrow009', 'eyebrow010', 'eyebrow012']) {
  const b = catalog.eyebrows.find((x) => x.id === id); fit(`brow_${id.slice(-3)}`, b.file, b.material);
}
for (const id of ['eyelashes01', 'eyelashes02']) {
  const b = catalog.eyelashes.find((x) => x.id === id); fit(id, b.file, b.material);
}
const HAIR = ['afro01', 'bob01', 'bob02', 'braid01', 'culturalibre_hair_02', 'elvs_reverse_french_braid_bun', 'long01',
  'ponytail01', 'rehmanpolanski_hair_bun_brown', 'short01', 'short02', 'short03', 'short04'];
for (const id of HAIR) { const h = catalog.hair.find((x) => x.id === id); fit(`hair_${id}`, h.file, h.material); }
const OUTFITS = ['aethelraed_flapper_dress', 'female_elegantsuit01', 'male_elegantsuit01', 'male_casualsuit04', 'mindfront_kimono',
  'toigo_bodice_dress_with_lace_ruffle_skirt', 'toigo_male_double-breasted_suit', 'toigo_suit_with_dinner_jacket',
  'toigo_suit_with_jacket_and_bowtie', 'wdg_mycenaean_tunic'];
for (const id of OUTFITS) { const o = catalog.outfits.find((x) => x.id === id); fit(`outfit_${id}`, o.file, o.material); }
fit('hat_fedora01', catalog.hats[0].file, catalog.hats[0].material);
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index));
