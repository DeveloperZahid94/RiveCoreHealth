import {
  AdditiveBlending, AmbientLight, BackSide, type BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight, DoubleSide, FrontSide, Group, LatheGeometry, type Material, Mesh, MeshBasicMaterial,
  MeshPhysicalMaterial, NeutralToneMapping, type Object3D, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, type Texture, TextureLoader, TorusGeometry, Vector2, WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export type SceneName = 'hero' | 'scan' | 'tooth' | 'open' | 'implant' | 'smile' | 'pair';
type Vec = [number, number, number];

/** The height of the cut face and of the scan are in the tooth's own measure: crown 1.5, root tips -1.9. */
const CUT = -0.5, TOP = 1.75, BOTTOM = -2.15;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
/** Soft start and end between two moments. */
const between = (t: number, from: number, to: number) => { const x = clamp((t - from) / (to - from)); return x * x * (3 - 2 * x); };
const files = '/c/site/';
const loading = new Map<string, Promise<Map<string, Object3D>>>();
/** Each model is fetched once, whichever pictures use it. */
function model(name: string): Promise<Map<string, Object3D>> {
  let got = loading.get(name);
  if (!got) {
    got = new GLTFLoader().loadAsync(`${files}${name}.glb`).then((g) => new Map([...g.scene.children].map((o) => [o.name, o])));
    got.catch(() => loading.delete(name));
    loading.set(name, got);
  }
  return got;
}
const pose = (o: Object3D) => ({ position: o.position.toArray() as Vec, scale: o.scale.toArray() as Vec, quaternion: o.quaternion.clone() });
const geometry = (o: Object3D | undefined) => (o as Mesh).geometry;

interface Cut { uScan: { value: number }; uCut: { value: number }; uSide: { value: number }; uWire: { value: number }; }
/** Enamel. Parts of it can be taken away: what is cut open below the scan, what the scan has turned into lines, what a sweep has not reached. */
function enamel(cut: Cut, color = '#fbf9f6'): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 0.85, clearcoatRoughness: 0.16, sheen: 0.4, sheenColor: new Color('#dfe6ff'), sheenRoughness: 0.5, envMapIntensity: 1 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, cut);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (mat3(modelMatrix) * vec3(1.0)).x != 0.0 ? position * length(modelMatrix[0].xyz) : position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vAt; uniform float uScan; uniform float uCut; uniform float uSide; uniform float uWire;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (uCut > 0.5 && vAt.x < uSide && vAt.y < uScan) discard;\nif (uWire > 0.5 && vAt.y > uScan) discard;')
      // Roots are a little warmer than the crown.
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.965, 0.93, 0.885), vec3(1.0), smoothstep(-0.9, 0.35, vAt.y));');
  };
  return m;
}

export class Stage {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(28, 1, 0.1, 60);
  private readonly turning = new Group();
  private readonly keep: { dispose(): void }[] = [];
  private step: (t: number) => void = () => undefined;
  private frame = 0;
  private started = 0;
  private spent = 0;
  /** Where the pointer is, -1 to 1, and how far somebody has turned the model by hand. */
  readonly pointer = new Vector2();
  private readonly eased = new Vector2();
  private spin = 0;
  private speed = 0;
  private slow = 0;
  private ratio: number;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly name: SceneName, private readonly accent = '#ffffff') {
    this.renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
    this.ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
    this.renderer.toneMapping = NeutralToneMapping;
    this.scene.add(this.turning);
  }

  async load(): Promise<void> {
    const pmrem = new PMREMGenerator(this.renderer), room = new RoomEnvironment();
    const light = pmrem.fromScene(room, 0.05);
    this.scene.environment = light.texture;
    this.scene.environmentIntensity = 0.78;
    this.keep.push(light);
    pmrem.dispose(); room.dispose();
    await this[this.name]();
    this.resize();
    await this.renderer.compileAsync(this.scene, this.camera);
  }
  resize(): void {
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // A narrow picture steps back, so that the model is never cut off at the side.
    this.camera.zoom = Math.min(1, (w / h) / this.wide);
    this.camera.updateProjectionMatrix();
    if (!this.frame) this.draw(this.spent);
  }
  /** Width to height the scene is made for. */
  private wide = 1;

  play(): void {
    if (this.frame) return;
    this.started = performance.now() - this.spent * 1000;
    let last = performance.now();
    const next = (now: number) => {
      this.frame = requestAnimationFrame(next);
      this.spent = (now - this.started) / 1000;
      // A weak graphics chip gets fewer points instead of a page that stutters.
      this.slow = now - last > 34 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
      last = now;
      if (this.slow > 40 && this.ratio > 0.75) { this.ratio = Math.max(0.75, this.ratio * 0.7); this.slow = 0; this.resize(); }
      this.draw(this.spent);
      if (this.slow > 60 && this.ratio <= 0.75) this.weak();
    };
    this.frame = requestAnimationFrame(next);
  }
  pause(): void { cancelAnimationFrame(this.frame); this.frame = 0; }
  /** Moves the scene's clock, for the dots under the picture. */
  seek(t: number): void { this.spent = t; this.started = performance.now() - t * 1000; if (!this.frame) this.draw(t); }
  /** Called when the graphics chip cannot keep up even with few points. */
  weak: () => void = () => undefined;
  get time(): number { return this.spent; }
  turn(by: number): void { this.speed = by; this.spin += by; }
  draw(t: number): void {
    this.eased.lerp(this.pointer, 0.06);
    this.spin += this.speed *= 0.93;
    this.step(t);
    this.renderer.render(this.scene, this.camera);
  }
  dispose(): void {
    this.pause();
    // A group has neither material nor shape.
    this.scene.traverse((o) => { const m = o as Partial<Mesh>; (m.material as Material | undefined)?.dispose(); if (o.userData['own']) m.geometry?.dispose(); });
    this.keep.forEach((k) => k.dispose());
    this.renderer.dispose();
  }

  // ---- Parts
  private add<T extends Object3D>(o: T, to: Object3D = this.scene, own = true): T { o.userData['own'] = own; to.add(o); return o; }
  private lights(key: number, warm = '#fff3e4', cool = '#d3e0ff', ambient = 0): void {
    if (ambient) this.scene.add(new AmbientLight('#ffffff', ambient));
    for (const [color, strength, at] of [[warm, key, [3.5, 5, 5]], [cool, key * 0.35, [-5, 2, 2.5]], ['#ffffff', key * 0.8, [-1, 3, -5]]] as [string, number, Vec][]) {
      const l = new DirectionalLight(color, strength); l.position.set(...at); this.scene.add(l);
    }
  }
  private glow(size: number, color: string, opacity: number): Mesh {
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const g = c.getContext('2d') as CanvasRenderingContext2D, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const map = new CanvasTexture(c); this.keep.push(map);
    return new Mesh(new PlaneGeometry(size, size), new MeshBasicMaterial({ map, color, transparent: true, opacity, depthWrite: false }));
  }
  private cutting(): Cut { return { uScan: { value: BOTTOM }, uCut: { value: 0 }, uSide: { value: CUT }, uWire: { value: 0 } }; }
  /** The face of the cut: enamel, dentine and the soft inside, from the picture that says how deep each point is. */
  private async face(cut: Cut, to: Object3D): Promise<void> {
    const map: Texture = await new TextureLoader().loadAsync(`${files}section.png`);
    this.keep.push(map);
    const m = new ShaderMaterial({
      uniforms: { ...cut, map: { value: map } }, side: DoubleSide,
      vertexShader: 'varying vec2 vUv; varying float vY; void main() { vUv = uv; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D map; uniform float uScan; uniform float uCut; varying vec2 vUv; varying float vY;
        void main() {
          float d = texture2D(map, vUv).r * 0.5;
          if (uCut < 0.5 || vY > uScan || d < 0.004) discard;
          float w = 0.012, crown = smoothstep(-0.25, 0.35, vY), wall = mix(0.17, 0.33, crown);
          vec3 c = mix(vec3(0.45, 0.47, 0.53), vec3(0.93, 0.94, 0.97), smoothstep(0.028 - w, 0.028 + w, d));
          c = mix(c, vec3(0.62, 0.64, 0.70), smoothstep(0.1, 0.1 + w, d) * (1.0 - smoothstep(0.118, 0.118 + w, d)) * crown);
          c = mix(c, vec3(0.955, 0.935, 0.90), smoothstep(0.118, 0.13, d) * crown);
          vec3 soft = mix(vec3(0.74, 0.55, 0.56), vec3(0.56, 0.54, 0.60), smoothstep(-1.4, 0.7, vY));
          c = mix(c, vec3(0.50, 0.45, 0.50), smoothstep(wall - w, wall + w, d));
          c = mix(c, soft, smoothstep(wall + 0.02, wall + 0.05, d));
          c = mix(c, vec3(0.86, 0.72, 0.72), smoothstep(wall + 0.03, wall + 0.17, d) * 0.6);
          float edge = 1.0 - smoothstep(0.0, 0.16, uScan - vY);
          gl_FragColor = vec4(c + edge * vec3(0.35, 0.42, 0.5), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const plane = this.add(new Mesh(new PlaneGeometry(2.6, 3.9), m), to);
    plane.rotation.y = Math.PI / 2; plane.position.set(CUT + 0.002, -0.2, 0); // seen from the side that was taken away
    plane.scale.x = -1;
  }
  private ring(radius: number, thick: number, color: string, opacity: number, to: Object3D = this.scene): Mesh<TorusGeometry, MeshBasicMaterial> {
    const r = this.add(new Mesh(new TorusGeometry(radius, thick, 8, 160), new MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false })), to);
    r.rotation.x = Math.PI / 2;
    return r;
  }

  // ---- Scenes
  /** The tooth under glass on its stand. A ring of light rises and opens it. */
  async hero(): Promise<void> {
    const parts = await model('tooth'), cut = this.cutting(), at = pose(parts.get('tooth') as Object3D);
    this.wide = 1.12;
    this.lights(0.85);
    const tooth = this.add(new Mesh(geometry(parts.get('tooth')), enamel(cut)), this.turning, false);
    tooth.scale.set(...at.scale);
    await this.face(cut, this.turning);
    const white = new MeshPhysicalMaterial({ color: '#e9e6e2', roughness: 0.55, clearcoat: 0.3, envMapIntensity: 0.95 });
    const stand = this.add(new Mesh(new CylinderGeometry(2.05, 2.1, 0.2, 96), white)), foot = this.add(new Mesh(new CylinderGeometry(2.3, 2.34, 0.08, 96), white));
    stand.position.y = -2.02; foot.position.y = -2.15;
    const line = this.ring(2.12, 0.008, '#ffffff', 0.9); line.position.y = -1.92;
    const shade = this.glow(3.6, '#57534e', 0.42); shade.rotation.x = -Math.PI / 2; shade.position.y = -1.913; this.add(shade);
    // The glass: clear in the middle, bright at the rim.
    const curve = Array.from({ length: 40 }, (_, i) => { const a = (i / 39) * Math.PI * 0.5, r = 1.72; return i === 0 ? new Vector2(r, -1.9) : new Vector2(Math.cos(a) ** 0.55 * r, 0.75 + Math.sin(a) ** 0.8 * 1.15); });
    const glass = (side: typeof FrontSide | typeof BackSide, power: number) => this.add(new Mesh(new LatheGeometry(curve, 96), new ShaderMaterial({
      transparent: true, depthWrite: false, side,
      vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-p.xyz); vP = position; gl_Position = projectionMatrix * p; }',
      fragmentShader: `varying vec3 vN; varying vec3 vV; varying vec3 vP;
        void main() {
          float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
          float band = smoothstep(0.03, 0.0, abs(vN.x + 0.62) - 0.05) * 0.16 * smoothstep(-1.9, 0.6, vP.y);
          gl_FragColor = vec4(vec3(1.0), (f * 0.62 + 0.035 + band) * ${power.toFixed(2)});
        }`,
    })));
    glass(BackSide, 0.55); glass(FrontSide, 1);
    const orbit = this.add(new Group()), wide = this.ring(2.42, 0.012, '#ffffff', 0.85, orbit), second = this.ring(2.5, 0.005, '#ffffff', 0.7, orbit);
    second.rotation.y = 0.05; orbit.rotation.set(0.2, 0, -0.16);
    const dot = this.add(new Mesh(new CylinderGeometry(0.045, 0.045, 0.05, 20), new MeshBasicMaterial({ color: this.accent })), orbit);
    const scan = this.ring(1.5, 0.022, '#ffffff', 0, this.scene), halo = this.ring(1.5, 0.075, '#d9ecff', 0, this.scene);
    this.camera.position.set(0, 0.8, 11.2); this.camera.lookAt(0, -0.28, 0);
    this.step = (t) => {
      const c = t % 13, open = between(c, 1.2, 3.6) - between(c, 9.6, 11.8);
      cut.uCut.value = open > 0.001 ? 1 : 0;
      cut.uScan.value = BOTTOM + (TOP - BOTTOM) * open;
      const moving = open > 0.004 && open < 0.996 ? 1 : 0, lit = Math.min(1, open * 12, (1 - open) * 12) * moving;
      scan.position.y = halo.position.y = cut.uScan.value;
      scan.material.opacity = lit; halo.material.opacity = lit * 0.35;
      this.turning.rotation.y = 0.92 + Math.sin(t * 0.35) * 0.13 + this.eased.x * 0.28 + this.spin;
      this.turning.rotation.x = -this.eased.y * 0.07;
      wide.material.opacity = 0.7 + 0.2 * Math.sin(t);
      const a = t * 0.55; dot.position.set(Math.cos(a) * 2.42, 0, Math.sin(a) * 2.42);
      orbit.rotation.z = -0.16 + Math.sin(t * 0.3) * 0.05;
    };
  }
  /** Dark: a line of light turns the tooth into its measured net; then a sweep turns that into a smile. */
  async scan(): Promise<void> {
    const parts = await model('tooth'), solid = this.cutting(), at = pose(parts.get('tooth') as Object3D);
    solid.uWire.value = 1;
    this.wide = 1.3;
    this.lights(0.9, '#ffffff', '#8fd0ff');
    const body = this.add(new Group(), this.turning);
    const shell = this.add(new Mesh(geometry(parts.get('tooth')), enamel(solid, '#f3f5f8')), body, false); shell.scale.set(...at.scale);
    // First only its depth, so that lines at the back stay at the back.
    const hide = this.add(new Mesh(geometry(parts.get('tooth')), new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 })), body, false); hide.scale.set(...at.scale); hide.renderOrder = 1;
    // The net: lines at even steps along each axis, always the two that lie flat on the skin at that place.
    const lines = (opacity: number, front: boolean) => {
      const m = new ShaderMaterial({
        uniforms: { uScan: solid.uScan, uOpacity: { value: opacity } }, transparent: true, depthWrite: false, depthTest: front, side: front ? FrontSide : BackSide, blending: AdditiveBlending,
        vertexShader: 'varying vec3 vAt; varying vec3 vN; varying float vF; void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vAt = position * length(modelMatrix[1].xyz); vN = normal; vF = 1.0 - abs(dot(normalize(normalMatrix * normal), normalize(-p.xyz))); gl_Position = projectionMatrix * p; }',
        fragmentShader: `varying vec3 vAt; varying vec3 vN; varying float vF; uniform float uScan; uniform float uOpacity;
          void main() {
            if (vAt.y < uScan) discard;
            vec3 n = abs(normalize(vN)), g = vAt / 0.088, w = fwidth(g) * 0.75 + 0.02, l = 1.0 - smoothstep(w * 0.5, w * 1.5, abs(fract(g - 0.5) - 0.5));
            float side = smoothstep(-0.06, 0.06, n.z - n.x), top = smoothstep(0.72, 0.86, n.y);
            float line = max(l.y * (1.0 - top), max(l.x * max(side, top), l.z * max(1.0 - side, top)));
            float near = 1.0 - smoothstep(0.0, 0.8, vAt.y - uScan);
            vec3 c = mix(vec3(0.50, 0.76, 0.92), vec3(1.0), vF * 0.8 + near * 0.3);
            gl_FragColor = vec4(c, uOpacity * (line * (0.55 + 0.45 * vF) + 0.05 + 0.5 * pow(vF, 3.0) + near * 0.10));
          }`,
      });
      const l = this.add(new Mesh(geometry(parts.get('tooth')), m), body, false); l.scale.set(...at.scale); l.renderOrder = 2;
      return m;
    };
    const wires = [lines(0.9, true), lines(0.2, false)];
    const mist = this.glow(6.5, '#2d6f96', 0.32); mist.position.z = -2; this.add(mist);
    const beam = this.add(new Group()), core = new Mesh(new PlaneGeometry(5.4, 0.022), new MeshBasicMaterial({ color: '#dff6ff', transparent: true, depthTest: false }));
    const soft = this.glow(1, '#5cc8f5', 0.85); soft.scale.set(6.4, 0.5, 1); (soft.material as MeshBasicMaterial).depthTest = false; (soft.material as MeshBasicMaterial).blending = AdditiveBlending;
    beam.add(core, soft); beam.position.z = 1.6; beam.rotation.z = 0.035; beam.children.forEach((c) => { c.renderOrder = 5; c.userData['own'] = true; });
    const mouth = await this.mouth(this.scene), sweep = mouth.sweep;
    this.camera.position.set(0, 0.55, 9.6); this.camera.lookAt(0, -0.2, 0);
    this.step = (t) => {
      const c = t % 16, down = between(c, 1, 4.2), change = between(c, 6.4, 8.2), back = between(c, 14.6, 15.8), smile = change - back;
      solid.uScan.value = TOP - (TOP - BOTTOM) * down;
      if (c > 14.6) solid.uScan.value = TOP; // whole again for the next round
      beam.position.y = solid.uScan.value; beam.visible = down > 0.001 && down < 0.999;
      hide.visible = change < 0.02 || c > 14.6; body.visible = smile < 0.99;
      const seen = 1 - (c > 14.6 ? 1 - back : change);
      wires.forEach((w, i) => (w.uniforms['uOpacity'].value = (i ? 0.2 : 0.9) * seen));
      shell.visible = c < 6 || c > 14.6;
      mouth.group.visible = c > 6.4 && c < 15.8;
      sweep.value = -2.6 + 5.4 * between(c, 6.6, 9.4) ;
      mouth.group.scale.setScalar((0.82 + 0.3 * between(c, 6.6, 9.8)) * (1 - back * 0.12)); mouth.fade.value = 1 - back;
      mouth.group.rotation.set(-this.eased.y * 0.12, Math.sin(t * 0.5) * 0.09 + this.eased.x * 0.22 + this.spin, 0);
      this.turning.rotation.y = 0.35 + t * 0.32 + this.spin;
      (mist.material as MeshBasicMaterial).opacity = 0.32 * (1 - smile * 0.7);
    };
  }
  /** Lips and teeth. `sweep`: up to where it is there; the edge shines. `shade`: 0 white, 1 as before a whitening. */
  private async mouth(to: Object3D) {
    const parts = await model('smile'), group = this.add(new Group(), to), sweep = { value: 9 }, fade = { value: 1 };
    const reveal = (m: MeshPhysicalMaterial | MeshBasicMaterial, shaded = false) => {
      m.transparent = true;
      m.customProgramCacheKey = () => `mouth ${shaded}`; // else both kinds share one program
      m.onBeforeCompile = (s) => {
        Object.assign(s.uniforms, { uSweep: sweep, uFade: fade });
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vX; varying float vYy;').replace('#include <project_vertex>', '#include <project_vertex>\nvec4 atGroup = modelMatrix * vec4(transformed, 1.0); vX = atGroup.x; vYy = atGroup.y;');
        s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vX; varying float vYy; uniform float uSweep; uniform float uFade;')
          // The upper lip throws a shadow on the teeth, and the corners of the mouth are dark.
          .replace('#include <color_fragment>', shaded ? '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.50, 0.40, 0.38), vec3(1.0), smoothstep(0.42, 0.16, vYy + 0.05 * vX * vX)) * mix(vec3(1.0), vec3(0.42, 0.32, 0.31), smoothstep(0.35, 1.55, abs(vX))) * mix(vec3(0.74, 0.66, 0.64), vec3(1.0), smoothstep(-0.24, 0.02, vYy - 0.12 * vX * vX));' : '#include <color_fragment>')
          .replace('#include <dithering_fragment>', '#include <dithering_fragment>\nfloat past = uSweep - vX - vYy * 0.25; if (past < 0.0) discard; float rim = 1.0 - smoothstep(0.0, 0.42, past); gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.62, 0.9, 1.0), rim * 0.85); gl_FragColor.a = uFade * (1.0 - rim * 0.35);');
      };
      return m;
    };
    const white = reveal(new MeshPhysicalMaterial({ color: '#f5f1ea', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 0.9 }), true) as MeshPhysicalMaterial;
    const look: Record<string, Material> = {
      lips: reveal(new MeshPhysicalMaterial({ color: '#8f443f', roughness: 0.52, clearcoat: 0.35, clearcoatRoughness: 0.34, envMapIntensity: 0.85, side: DoubleSide })),
      gum: reveal(new MeshPhysicalMaterial({ color: '#a04a4b', roughness: 0.4, clearcoat: 0.7, envMapIntensity: 0.5, side: DoubleSide }), true), dark: reveal(new MeshBasicMaterial({ color: '#1d0a0b', side: DoubleSide })),
    };
    for (const [name, o] of parts) {
      const m = this.add(new Mesh(geometry(o), look[name] ?? white), group, false), p = pose(o);
      m.position.set(...p.position); m.scale.set(...p.scale); m.quaternion.copy(p.quaternion);
    }
    group.position.y = 0.3;
    const inner = new Group(); inner.add(...group.children); inner.position.y = 0.42; group.add(inner); group.position.y = 0;
    return { group, sweep, fade, white };
  }
  async smile(): Promise<void> {
    this.wide = 1.75; this.lights(0.9, '#fff1e6', '#e6eeff');
    const m = await this.mouth(this.turning);
    this.shade = (v) => m.white.color.set('#f5f1ea').lerp(new Color('#dcc79c'), v);
    this.camera.position.set(0, 0.1, 4.9); this.camera.lookAt(0, -0.02, 0);
    this.step = (t) => { this.turning.rotation.y = Math.sin(t * 0.5) * 0.12 + this.eased.x * 0.25; this.turning.rotation.x = -this.eased.y * 0.1; };
  }
  /** Colour of the teeth in the smile: 0 white, 1 yellowish. */
  shade: (v: number) => void = () => undefined;
  private async single(open: boolean): Promise<void> {
    const parts = await model('tooth'), cut = this.cutting(), at = pose(parts.get('tooth') as Object3D);
    this.wide = 0.8; this.lights(0.85);
    this.add(new Mesh(geometry(parts.get('tooth')), enamel(cut)), this.turning, false).scale.set(...at.scale);
    if (open) { cut.uCut.value = 1; cut.uScan.value = TOP; await this.face(cut, this.turning); }
    this.camera.position.set(0, 1.1, 10); this.camera.lookAt(0, -0.2, 0);
    this.step = (t) => { this.turning.rotation.y = (open ? 0.92 : 0.5) + Math.sin(t * 0.6) * 0.2; };
  }
  tooth = () => this.single(false);
  open = () => this.single(true);
  async implant(): Promise<void> {
    const parts = await model('implant');
    this.wide = 0.8; this.lights(0.85);
    const metal = new MeshPhysicalMaterial({ color: '#b9bec6', metalness: 0.95, roughness: 0.28, envMapIntensity: 1.1 });
    for (const [name, o] of parts) { const p = pose(o), m = this.add(new Mesh(geometry(o), name === 'screw' ? metal : enamel(this.cutting())), this.turning, false); m.position.set(...p.position); m.scale.set(...p.scale); if (name === 'crown') m.position.y += 0.3; }
    this.turning.rotation.z = 0.12;
    this.camera.position.set(0, 1.1, 10); this.camera.lookAt(0, -0.2, 0);
    this.step = (t) => { this.turning.rotation.y = 0.5 + Math.sin(t * 0.6) * 0.2; };
  }
  async pair(): Promise<void> {
    const parts = await model('tooth'), at = pose(parts.get('tooth') as Object3D);
    this.wide = 1; this.lights(0.85);
    for (const [x, y, z, turn, tilt] of [[-0.95, 0.15, 0, 0.4, 0.16], [1.05, -0.1, -0.9, 0.9, -0.14]]) {
      const m = this.add(new Mesh(geometry(parts.get('tooth')), enamel(this.cutting())), this.turning, false);
      m.scale.set(...at.scale).multiplyScalar(0.8); m.position.set(x, y, z); m.rotation.set(0, turn, tilt);
    }
    this.camera.position.set(0, 1.3, 10); this.camera.lookAt(0, -0.15, 0);
    this.step = (t) => { this.turning.rotation.y = Math.sin(t * 0.6) * 0.15; };
  }
}
