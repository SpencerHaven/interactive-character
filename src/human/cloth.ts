/** Cloth, leather, fur and metal: weave, folds, trims and patterns, computed in the shader so any colour works. */
import * as THREE from 'three';
import type { Garment } from '../../shared/spec';

export interface ClothOptions {
  color: string; color2?: string; fabric: Garment['fabric']; pattern?: Garment['pattern'] | 'mail';
  /** Strength of the small creases drawn by the shader. */
  creases?: number;
  /** Width of the contrasting band along cut edges, decimetres. */
  trim?: number;
}
const SURFACE: Record<Garment['fabric'], { roughness: number; sheen: number; metalness?: number; weave: number; scale: number }> = {
  wool: { roughness: 0.96, sheen: 0.35, weave: 0.5, scale: 34 }, linen: { roughness: 0.9, sheen: 0.12, weave: 0.6, scale: 42 },
  cotton: { roughness: 0.9, sheen: 0.1, weave: 0.35, scale: 50 }, silk: { roughness: 0.5, sheen: 0.6, weave: 0.08, scale: 70 },
  velvet: { roughness: 0.85, sheen: 1, weave: 0.15, scale: 60 }, leather: { roughness: 0.52, sheen: 0, weave: 0, scale: 1 },
  brocade: { roughness: 0.55, sheen: 0.4, weave: 0.35, scale: 40 }, metal: { roughness: 0.36, sheen: 0, metalness: 1, weave: 0, scale: 1 },
  fur: { roughness: 1, sheen: 0.8, weave: 0, scale: 1 },
};
const NOISE = /* glsl */ `
float ch31(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
float cnoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(ch31(i), ch31(i + vec3(1,0,0)), f.x), mix(ch31(i + vec3(0,1,0)), ch31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(ch31(i + vec3(0,0,1)), ch31(i + vec3(1,0,1)), f.x), mix(ch31(i + vec3(0,1,1)), ch31(i + vec3(1,1,1)), f.x), f.y), f.z); }`;

export function clothMaterial(o: ClothOptions): THREE.MeshPhysicalMaterial {
  const s = SURFACE[o.fabric];
  const m = new THREE.MeshPhysicalMaterial({ color: o.color, roughness: s.roughness, metalness: s.metalness ?? 0, side: THREE.DoubleSide,
    sheen: s.sheen, sheenRoughness: o.fabric === 'velvet' ? 0.3 : 0.55, sheenColor: new THREE.Color(o.color).lerp(new THREE.Color('#ffffff'), 0.35),
    envMapIntensity: s.metalness ? 1.2 : 0.8, specularIntensity: s.metalness || o.fabric === 'leather' ? 1 : o.fabric === 'silk' || o.fabric === 'brocade' ? 0.8 : 0.25 });
  const kind = { plain: 0, stripes: 1, checks: 2, damask: 3, trim: 0, embroidered: 4, mail: 5 }[o.pattern ?? 'plain'];
  // Even black wool returns some light.
  m.color.r = Math.max(m.color.r, 0.034); m.color.g = Math.max(m.color.g, 0.032); m.color.b = Math.max(m.color.b, 0.031);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.second = { value: new THREE.Color(o.color2 ?? o.color) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float cut; attribute vec2 pat; varying float vCut; varying vec2 vPat; varying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut = cut; vPat = pat; vRest = position * 10.;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vCut; varying vec2 vPat; varying vec3 vRest; uniform vec3 second;\n${NOISE}
        float creaseAt(vec3 p){ p.xz += (cnoise(p * .8) - .5) * .8; float a = cnoise(p * vec3(3.1, .55, 3.1)), b = cnoise(p * vec3(2.1, 1.5, 2.1) + 7.); return smoothstep(.2, .8, a) * .6 + b * .16; }
        float motif(vec2 q){ vec2 c = fract(q + vec2(0., .5 * mod(floor(q.x), 2.))) - .5; float r = length(c * vec2(1.15, .85)), a = atan(c.y, c.x);
          float leaf = smoothstep(.03, -.03, r - .3 - .1 * cos(a * 4.)) - smoothstep(.03, -.03, r - .17 - .06 * cos(a * 4. + 3.14));
          float dot_ = smoothstep(.02, -.02, r - .07); float net = smoothstep(.035, .0, abs(abs(c.x) + abs(c.y) - .5)); return clamp(leaf + dot_ + net * .7, 0., 1.); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        if (vCut < 0.) discard;
        float band = ${(o.trim ?? (o.pattern === 'trim' ? 0.22 : 0)).toFixed(3)}, two = 0.;
        ${kind === 1 ? 'two = smoothstep(.02, 0., abs(fract(vPat.x * 2.2) - .5) - .22);' : ''}
        ${kind === 2 ? 'two = .5 * step(.5, fract(vPat.x * 1.6)) + .5 * step(.5, fract(vPat.y * 1.6));' : ''}
        ${kind === 3 ? 'two = motif(vPat * .95) * .75;' : ''}
        ${kind === 4 ? 'two = motif(vPat * 1.5) * step(vCut, .62) * step(.1, vCut) + step(vCut, .1);' : ''}
        if (band > 0.) two = max(two, 1. - smoothstep(band - .012, band, vCut));
        diffuseColor.rgb = mix(diffuseColor.rgb, second, two);
        float hem = smoothstep(.0, .012, abs(vCut - .09)) * .18 + .82;
        diffuseColor.rgb *= mix(hem, 1., ${s.metalness ? '1.' : '.0'});
        diffuseColor.rgb *= (.9 + .2 * cnoise(vRest * 1.7)) * (.94 + .12 * cnoise(vRest * vec3(19., 13., 19.)));
        if (!gl_FrontFacing) diffuseColor.rgb *= .55;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 d = vec3(0.); float px = length(fwidth(vRest));
          ${(o.creases ?? 0.5) > 0 && !s.metalness ? `{ vec3 q = vRest; float e = .05, c0 = creaseAt(q);
            d += vec3(creaseAt(q + vec3(e,0,0)) - c0, creaseAt(q + vec3(0,e,0)) - c0, creaseAt(q + vec3(0,0,e)) - c0) / e * ${((o.creases ?? 0.5) * 0.09).toFixed(3)}; }` : ''}
          ${s.weave ? `{ float f = 1. - smoothstep(.003, .009, px); vec2 w = vPat * ${(s.scale * 3).toFixed(1)} * 3.14159;
            float along = sin(w.x + cnoise(vRest * 9.) * 1.5), over = sin(w.y + cnoise(vRest * 9. + 5.) * 1.5);
            normal = normalize(normal + (dFdx(vRest.x) >= 0. ? 1. : -1.) * vec3(along, over, 0.) * .11 * ${s.weave.toFixed(2)} * f);
            diffuseColor.rgb *= 1. - .1 * ${s.weave.toFixed(2)} * f * (along * over); }` : ''}
          ${o.fabric === 'leather' ? `{ vec3 q = vRest * 26.; float c0 = cnoise(q); d += (vec3(cnoise(q + vec3(.3,0,0)), cnoise(q + vec3(0,.3,0)), cnoise(q + vec3(0,0,.3))) - c0) * .5; }` : ''}
          ${o.fabric === 'metal' && kind !== 5 ? `{ vec3 q = vRest * 5.; float c0 = cnoise(q); d += (vec3(cnoise(q + vec3(.3,0,0)), cnoise(q + vec3(0,.3,0)), cnoise(q + vec3(0,0,.3))) - c0) * .015; roughnessFactor = clamp(roughnessFactor + (cnoise(vRest * 2.6) - .5) * .25, .08, 1.); }` : ''}
          ${o.fabric === 'fur' ? `{ vec3 q = vRest * vec3(17., 6., 17.); float c0 = cnoise(q); d += (vec3(cnoise(q + vec3(.4,0,0)), cnoise(q + vec3(0,.4,0)), cnoise(q + vec3(0,0,.4))) - c0) * 1.5; diffuseColor.rgb *= .55 + .8 * c0; }` : ''}
          ${kind === 5 ? `{ vec2 q = vPat * 9.; q.x += .5 * mod(floor(q.y), 2.); vec2 c = fract(q) - .5; float r = length(c), ring = smoothstep(.16, .05, abs(r - .36));
            float f = 1. - smoothstep(.02, .07, px); normal = normalize(normal + vec3(c / max(r, .05), 0.) * (r - .36) * -5. * ring * f); diffuseColor.rgb *= mix(.6, mix(.12, 1.15, ring), f); }` : ''}
          normal = normalize(normal - (viewMatrix * vec4(d, 0.)).xyz * faceDirection);
        }`);
  };
  // Options are baked into the shader text, so each combination is its own program.
  m.customProgramCacheKey = () => JSON.stringify([o.fabric, kind, o.creases, o.trim, o.pattern]);
  return m;
}

/** Shadows with the same cut-outs as the cloth itself. */
export function clothShadow(): THREE.MeshDepthMaterial {
  const d = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  d.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float cut; varying float vCut;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut = cut;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCut;').replace('#include <map_fragment>', '#include <map_fragment>\nif (vCut < 0.) discard;');
  };
  return d;
}
