/** Brings a body to life: breathing, glances, blinks, gestures and speech. Every rotation is in plain body axes. */
import * as THREE from 'three';
import type { Look } from '../../shared/spec';
import type { Human } from './human';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = (t: number) => t * t * (3 - 2 * t);
type Side = 'L' | 'R';

/** Smooth, never-repeating wander. */
const wander = (t: number, seed: number) =>
  Math.sin(t * 0.61 + seed * 12.9) * 0.5 + Math.sin(t * 1.13 + seed * 4.1) * 0.3 + Math.sin(t * 1.97 + seed * 7.7) * 0.2;

/** Where a hand is, relative to the shoulder line: x outward, y up from the shoulders, z forward of the clothes. */
interface Hand { x: number; y: number; z: number; /** Way the fingers and palm face: x outward. */ fingers: number[]; palm: number[]; curl: number; spread?: number }
type Pose = Record<Side, Hand>;
const both = (h: Hand): Pose => ({ L: h, R: h });

const REST: Record<string, Pose> = {
  clasped: { L: { x: 0.062, y: -0.33, z: 0.05, fingers: [-0.85, -0.2, 0.35], palm: [-0.3, -0.2, -1], curl: 0.5 }, R: { x: 0.07, y: -0.34, z: 0.09, fingers: [-0.9, 0.02, 0.2], palm: [-0.3, -0.25, -1], curl: 0.55 } },
  folded: both({ x: 0.045, y: -0.36, z: 0.09, fingers: [-0.75, 0.05, 0.6], palm: [-0.45, -0.75, -0.5], curl: 0.8 }),
  sides: both({ x: 0.26, y: -0.53, z: -0.1, fingers: [0.02, -1, 0.15], palm: [-1, 0, 0], curl: 0.45 }),
};
const GESTURES: Record<string, Partial<Pose>> = {
  offer: both({ x: 0.17, y: -0.27, z: 0.2, fingers: [0.15, 0.1, 1], palm: [-0.35, 0.95, 0.05], curl: 0.28, spread: 0.5 }),
  offerRight: { R: { x: 0.14, y: -0.24, z: 0.2, fingers: [0.1, 0.15, 1], palm: [-0.4, 0.92, 0.05], curl: 0.3, spread: 0.5 } },
  offerLeft: { L: { x: 0.14, y: -0.25, z: 0.19, fingers: [0.1, 0.12, 1], palm: [-0.45, 0.9, 0.05], curl: 0.3, spread: 0.5 } },
  weigh: { R: { x: 0.11, y: -0.18, z: 0.17, fingers: [-0.25, 0.6, 0.8], palm: [-0.85, 0.3, -0.3], curl: 0.45, spread: 0.3 } },
  teach: { R: { x: 0.1, y: -0.1, z: 0.17, fingers: [-0.1, 0.95, 0.35], palm: [-0.75, -0.15, 0.65], curl: 0.85 } },
  heart: { R: { x: -0.05, y: -0.17, z: 0.045, fingers: [-0.85, 0.35, 0.1], palm: [0, -0.05, -1], curl: 0.2 } },
  spread: both({ x: 0.27, y: -0.2, z: 0.15, fingers: [0.45, 0.2, 0.85], palm: [-0.35, 0.8, 0.45], curl: 0.22, spread: 1 }),
};
const CALM = ['offerRight', 'weigh', 'offerLeft', 'offer', 'teach', 'heart'], LIVELY = ['offer', 'spread', 'teach', 'offerRight', 'weigh', 'spread'];

const MOOD: Record<Look['mood'], Record<string, number>> = {
  neutral: {}, serene: { mouthSmileLeft: 0.14, mouthSmileRight: 0.14, eyeSquintLeft: 0.12, eyeSquintRight: 0.12 },
  warm: { mouthSmileLeft: 0.28, mouthSmileRight: 0.28, cheekSquintLeft: 0.2, cheekSquintRight: 0.2, browInnerUp: 0.12 },
  amused: { mouthSmileLeft: 0.36, mouthSmileRight: 0.2, browOuterUpLeft: 0.25, eyeSquintLeft: 0.25, eyeSquintRight: 0.25 },
  stern: { browDownLeft: 0.42, browDownRight: 0.42, mouthPressLeft: 0.3, mouthPressRight: 0.3 },
  melancholy: { browInnerUp: 0.45, mouthFrownLeft: 0.22, mouthFrownRight: 0.22 },
  fierce: { browDownLeft: 0.65, browDownRight: 0.65, eyeWideLeft: 0.15, eyeWideRight: 0.15, noseSneerLeft: 0.15, noseSneerRight: 0.15 },
  curious: { browInnerUp: 0.22, browOuterUpLeft: 0.3, browOuterUpRight: 0.2, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 },
  weary: { browInnerUp: 0.25, eyeBlinkLeft: 0.14, eyeBlinkRight: 0.14, mouthFrownLeft: 0.1, mouthFrownRight: 0.1 },
  proud: { mouthPressLeft: 0.15, mouthPressRight: 0.15, browOuterUpLeft: 0.12, browOuterUpRight: 0.12, mouthSmileLeft: 0.1 },
};

export type Activity = 'idle' | 'listening' | 'thinking' | 'speaking';

export class Performer {
  activity: Activity = 'idle';
  /** Mouth shapes right now, supplied by whatever is playing the speech. */
  mouth: () => Record<string, number> = () => ({});
  /** What the character is looking at, in world space. */
  readonly target = V(0, 1.6, 2);
  private t = 0;
  private bind = new Map<string, THREE.Vector3>();
  private arms: Record<Side, { upper: THREE.Vector3; lower: THREE.Vector3; hinge: THREE.Vector3; fingers: THREE.Vector3; palm: THREE.Vector3; a: number; b: number; /** Turn that lays each finger alongside the middle one; the body is modelled with them splayed. */ close: number[] }>;
  private now: Pose; private from: Pose; private to: Pose;
  private move = { at: 0, for: 1 };
  private nextGesture = 0; private nextBlink = 2; private blink = -1;
  private nextGlance = 1; private glance = V(); private eyes = V(); private headTurn = V(); private last = '';
  private face: Record<string, number> = {};
  private restName: string;
  private pace: number;

  constructor(private human: Human, private look: Look) {
    for (const [n, p] of human.rest) this.bind.set(n, p);
    const arm = (s: Side) => {
      const at = (n: string) => this.bind.get(`${n}.${s}`)!;
      const S = at('upperarm01'), E = at('lowerarm01'), W = at('wrist');
      const upper = E.clone().sub(S), lower = W.clone().sub(E), a = upper.length(), b = lower.length();
      upper.normalize(); lower.normalize();
      const fingers = at('finger3-1').clone().sub(W).normalize();
      const across = at('finger2-1').clone().sub(at('finger5-1'));
      const palm = V().crossVectors(across, fingers).normalize().multiplyScalar(s === 'L' ? -1 : 1);
      const way = (i: number) => at(`finger${i}-2`).clone().sub(at(`finger${i}-1`)).projectOnPlane(palm).normalize(), middle = way(3);
      const close = [0, 1, 2, 3, 4, 5].map((i) => { if (i < 1) return 0; const d = way(i); return Math.atan2(V().crossVectors(d, middle).dot(palm), d.dot(middle)); });
      return { close, upper, lower, hinge: V().crossVectors(upper, lower).normalize(), fingers, palm, a, b };
    };
    this.arms = { L: arm('L'), R: arm('R') };
    const lively = ['fierce', 'amused', 'proud', 'curious'].includes(look.mood);
    this.pace = lively ? 0.75 : 1.15;
    this.restName = look.mood === 'fierce' || look.mood === 'proud' ? 'folded' : 'clasped';
    this.now = structuredClone(REST[this.restName]); this.from = structuredClone(this.now); this.to = structuredClone(this.now);
    this.nextGlance = 1;
    // Under a cloak the elbows stay close.
    if (look.outfit.some((g) => ['cloak', 'cowl', 'shawl', 'fur_collar'].includes(g.type))) this.elbows = 0.32;
  }
  /** How far the elbows stand out. Held wide, the crease from armpit to elbow curves round the chest like a bust; too close, they go into it. */
  private elbows = 0.5;

  /** Takes up the resting pose and lets the clothes hang from it. Done once, before anyone looks. */
  settle() { this.update(1e-4); this.human.settle(); }

  private go(pose: Partial<Pose>, seconds: number) {
    this.from = structuredClone(this.now);
    this.to = structuredClone({ ...REST[this.restName], ...pose });
    // One hand gesturing leaves the other where it was resting.
    for (const s of ['L', 'R'] as Side[]) for (const k of ['x', 'y', 'z'] as const) if (pose[s]) this.to[s][k] += (Math.random() - 0.5) * 0.04;
    this.move = { at: this.t, for: seconds };
  }

  /** Forces a pose at once: for tests and stills. */
  snap(name: string) { this.go(GESTURES[name] ?? REST[name] ?? {}, 0.001); this.nextGesture = Infinity; }

  update(dt: number) {
    dt = Math.min(dt, 0.1);
    const t = (this.t += dt), speaking = this.activity === 'speaking', B = this.human.bones;

    // Hands
    if (this.nextGesture !== Infinity) {
      if (speaking && t > this.nextGesture) {
        const set = this.pace < 1 ? LIVELY : CALM, pick = set[Math.floor(Math.random() * set.length)];
        const rest = Math.random() < (this.pace < 1 ? 0.2 : 0.4) || pick === this.last;
        this.go(rest ? {} : GESTURES[pick], 0.55 + Math.random() * 0.45);
        this.last = pick;
        this.nextGesture = t + (1.7 + Math.random() * 2.6) * this.pace;
      } else if (!speaking && this.last) { this.go({}, 1.1); this.last = ''; this.nextGesture = 0; }
    }
    const k = ease(clamp((t - this.move.at) / this.move.for));
    const mix = (a: number, b: number) => a + (b - a) * k;
    for (const s of ['L', 'R'] as Side[]) {
      const a = this.from[s], b = this.to[s], n = this.now[s];
      n.x = mix(a.x, b.x); n.y = mix(a.y, b.y) + Math.sin(k * Math.PI) * 0.015; n.z = mix(a.z, b.z); n.curl = mix(a.curl, b.curl); n.spread = mix(a.spread ?? 0, b.spread ?? 0);
      n.fingers = a.fingers.map((x, i) => mix(x, b.fingers[i])); n.palm = a.palm.map((x, i) => mix(x, b.palm[i]));
    }

    // Trunk: breath and a slow shift of weight
    const breath = Math.sin(t * (speaking ? 1.9 : 1.35)), lean = speaking ? 0.03 : this.activity === 'listening' ? 0.05 : 0.01;
    const turn = (n: string, x: number, y = 0, z = 0) => B.get(n)!.rotation.set(x, y, z);
    this.lean += (lean - this.lean) * Math.min(1, dt * 1.5);
    turn('spine05', wander(t * 0.5, 1) * 0.006, 0, wander(t * 0.45, 2) * 0.012);
    turn('spine03', this.lean * 0.5 + wander(t * 0.7, 3) * 0.008, wander(t * 0.5, 4) * 0.03, -wander(t * 0.45, 2) * 0.01);
    turn('spine02', this.lean * 0.5 - breath * 0.006, wander(t * 0.6, 5) * 0.015, 0);
    turn('spine01', -0.006 * breath, 0, 0);
    for (const s of ['L', 'R'] as Side[]) turn(`clavicle.${s}`, 0, 0, (s === 'L' ? 1 : -1) * (0.012 * breath - 0.1));

    this.gaze(dt);
    B.get('spine05')!.updateMatrixWorld(true);
    for (const s of ['L', 'R'] as Side[]) this.arm(s);
    this.expression(dt);
  }
  private lean = 0;

  private gaze(dt: number) {
    const t = this.t, B = this.human.bones, thinking = this.activity === 'thinking', speaking = this.activity === 'speaking';
    if (t > this.nextGlance) {
      const away = thinking ? 0.85 : speaking ? 0.28 : this.activity === 'listening' ? 0.08 : 0.25;
      if (Math.random() < away) { this.glance.set((Math.random() - 0.5) * 0.9, thinking ? 0.12 + Math.random() * 0.2 : (Math.random() - 0.65) * 0.3, 0); this.nextGlance = t + 0.7 + Math.random() * 1.3; }
      else { this.glance.set((Math.random() - 0.5) * 0.03, (Math.random() - 0.5) * 0.03, 0); this.nextGlance = t + 1.3 + Math.random() * 2.8; }
    }
    // Angles to the person being spoken to, from between the eyes.
    const head = B.get('head')!, eye = this.human.root.localToWorld(V(0, this.human.eyeY, 0.1)), d = this.target.clone().sub(eye);
    const yaw = Math.atan2(d.x, d.z) + this.glance.x, pitch = -Math.atan2(d.y, Math.hypot(d.x, d.z)) - this.glance.y;
    const follow = 0.62, r = 1 - Math.exp(-dt * 3.2);
    const nod = speaking ? wander(t * 2.1, 9) * 0.05 + wander(t * 4.3, 8) * 0.018 : this.activity === 'listening' ? wander(t * 1.3, 9) * 0.025 : wander(t * 0.6, 9) * 0.02;
    const want = V(clamp(pitch * follow, -0.4, 0.4) + nod, clamp(yaw * follow, -0.75, 0.75) + wander(t * 0.8, 6) * 0.03, wander(t * 0.5, 7) * 0.045 + (this.activity === 'listening' ? 0.05 : 0));
    this.headTurn.lerp(want, r);
    const h = this.headTurn;
    B.get('neck01')!.rotation.set(h.x * 0.22, h.y * 0.25, h.z * 0.3);
    B.get('neck02')!.rotation.set(h.x * 0.18, h.y * 0.25, h.z * 0.2);
    head.rotation.set(h.x * 0.6, h.y * 0.5, h.z * 0.5);
    // The eyes make up the difference, in quick jumps.
    this.eyes.lerp(V(clamp(pitch - h.x, -0.35, 0.35), clamp(yaw - h.y, -0.55, 0.55), 0), 1 - Math.exp(-dt * 28));
    for (const e of this.human.eyes) e.rotation.set(this.eyes.x, this.eyes.y, 0);
  }

  private q = { a: new THREE.Quaternion(), b: new THREE.Quaternion(), c: new THREE.Quaternion() };
  private basis(x: THREE.Vector3, n: THREE.Vector3, out: THREE.Quaternion) {
    const z = n.clone().addScaledVector(x, -n.dot(x)).normalize();
    return out.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, V().crossVectors(z, x), z));
  }
  /** The rotation taking one direction-and-normal pair to another. */
  private align(d0: THREE.Vector3, n0: THREE.Vector3, d1: THREE.Vector3, n1: THREE.Vector3) {
    return this.basis(d1, n1, new THREE.Quaternion()).multiply(this.basis(d0, n0, new THREE.Quaternion()).invert());
  }

  /** Reaches a hand to its place with the elbow falling naturally. */
  private arm(s: Side) {
    const B = this.human.bones, h = this.now[s], A = this.arms[s], sign = s === 'L' ? 1 : -1;
    const frame = B.get('root')!.parent!, inv = frame.getWorldQuaternion(this.q.a).invert().clone();
    const at = (n: string) => frame.worldToLocal(B.get(n)!.getWorldPosition(V()));
    const S0 = at(`upperarm01.${s}`), mid = this.bind.get('spine01')!;
    const front = this.human.belly + (this.human.chest - this.human.belly) * clamp((h.y + 0.36) / 0.26);
    const drift = V(wander(this.t * 0.8, sign + 3), wander(this.t * 0.7, sign + 5), wander(this.t * 0.9, sign + 8)).multiplyScalar(this.activity === 'speaking' ? 0.012 : 0.003);
    const T = V(sign * h.x + mid.x, S0.y + h.y, front + h.z).add(drift);
    const to = T.clone().sub(S0), max = (A.a + A.b) * 0.985;
    let L = to.length();
    if (L > max) { to.multiplyScalar(max / L); L = max; }
    const dir = to.clone().normalize();
    const cos = clamp((A.a * A.a + L * L - A.b * A.b) / (2 * A.a * L), -1, 1);
    const pole = V(sign * this.elbows, -1, -0.45), side = pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const upper = dir.clone().multiplyScalar(cos).addScaledVector(side, Math.sqrt(1 - cos * cos));
    const lower = S0.clone().addScaledVector(dir, L).sub(S0.clone().addScaledVector(upper, A.a)).normalize();
    const hinge = V().crossVectors(upper, lower).normalize();
    const qU = this.align(A.upper, A.hinge, upper, hinge), qL = this.align(A.lower, A.hinge, lower, hinge);
    const f = V(sign * h.fingers[0], h.fingers[1], h.fingers[2]).normalize(), p = V(sign * h.palm[0], h.palm[1], h.palm[2]).normalize();
    const qH = this.align(A.fingers, A.palm, f, p);
    // Wrists only bend so far: the rest of the turn comes from the forearm.
    const twist = qL.clone().invert().multiply(qH), axis = A.lower, dot = twist.x * axis.x + twist.y * axis.y + twist.z * axis.z;
    const roll = new THREE.Quaternion(axis.x * dot, axis.y * dot, axis.z * dot, twist.w).normalize();
    const half = new THREE.Quaternion().slerp(roll, 0.55);
    const set = (n: string, q: THREE.Quaternion) => { const b = B.get(`${n}.${s}`)!; const parent = b.parent!.getWorldQuaternion(new THREE.Quaternion()).premultiply(inv); b.quaternion.copy(parent.invert().multiply(q)); b.updateMatrixWorld(true); };
    set('upperarm01', qU);
    set('lowerarm01', qL);
    set('lowerarm02', qL.clone().multiply(half));
    set('wrist', qH);
    const hingeF = V().crossVectors(A.palm, A.fingers).normalize();
    for (let i = 2; i <= 5; i++) for (let j = 1; j <= 3; j++) {
      const teach = h.curl > 0.8 && i === 2, c = teach ? 0.12 : h.curl * (0.55 + 0.12 * i) * (j === 1 ? 0.7 : 0.95);
      const b = B.get(`finger${i}-${j}.${s}`);
      b?.quaternion.setFromAxisAngle(hingeF, -c);
      if (j === 1) b?.quaternion.premultiply(this.q.b.setFromAxisAngle(A.palm, A.close[i] * (0.92 - 0.55 * (h.spread ?? 0))));
    }
    for (let j = 1; j <= 3; j++) {
      const t = B.get(`finger1-${j}.${s}`); t?.quaternion.setFromAxisAngle(hingeF, -h.curl * (j === 1 ? 0.12 : 0.32));
      if (j === 1) t?.quaternion.premultiply(this.q.b.setFromAxisAngle(A.palm, A.close[1] * 0.35 * (1 - (h.spread ?? 0))));
    }
  }

  private expression(dt: number) {
    const t = this.t, w: Record<string, number> = { ...MOOD[this.look.mood] };
    const add = (n: string, x: number) => { w[n] = (w[n] ?? 0) + x; };
    if (this.activity === 'speaking') {
      add('browInnerUp', Math.max(0, wander(t * 1.6, 11)) * 0.3);
      const up = Math.max(0, wander(t * 1.1, 12)) * 0.25;
      add('browOuterUpLeft', up); add('browOuterUpRight', up);
    } else if (this.activity === 'listening') { add('browInnerUp', 0.12); add('mouthSmileLeft', 0.05); add('mouthSmileRight', 0.05); }
    else if (this.activity === 'thinking') { add('browDownLeft', 0.18); add('browDownRight', 0.18); add('mouthPressLeft', 0.2); add('mouthPressRight', 0.2); }
    // Lids follow the gaze down.
    const down = clamp(this.eyes.x * 1.3, -0.3, 0.45);
    if (t > this.nextBlink) { this.blink = t; this.nextBlink = t + (Math.random() < 0.15 ? 0.28 : 1.8 + Math.random() * 4); }
    const b = this.blink < 0 ? 1 : (t - this.blink) / 0.17, lid = b < 1 ? Math.sin(b * Math.PI) : 0;
    for (const s of ['Left', 'Right']) { if (down > 0) add(`eyeLookDown${s}`, down); add(`eyeBlink${s}`, lid); }
    const mouth = this.mouth(), open = Object.values(mouth).reduce((a, x) => Math.max(a, x), 0);
    // At rest the lips are closed.
    add('mouthClose', 0.0); add('mouthPressLeft', 0.12 * (1 - open)); add('mouthPressRight', 0.12 * (1 - open));
    for (const [n, x] of Object.entries(mouth)) add(n, x);
    const r = 1 - Math.exp(-dt * 22);
    for (const n of new Set([...Object.keys(this.face), ...Object.keys(w)])) {
      const quick = n.startsWith('eyeBlink') ? 1 : r, x = (this.face[n] ?? 0) + (clamp(w[n] ?? 0) - (this.face[n] ?? 0)) * quick;
      if (x < 0.002) delete this.face[n]; else this.face[n] = x;
    }
    this.human.setFace(this.face);
  }
}
