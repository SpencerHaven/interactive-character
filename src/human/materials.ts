/** Skin, eye and hair shading on top of three.js's physical material. */
import * as THREE from 'three';
import { ASSETS, loadIndex } from './pack';
import type { Look } from '../../shared/spec';

const loader = new THREE.TextureLoader();
const textures = new Map<string, Promise<THREE.Texture>>();

export function loadTexture(file: string, srgb = true): Promise<THREE.Texture> {
  const key = file + srgb;
  let t = textures.get(key);
  if (!t) {
    t = loader.loadAsync(`${ASSETS}tex/${file}`).then((x) => {
      x.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      x.anisotropy = 8;
      return x;
    });
    textures.set(key, t);
  }
  return t;
}

/** Average colour of the face area in the skin photographs, which the requested tone is measured against. */
const SKIN_AVERAGE: Record<string, string> = { african: '#7a5238', asian: '#d3a17c', caucasian: '#d9ab8b' };

export async function skinMaterial(look: Look): Promise<THREE.MeshPhysicalMaterial> {
  const index = await loadIndex();
  const { african, asian, caucasian } = look.ancestry;
  const race = african >= asian && african >= caucasian && african > 0 ? 'african' : asian > caucasian ? 'asian' : 'caucasian';
  const age = look.age < 34 ? 'young' : look.age < 60 ? 'middleage' : 'old';
  const map = await loadTexture(index.skins[`${age}_${race}_${look.sex}`]);
  const m = new THREE.MeshPhysicalMaterial({
    map, bumpMap: map, bumpScale: 3.6, roughness: 0.52, specularIntensity: 0.6,
    sheen: 0.12, sheenRoughness: 0.6, sheenColor: new THREE.Color('#ffd9c4'),
  });
  // Shift the photograph's tone toward the requested one, in linear light, without losing its detail.
  const want = new THREE.Color(look.skinTone), have = new THREE.Color(SKIN_AVERAGE[race]);
  const ratio = (a: number, b: number) => THREE.MathUtils.clamp(a / b, 0.25, 1.7);
  m.color.setRGB(ratio(want.r, have.r), ratio(want.g, have.g), ratio(want.b, have.b), THREE.LinearSRGBColorSpace);
  patchSkin(m);
  return m;
}

const NOISE = /* glsl */ `
float hash31(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x), mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x), mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y), f.z);
}`;

/** Light scattering under the skin (red bleeds furthest past the shadow edge), plus pores finer than the photograph holds. */
function patchSkin(m: THREE.MeshPhysicalMaterial) {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest; attribute float oil; varying float vOil;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vOil = oil;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRest; varying float vOil;\n${NOISE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float blotch = vnoise(vRest * 60.) * .6 + vnoise(vRest * 140.) * .4;
        roughnessFactor = clamp(roughnessFactor + (blotch - .5) * .16 - vOil * .2, .26, 1.);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float px = length(fwidth(vRest));
          float fade = 1. - smoothstep(.00025, .0011, px);
          if (fade > 0.) {
            float e = .00022;
            vec3 q = vRest * 1500.;
            float h = vnoise(q) + .5 * vnoise(q * 2.1);
            vec3 grad = vec3(vnoise(q + vec3(.33,0,0)) , vnoise(q + vec3(0,.33,0)), vnoise(q + vec3(0,0,.33))) - vnoise(q);
            normal = normalize(normal - (normalMatrixish(grad)) * .34 * fade);
          }
        }`)
      .replace('void main() {', `vec3 normalMatrixish(vec3 v){ return (viewMatrix * vec4(v, 0.)).xyz; }\nvoid main() {`)
      .replace('#include <lights_physical_pars_fragment>', THREE.ShaderChunk.lights_physical_pars_fragment.replace(
        'vec3 irradiance = dotNL * directLight.color;',
        `vec3 wrapW = vec3(.3, .15, .1);
         float rawNL = dot( geometryNormal, directLight.direction );
         vec3 scatter = clamp((vec3(rawNL) + wrapW) / (1. + wrapW), 0., 1.);
         vec3 irradiance = dotNL * directLight.color;
         vec3 softIrradiance = scatter * scatter * directLight.color;`)
        .replace('reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );',
          'reflectedLight.directDiffuse += mix(irradiance, softIrradiance, .85) * diffuseBRDF * ( 1.0 - F );'));
  };
}

const IRIS: Record<Look['eyes'], string> = { blackbrown: '#3a2417', darkbrown: '#4e301c', brown: '#6e4527', brownlight: '#96683a', green: '#6f8050', grey: '#8a949a',
  blue: '#5f86a8', lightblue: '#8fb2c8', deepblue: '#3f6a9c', bluegreen: '#5f9090' };

export function eyeMaterials(map: THREE.Texture, colour: Look['eyes']) {
  const ball = new THREE.MeshPhysicalMaterial({ map, color: '#e6ddd6', roughness: 0.35, specularIntensity: 0.3, envMapIntensity: 0.6 });
  // The iris textures are painted dark; lift the iris and leave the white of the eye alone.
  ball.onBeforeCompile = (s) => {
    // Pale eyes glow if left bright; dark ones need some light to show they have an iris at all.
    const tone = new THREE.Color(IRIS[colour]), l = 0.21 * tone.r + 0.72 * tone.g + 0.07 * tone.b; if (tone.r < Math.max(tone.g, tone.b)) tone.lerp(new THREE.Color(l, l, l), 0.4);
    s.uniforms.iris = { value: tone.multiplyScalar(Math.min(1.7, Math.max(0.36, 0.085 / l))) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vEye;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEye = position / .0125;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 iris; varying vec3 vEye;').replace('#include <map_fragment>', `#include <map_fragment>
      float lum = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
      diffuseColor.rgb = mix(iris * smoothstep(.003, .035, lum) * (.75 + lum * 12.), diffuseColor.rgb, smoothstep(.1, .4, lum));
      // The upper lid and the corners keep light off the ball.
      diffuseColor.rgb *= (1. - .42 * smoothstep(0., .5, vEye.y)) * (1. - .45 * smoothstep(.45, .95, abs(vEye.x)));
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1., .82, .78), smoothstep(.4, .9, abs(vEye.x)) * smoothstep(.1, .4, lum));`);
  };
  // Nothing but its reflections: the window or lamp shining in the eye is what makes it look alive.
  const cornea = new THREE.MeshPhysicalMaterial({ color: '#000000', roughness: 0.09, metalness: 0, transparent: true, blending: THREE.AdditiveBlending, specularIntensity: 1, envMapIntensity: 0.9, depthWrite: false });
  return { ball, cornea };
}
