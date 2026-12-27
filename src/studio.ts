/** Development page: renders one look from a chosen angle. Driven by tools/shot.mjs. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LookSchema } from '../shared/spec';
import { PIXEL } from './human/hair';
import { buildHuman } from './human/human';
import { Performer } from './human/performer';

const q = (window as any).__studio ?? {};
if (q.scene) {
  document.body.style.cssText = 'margin:0;width:100vw;height:100vh;overflow:hidden';
  const [{ Stage }, { SceneSchema }] = await Promise.all([import('./stage'), import('../shared/spec')]);
  const stage = new Stage(document.body), t0 = performance.now();
  stage.renderer.domElement.style.display = 'block';
  stage.show(LookSchema.parse(q.look ?? {}), SceneSchema.parse(q.scene)).then(() => {
    (window as any).buildMs = performance.now() - t0; (window as any).stage = stage;
    if (q.pose) stage.performer!.snap(q.pose);
    if (q.act) stage.performer!.activity = q.act;
    Object.assign((stage as any).view, { yaw: q.yaw ?? 0, wantYaw: q.yaw ?? 0, zoom: q.zoom ?? 0, wantZoom: q.zoom ?? 0 });
    if (q.exposure) stage.exposure *= q.exposure;
    if (q.only) { const sc = (stage as any).scene as THREE.Scene; if (q.only !== 'env') sc.environmentIntensity = 0; sc.traverse((o) => { const l = o as THREE.Light; if (l.isLight && l.name !== q.only) l.intensity = 0; }); }
    for (let i = 0; i < 47; i++) { stage.performer!.target.copy(stage.camera.position); stage.performer!.update(0.05); }
    (stage.performer as any).nextBlink = Infinity; (stage.performer as any).blink = -1; if (q.face) stage.human!.setFace(q.face);
    stage.tick(0.05); (window as any).ready = true;
  }, (e) => { (window as any).failed = String(e?.stack ?? e); });
} else studio();
function studio() {
const w = q.w ?? 900, h = q.h ?? 900;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
r.setSize(w, h); document.body.append(r.domElement);
r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color('#4a4640');
scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.35;
const key = new THREE.DirectionalLight('#fff0dd', 2.6); key.position.set(-1.6, 2.6, 2); key.castShadow = true;
key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.004; key.shadow.radius = 5;
Object.assign(key.shadow.camera, { left: -.6, right: .6, top: .6, bottom: -.6, near: .5, far: 6 });
const rim = new THREE.DirectionalLight('#cfe0ff', 1.6); rim.position.set(2, 2.4, -1.6); scene.add(rim);
scene.add(key, key.target);
const look = LookSchema.parse(q.look ?? {});
const t0 = performance.now();
buildHuman(look).then((human) => {
  (window as any).buildMs = performance.now() - t0;
  scene.add(human.root);
  if (q.pose) {
    const p = new Performer(human, look); if (!q.raw) p.settle(); p.snap(q.pose); p.target.set(Math.sin(((q.a ?? 0) * Math.PI) / 180) * 2, 1.6, 2);
    for (let i = 0; i < 40; i++) p.update(0.05);
  }
  if (q.face) human.setFace(q.face);
  const y = q.y ?? human.eyeY - 0.03, d = q.d ?? 0.75, a = ((q.a ?? 0) * Math.PI) / 180;
  key.target.position.set(0, y, 0); key.position.y = y + 1;
  const cam = new THREE.PerspectiveCamera(q.fov ?? 30, w / h, 0.05, 50);
  cam.position.set(Math.sin(a) * d, y + (q.up ?? 0.02), Math.cos(a) * d + 0.05); cam.lookAt(0, y, 0.03);
  (window as any).human = human;
  PIXEL.value = 2 * Math.tan(cam.fov * Math.PI / 360) / h;
  r.render(scene, cam);
  (window as any).ready = true;
}, (e) => { (window as any).failed = String(e?.stack ?? e); });
}
