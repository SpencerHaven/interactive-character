/** The live picture: a character in their setting, lit, filmed and finished like a photograph. */
import * as THREE from 'three';
import type { Look, Scene } from '../shared/spec';
import { buildHuman, type Human } from './human/human';
import { PIXEL, setHairDetail } from './human/hair';
import { Performer } from './human/performer';
import { buildWorld, type World } from './world/world';

export type Quality = 'low' | 'medium' | 'high';

const COPY = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.08, 400);
  performer?: Performer;
  human?: Human;
  private world?: World;
  private scene = new THREE.Scene();
  private frame = 0;
  private last = 0;
  private load_ = 0;
  private quality: Quality = 'high';
  private main!: THREE.WebGLRenderTarget; private shade!: THREE.WebGLRenderTarget; private shadeB!: THREE.WebGLRenderTarget; private blurA!: THREE.WebGLRenderTarget; private blurB!: THREE.WebGLRenderTarget; private bloom: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)); private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); private quadScene = new THREE.Scene();
  private passes: Record<'crevice' | 'even' | 'dof' | 'down' | 'blur' | 'final', THREE.ShaderMaterial>;
  private view = { yaw: 0, pitch: 0, zoom: 0, y: 1.5, wantYaw: 0, wantPitch: 0, wantZoom: 0 };
  /** Shifts the character sideways to make room for a panel, as a share of the picture's width. */
  offset = 0; private offsetNow = 0;
  exposure = 1;
  onFrame?: (dt: number) => void;

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.domElement.style.cssText = 'display:block;touch-action:none';
    host.append(this.renderer.domElement);
    this.quad.frustumCulled = false; this.quadScene.add(this.quad);
    const pass = (uniforms: Record<string, unknown>, fragmentShader: string) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, vertexShader: COPY, fragmentShader: `varying vec2 vUv;\n${fragmentShader}`,
      uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])) });
    const DEPTH = 'uniform sampler2D depth; uniform float near, far; float z(vec2 u){ float d = texture2D(depth, u).x; return near * far / (far - d * (far - near)); }';
    this.passes = {
      // Corners, folds and the places where things touch get less light: measured from the depth picture around each point.
      crevice: pass({ depth: null, near: 0.1, far: 100, inv: new THREE.Matrix4(), size: new THREE.Vector2(), scale: 1 }, `uniform mat4 inv; uniform vec2 size; uniform float scale; ${DEPTH}
        vec3 at(vec2 u){ vec4 p = inv * vec4(u * 2. - 1., texture2D(depth, u).x * 2. - 1., 1.); return p.xyz / p.w; }
        void main(){ vec3 p = at(vUv); if (-p.z > 30.) { gl_FragColor = vec4(1., -p.z, 0., 1.); return; }
          vec2 e = 1. / size; vec3 a = at(vUv + vec2(e.x, 0.)) - p, b = p - at(vUv - vec2(e.x, 0.)), c = at(vUv + vec2(0., e.y)) - p, d = p - at(vUv - vec2(0., e.y));
          vec3 n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(d.z) ? c : d));
          float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) * 6.2832, dark = 0.;
          // A tight look for creases and a wide one for whole forms.
          for (int i = 0; i < 16; i++) { float f = (float(i) + .5) / 16., g = float(i) * 2.39996 + spin, reach = (i & 1) == 0 ? .035 : .16; reach *= max(1., -p.z / 2.6);
            vec3 q = at(vUv + vec2(cos(g) / size.x * size.y, sin(g)) * sqrt(f) * reach * scale / -p.z) - p; float l = length(q);
            dark += max(0., dot(q, n) / max(l, 1e-4) - .12) * smoothstep(reach * 1.6, reach * .5, l); }
          gl_FragColor = vec4(clamp(1. - dark / 16. * 2.3, 0., 1.), -p.z, 0., 1.); }`),
      even: pass({ src: null, dir: new THREE.Vector2() }, 'uniform sampler2D src; uniform vec2 dir; void main(){ vec2 m = texture2D(src, vUv).xy; float s = m.x, w = 1.; for (int i = -3; i <= 3; i++) if (i != 0) { vec2 t = texture2D(src, vUv + dir * float(i)).xy; float k = exp(-abs(t.y - m.y) * 40. / max(m.y, 1.)); s += t.x * k; w += k; } gl_FragColor = vec4(s / w, m.y, 0., 1.); }'),
      // Things behind the character fall softly out of focus; nothing sharp bleeds into the blur.
      dof: pass({ src: null, depth: null, near: 0.1, far: 100, focus: 2, px: new THREE.Vector2(), strength: 1 }, `uniform sampler2D src; uniform float focus, strength; uniform vec2 px; ${DEPTH}
        float coc(float d){ return clamp((d - focus - .42) / d * 1.25, 0., 1.) * strength; }
        void main(){ float c = coc(z(vUv)); vec4 s = vec4(texture2D(src, vUv).rgb, 1.) * .05; 
          for (int i = 0; i < 40; i++) { float r = sqrt((float(i) + .5) / 40.), a = float(i) * 2.39996; vec2 u = vUv + vec2(cos(a), sin(a)) * r * px * 6.5 * max(c, .06); float k = coc(z(u)); float w = smoothstep(.0, .12, k) + .001; vec3 t = min(texture2D(src, u).rgb, vec3(6.)); s += vec4(t, 1.) * w; }
          gl_FragColor = vec4(s.rgb / s.a, c); }`),
      down: pass({ src: null, cut: 0 }, 'uniform sampler2D src; uniform float cut; void main(){ vec3 c = min(texture2D(src, vUv).rgb, vec3(12.)); float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * (cut > 0. ? smoothstep(cut, cut * 2.5, l) : 1.), 1.); }'),
      blur: pass({ src: null, dir: new THREE.Vector2() }, 'uniform sampler2D src; uniform vec2 dir; void main(){ vec3 c = texture2D(src, vUv).rgb * .227; for (int i = 1; i < 5; i++) { float w = i == 1 ? .1946 : i == 2 ? .1216 : i == 3 ? .054 : .0162; c += (texture2D(src, vUv + dir * float(i) * 1.4).rgb + texture2D(src, vUv - dir * float(i) * 1.4).rgb) * w; } gl_FragColor = vec4(c, 1.); }'),
      final: pass({ src: null, soft: null, shade: null, px: new THREE.Vector2(), b0: null, b1: null, b2: null, balance: new THREE.Vector3(1, 1, 1), useDof: 1, exposure: 1, t: 0, aspect: 1 }, `uniform sampler2D src, soft, shade, b0, b1, b2; uniform vec2 px; uniform float useDof, exposure, t, aspect; uniform vec3 balance;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + t) * 43758.5453); }
        // ACES fitted curve (Stephen Hill), a little gentler in the highlights.
        vec3 aces(vec3 c){ c = mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777) * c; c = (c * (c + .0245786) - .000090537) / (c * (.983729 * c + .432951) + .238081); return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602) * c, 0., 1.); }
        void main(){ vec3 c = texture2D(src, vUv).rgb;
          // A lone bright dot is an accident of sampling, not a light.
          vec3 most = max(max(texture2D(src, vUv + vec2(px.x, 0.)).rgb, texture2D(src, vUv - vec2(px.x, 0.)).rgb), max(texture2D(src, vUv + vec2(0., px.y)).rgb, texture2D(src, vUv - vec2(0., px.y)).rgb)); c = min(c, most * 1.15);
          if (useDof > .5) { vec4 s = texture2D(soft, vUv); c = mix(c, s.rgb, smoothstep(.02, .22, s.a)); float k = texture2D(shade, vUv).x; c *= mix(vec3(k), vec3(1.), .12 + .1 * vec3(1., .3, .1)); }
          c += (texture2D(b0, vUv).rgb * .5 + texture2D(b1, vUv).rgb * .35 + texture2D(b2, vUv).rgb * .3) * .28;
          vec2 q = (vUv - .5) * vec2(min(aspect, 1.6) * .8, 1.); c *= 1. - smoothstep(.32, 1.05, length(q)) * .55;
          c = aces(c * balance * exposure); c = mix(vec3(dot(c, vec3(.2126, .7152, .0722))), c, .96);
          c = mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); c += (h(vUv * 917.) - .5) * .014; gl_FragColor = vec4(c, 1.); }`),
    };
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize(); this.orbit();
  }

  setQuality(q: Quality) { if (q !== this.quality) { this.quality = q; this.detail = 1; setHairDetail({ low: 0.45, medium: 0.75, high: 1 }[q]); this.resize(); } }

  /** Share of the chosen resolution in use: lowered by itself on a computer that cannot keep up, or that slows as it warms. */
  private detail = 1; private times: number[] = [];
  private keepPace(ms: number) {
    // A long gap is a hidden tab or a character being built, not a slow picture.
    if (!this.performer || ms > 250) { this.times = []; return; }
    if (this.times.push(ms) < 120) return;
    const usual = this.times.sort((a, b) => a - b)[60]; this.times = [];
    if (usual > 26 && this.detail > 0.55) { this.detail = Math.max(0.55, this.detail * 0.85); this.resize(); }
  }

  private resize() {
    const w = Math.max(2, this.host.clientWidth), h = Math.max(2, this.host.clientHeight), dpr = Math.min(window.devicePixelRatio || 1, { low: 0.85, medium: 1.25, high: 2 }[this.quality]) * this.detail;
    this.renderer.setPixelRatio(dpr); this.renderer.setSize(w, h);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    for (const t of [this.main, this.blurA, this.blurB, this.shade, this.shadeB, ...this.bloom]) t?.dispose();
    [this.main, this.blurA, this.blurB, this.bloom, this.shade, this.shadeB] = this.targets(W, H);
  }
  private targets(W: number, H: number): [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget[], THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] {
    const target = (x: number, y: number, o: THREE.RenderTargetOptions = {}) => new THREE.WebGLRenderTarget(Math.max(1, x), Math.max(1, y), { type: THREE.HalfFloatType, depthBuffer: false, ...o });
    const main = target(W, H, { samples: this.quality === 'low' ? 2 : 4, depthBuffer: true });
    main.depthTexture = new THREE.DepthTexture(W, H, THREE.UnsignedIntType);
    return [main, target(W >> 1, H >> 1), target(W >> 1, H >> 1), [2, 3, 4].flatMap((k) => [target(W >> k, H >> k), target(W >> k, H >> k)]), target(W >> 1, H >> 1), target(W >> 1, H >> 1)];
  }

  /** Drag to look round, wheel to come closer: only a little, as if leaning in a chair. */
  private orbit() {
    const el = this.renderer.domElement, v = this.view;
    let down: { x: number; y: number; yaw: number; pitch: number } | undefined;
    el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, yaw: v.wantYaw, pitch: v.wantPitch }; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', (e) => { if (down) { v.wantYaw = THREE.MathUtils.clamp(down.yaw - (e.clientX - down.x) * 0.0022, -0.62, 0.62); v.wantPitch = THREE.MathUtils.clamp(down.pitch + (e.clientY - down.y) * 0.0014, -0.12, 0.28); } });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { down = undefined; });
    el.addEventListener('wheel', (e) => { e.preventDefault(); v.wantZoom = THREE.MathUtils.clamp(v.wantZoom - e.deltaY * 0.0007, -0.45, 0.6); }, { passive: false });
    el.addEventListener('dblclick', () => { v.wantYaw = v.wantPitch = v.wantZoom = 0; });
  }

  /** Swaps in another person and place. Returns false if a later call overtook this one. */
  async show(look: Look, place: Scene): Promise<boolean> {
    const turn = ++this.load_, human = await buildHuman(look);
    if (turn !== this.load_) { human.dispose(); return false; }
    const world = buildWorld(place);
    this.clear();
    this.scene = new THREE.Scene();
    this.world = world; this.human = human; this.performer = new Performer(human, look); this.performer.settle();
    this.scene.add(world.root); this.scene.fog = (world.root as any).fog ?? null;

    // Light the character by the place itself: photograph the surroundings from where they stand.
    const cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }), probe = new THREE.CubeCamera(0.1, 400, cube);
    probe.position.set(0, 1.45, 0.35); this.scene.add(probe); probe.updateMatrixWorld(true);
    const hide: THREE.Object3D[] = []; this.scene.traverse((o) => { if (['shaft', 'air', 'flames'].includes(o.name)) hide.push(o); });
    for (const o of hide) o.visible = false;
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    // Twice, so the second picture includes light bounced by the first.
    for (let i = 0; i < 2; i++) { probe.update(this.renderer, this.scene); const old = this.env; this.env = pmrem.fromCubemap(cube.texture); this.scene.environment = this.env.texture; old?.dispose(); }
    for (const o of hide) o.visible = true;
    const { level, tint } = this.brightness(cube); cube.dispose(); pmrem.dispose(); this.scene.remove(probe);
    this.scene.environmentIntensity = 0.72;

    // A soft portrait light from the direction of the real one, scaled to how bright the place is.
    const { key } = world, power = Math.max(level, 0.02), at = new THREE.Vector3(0, human.eyeY - 0.12, 0);
    const main = new THREE.SpotLight(key.color, power * 200 * key.power, 0, 0.42, 0.9, 2);
    main.position.copy(key.from).normalize().multiplyScalar(3.4).setY(key.from.y); main.target.position.copy(at); main.castShadow = true; main.shadow.autoUpdate = false; main.shadow.needsUpdate = true; this.shadow = main.shadow;
    main.shadow.mapSize.set(2048, 2048); main.shadow.bias = -0.0003; main.shadow.normalBias = 0.004; main.shadow.radius = 5; main.shadow.camera.near = 1; main.shadow.camera.far = 8;
    const rim = new THREE.SpotLight(new THREE.Color(key.color).lerp(new THREE.Color('#cfe0ff'), 0.5), power * 26, 0, 0.5, 1, 2);
    rim.position.set(-Math.sign(key.from.x) * 1.7, 2.5, -1.9); rim.target.position.copy(at);
    const fill = new THREE.SpotLight('#fff1e2', power * 2.5, 0, 0.5, 1, 2); fill.position.set(-Math.sign(key.from.x) * 1.4, 1.6, 2.6); fill.target.position.copy(at);
    main.name = 'main'; rim.name = 'rim'; fill.name = 'fill';
    this.scene.add(main, main.target, rim, rim.target, fill, fill.target, human.root);
    this.exposure = THREE.MathUtils.clamp(0.27 / power, 0.35, 9);
    // The eye adjusts to coloured light, though not entirely: a candlelit room stays warm.
    const wb = [tint.r, tint.g, tint.b].map((x) => Math.pow(Math.max(x, 0.05), -0.4)), even = 0.21 * wb[0] * tint.r + 0.72 * wb[1] * tint.g + 0.07 * wb[2] * tint.b;
    this.passes.final.uniforms.balance.value.set(...wb.map((x) => x / even) as [number, number, number]);
    this.view.y = human.eyeY - 0.17;
    // Everything is compiled and drawn once before the curtain goes up.
    this.performer.update(0.016); (this.scene.getObjectByName('sun') as THREE.DirectionalLight).shadow.needsUpdate = true; this.draw(0.016);
    return true;
  }
  private env?: THREE.WebGLRenderTarget;

  /** Average light level around the character, from a tiny copy of the surroundings. */
  private brightness(cube: THREE.WebGLCubeRenderTarget): { level: number; tint: THREE.Color } {
    const px = new Uint16Array(4 * 128 * 128); const mean = [0, 0, 0]; let sum = 0, n = 0;
    for (let f = 0; f < 6; f++) { this.renderer.readRenderTargetPixels(cube, 0, 0, 128, 128, px, f); for (let i = 0; i < px.length; i += 4 * 7) { const l = [0, 1, 2].reduce((s, k) => s + THREE.DataUtils.fromHalfFloat(px[i + k]) * [0.21, 0.72, 0.07][k], 0); sum += Math.log(Math.min(l, 8) + 0.004); n++; for (const k of [0, 1, 2]) mean[k] += THREE.DataUtils.fromHalfFloat(px[i + k]) / (l + 0.004); } }
    return { level: Math.exp(sum / n), tint: new THREE.Color(mean[0] / n, mean[1] / n, mean[2] / n) };
  }

  /** Where the mouth is on the page, and how wide the head is there, for placing a speech bubble. */
  mouthPoint() {
    const r = this.renderer.domElement.getBoundingClientRect(), y = this.human?.eyeY ?? 1.55, at = new THREE.Vector3(0, y - 0.07, 0.1).project(this.camera), side = new THREE.Vector3(0.2, y - 0.07, 0).project(this.camera);
    return { x: r.left + (at.x + 1) / 2 * r.width, y: r.top + (1 - at.y) / 2 * r.height, head: Math.abs(side.x - at.x) / 2 * r.width };
  }

  /** A small picture of them for the gallery. */
  async portrait(): Promise<Blob | undefined> {
    if (!this.performer) return;
    const w = 480, h = 600, r = this.renderer, cam = this.camera, keep = { aspect: cam.aspect, fov: cam.fov }, size = r.getSize(new THREE.Vector2()), dpr = r.getPixelRatio();
    const old = [this.main, this.blurA, this.blurB, this.bloom, this.shade, this.shadeB, this.offsetNow, this.offset] as const;
    r.setPixelRatio(1); r.setSize(w, h, false); [this.main, this.blurA, this.blurB, this.bloom, this.shade, this.shadeB] = this.targets(w, h);
    cam.aspect = w / h; cam.fov = 21; this.offset = this.offsetNow = 0; cam.updateProjectionMatrix();
    this.draw(0);
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d')!.drawImage(r.domElement, 0, 0);
    for (const t of [this.main, this.blurA, this.blurB, this.shade, this.shadeB, ...this.bloom]) t.dispose();
    [this.main, this.blurA, this.blurB, this.bloom, this.shade, this.shadeB, this.offsetNow, this.offset] = old;
    Object.assign(cam, keep); cam.updateProjectionMatrix(); r.setPixelRatio(dpr); r.setSize(size.x, size.y); this.draw(0);
    return new Promise((ok) => c.toBlob((b) => ok(b ?? undefined), 'image/jpeg', 0.86));
  }

  clear() {
    this.human?.dispose(); this.world?.dispose(); this.scene.traverse((o) => { const l = o as THREE.SpotLight; l.shadow?.map?.dispose(); });
    this.human = this.world = this.performer = undefined;
  }

  start() { const loop = (now: number) => { this.frame = requestAnimationFrame(loop); this.keepPace(now - this.last); const dt = Math.min((now - this.last) / 1000, 0.1); this.last = now; this.tick(Math.max(dt, 0)); }; cancelAnimationFrame(this.frame); this.last = performance.now(); this.frame = requestAnimationFrame(loop); }
  stop() { cancelAnimationFrame(this.frame); }

  tick(dt: number) {
    if (!this.performer) return;
    this.onFrame?.(dt);
    this.performer.target.copy(this.camera.position);
    this.performer.update(dt);
    this.draw(dt);
  }

  private time = 0;
  /** The character's own shadow, drawn afresh every other picture. */
  private shadow?: THREE.LightShadow; private odd = false;
  private draw(dt: number) {
    if (this.shadow && (this.odd = !this.odd)) this.shadow.needsUpdate = true;
    const v = this.view, k = 1 - Math.exp(-dt * 6), t = (this.time += dt), cam = this.camera, r = this.renderer;
    v.yaw += (v.wantYaw - v.yaw) * k; v.pitch += (v.wantPitch - v.pitch) * k; v.zoom += (v.wantZoom - v.zoom) * k; this.offsetNow += (this.offset - this.offsetNow) * k;
    // Narrow screens stand further back so the shoulders still fit.
    const d = (cam.aspect < 0.8 ? 2.35 : 1.95) - v.zoom, yaw = v.yaw + Math.sin(t * 0.11) * 0.012;
    cam.position.set(Math.sin(yaw) * d, v.y + 0.02 + Math.sin(v.pitch) * d + Math.sin(t * 0.17) * 0.004, Math.cos(yaw) * d);
    cam.lookAt(0, v.y + v.zoom * 0.16, 0.02);
    const W = 1000 * cam.aspect; cam.setViewOffset(W, 1000, -this.offsetNow * W, 0, W, 1000);
    this.world?.update(t);

    PIXEL.value = 2 * Math.tan(cam.fov * Math.PI / 360) / this.main.height;
    r.setRenderTarget(this.main); r.render(this.scene, cam);
    const run = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => { this.quad.material = m; r.setRenderTarget(to); r.render(this.quadScene, this.flat); };
    const { crevice, even, dof, down, blur, final } = this.passes, soft = this.quality !== 'low';
    if (soft) {
      const g = crevice.uniforms, w = this.shade.width, h = this.shade.height; g.depth.value = this.main.depthTexture; g.near.value = cam.near; g.far.value = cam.far; g.inv.value.copy(cam.projectionMatrixInverse); g.size.value.set(w, h); g.scale.value = 0.5 / Math.tan(cam.fov * Math.PI / 360); run(crevice, this.shade);
      even.uniforms.src.value = this.shade.texture; even.uniforms.dir.value.set(1 / w, 0); run(even, this.shadeB); even.uniforms.src.value = this.shadeB.texture; even.uniforms.dir.value.set(0, 1 / h); run(even, this.shade);
      Object.assign(dof.uniforms, {}); dof.uniforms.src.value = this.main.texture; dof.uniforms.depth.value = this.main.depthTexture; dof.uniforms.near.value = cam.near; dof.uniforms.far.value = cam.far;
      dof.uniforms.focus.value = d; dof.uniforms.px.value.set(1 / (this.blurA.width * (1080 / 540)) * (this.blurA.height / 270), 1 / 540); run(dof, this.blurA);
    }
    let from: THREE.WebGLRenderTarget = this.main;
    for (let i = 0; i < 3; i++) {
      const a = this.bloom[i * 2], b = this.bloom[i * 2 + 1];
      down.uniforms.src.value = from.texture; down.uniforms.cut.value = i ? 0 : 1.1 / this.exposure; run(down, a);
      blur.uniforms.src.value = a.texture; blur.uniforms.dir.value.set(1 / a.width, 0); run(blur, b);
      blur.uniforms.src.value = b.texture; blur.uniforms.dir.value.set(0, 1 / a.height); run(blur, a); from = a;
    }
    const u = final.uniforms; u.src.value = this.main.texture; u.soft.value = this.blurA.texture; u.shade.value = this.shade.texture; u.px.value.set(1 / this.main.width, 1 / this.main.height); u.b0.value = this.bloom[0].texture; u.b1.value = this.bloom[2].texture; u.b2.value = this.bloom[4].texture;
    u.useDof.value = soft ? 1 : 0; u.exposure.value = this.exposure; u.t.value = t % 10; u.aspect.value = cam.aspect; run(final, null);
  }
}
