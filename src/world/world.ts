/** Builds the place a character is met in: a room or an outdoor spot, its light, and everything standing in it. */
import * as THREE from 'three';
import type { Prop, Scene } from '../../shared/spec';
import { rng } from '../human/hair';
import { Build, type Flame } from './build';
import { BACK_TO_WALL, MAKERS, ON_TABLE, ON_WALL, TOPS } from './props';
import { daylight, skyDome } from './sky';

export interface World {
  root: THREE.Group;
  /** Where the main light on the character comes from, in world space, and its colour and strength. */
  key: { from: THREE.Vector3; color: THREE.Color; power: number };
  outdoors: boolean;
  update(t: number): void;
  dispose(): void;
}
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Outline of a window or opening, base at the origin. */
function opening(style: Scene['windows']['style'], w: number, h: number): THREE.Shape {
  const s = new THREE.Shape(), r = w / 2;
  if (style === 'round') { s.absarc(0, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2, false); return s; }
  s.moveTo(-r, 0); s.lineTo(r, 0);
  if (style === 'arched' || style === 'columns') { s.lineTo(r, h - r); s.absarc(0, h - r, r, 0, Math.PI, false); s.lineTo(-r, 0); }
  else if (style === 'gothic') { const k = h - r * 1.5; s.lineTo(r, k); s.quadraticCurveTo(r * 0.98, k + r * 0.95, 0, h); s.quadraticCurveTo(-r * 0.98, k + r * 0.95, -r, k); s.lineTo(-r, 0); }
  else { s.lineTo(r, h); s.lineTo(-r, h); s.lineTo(-r, 0); }
  return s;
}
const WINDOW: Record<Exclude<Scene['windows']['style'], 'none'>, [number, number, number]> = { square: [1.05, 1.25, 1.0], tall: [1.1, 2.1, 0.55], arched: [0.95, 1.75, 0.95], gothic: [0.78, 1.95, 1.0], round: [1.1, 1.1, 1.5], lattice: [1.2, 1.2, 1.0], columns: [1.7, 2.7, 0.0] };

export function buildWorld(s: Scene): World {
  const root = new THREE.Group(), rand = rng(1234), b = new Build();
  const inside = s.kind === 'room' || s.kind === 'hall' || s.kind === 'tent', outdoors = !inside, day = daylight(s);
  // The room is turned a little, so a window wall shows beside the character.
  const side = s.windows.wall === 'right' ? 1 : -1, yaw = inside && s.windows.wall !== 'back' ? side * 0.46 : 0;
  const room = new THREE.Group(); room.rotation.y = yaw; root.add(room);
  const W = Math.max(s.size.width, 3.6), H = s.size.height, D = Math.max(s.size.depth, 4), back = -Math.max(1.9, D * 0.52), front = Math.max(3.3, D + back);
  const floorMat = b.mat(s.floor.material, s.floor.color), wallMat = b.mat(s.walls.material, s.walls.color);

  // Sunlight comes through the window wall and falls behind the character.
  const el = day.elevation, sunFrom = new THREE.Vector3(side * Math.cos(el) * 0.86, Math.sin(el), Math.cos(el) * (inside ? 0.42 : 0.62));
  if (inside && s.windows.wall === 'back') sunFrom.set(-0.35 * Math.cos(el), Math.sin(el), -Math.cos(el) * 0.9);
  const shafts: THREE.Mesh[] = [];
  const windows: { at: THREE.Vector3; w: number; h: number }[] = [];

  if (inside) {
    b.box(W + 1, 0.2, front - back + 1, floorMat, 0, -0.2, (front + back) / 2);
    const vault = s.ceiling.endsWith('vault') && s.kind !== 'tent' ? Math.min(W / 2, 1.7) : s.kind === 'tent' ? 1.1 : 0, up = H + 0.05 + vault;
    const thick = s.kind === 'tent' ? 0.02 : s.walls.material.includes('stone') || s.walls.material === 'mud_brick' ? 0.5 : 0.3;
    const wall = (length: number, x: number, z: number, ry: number, holes: number) => {
      const shape = new THREE.Shape(); shape.moveTo(-length / 2, 0); shape.lineTo(length / 2, 0); shape.lineTo(length / 2, up); shape.lineTo(-length / 2, up); shape.closePath();
      const place = new THREE.Matrix4().makeRotationY(ry).setPosition(x, 0, z), before = b.at.clone();
      b.at = place;
      if (holes && s.windows.style !== 'none') {
        const [w0, h0, sill0] = WINDOW[s.windows.style], tall = s.kind === 'hall' ? 1.35 : 1, h = Math.min(h0 * tall, H - 0.5), sill = Math.min(sill0, H - h - 0.25), n = Math.min(holes, Math.max(1, Math.floor(length / (w0 + 0.5))));
        for (let i = 0; i < n; i++) {
          // Openings gather toward the back, where they can be seen.
          const span = length * 0.8, u = n === 1 ? (ry === 0 ? -side * length * 0.22 : 1.05 * (ry > 0 ? 1 : -1)) : -span / 2 + span * (i + 0.5) / n;
          const o = opening(s.windows.style, w0, h), pts = o.getPoints(20).map((p) => new THREE.Vector2(p.x + u, p.y + sill));
          shape.holes.push(new THREE.Path(pts));
          windows.push({ at: new THREE.Vector3(u, sill + h / 2, 0).applyMatrix4(place), w: w0, h });
          const iron = b.mat('metal', '#2a2826'), wood = b.mat('wood_plank', '#4a3322'), z0 = -thick * 0.7;
          if (s.windows.style === 'square' || s.windows.style === 'tall') { const f = wood; b.box(0.05, h, 0.05, f, u, sill, z0); for (let k = 1; k < (h > 1.6 ? 4 : 2); k++) b.box(w0, 0.045, 0.05, f, u, sill + (h * k) / (h > 1.6 ? 4 : 2), z0); for (const q of [-1, 1]) b.box(0.07, h, 0.09, f, u + q * (w0 / 2 - 0.035), sill, z0); b.box(w0, 0.07, 0.09, f, u, sill, z0).box(w0, 0.07, 0.09, f, u, sill + h - 0.07, z0).box(w0 + 0.2, 0.05, 0.16, f, u, sill - 0.05, 0.02); }
          if (s.windows.style === 'gothic') { const st = b.mat('stone_block', s.walls.color), k = sill + h * 0.62; b.box(0.07, h * 0.66, 0.1, st, u, sill, z0); for (const q of [-1, 1]) b.add(new THREE.TorusGeometry(w0 * 0.24, 0.03, 8, 20, Math.PI), st, u + q * w0 * 0.25, k, z0); b.ring(w0 * 0.17, 0.028, st, u, sill + h * 0.83, z0); for (let y = 0.2; y < h * 0.62; y += 0.2) b.box(w0, 0.012, 0.012, iron, u, sill + y, z0); }
          if (s.windows.style === 'arched' || s.windows.style === 'round') b.box(0.03, h * 0.98, 0.03, iron, u, sill, z0).box(w0 * 0.98, 0.03, 0.03, iron, u, sill + h * 0.5, z0);
          if (s.windows.style === 'lattice') for (let k = -8; k < 9; k++) for (const q of [-1, 1]) { const L = 0.15, x0 = k * L; for (let y = 0; y < h - 0.01; y += L) { const xa = x0 + q * y, xb = xa + q * L; if (Math.abs(xa) <= w0 / 2 && Math.abs(xb) <= w0 / 2) b.rod([u + xa, sill + y, z0], [u + xb, sill + Math.min(h, y + L), z0], 0.006, iron); } }
          if (s.windows.style === 'columns') b.cyl(0.17, 0.14, h, b.mat('marble', '#d8cfbd'), u + w0 / 2 + 0.18, 0, -thick / 2, undefined, 24);
        }
      }
      b.cut(shape, thick, wallMat, 0, 0, -thick);
      if (s.walls.wainscot && !holes) b.box(length, 0.95, 0.04, b.mat('wood_panel', '#5a3c26'), 0, 0, 0.02).box(length, 0.05, 0.07, b.mat('wood_plank', '#4a301e'), 0, 0.95, 0.03);
      b.box(length, s.walls.material === 'plaster' || s.walls.material === 'wallpaper' ? 0.14 : 0.001, 0.03, b.mat('wood_plank', '#4a301e'), 0, 0, 0.015);
      b.at = before;
    };
    const n = s.windows.count || 1, on = s.windows.wall, len = front - back;
    wall(W, 0, back, 0, on === 'back' ? n : 0);
    wall(len, -W / 2, (front + back) / 2, Math.PI / 2, on === 'left' || on === 'both_sides' ? n : 0);
    wall(len, W / 2, (front + back) / 2, -Math.PI / 2, on === 'right' || on === 'both_sides' ? n : 0);
    wall(W, 0, front, Math.PI, 0);
    ceiling(b, s, W, H, back, front);
    // Shafts of light from each opening, seen because of the dust in the air.
    if (day.sunPower > 1.2) for (const w of windows) shafts.push(shaft(w.at, w.w, w.h, s.windows.wall === 'back' ? 0 : Math.PI / 2, sunFrom, day.sun));
  } else {
    const g = new THREE.CircleGeometry(90, 64); g.rotateX(-Math.PI / 2);
    if (s.kind === 'ship') {
      const deck = b.mat('wood_plank', s.floor.material === 'wood_plank' ? s.floor.color : '#8a6a48');
      b.box(9, 0.2, 26, deck, 0, -0.2, -6); for (const q of [-1, 1]) { b.box(0.16, 0.12, 26, deck, q * 4.4, 0.95, -6); for (let i = 0; i < 18; i++) b.box(0.1, 0.95, 0.1, deck, q * 4.4, 0, 6 - i * 1.4); }
      b.box(9, 0.12, 0.16, deck, 0, 0.95, -18.9); b.add(g, b.mat('water', '#2c4a58'), 0, -4, 0);
      if (!s.props.some((p) => p.type === 'ship_mast')) { b.at = new THREE.Matrix4().makeTranslation(1.6, 0, -6); MAKERS.ship_mast(b, undefined, rand); b.at = new THREE.Matrix4(); }
    } else {
      b.add(g, floorMat);
      if (s.view === 'sea') b.add(new THREE.PlaneGeometry(300, 200).rotateX(-Math.PI / 2) as THREE.BufferGeometry, b.mat('water', '#3a6474'), 0, 0.04, -126);
    }
    if (s.kind === 'courtyard') {
      const shape = (w: number) => { const q = new THREE.Shape(); q.moveTo(-w / 2, 0); q.lineTo(w / 2, 0); q.lineTo(w / 2, H + 1.2); q.lineTo(-w / 2, H + 1.2); q.closePath(); const k = Math.max(2, Math.floor(w / 2.3)); for (let i = 0; i < k; i++) { const u = -w / 2 + w * (i + 0.5) / k; q.holes.push(new THREE.Path(opening('arched', Math.min(1.7, w / k - 0.55), Math.min(H - 0.2, 2.9)).getPoints(16).map((p) => new THREE.Vector2(p.x + u, p.y + 0.001)))); } return q; };
      const w = Math.max(W, 8), z = Math.min(back, -4);
      b.cut(shape(w), 0.45, wallMat, 0, 0, z - 0.45); for (const q of [-1, 1]) b.cut(shape(9), 0.45, wallMat, q * (w / 2 + 0.2), 0, z + 4.4, [0, -q * Math.PI / 2, 0]);
      b.box(w + 5, H + 1.6, 0.3, wallMat, 0, 0, z - 3).box(w + 5, 0.15, 3.4, b.mat('tile', '#a85a3a'), 0, H + 1.25, z - 1.6, [0.12, 0, 0]);
    }
  }

  placeProps(b, s, { W, back, front, inside, rand, yaw });
  for (const q of s.shapes) {
    const [x, y, z] = clearOf(q.at, yaw, Math.max(q.scale[0], q.scale[2]) / 2), m = q.glow ? b.color(q.color, { emissive: q.color, emissiveIntensity: q.glow }) : b.mat(q.material, q.color);
    const [w, h, d] = q.scale.map((k) => clamp(Math.abs(k), 0.005, 60)), r = q.rotate.map((k) => k * Math.PI / 180) as [number, number, number];
    const geo = { box: () => new THREE.BoxGeometry(w, h, d), cylinder: () => new THREE.CylinderGeometry(0.5, 0.5, 1, 32).scale(w, h, d), sphere: () => new THREE.SphereGeometry(0.5, 28, 20).scale(w, h, d), cone: () => new THREE.ConeGeometry(0.5, 1, 32).scale(w, h, d), torus: () => new THREE.TorusGeometry(0.4, 0.1, 12, 36).scale(w, h, d) }[q.shape]();
    b.add(geo as THREE.BufferGeometry, m, x, y, z, r);
  }
  room.add(b.finish(), ...shafts);
  const sky = skyDome(s, sunFrom); room.add(sky);

  // Light
  const sun = new THREE.DirectionalLight(day.sun, day.sunPower * (outdoors ? 0.95 : 1.5));
  sun.position.copy(sunFrom).multiplyScalar(14); sun.castShadow = true;
  const reach = outdoors ? 7 : Math.max(W, front - back) * 0.62;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 34 });
  sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3;
  // Nothing large moves, so this shadow is drawn once (the stage asks for it again when the character steps in).
  sun.shadow.autoUpdate = false; sun.shadow.needsUpdate = true; sun.name = 'sun';
  sun.target.position.set(0, 0.8, outdoors ? 0 : (front + back) / 2 - 0.6);
  room.add(sun, sun.target);
  const sky2 = new THREE.HemisphereLight(day.horizon, day.ground, outdoors ? (day.night ? 0.25 : 0.85) : day.night ? 0.05 : 0.22);
  room.add(sky2);
  // Light bounced in from each window, since the sky outside is what really lights a room.
  if (inside && !day.night) for (const w of windows.slice(0, 3)) {
    const p = new THREE.PointLight(new THREE.Color(day.horizon).lerp(new THREE.Color('#ffffff'), 0.3), 5.5 * Math.min(1.4, w.w * w.h) * (s.time === 'dusk' ? 0.3 : 1), 0, 1.7);
    const inward = new THREE.Vector3(-w.at.x, 0, -w.at.z).normalize(); p.position.copy(w.at).addScaledVector(inward, 0.35); room.add(p);
  }
  if (outdoors) { const f = new THREE.Color(day.horizon).multiplyScalar(day.night ? 0.5 : 1.3); (root as any).fog = new THREE.FogExp2(f, s.weather === 'fog' ? 0.06 : s.weather === 'clear' ? 0.004 : 0.011); }

  const flames = fire(b.flames, day.night || inside);
  room.add(flames.group);
  const air = inside && !day.night ? dust(W, H, back, front) : s.weather === 'snow' || s.weather === 'rain' ? fall(s.weather) : undefined;
  if (air) room.add(air.points);
  room.updateMatrixWorld(true);

  // The character's main light comes from the brightest thing about: a window, a fire, or the sun.
  let from = sunFrom.clone().multiplyScalar(5).setY(3.4), color = new THREE.Color(day.sun).lerp(new THREE.Color(day.horizon), 0.35), power = 1;
  if (inside && (day.night || !windows.length)) {
    const f = [...b.flames].sort((x, y) => y.light - x.light)[0];
    color = new THREE.Color('#ffc07a'); power = 0.8;
    from = f ? f.at.clone().setY(Math.max(f.at.y, 1.9)) : new THREE.Vector3(side * 2, 2.4, 1.6);
  }
  // Whatever its source, it reaches the face from in front.
  from = from.applyMatrix4(room.matrixWorld).setY(clamp(from.y, 2.1, 3.6));
  from.z = Math.max(from.z, 1.5); from.x = Math.sign(from.x || side) * clamp(Math.abs(from.x), 1.6, 3);

  return {
    root, outdoors, key: { from, color, power },
    update(t) { flames.update(t); air?.update(t); },
    dispose() {
      root.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); if (m.material instanceof THREE.ShaderMaterial) m.material.dispose(); });
      sun.shadow.map?.dispose();
    },
  };
}

function ceiling(b: Build, s: Scene, W: number, H: number, back: number, front: number) {
  const len = front - back, mid = (front + back) / 2, m = s.kind === 'tent' ? b.mat('canvas', s.walls.color) : ['wood_panel', 'wallpaper'].includes(s.walls.material) ? b.mat('plaster', '#d8d0c0') : b.mat(s.walls.material, s.walls.color);
  if (s.kind === 'tent') { const rise = 1.1, a = Math.atan2(rise, W / 2), L = Math.hypot(W / 2, rise) + 0.2; for (const q of [-1, 1]) b.box(L, 0.03, len + 0.4, m, q * W / 4, H + rise / 2, mid, [0, 0, -q * a]); b.cyl(0.05, 0.05, H + rise, b.mat('wood_plank', '#6b4a2e'), W * 0.27, 0, back * 0.55); return; }
  const wood = b.mat('wood_plank', '#5a3f28');
  switch (s.ceiling) {
    case 'none': return;
    case 'beams': b.box(W + 0.6, 0.1, len + 0.6, b.mat('wood_plank', '#7a5a3c'), 0, H, mid); for (let z = back + 0.3; z < front; z += 0.75) b.box(W, 0.2, 0.17, wood, 0, H - 0.2, z); b.box(0.26, 0.28, len, wood, 0, H - 0.46, mid); return;
    case 'coffered': b.box(W + 0.6, 0.1, len + 0.6, wood, 0, H + 0.14, mid); for (let x = -W / 2; x <= W / 2 + 0.01; x += W / 5) b.box(0.13, 0.16, len, wood, x, H, mid); for (let z = back; z < front + 0.01; z += 1.0) b.box(W, 0.16, 0.13, wood, 0, H, z); return;
    case 'barrel_vault': case 'ribbed_vault': {
      const R = W / 2, rise = Math.min(R, 1.7), cross = s.ceiling === 'ribbed_vault', bays = Math.max(1, Math.round(len / W)), bay = len / bays;
      const g = new THREE.PlaneGeometry(W, len, 48, 48 * bays), p = g.getAttribute('position');
      const top = (x: number, z: number) => { const a = Math.sqrt(Math.max(0, 1 - (x / R) ** 2)); if (!cross) return a * rise; const f = (((z + len / 2) / bay) % 1 + 1) % 1 * 2 - 1; return Math.max(a, Math.sqrt(Math.max(0, 1 - f * f))) * rise; };
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getY(i); p.setXYZ(i, x, H + top(x, z), mid + z); }
      g.computeVertexNormals(); const under = b.mat('plaster', new THREE.Color(s.walls.color).lerp(new THREE.Color('#ffffff'), 0.2).getStyle()); under.side = THREE.DoubleSide; b.add(g, under);
      const rib = b.mat('stone_block', '#b5a892');
      if (cross) for (let k = 0; k < bays; k++) for (const q of [-1, 1]) { const at = (t: number): [number, number, number] => { const x = q * t * R * 0.995, z = -len / 2 + bay * (k + 0.5 + t * 0.4975); return [x, H + top(x, z) - 0.03, mid + z]; }; for (let i = -12; i < 12; i++) b.rod(at(i / 12), at((i + 1) / 12), 0.055, rib); }
      else for (let z = back + 0.6; z < front; z += 1.8) for (let i = -12; i < 12; i++) b.rod([R * Math.sin(i / 12 * 1.57), H + rise * Math.cos(i / 12 * 1.57) - 0.03, z], [R * Math.sin((i + 1) / 12 * 1.57), H + rise * Math.cos((i + 1) / 12 * 1.57) - 0.03, z], 0.06, rib);
      return;
    }
    default: b.box(W + 0.6, 0.12, len + 0.6, m, 0, H, mid);
  }
}

/** Nothing may stand inside the character, or between them and the viewer above table height. */
function clearOf(at: [number, number, number], yaw: number, radius: number, low = false): [number, number, number] {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  let x = at[0] * c + at[2] * s, z = -at[0] * s + at[2] * c;
  const y = Math.max(0, at[1]);
  if (Math.abs(x) < 0.42 + radius && Math.abs(z) < 0.45 + radius && !(low && z > 0.35)) { if (z > 0.1 && low) z = 0.55 + radius; else if (Math.abs(x) > 0.3) x = Math.sign(x) * (0.5 + radius); else z = -(0.55 + radius); }
  if (z > 0.3 && !low && Math.abs(x) < 0.75 + radius) x = (Math.sign(x) || 1) * (0.95 + radius);
  return [x * c - z * s, y, x * s + z * c];
}

function placeProps(b: Build, s: Scene, o: { W: number; back: number; front: number; inside: boolean; rand: () => number; yaw: number }) {
  const tops: { x: number; z: number; turn: number; w: number; d: number; h: number }[] = [];
  const order = [...s.props].sort((p, q) => Number(ON_TABLE.has(p.type)) - Number(ON_TABLE.has(q.type)));
  const make = (p: Prop, at: [number, number, number], turn: number, size: number) => {
    b.at = new THREE.Matrix4().makeRotationY(turn).scale(new THREE.Vector3(size, size, size)).setPosition(...at);
    MAKERS[p.type](b, p.color, o.rand);
    b.at = new THREE.Matrix4();
  };
  for (const p of order) {
    let [x, y, z] = p.at, turn = p.turn * Math.PI / 180;
    const size = clamp(p.size, 0.2, 6), top = TOPS[p.type];
    if (ON_WALL.has(p.type) && o.inside) {
      // Hang it on the nearest wall, at eye height unless told otherwise.
      const d = [[z - o.back, 0], [x + o.W / 2, Math.PI / 2], [o.W / 2 - x, -Math.PI / 2]].sort((q, r) => q[0] - r[0])[0][1];
      if (d === 0) { z = o.back + 0.02; x = clamp(x, -o.W / 2 + 0.5, o.W / 2 - 0.5); } else { x = Math.sign(-d) * (o.W / 2 - 0.02); z = clamp(z, o.back + 0.5, o.front - 0.6); }
      const low = p.type === 'curtain' || p.type === 'blackboard';
      make(p, [x, low ? 0 : y > 0.6 ? y : 1.75, z], d, size); continue;
    }
    if (ON_TABLE.has(p.type)) {
      const on = tops.map((t) => { const c = Math.cos(-t.turn), n = Math.sin(-t.turn), dx = x - t.x, dz = z - t.z; return { t, u: dx * c + dz * n, v: -dx * n + dz * c }; }).map((q) => ({ ...q, far: Math.hypot(Math.max(0, Math.abs(q.u) - q.t.w), Math.max(0, Math.abs(q.v) - q.t.d)) })).sort((q, r) => q.far - r.far)[0];
      if (on && on.far < 0.6 && (y > 0.2 || on.far === 0)) {
        const u = clamp(on.u, -on.t.w + 0.12, on.t.w - 0.12), v = clamp(on.v, -on.t.d + 0.1, on.t.d - 0.1), c = Math.cos(on.t.turn), n = Math.sin(on.t.turn);
        make(p, [on.t.x + u * c + v * n, on.t.h, on.t.z - u * n + v * c], turn, size); continue;
      }
      if (y > 0.2 && o.inside && !on) y = 0;
    }
    const low = !!top && top[2] < 0.9 || ON_TABLE.has(p.type) || p.type === 'rug';
    if (BACK_TO_WALL.has(p.type) && o.inside) { if (z - o.back < 1.1) { z = o.back + 0.26 * size; turn = 0; } else if (o.W / 2 - Math.abs(x) < 0.9) { x = Math.sign(x) * (o.W / 2 - 0.26 * size); turn = -Math.sign(x) * Math.PI / 2; } }
    if (p.type === 'chandelier') y = y > 1 ? y : s.size.height - 1.1;
    else if (p.type !== 'rug') [x, , z] = clearOf([x, y, z], o.yaw, (top ? top[1] : 0.2) * size, low);
    if (o.inside && p.type !== 'chandelier') { x = clamp(x, -o.W / 2 + 0.2, o.W / 2 - 0.2); z = Math.max(z, o.back + 0.2); }
    make(p, [x, p.type === 'rug' ? 0.004 : y > 0.05 && o.inside && !ON_TABLE.has(p.type) && p.type !== 'chandelier' ? 0 : y, z], turn, size);
    if (top) tops.push({ x, z, turn, w: top[0] * size, d: top[1] * size, h: top[2] * size + (y > 0.05 && !o.inside ? y : 0) });
  }
}

function shaft(at: THREE.Vector3, w: number, h: number, turn: number, sun: THREE.Vector3, color: string): THREE.Mesh {
  const L = 5, g = new THREE.BoxGeometry(turn ? L : w * 0.96, h * 0.94, turn ? w * 0.96 : L, 1, 1, 1), p = g.getAttribute('position'), along = new Float32Array(p.count), d = sun.clone().normalize().negate();
  for (let i = 0; i < p.count; i++) {
    const s = turn ? (p.getX(i) * Math.sign(-at.x) / L + 0.5) : p.getZ(i) / L + 0.5, y = p.getY(i), z = turn ? p.getZ(i) : p.getX(i);
    along[i] = s;
    const start = turn ? new THREE.Vector3(at.x, at.y + y, at.z + z) : new THREE.Vector3(at.x + z, at.y + y, at.z);
    start.addScaledVector(d, s * L); p.setXYZ(i, start.x, start.y, start.z);
  }
  g.computeVertexNormals(); g.setAttribute('along', new THREE.BufferAttribute(along, 1));
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { color: { value: new THREE.Color(color) } },
    vertexShader: 'attribute float along; varying float a; varying vec3 n, v; void main(){ a = along; vec4 p = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; v = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: 'uniform vec3 color; varying float a; varying vec3 n, v; void main(){ float e = abs(dot(normalize(n), normalize(v))); gl_FragColor = vec4(color * .05 * smoothstep(.02, .7, e) * pow(1. - a, 1.4), 1.); }' });
  const mesh = new THREE.Mesh(g, m); mesh.name = 'shaft';
  return mesh;
}

function fire(list: Flame[], bright: boolean) {
  const group = new THREE.Group(), parts: { mesh: THREE.Mesh; seed: number }[] = [], lights: { l: THREE.PointLight; base: number; seed: number }[] = [];
  const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { t: { value: 0 } },
    vertexShader: `attribute vec3 centre; attribute float size, seed; varying vec2 q; varying float s; void main(){ q = uv * 2. - 1.; s = seed; vec4 p = modelViewMatrix * vec4(centre, 1.);
      p.xy += vec2(position.x * 1.15, position.y * 2.1 + .45) * size * .034; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform float t; varying vec2 q; varying float s;
      float h(float x){ return fract(sin(x * 91.7) * 4375.5); } float n(float x){ float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.), f * f * (3. - 2. * f)); }
      void main(){ float y = q.y * .5 + .5, sway = (n(t * 3. + s * 9. + y * 1.6) - .5) * .7 * y * y; float w = .42 * sqrt(max(0., y * 1.25)) * pow(max(0., 1. - y * (1.05 + .12 * n(t * 5. + s))), .75) * 1.7; float d = abs(q.x + sway) / max(w, .001);
        float a = smoothstep(1., .25, d) * smoothstep(0., .1, y); vec3 c = mix(vec3(1., .3, .05), vec3(1., .82, .45), smoothstep(1., .3, d) * (1. - y * .4)); float glow = exp(-dot(q * vec2(1.1, 1.5) + vec2(0., .5), q * vec2(1.1, 1.5) + vec2(0., .5)) * 2.6) * .16;
        gl_FragColor = vec4(c * a * 3.2 + vec3(1., .5, .16) * glow, 1.); }` });
  const lit = list.filter((f) => f.size > 0);
  if (lit.length) {
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
    g.index = quad.index; g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv'));
    g.setAttribute('centre', new THREE.InstancedBufferAttribute(new Float32Array(lit.flatMap((f) => f.at.toArray())), 3));
    g.setAttribute('size', new THREE.InstancedBufferAttribute(new Float32Array(lit.map((f) => f.size)), 1)); g.setAttribute('seed', new THREE.InstancedBufferAttribute(new Float32Array(lit.map((_, i) => i * 1.37)), 1));
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.name = 'flames'; group.add(mesh); parts.push({ mesh, seed: 0 });
  }
  for (const f of list.filter((q) => q.light > 0).sort((x, y) => y.light - x.light).slice(0, 4)) {
    const l = new THREE.PointLight('#ffa050', 0, 0, 1.9); l.position.copy(f.at).y += 0.06; group.add(l); lights.push({ l, base: f.light * (bright ? 1.5 : 0.7), seed: f.at.x * 7 + f.at.z });
  }
  const update = (t: number) => { m.uniforms.t.value = t; for (const { l, base, seed } of lights) l.intensity = base * (0.9 + 0.08 * Math.sin(t * 9 + seed) + 0.07 * Math.sin(t * 17.3 + seed * 2)); };
  update(0);
  return { group, update };
}

function dust(W: number, H: number, back: number, front: number) {
  const n = 220, p = new Float32Array(n * 3), s = new Float32Array(n * 3).map(() => Math.random());
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const points = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffe9c4', size: 0.006, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
  points.frustumCulled = false; points.name = 'air';
  const update = (t: number) => { for (let i = 0; i < n; i++) { p[i * 3] = (((s[i * 3] + Math.sin(t * 0.05 + i) * 0.02) % 1) - 0.5) * W; p[i * 3 + 1] = ((s[i * 3 + 1] + t * 0.002 * (s[i * 3] - 0.6) + 10) % 1) * H; p[i * 3 + 2] = back + ((s[i * 3 + 2] + t * 0.003) % 1) * (front - back - 1.6); } g.getAttribute('position').needsUpdate = true; };
  update(0);
  return { points, update };
}
function fall(kind: 'snow' | 'rain') {
  const n = 1400, p = new Float32Array(n * 3), s = new Float32Array(n * 3).map(() => Math.random()), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const points = new THREE.Points(g, new THREE.PointsMaterial({ color: '#ffffff', size: kind === 'snow' ? 0.022 : 0.012, transparent: true, opacity: kind === 'snow' ? 0.8 : 0.35, depthWrite: false }));
  points.frustumCulled = false; points.name = 'air';
  const speed = kind === 'snow' ? 0.13 : 1.3;
  const update = (t: number) => { for (let i = 0; i < n; i++) { p[i * 3] = (s[i * 3] - 0.5) * 12 + (kind === 'snow' ? Math.sin(t * 0.7 + i) * 0.2 : 0); p[i * 3 + 1] = 6 * (1 - ((s[i * 3 + 1] + t * speed * (0.8 + 0.4 * s[i * 3])) % 1)); p[i * 3 + 2] = -9 + s[i * 3 + 2] * 10; } g.getAttribute('position').needsUpdate = true; };
  update(0);
  return { points, update };
}
