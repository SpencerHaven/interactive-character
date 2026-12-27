/** The sky and whatever lies on the horizon, drawn on the inside of a sphere. */
import * as THREE from 'three';
import type { Scene } from '../../shared/spec';

export interface Daylight { sun: string; sunPower: number; top: string; horizon: string; elevation: number; ground: string; night: boolean }
const DAY: Record<Scene['time'], Daylight> = {
  dawn: { sun: '#ffb487', sunPower: 2.2, top: '#5a7699', horizon: '#f2bd98', elevation: 0.2, ground: '#6a6058', night: false },
  morning: { sun: '#ffe2bd', sunPower: 4.2, top: '#4e7fb4', horizon: '#d8dfe0', elevation: 0.55, ground: '#7a7568', night: false },
  midday: { sun: '#fff3e0', sunPower: 5, top: '#3d74b4', horizon: '#cfdde6', elevation: 1.05, ground: '#8a8576', night: false },
  afternoon: { sun: '#ffdcae', sunPower: 4.4, top: '#4a7db4', horizon: '#dfdccb', elevation: 0.62, ground: '#7f7666', night: false },
  golden_hour: { sun: '#ffb163', sunPower: 4, top: '#5b7ba6', horizon: '#f7c98c', elevation: 0.3, ground: '#7a644c', night: false },
  dusk: { sun: '#e08a6a', sunPower: 1, top: '#2f3d62', horizon: '#c08078', elevation: 0.14, ground: '#3c3a40', night: false },
  night: { sun: '#8fa8d8', sunPower: 0.35, top: '#070b18', horizon: '#141c30', elevation: 0.7, ground: '#0c0e14', night: true },
};
const CLOUD = { clear: 0.18, cloudy: 0.55, overcast: 1, fog: 1, rain: 1, snow: 1 } as const;

export function daylight(s: Scene): Daylight & { cloud: number } {
  const d = DAY[s.time], cloud = CLOUD[s.weather];
  if (cloud < 1) return { ...d, cloud };
  // An overcast sky hides the sun and evens everything out.
  const grey = new THREE.Color(d.night ? '#10141c' : s.weather === 'rain' ? '#7f8890' : '#b4bcc2');
  const to = (c: string) => '#' + new THREE.Color(c).lerp(grey, 0.8).getHexString();
  return { ...d, cloud, sunPower: d.sunPower * 0.14, top: to(d.top), horizon: to(d.horizon) };
}

const RIDGES: Record<Scene['view'], { kind: number; near: string; high: number; layers: number }> = {
  sky: { kind: 0, near: '#6a7a5a', high: 0.015, layers: 1 }, hills: { kind: 0, near: '#5a6b3e', high: 0.09, layers: 4 }, mountains: { kind: 1, near: '#56606a', high: 0.26, layers: 4 },
  sea: { kind: 3, near: '#3a5a6a', high: 0, layers: 1 }, city: { kind: 2, near: '#8a7358', high: 0.13, layers: 3 }, desert: { kind: 0, near: '#c09a62', high: 0.05, layers: 3 },
  forest: { kind: 4, near: '#33472c', high: 0.12, layers: 3 }, fields: { kind: 0, near: '#8a8a48', high: 0.035, layers: 3 },
};

export function skyDome(s: Scene, sunFrom: THREE.Vector3): THREE.Mesh {
  const d = daylight(s), r = RIDGES[s.view], c = (x: string) => ({ value: new THREE.Color(x) });
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: c(d.top), horizon: c(d.horizon), sun: c(d.sun), near: c(r.near), dir: { value: sunFrom.clone().normalize() }, cloud: { value: d.cloud }, night: { value: d.night ? 1 : 0 },
      kind: { value: r.kind }, high: { value: r.high }, layers: { value: r.layers }, haze: { value: s.weather === 'fog' ? 0.95 : 0.55 }, power: { value: d.night ? 1 : 1.5 }, dim: { value: d.night ? 0.05 : s.time === 'dusk' ? 0.35 : 1 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 top, horizon, sun, near, dir; uniform float cloud, night, kind, high, layers, haze, power, dim;
      float h1(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(h1(i), h1(i+vec2(1,0)), f.x), mix(h1(i+vec2(0,1)), h1(i+vec2(1,1)), f.x), f.y); }
      float fb(vec2 p){ float a = 0., w = .5; for (int i = 0; i < 5; i++) { a += n2(p) * w; p = p * 2.03 + 7.; w *= .5; } return a; }
      float ridge(float az, float k){ float x = az * 3. + k * 19.;
        if (kind < .5) return .35 + .65 * fb(vec2(x * (1. + k * .3), k));
        if (kind < 1.5) return .3 + 1.1 * (1. - abs(fb(vec2(x * 1.4, k * 3.)) * 2. - 1.)) * fb(vec2(x * .7, k));
        if (kind < 2.5) { float c = floor(x * 7.), a = h1(vec2(c, k)), f = fract(x * 7.); float roof = a > .55 ? (1. - abs(f - .5) * 2.) * .22 : 0.; float tower = step(.93, h1(vec2(c * 3.1, k))) * .75; return .32 + a * .4 + roof + tower * smoothstep(.36, .3, abs(f - .5)); }
        return .5 + .3 * fb(vec2(x * 2., k)) + .32 * abs(sin(x * 30. + 4. * n2(vec2(x * 8., k)))) * n2(vec2(x * 16., k)); }
      void main(){ vec3 v = normalize(vDir); float up = max(v.y, 0.), az = atan(v.x, v.z);
        vec3 c = mix(horizon, top, pow(up, .55)); float s = max(dot(v, dir), 0.);
        c += sun * (pow(s, 800.) * 8. + pow(s, 12.) * .28) * (1. - cloud * .9);
        vec2 q = v.xz / (v.y + .18); float f = fb(q * 1.3 + 3.); float cover = smoothstep(.62 - cloud * .42, .86 - cloud * .3, f) * smoothstep(0., .16, v.y);
        c = mix(c, mix(horizon * .82, vec3(1.) * max(max(horizon.r, horizon.g), horizon.b) * 1.08, fb(q * 2.6)), cover * .85);
        if (night > .5 && cloud < 1.) { vec2 g = vec2(az * 90., v.y * 160.); float st = h1(floor(g)); c += step(.9965, st) * smoothstep(.45, .0, length(fract(g) - .5)) * 9.; }
        if (kind > 2.5 && kind < 3.5) { if (v.y < 0.) { float w = fb(vec2(az * 40., -1. / (v.y - .004) * .8)); c = mix(near * dim, horizon, .35 + .4 * w) * (.75 + .3 * w); c += sun * pow(max(0., 1. - abs(az - atan(dir.x, dir.z)) * 2.), 3.) * .35 * w; } }
        else for (float k = 0.; k < layers; k++) { float far = 1. - k / layers, y = ridge(az, k) * high * (1.1 - .55 * k / layers) - .012 * k;
            float e = smoothstep(.0012, -.0012, v.y - y); vec3 g = near * dim * (.75 + .5 * fb(vec2(az * 60., v.y * 220. + k)));
            c = mix(c, mix(g * mix(vec3(1.), sun, .4), horizon, haze * far + (1. - haze) * .12), e); }
        gl_FragColor = vec4(c * power * mix(1., .6, night), 1.); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(180, 64, 40), m);
  mesh.frustumCulled = false; mesh.name = 'sky';
  return mesh;
}
