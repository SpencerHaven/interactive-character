/** Assembles a complete person: body, face, eyes, hair and clothes on one skeleton. */
import * as THREE from 'three';
import type { Look } from '../../shared/spec';
import { solveBody, type Body } from './body';
import { faceMorphs, fitGeometry, quadNormals, S, surfaceGeometry, type Built, type FaceMorphs } from './mesh';
import { smoothSurface } from './surface';
import { dress } from './clothes';
import { AXIS_Z } from './drape';
import { growHair, type HairSet } from './hair';
import { hairUnder, headwear } from './head';
import { eyeMaterials, loadTexture, skinMaterial } from './materials';
import { loadIndex, loadPack, type Pack } from './pack';

export interface Human {
  root: THREE.Group;
  bones: Map<string, THREE.Bone>;
  /** Bind-pose position of each bone, metres, in the root's space. */
  rest: Map<string, THREE.Vector3>;
  eyes: THREE.Object3D[];
  body: Body;
  /** Height of the eyes and top of the head above the floor, metres. */
  eyeY: number; topY: number;
  /** Front of the clothed belly and chest, metres. */
  belly: number; chest: number;
  setFace(weights: Record<string, number>): void;
  /** Lets the clothes fall into place on the body as it now stands. */
  settle(): void;
  dispose(): void;
}

export async function buildHuman(look: Look): Promise<Human> {
  const body = await solveBody(look);
  const { base, p } = body;
  const [index, eyesPack, teethPack, tonguePack, lashPack] = await Promise.all([
    loadIndex(), loadPack('fit/eyes.bin'), loadPack('fit/teeth.bin'), loadPack('fit/tongue.bin'), loadPack('fit/eyelashes01.bin')]);

  let floor = Infinity;
  for (let f = 0; f < base.body.length; f += 2) floor = Math.min(floor, p[base.body[f] * 3 + 1]);
  const root = new THREE.Group();
  const lift = -floor * S;

  // Bones sit at their joints with no rotation of their own, so every rotation is in plain body axes.
  const bones = new Map<string, THREE.Bone>(), rest = new Map<string, THREE.Vector3>();
  const list = base.bones.map((d) => {
    const b = new THREE.Bone();
    b.name = d.name;
    const h = body.joint(d.head);
    const at = new THREE.Vector3(h[0] * S, h[1] * S, h[2] * S);
    rest.set(d.name, at);
    b.position.copy(at);
    if (d.parent >= 0) b.position.sub(rest.get(base.bones[d.parent].name)!);
    bones.set(d.name, b);
    return b;
  });
  base.bones.forEach((d, i) => { if (d.parent >= 0) list[d.parent].add(list[i]); });
  const frame = new THREE.Group();
  frame.position.y = lift;
  frame.add(list[0]);
  root.add(frame);
  frame.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list, list.map((b) => new THREE.Matrix4().makeTranslation(rest.get(b.name)!).invert()));

  const morphs = faceMorphs(body);
  const meshes: THREE.SkinnedMesh[] = [];
  const faceMeshes: THREE.SkinnedMesh[] = [];
  const add = (g: THREE.BufferGeometry, m: THREE.Material, face = false) => {
    const mesh = new THREE.SkinnedMesh(g, m);
    mesh.bind(skeleton, new THREE.Matrix4());
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    frame.add(mesh);
    meshes.push(mesh);
    if (face) { mesh.updateMorphTargets(); faceMeshes.push(mesh); }
    return mesh;
  };

  const [skin, wardrobe] = await Promise.all([skinMaterial(look), dress(look, body)]);
  for (const c of wardrobe.pieces) { const m = add(c.geometry, c.material); if (c.depth) m.customDepthMaterial = c.depth; }
  const { head, rest: torso } = splitHead(body, morphs, wardrobe.hides());
  // One smooth surface shares its normals across both pieces, so no seam shows where they meet.
  const whole = smoothSurface({ ...base, p }, [...head, ...torso]);
  const normals = quadNormals(whole.p, whole.faces, 8, 2);
  const cut = (head.length / 8) * 32;
  const hair = growHair(look, body, whole, normals, morphs, hairUnder(look.headwear.type));
  const headBone = bones.get('head')!, headAt = rest.get('head')!;
  for (const o of [...hair.scalp, ...(hair.face ? [hair.face.mesh] : []), ...await headwear(look, body)]) {
    o.position.copy(headAt).negate();
    headBone.add(o);
  }
  const face = surfaceGeometry({ ...whole, faces: whole.faces.subarray(0, cut) }, morphs, normals);
  shadeSkin(face, hair, look);
  skin.vertexColors = true;
  add(face.geometry, skin, true);
  const below = surfaceGeometry({ ...whole, faces: whole.faces.subarray(cut) }, undefined, normals);
  shadeSkin(below, hair, look);
  add(below.geometry, skin);

  const eyeMap = await loadTexture(index.eyes[look.eyes] ?? index.eyes.brown);
  const eyeMeshes = eyeballs(body, eyesPack, eyeMap, look);
  for (const e of eyeMeshes) bones.get('head')!.add(e);

  const teeth = add(fitGeometry(body, teethPack, morphs).geometry, new THREE.MeshPhysicalMaterial({
    map: await loadTexture(index.fit.teeth.map!), color: '#c9bfb0', roughness: 0.35, alphaTest: 0.4 }), true);
  const tongue = add(fitGeometry(body, tonguePack, morphs).geometry, new THREE.MeshPhysicalMaterial({
    map: await loadTexture(index.fit.tongue.map!), color: '#b08080', roughness: 0.45 }), true);
  teeth.castShadow = tongue.castShadow = false;
  const lashes = add(fitGeometry(body, lashPack, morphs).geometry, new THREE.MeshStandardMaterial({
    map: await loadTexture(index.fit.eyelashes01.map!), color: '#1e1510', alphaTest: 0.08, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, roughness: 0.9 }), true);
  lashes.castShadow = false;

  const eyeY = (body.joint(base.eyeJoints.eyeL)[1]) * S + lift;
  let top = -Infinity;
  for (let f = 0; f < base.body.length; f += 2) top = Math.max(top, p[base.body[f] * 3 + 1]);

  const at = new Map(morphs.names.map((n, i) => [n, i]));
  return {
    root, bones, rest, eyes: eyeMeshes, body, eyeY, topY: top * S + lift,
    belly: (AXIS_Z + wardrobe.inner.at(0, wardrobe.y(2.6))) * S, chest: (AXIS_Z + wardrobe.inner.at(0, wardrobe.y(4.2))) * S,
    settle() {
      root.updateMatrixWorld(true);
      wardrobe.settle(list, skeleton.boneInverses, frame);
    },
    setFace(w) {
      hair.face?.follow!(w);
      for (const m of faceMeshes) {
        m.morphTargetInfluences!.fill(0);
        for (const [n, v] of Object.entries(w)) { const i = at.get(n); if (i !== undefined) m.morphTargetInfluences![i] = v; }
      }
    },
    dispose() {
      root.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; m.geometry.dispose(); for (const x of [m.material, m.customDepthMaterial].flat()) x?.dispose(); });
      skeleton.dispose();
    },
  };
}

/** Colours the skin where hair roots show through and where blood lies close beneath, and marks where it shines. */
function shadeSkin(built: Built, { tint, flush, oil }: HairSet, look: Look) {
  const c = new Float32Array(built.source.length * 3), shine = new Float32Array(built.source.length);
  const tone = new THREE.Color(look.hair.style === 'bald' ? look.beard.color : look.hair.color).lerp(new THREE.Color('#b9b2a8'), look.hair.grey * 0.6);
  built.source.forEach((v, i) => {
    const t = tint[v], f = flush[v]; shine[i] = oil[v];
    c[i * 3] = 1 - t + t * (0.25 + tone.r * 0.6); c[i * 3] *= 1 + 0.04 * f; c[i * 3 + 1] = 1 - t + t * (0.25 + tone.g * 0.6); c[i * 3 + 1] *= 1 - 0.15 * f; c[i * 3 + 2] = 1 - t + t * (0.25 + tone.b * 0.6); c[i * 3 + 2] *= 1 - 0.13 * f;
  });
  built.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3)); built.geometry.setAttribute('oil', new THREE.BufferAttribute(shine, 1));
}

/** Faces that move with the expression, apart from those that never do: only the first kind needs morph targets. */
function splitHead(body: Body, morphs: FaceMorphs, hidden: Uint8Array) {
  const moves = new Uint8Array(body.p.length / 3);
  for (const d of morphs.deltas) for (let i = 0; i < d.length; i++) if (d[i]) moves[(i / 3) | 0] = 1;
  const head: number[] = [], rest: number[] = [];
  const f = body.base.body;
  for (let i = 0; i < f.length; i += 8) {
    if (hidden[f[i]] && hidden[f[i + 2]] && hidden[f[i + 4]] && hidden[f[i + 6]]) continue;
    const into = moves[f[i]] || moves[f[i + 2]] || moves[f[i + 4]] || moves[f[i + 6]] ? head : rest;
    for (let k = 0; k < 8; k++) into.push(f[i + k]);
  }
  return { head, rest };
}

/** The two eyes as separate objects centred on their pivots, hung from the head bone, so they can turn. */
function eyeballs(body: Body, pack: Pack, map: THREE.Texture, look: Look): THREE.Object3D[] {
  const { geometry: g } = fitGeometry(body, pack);
  const pos = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv'), idx = g.getIndex()!;
  const { ball, cornea } = eyeMaterials(map, look.eyes);
  const head = body.bone('head').head;
  return [1, -1].map((side) => {
    const inner: number[] = [], outer: number[] = [];
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < idx.count; i += 3) {
      const j = idx.getX(i);
      if (Math.sign(pos.getX(j)) !== side) continue;
      // The clear cornea is mapped to the corner of the texture that has nothing in it.
      const clear = uv.getX(j) > 0.86 && uv.getY(j) < 0.14;
      for (let k = 0; k < 3; k++) {
        const t = idx.getX(i + k);
        (clear ? outer : inner).push(t);
        box.expandByPoint(v.fromBufferAttribute(pos, t));
      }
    }
    const c = box.getCenter(new THREE.Vector3());
    const eye = new THREE.Group();
    for (const [tris, material] of [[inner, ball], [outer, cornea]] as const) {
      const e = new THREE.BufferGeometry();
      for (const n of ['position', 'normal', 'uv']) e.setAttribute(n, g.getAttribute(n).clone());
      e.setIndex([...tris]);
      e.translate(-c.x, -c.y, -c.z);
      const mesh = new THREE.Mesh(e, material);
      mesh.receiveShadow = material === ball;
      eye.add(mesh);
    }
    eye.position.set(c.x - head[0] * S, c.y - head[1] * S, c.z - head[2] * S);
    return eye;
  });
}
