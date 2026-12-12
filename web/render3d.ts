import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { N8AOPass } from 'n8ao';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { Simulation } from '../src/core/sim.ts';
import type { Exterior } from './world.ts';
import { buildExterior } from './world.ts';

export type Pov = 'overview' | 'picker' | 'robot' | 'inspector' | 'visitor';

/*
 * The 3D floor, built the way large warehouse viewers are: one InstancedMesh per kind of
 * object (racks, pods, robot bodies...), so 800 robots and ~8k rack cells cost a handful of
 * draw calls. One grid cell = one world unit; the floor lies in the XZ plane.
 *
 * Story on screen (Kiva style): blue pods wait in the aisles on short legs, an orange robot
 * drives under one, lifts it, and carries it to a teal picking station where a worker stands.
 */

const C = {
  bg: 0xd8d3ca,
  floor: 0xc4b8a4, // warm sand, darker than the cream robots so they read
  wall: 0x8c867c,
  robot: 0xfff4e6, // cream shell; status shows in the eyes
  detour: 0xd9c9ff,
  robotTop: 0xf2b8a8,
  station: 0x6fd8b8,
  worker: 0xdfe5ea,
  vest: 0xd8ff3e,
  dropped: 0xff6b5e,
  path: 0xffd27a,
};

const ROBOT_H = 0.26;
const POD_LEGS = 0.34; // a waiting pod stands this high, so a robot fits under it
const LIFT = 0.1; // extra height while carried

/** Vignette and fine film grain, applied after tone mapping. */
const FILM = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= smoothstep(0.95, 0.35, d) * 0.35 + 0.65;
      c.rgb += (hash(vUv * 1000.0) - 0.5) * 0.018;
      gl_FragColor = c;
    }`,
};

/** Canvas-drawn texture: blue frame with rows of yellow bins, like a Kiva pod. */
function podTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // Mostly blue with small bins, so pods still read as blue from far away.
  g.fillStyle = '#6ea4ea'; // a step deeper than before so pods stand apart from the sage racks
  g.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      g.fillStyle = ['#ffc2d1', '#b8ecd4', '#ffe3a3'][(row + col) % 3];
      g.fillRect(14 + col * 38, 14 + row * 30, 24, 12);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Steel racking: dark uprights, orange beams, cartons on each level. */
function rackTexture(): THREE.CanvasTexture {
  // One rack bay face: sage uprights, coral beams, three levels of kraft cartons in
  // varied sizes with tape and a soft shadow under each, so it reads at any distance.
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#dfe8de'; // back panel, pale sage
  g.fillRect(0, 0, S, S);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let level = 0; level < 3; level++) {
    const floorY = 78 + level * 84; // beam top of this level
    let x = 16;
    while (x < S - 30) {
      const w = 36 + Math.floor(rnd() * 34);
      const h = 34 + Math.floor(rnd() * 28);
      if (x + w > S - 14) break;
      const y = floorY - h;
      g.fillStyle = 'rgba(80,60,40,0.18)';
      g.fillRect(x + 3, floorY - 4, w, 4); // contact shadow
      g.fillStyle = ['#ddbf95', '#e6cba4', '#d3b388'][Math.floor(rnd() * 3)];
      g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(x, y, w, 4); // top light
      g.fillStyle = '#c9a676';
      g.fillRect(x + w / 2 - 3, y, 6, h); // tape
      if (rnd() > 0.5) {
        g.fillStyle = '#fffaf2';
        g.fillRect(x + 6, y + h - 16, 14, 9); // label
      }
      x += w + 6;
    }
    g.fillStyle = '#ef9c88'; // beam
    g.fillRect(0, floorY, S, 8);
    g.fillStyle = '#d9826e';
    g.fillRect(0, floorY + 8, S, 2);
  }
  g.fillStyle = '#a6c4a9'; // uprights
  g.fillRect(0, 0, 10, S);
  g.fillRect(S - 10, 0, 10, S);
  g.fillStyle = '#8fb093';
  for (let y = 6; y < S; y += 14) {
    g.fillRect(3, y, 4, 6);
    g.fillRect(S - 7, y, 4, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Rack seen from above: four carton tops with tape, on a sage frame. */
function rackTopTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // Wider sage frame and smaller cartons than before: from above, racks read green, pods blue.
  g.fillStyle = '#a6c4a9';
  g.fillRect(0, 0, 128, 128);
  const tones = ['#e6cba4', '#ddbf95', '#d9b98e', '#e9d1ad'];
  [[14, 14], [70, 14], [14, 70], [70, 70]].forEach(([x, y], k) => {
    g.fillStyle = tones[k];
    g.fillRect(x, y, 44, 44);
    g.fillStyle = '#c9a676';
    g.fillRect(x + 19, y, 6, 44); // tape
    g.fillStyle = 'rgba(80,60,40,0.12)';
    g.fillRect(x, y + 40, 44, 4);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Intel, Mali and Adreno GPUs, read from the unmasked renderer string when the browser exposes it. */
function isIntegratedGpu(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  return /intel|uhd|iris|mali|adreno/i.test(name);
}

function podGeometry(): THREE.BufferGeometry {
  // Non-indexed so it merges with the legs (RoundedBoxGeometry and BoxGeometry differ).
  const body = new RoundedBoxGeometry(0.74, 0.78, 0.74, 2, 0.04).toNonIndexed();
  body.translate(0, POD_LEGS + 0.39, 0);
  const legs: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]]) {
    const leg = new THREE.BoxGeometry(0.06, POD_LEGS, 0.06).toNonIndexed();
    leg.translate(x, POD_LEGS / 2, z);
    legs.push(leg);
  }
  // group 0 = textured body, group 1 = legs
  return mergeGeometries([body, mergeGeometries(legs)], true);
}

export class Floor3DRenderer {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
  private controls: OrbitControls;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private film: ShaderPass;
  private ao: N8AOPass | null = null;
  private frameTimes: number[] = [];
  private lastFrame = 0;
  private robotLed!: THREE.InstancedMesh;
  /** Flat status ring on top of each robot (or its pod), readable from the far overview. */
  private statusRing!: THREE.InstancedMesh;
  /** Mouths: [happy, flat, sad], chosen per robot from its battery level (see battery()). */
  private mouths: THREE.InstancedMesh[] = [];
  private intro: { from: THREE.Vector3; to: THREE.Vector3; start: number } | null = null;
  private home = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private shift: { keys: { t: number; pos: THREE.Vector3; target: THREE.Vector3 }[]; start: number; done: () => void; roofUntil?: number } | null = null;
  private workerMeshes: THREE.InstancedMesh[] = [];
  private ceiling?: THREE.InstancedMesh;
  private exterior?: Exterior;
  private roof?: THREE.Group;
  private chargerLed?: THREE.InstancedMesh;
  private showRoof = false;
  pov: Pov = 'overview';
  povRobot = -1;
  private povLook = new THREE.Vector3();
  private povPos = new THREE.Vector3();
  /** While true the camera holds a slow aerial drift behind the clock-in screen. */
  waitingForShift = false;
  private sim!: Simulation;
  private world = new THREE.Group(); // rebuilt per simulation
  private dynamicObstacles?: THREE.InstancedMesh;

  private robotBody!: THREE.InstancedMesh;
  private robotTop!: THREE.InstancedMesh;
  private robotNose!: THREE.InstancedMesh;
  private carriedPods!: THREE.InstancedMesh;
  private waitingPods!: THREE.InstancedMesh;
  private headings = new Float32Array(0);
  private wasCarrying = new Uint8Array(0);
  private liftStart = new Float64Array(0);
  private drops: { x: number; z: number; start: number }[] = [];
  private selectRing: THREE.Mesh;
  private goalRing: THREE.Mesh;
  private pathLine: THREE.Line;
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private podTex = podTexture();
  private rackTex = rackTexture();
  follow = false;

  private m = new THREE.Matrix4();
  private part = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private v2 = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private one = new THREE.Vector3(1, 1, 1);
  private zero = new THREE.Vector3(0, 0, 0);
  private up = new THREE.Vector3(0, 1, 0);
  private color = new THREE.Color();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.scene.background = new THREE.Color(C.bg);
    // Soft studio reflections on the glossy floor and robot bodies.
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.35;
    this.scene.add(this.world);

    this.composer = new EffectComposer(this.renderer);
    // Integrated and mobile GPUs ran this at 6-9 fps before adaptQuality caught up, so they
    // start with AO and bloom off. Everything else starts high and adapts down if needed.
    const low = isIntegratedGpu(this.renderer);
    if (low) this.composer.addPass(new RenderPass(this.scene, this.camera));
    else {
      // N8AO renders the scene plus screen-space ambient occlusion: contact shadows under
      // robots and pods, darker aisles between racks. This is most of the "real" look.
      const ao = new N8AOPass(this.scene, this.camera, 1, 1);
      ao.configuration.aoRadius = 1.6;
      ao.configuration.distanceFalloff = 0.6;
      ao.configuration.intensity = 3.2;
      ao.configuration.gammaCorrection = false; // OutputPass does it
      ao.configuration.halfRes = true;
      ao.setQualityMode('Low');
      this.ao = ao;
      this.composer.addPass(ao);
    }
    // High threshold: only the emissive bits (status LEDs, station pads, path) glow.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.4, 0.95);
    this.bloom.enabled = !low;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.film = new ShaderPass(FILM);
    this.composer.addPass(this.film);

    this.scene.add(new THREE.HemisphereLight(0xfff6e8, 0x8a8174, 0.85));
    // Cool rim light from the far side against the warm key: the teal/orange film look.
    const rim = new THREE.DirectionalLight(0xfff0dc, 0.5);
    rim.name = 'rim';
    this.scene.add(rim);
    const sun = new THREE.DirectionalLight(0xffd2a0, 2.8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.bias = -0.0008;
    sun.name = 'sun';
    this.scene.add(sun, sun.target);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47; // never go under the floor
    this.controls.screenSpacePanning = false;

    this.selectRing = new THREE.Mesh(
      new THREE.RingGeometry(0.55, 0.68, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 }),
    );
    this.goalRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.6, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: C.path, transparent: true }),
    );
    this.pathLine = new THREE.Line(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: C.path, dashSize: 0.45, gapSize: 0.3 }),
    );
    for (const o of [this.selectRing, this.goalRing, this.pathLine]) {
      o.visible = false;
      this.scene.add(o);
    }
  }

  // ---------- grid <-> world ----------
  private wx(cell: number): number {
    return (cell % this.sim.grid.width) - this.sim.grid.width / 2 + 0.5;
  }
  private wz(cell: number): number {
    return Math.floor(cell / this.sim.grid.width) - this.sim.grid.height / 2 + 0.5;
  }

  setSimulation(sim: Simulation): void {
    const sameMap = this.sim && this.sim.grid.width === sim.grid.width && this.sim.grid.height === sim.grid.height;
    this.sim = sim;
    this.buildWorld();
    this.headings = new Float32Array(sim.positions.length);
    this.wasCarrying = new Uint8Array(sim.positions.length);
    this.liftStart = new Float64Array(sim.positions.length);
    this.drops = [];
    this.resize();
    if (!sameMap) this.frameCamera();
  }

  recordStep(): void {}

  private frameCamera(): void {
    const { width, height } = this.sim.grid;
    // The whole map is too far away to read robots, so open on the busy left edge
    // (picking stations) at about 40 cells across; scrolling out shows the rest.
    const whole = Math.max(width / Math.max(this.camera.aspect, 0.6), height * 1.4);
    const span = Math.min(whole, 40);
    const d = span / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    // Look in from behind the left wall: the station row runs across the foreground with
    // its workers, and robots stream back into the rack field.
    const focusX = -width / 2 + Math.min(width / 2, span * 0.3);
    this.controls.target.set(focusX, 0, 0);
    const to = new THREE.Vector3(focusX - d * 0.62, d * 0.5, d * 0.22);
    const dWhole = whole / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    this.controls.maxDistance = dWhole * 1.6;
    this.controls.minDistance = 5;
    this.scene.fog = new THREE.Fog(C.bg, d * 1.4, dWhole * 2.6); // retuned every frame in draw()
    this.home.pos.copy(to);
    this.home.target.copy(this.controls.target);
    // Opening shot: swing in low across the floor, then settle on the station edge.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.intro = reduced || this.waitingForShift ? null : { from: new THREE.Vector3(focusX + span * 0.4, d * 1.3, d * 1.1), to, start: performance.now() };
    this.camera.position.copy(this.intro ? this.intro.from : to);
    if (this.waitingForShift) this.camera.position.set(focusX + span * 0.5, d * 1.2, d * 0.9);
    this.controls.update();
  }

  /**
   * "Clock in": the camera starts at a picker's eye height at one station, holds while
   * robots bring pods in, then cranes up and pulls back to reveal the whole floor.
   * Returns the station number used, so the page can caption it.
   */
  playShift(done: () => void): number {
    this.waitingForShift = false;
    this.pov = 'overview';
    const { stations } = this.sim.layout;
    const w = this.sim.grid.width;
    const stationIndex = this.pickerPose().station;
    const s = stations[stationIndex];
    const side = s % w < w / 2 ? -1 : 1; // the wall is on this side of the station
    const x = this.wx(s);
    const z = this.wz(s);
    // Hide the worker at this station: the camera is them.
    for (const mesh of this.workerMeshes) {
      mesh.setMatrixAt(stationIndex, this.m.makeScale(0, 0, 0));
      mesh.instanceMatrix.needsUpdate = true;
    }
    const V = (a: number, b: number, c: number) => new THREE.Vector3(a, b, c);
    const look = -side; // into the floor
    this.shift = {
      start: performance.now(),
      done,
      keys: [
        { t: 0, pos: V(x + side * 1.1, 1.55, z + 0.15), target: V(x + look * 7, 0.55, z - 0.4) },
        { t: 5200, pos: V(x + side * 0.85, 1.5, z), target: V(x + look * 6, 0.45, z) },
        { t: 9000, pos: V(x + side * 3, 9, z + 7), target: V(x + look * 14, 0, z) },
        { t: 13000, pos: this.home.pos.clone(), target: this.home.target.clone() },
      ],
    };
    this.controls.enabled = false;
    this.intro = null;
    return stationIndex + 1;
  }

  private restoreWorkers(): void {
    const { stations } = this.sim.layout;
    const w = this.sim.grid.width;
    stations.forEach((c, i) => {
      const side = c % w < w / 2 ? -1 : 1;
      this.m.makeTranslation(this.wx(c) + side * 0.95, 0, this.wz(c));
      for (const mesh of this.workerMeshes) mesh.setMatrixAt(i, this.m);
    });
    for (const mesh of this.workerMeshes) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Eye-level pose at the middle station on the left wall (the picker's view). */
  private pickerPose(): { pos: THREE.Vector3; target: THREE.Vector3; station: number } {
    const { stations } = this.sim.layout;
    const w = this.sim.grid.width;
    const left = stations.filter((s) => s % w < w / 2);
    const pool = left.length ? left : stations;
    const s = pool[Math.floor(pool.length / 2)];
    const side = s % w < w / 2 ? -1 : 1;
    return {
      pos: new THREE.Vector3(this.wx(s) + side * 0.85, 1.5, this.wz(s)),
      target: new THREE.Vector3(this.wx(s) - side * 6, 0.45, this.wz(s)),
      station: stations.indexOf(s),
    };
  }

  /**
   * Switches the point of view. 'robot' rides robotId (or a random one), 'inspector'
   * patrols the catwalk, 'picker' stands at a station, 'visitor' flies in from the road.
   * Returns the robot ridden, if any.
   */
  setPov(pov: Pov, robotId = -1, done?: () => void): number {
    this.shift = null;
    this.showRoof = false;
    this.follow = false;
    this.pov = pov;
    this.controls.enabled = pov === 'overview';
    this.povRobot = -1;
    if (pov === 'overview') {
      this.camera.position.copy(this.home.pos);
      this.controls.target.copy(this.home.target);
    } else if (pov === 'robot') {
      const n = this.sim.positions.length;
      // No robot selected: pick one that is carrying a pod, it has somewhere to go.
      const busy = [...Array(n).keys()].filter((i) => this.sim.tasks.active[i]?.carrying);
      this.povRobot = robotId >= 0 && robotId < n ? robotId : busy.length ? busy[Math.floor(Math.random() * busy.length)] : Math.floor(Math.random() * n);
      this.povLook.set(0, 0, 0);
    } else if (pov === 'visitor') {
      const { width, height } = this.sim.grid;
      const V = (a: number, b: number, c: number) => new THREE.Vector3(a, b, c);
      const roadX = width / 2 + 26;
      this.pov = 'overview';
      this.shift = {
        start: performance.now(),
        done: () => done?.(),
        roofUntil: 9500,
        keys: [
          { t: 0, pos: V(roadX + 2, 1.7, height / 2 + 30), target: V(roadX - 4, 2, 0) }, // standing on the road
          { t: 4200, pos: V(roadX - 6, 6, height / 2 + 12), target: V(width / 2, 4, 0) }, // facade, sign, trucks
          { t: 8500, pos: V(width / 2 - 10, 26, height / 2 + 4), target: V(0, 4, 0) }, // over the roof
          { t: 12500, pos: V(-width * 0.1, 30, 8), target: V(-width * 0.15, 0, 0) }, // roof gone: look in
          { t: 16000, pos: this.home.pos.clone(), target: this.home.target.clone() },
        ],
      };
      this.controls.enabled = false;
    }
    return this.povRobot;
  }

  private runPov(now: number, ease: number): void {
    if (this.pov === 'robot' && this.povRobot >= 0) {
      // Chase camera: just behind and above the robot, so you see it and the aisle ahead.
      // Smoothed, because PIBT robots stop and turn on a cell.
      const h = this.headings[this.povRobot];
      const fx = Math.sin(h);
      const fz = Math.cos(h);
      // Below rack height (1.5), so the racks become the walls of the aisle.
      const want = this.v.set(this.povPos.x - fx * 1.7, 1.25, this.povPos.z - fz * 1.7);
      if (this.povLook.lengthSq() === 0) this.camera.position.copy(want);
      this.camera.position.lerp(want, 0.08);
      const look = new THREE.Vector3(this.povPos.x + fx * 3, 0.4, this.povPos.z + fz * 3);
      if (this.povLook.lengthSq() === 0) this.povLook.copy(look);
      this.povLook.lerp(look, 0.1);
      this.controls.target.copy(this.povLook);
      this.camera.lookAt(this.povLook);
    } else if (this.pov === 'inspector' && this.exterior) {
      // Walk the catwalk end to end and back, about 1.6 cells a second.
      const len = this.sim.grid.width - 6;
      const s = ((now / 1000) * 1.6) % (len * 2);
      const along = s < len ? s : len * 2 - s;
      const dir = s < len ? 1 : -1;
      const x = -this.sim.grid.width / 2 + 3 + along;
      const { catwalkY, catwalkZ } = this.exterior;
      this.camera.position.set(x, catwalkY + 1.65, catwalkZ);
      this.controls.target.set(x + dir * 7, 0, catwalkZ + 6 + Math.sin(now / 4000) * 3);
      this.camera.lookAt(this.controls.target);
    } else if (this.pov === 'picker') {
      const p = this.pickerPose();
      this.camera.position.copy(p.pos);
      this.controls.target.copy(p.target);
      this.camera.lookAt(p.target);
    }
    // Charger LEDs breathe.
    if (this.chargerLed) (this.chargerLed.material as THREE.MeshBasicMaterial).color.setHSL(0.39, 1, 0.42 + 0.18 * Math.sin(now / 700));
    void ease;
  }

  /**
   * Battery, 0..1. With the battery option on this is the simulation's own level. With it
   * off it is decoration: each robot drains over a 90 s cycle and is "swapped" back to full.
   */
  battery(robot: number, now = performance.now()): number {
    if (this.sim.power) return this.sim.battery[robot];
    return 1 - ((now / 90000 + robot * 0.618) % 1);
  }

  /** The secret under the cursor, if any (see world.ts SECRETS). */
  secretAt(px: number, py: number): string | null {
    if (!this.exterior) return null;
    const hits = this.hit(px, py).intersectObjects(this.exterior.secretTargets, true);
    const visible = hits.find((h) => h.object.visible && (h.object.userData.secret !== 'sign' || !this.showRoof));
    return (visible?.object.userData.secret as string) ?? null;
  }

  skipShift(): void {
    if (!this.shift) {
      this.waitingForShift = false;
      this.camera.position.copy(this.home.pos);
      this.controls.target.copy(this.home.target);
      return;
    }
    this.shift.start = -1e9; // jumps to the last key on the next frame
  }

  private runShift(now: number): void {
    if (this.waitingForShift) {
      // Slow orbit behind the clock-in screen.
      const a = now / 26000;
      const r = this.home.pos.distanceTo(this.home.target) * 1.15;
      this.camera.position.set(this.home.target.x + Math.sin(a) * r * 0.6, r * 0.75, this.home.target.z + Math.cos(a) * r * 0.6);
      this.camera.lookAt(this.home.target);
      return;
    }
    if (!this.shift) return;
    const { keys } = this.shift;
    const t = now - this.shift.start;
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    const e = u * u * u * (u * (u * 6 - 15) + 10); // smootherstep
    this.camera.position.lerpVectors(a.pos, b.pos, e);
    this.controls.target.lerpVectors(a.target, b.target, e);
    this.camera.lookAt(this.controls.target);
    this.showRoof = this.shift.roofUntil !== undefined && t < this.shift.roofUntil;
    if (t >= keys[keys.length - 1].t) {
      const done = this.shift.done;
      this.shift = null;
      this.showRoof = false;
      this.controls.enabled = true;
      // Put the hidden worker back for anyone orbiting past later.
      for (const mesh of this.workerMeshes) mesh.visible = true;
      this.restoreWorkers();
      done();
    }
  }

  /**
   * Weak GPUs: if the last ~2 s averaged under 30 fps, drop the expensive passes one at a
   * time (AO, then bloom, then shadows). Never turns them back on within a session.
   */
  private adaptQuality(now: number): void {
    if (this.lastFrame) this.frameTimes.push(now - this.lastFrame);
    this.lastFrame = now;
    if (this.frameTimes.length < 45) return;
    const mean = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    if (mean < 33) return;
    if (this.ao) {
      // N8AOPass also draws the scene, so swap a plain RenderPass in for it.
      this.composer.removePass(this.ao);
      this.ao.dispose();
      this.ao = null;
      this.composer.insertPass(new RenderPass(this.scene, this.camera), 0);
    }
    else if (this.bloom.enabled) this.bloom.enabled = false;
    else if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.scene.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).needsUpdate = true;
      });
    }
  }

  private runIntro(now: number): void {
    if (!this.intro) return;
    const t = Math.min(1, (now - this.intro.start) / 3200);
    const e = 1 - (1 - t) ** 4;
    this.camera.position.lerpVectors(this.intro.from, this.intro.to, e);
    this.camera.position.y += Math.sin(e * Math.PI) * this.intro.to.y * 0.15;
    if (t >= 1) this.intro = null;
  }

  /** Back to the overview after the user has orbited around. */
  resetView(): void {
    this.follow = false;
    this.frameCamera();
  }

  private buildWorld(): void {
    for (const child of [...this.world.children]) {
      this.world.remove(child);
      child.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) o.geometry.dispose();
      });
    }
    const { grid, layout } = this.sim;
    const { width, height } = grid;

    const sun = this.scene.getObjectByName('sun') as THREE.DirectionalLight;
    // Low warm key for long shadows across the aisles.
    sun.position.set(-width * 0.55, Math.max(width, height) * 0.42, height * 0.75);
    (this.scene.getObjectByName('rim') as THREE.DirectionalLight).position.set(width * 0.6, 25, -height * 0.7);
    const cam = sun.shadow.camera;
    cam.left = -width / 2 - 2;
    cam.right = width / 2 + 2;
    cam.top = height / 2 + 2;
    cam.bottom = -height / 2 - 2;
    cam.far = Math.max(width, height) * 3;
    cam.updateProjectionMatrix();

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, height).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: C.floor, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.45 })); // glossy, but no white glare at eye level
    floor.receiveShadow = true;
    this.world.add(floor);

    // Faint cell grid, one LineSegments for the whole floor.
    const pts: number[] = [];
    for (let x = 0; x <= width; x++) pts.push(x - width / 2, 0.003, -height / 2, x - width / 2, 0.003, height / 2);
    for (let z = 0; z <= height; z++) pts.push(-width / 2, 0.003, z - height / 2, width / 2, 0.003, z - height / 2);
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.world.add(new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0x5a554d, transparent: true, opacity: 0.08 })));

    // Racks (inner blocked cells) and outer walls.
    const racks: number[] = [];
    const walls: number[] = [];
    for (let c = 0; c < grid.free.length; c++) {
      if (grid.free[c] || this.sim.droppedObstacles.includes(c)) continue;
      const x = c % width;
      const y = Math.floor(c / width);
      (x === 0 || y === 0 || x === width - 1 || y === height - 1 ? walls : racks).push(c);
    }
    const rackMat = new THREE.MeshStandardMaterial({ map: this.rackTex, roughness: 0.8, metalness: 0.2 });
    const rackTopMat = new THREE.MeshStandardMaterial({ map: rackTopTexture(), roughness: 0.8 });
    // Side faces get the racking texture, top and bottom a plain colour.
    const rackMesh = this.instanced(new RoundedBoxGeometry(0.96, 1.5, 0.96, 2, 0.035).translate(0, 0.75, 0), [rackMat, rackMat, rackTopMat, rackTopMat, rackMat, rackMat], racks.length);
    racks.forEach((c, i) => rackMesh.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c))));
    const wallMesh = this.instanced(new THREE.BoxGeometry(1, 0.45, 1).translate(0, 0.225, 0), new THREE.MeshStandardMaterial({ color: C.wall, roughness: 0.95 }), walls.length);
    walls.forEach((c, i) => wallMesh.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c))));

    // Charging bays: the simulation's own bay cells (row 1), charger post against the north wall.
    // Robots only use them when the battery option is on; otherwise they are scenery.
    const bays = this.sim.bays;
    const bayPlate = this.instanced(new THREE.BoxGeometry(0.9, 0.03, 0.9).translate(0, 0.015, 0), new THREE.MeshStandardMaterial({ color: 0x9fd8b4, emissive: 0x39e07a, emissiveIntensity: 0.25 }), bays.length, false);
    const charger = this.instanced(new THREE.BoxGeometry(0.5, 0.9, 0.18).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: 0x8c867c, metalness: 0.3, roughness: 0.5 }), bays.length);
    const chargerLed = this.instanced(new THREE.BoxGeometry(0.3, 0.06, 0.02).translate(0, 0.72, 0.1), new THREE.MeshBasicMaterial({ color: 0x5dff9a, toneMapped: false }), bays.length, false);
    bays.forEach((c, i) => {
      bayPlate.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c)));
      charger.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c) - 0.6));
      chargerLed.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c) - 0.6));
    });
    this.chargerLed = chargerLed;

    // Shell, road, docks, catwalk, roof and the hidden secrets.
    const rackCell = racks[Math.floor(racks.length * 0.37)] ?? 0;
    const pick = layout.stations[Math.min(2, layout.stations.length - 1)];
    this.exterior = buildExterior(
      width,
      height,
      new THREE.Vector3(this.wx(rackCell), 1.5, this.wz(rackCell)),
      { pos: new THREE.Vector3(this.wx(pick), 0, this.wz(pick)), side: pick % width < width / 2 ? -1 : 1 },
    );
    this.world.add(this.exterior.group);
    this.roof = this.exterior.roof;

    // Ceiling light strips: only shown near eye level (the clock-in shot), so the
    // POV view has a roof instead of a black void, and they don't clutter the overview.
    const lights: [number, number][] = [];
    for (let z = 3; z < height - 2; z += 7) for (let x = 2; x < width - 3; x += 6) lights.push([x, z]);
    this.ceiling = this.instanced(new THREE.BoxGeometry(3.2, 0.06, 0.22), new THREE.MeshBasicMaterial({ color: 0xfff0d8, toneMapped: false }), lights.length, false);
    lights.forEach(([x, z], i) => this.ceiling!.setMatrixAt(i, this.m.makeTranslation(x - width / 2, 7.5, z - height / 2)));

    // Picking stations: glowing pad + a worker standing on the wall side.
    const st = layout.stations;
    const pad = this.instanced(new THREE.BoxGeometry(0.92, 0.05, 0.92).translate(0, 0.025, 0), new THREE.MeshStandardMaterial({ color: C.station, emissive: C.station, emissiveIntensity: 0.55 }), st.length, false);
    const worker = this.instanced(new THREE.CapsuleGeometry(0.17, 0.55, 4, 10).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: C.worker }), st.length);
    const vest = this.instanced(new THREE.CylinderGeometry(0.2, 0.2, 0.28, 12).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: C.vest, emissive: C.vest, emissiveIntensity: 0.15 }), st.length);
    st.forEach((c, i) => {
      pad.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c)));
      const side = c % width < width / 2 ? -1 : 1;
      this.m.makeTranslation(this.wx(c) + side * 0.95, 0, this.wz(c));
      worker.setMatrixAt(i, this.m);
      vest.setMatrixAt(i, this.m);
    });
    this.workerMeshes = [worker, vest];

    // Robots: body, lift plate, and a dark nose that shows which way it faces.
    const n = this.sim.positions.length;
    this.robotBody = this.instanced(new RoundedBoxGeometry(0.78, ROBOT_H, 0.78, 4, 0.12).translate(0, ROBOT_H / 2 + 0.02, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), n);
    this.robotBody.setColorAt(0, this.color.set(C.robot)); // allocates instanceColor
    this.robotTop = this.instanced(new THREE.CylinderGeometry(0.27, 0.27, 0.05, 20).translate(0, ROBOT_H + 0.045, 0), new THREE.MeshStandardMaterial({ color: C.robotTop, metalness: 0.6, roughness: 0.4 }), n);
    // Face: a dark rounded screen on the front with two glowing eyes.
    this.robotNose = this.instanced(new RoundedBoxGeometry(0.48, 0.17, 0.05, 2, 0.025).translate(0, ROBOT_H / 2 + 0.03, 0.385), new THREE.MeshStandardMaterial({ color: 0x2e2a35, roughness: 0.25 }), n, false);
    // Status LED strip on the nose: amber driving, teal carrying, violet detouring. It feeds the bloom.
    const eyes = mergeGeometries([-0.1, 0.1].map((x) => new THREE.SphereGeometry(0.042, 12, 8).scale(1, 1.25, 0.5).translate(x, 0, 0)));
    this.robotLed = this.instanced(eyes, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n, false);
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0xfff1e6, toneMapped: false });
    const arc = () => new THREE.TorusGeometry(0.045, 0.011, 6, 14, Math.PI);
    this.mouths = [
      this.instanced(arc().rotateZ(Math.PI).translate(0, 0.035, 0), mouthMat, n, false), // smile
      this.instanced(new THREE.BoxGeometry(0.085, 0.018, 0.012), mouthMat, n, false), // flat 😑
      this.instanced(arc().translate(0, -0.03, 0), mouthMat, n, false), // sad
    ];
    this.robotLed.setColorAt(0, this.color.set(C.robot));
    this.statusRing = this.instanced(new THREE.RingGeometry(0.15, 0.3, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n, false);
    this.statusRing.setColorAt(0, this.color.set(C.robot));

    // Pods: one mesh for pods riding on robots, one for pods waiting in the aisles.
    // Low env reflection keeps the pods saturated blue instead of washing out to white.
    const podMats = [
      new THREE.MeshStandardMaterial({ map: this.podTex, roughness: 0.85, envMapIntensity: 0.15, emissive: 0x0b2a66, emissiveIntensity: 0.2 }),
      new THREE.MeshStandardMaterial({ color: 0x1b2a3d, metalness: 0.5 }),
    ];
    this.carriedPods = this.instanced(podGeometry(), podMats, n * 2);
    this.waitingPods = this.instanced(podGeometry(), podMats, Math.max(1, layout.pods.length));

    this.dynamicObstacles = undefined;
    this.redrawStatic();
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], count: number, shadow = true): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
    mesh.count = count;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.world.add(mesh);
    return mesh;
  }

  /** Called after an obstacle is dropped. */
  redrawStatic(): void {
    if (!this.sim) return;
    const cells = this.sim.droppedObstacles;
    if (this.dynamicObstacles) this.world.remove(this.dynamicObstacles);
    this.dynamicObstacles = this.instanced(
      new THREE.BoxGeometry(0.9, 0.6, 0.9).translate(0, 0.3, 0),
      new THREE.MeshStandardMaterial({ color: C.dropped, emissive: C.dropped, emissiveIntensity: 0.25 }),
      cells.length,
    );
    cells.forEach((c, i) => this.dynamicObstacles!.setMatrixAt(i, this.m.makeTranslation(this.wx(c), 0, this.wz(c))));
  }

  resize(): void {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    this.renderer.setSize(box.width, box.height, true);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(box.width, box.height);
    this.camera.aspect = box.width / Math.max(1, box.height);
    // On wide screens the control panel covers the right 372px; shift the image so the
    // orbit centre sits in the middle of the part you can actually see.
    if (box.width > 860) this.camera.setViewOffset(box.width, box.height, 186, 0, box.width, box.height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  draw(progress: number, selected: number, path: number[] | null, now: number): void {
    const { sim } = this;
    // Linear: robots keep a constant speed across cells, no stop at every cell boundary.
    const ease = progress;
    const prev = sim.previous;
    const cur = sim.positions;
    let carried = 0;
    const moodCount = [0, 0, 0];

    for (let i = 0; i < cur.length; i++) {
      const x0 = this.wx(prev[i]);
      const z0 = this.wz(prev[i]);
      const x1 = this.wx(cur[i]);
      const z1 = this.wz(cur[i]);
      const x = x0 + (x1 - x0) * ease;
      const z = z0 + (z1 - z0) * ease;
      if (x1 !== x0 || z1 !== z0) {
        // Turn toward the direction of travel along the shortest way round.
        const target = Math.atan2(x1 - x0, z1 - z0);
        let delta = target - this.headings[i];
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        this.headings[i] += delta * Math.min(1, 0.25 + ease);
      }
      this.q.setFromAxisAngle(this.up, this.headings[i]);
      this.m.compose(this.v.set(x, 0, z), this.q, this.one);
      if (i === 0 && this.exterior) {
        // Unit 0's hat rides on its pod when it carries one.
        this.exterior.hat.position.set(x, sim.tasks.active[0]?.carrying ? 1.6 : ROBOT_H + 0.3, z);
      }
      if (i === this.povRobot) this.povPos.set(x, 0, z);
      this.robotBody.setMatrixAt(i, this.m);
      this.robotTop.setMatrixAt(i, this.m);
      this.robotNose.setMatrixAt(i, this.m);
      // Eyes sit on the face; each robot blinks on its own rhythm.
      const blink = ((now / 1000 + i * 0.731) % 4.2) < 0.13 ? 0.12 : 1;
      this.part.compose(this.v.set(0, ROBOT_H / 2 + 0.06, 0.415), this.q.identity(), this.v2.set(1, blink, 1));
      this.q.setFromAxisAngle(this.up, this.headings[i]);
      this.robotLed.setMatrixAt(i, this.m2.copy(this.m).multiply(this.part));
      const detour = sim.monitor.isOnDetour(i);
      this.robotBody.setColorAt(i, this.color.set(detour ? C.detour : C.robot));
      const level = this.battery(i, now);
      const mood = level > 0.6 ? 0 : level > 0.3 ? 1 : 2;
      this.part.makeTranslation(0, ROBOT_H / 2 + 0.005, 0.415);
      this.mouths[mood].setMatrixAt(moodCount[mood]++, this.m2.copy(this.m).multiply(this.part));
      const charging = !!sim.power?.isCharging(i, cur);
      const status = charging ? 0x5dff9a : detour ? 0xb79bff : sim.tasks.active[i]?.carrying ? 0x4fe0b0 : 0xff9f7a;
      this.statusRing.setColorAt(i, this.color.set(status));
      // Charging: eyes breathe green. Otherwise a steady glow for the bloom.
      this.robotLed.setColorAt(i, this.color.set(status).multiplyScalar(charging ? 0.9 + 0.9 * (0.5 + 0.5 * Math.sin(now / 350 + i)) : 1.7));

      const carrying = !!sim.tasks.active[i]?.carrying;
      if (carrying && !this.wasCarrying[i]) this.liftStart[i] = now;
      if (!carrying && this.wasCarrying[i]) this.drops.push({ x, z, start: now });
      this.wasCarrying[i] = carrying ? 1 : 0;
      if (carrying) {
        // Like a real Kiva drive, the robot turns under the pod; the pod itself never
        // rotates. It rises off its legs over 0.4 s instead of jumping up.
        const t = Math.min(1, (now - this.liftStart[i]) / 400);
        const rise = (ROBOT_H + 0.07 - POD_LEGS + LIFT) * (1 - (1 - t) ** 3);
        this.carriedPods.setMatrixAt(carried++, this.m2.makeTranslation(x, rise, z));
        this.statusRing.setMatrixAt(i, this.m2.makeTranslation(x, rise + POD_LEGS + 0.79, z)); // on the pod's roof
      } else this.statusRing.setMatrixAt(i, this.m2.makeTranslation(x, ROBOT_H + 0.075, z));
    }
    // Delivered pods settle down at the station for 0.5 s before they leave the scene.
    this.drops = this.drops.filter((d) => now - d.start < 500);
    const top = ROBOT_H + 0.07 - POD_LEGS + LIFT;
    for (const d of this.drops) {
      if (carried >= this.carriedPods.instanceMatrix.count) break;
      const t = (now - d.start) / 500;
      this.carriedPods.setMatrixAt(carried++, this.m2.compose(this.v.set(d.x, top * (1 - t), d.z), this.q.identity(), this.v2.set(1, 1 - t * t, 1)));
    }
    this.carriedPods.count = carried;

    // Pods still waiting for a robot: open orders plus assigned ones not lifted yet.
    let waiting = 0;
    const max = this.waitingPods.instanceMatrix.count;
    const place = (cell: number) => {
      if (waiting < max) this.waitingPods.setMatrixAt(waiting++, this.m.makeTranslation(this.wx(cell), 0, this.wz(cell)));
    };
    for (const t of sim.tasks.open) place(t.pickup);
    for (const t of sim.tasks.active) if (t && !t.carrying) place(t.pickup);
    this.waitingPods.count = waiting;

    this.mouths.forEach((mesh, k) => {
      mesh.count = moodCount[k];
      mesh.instanceMatrix.needsUpdate = true;
    });
    for (const mesh of [this.robotBody, this.robotTop, this.robotNose, this.robotLed, this.statusRing, this.carriedPods, this.waitingPods]) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of [this.robotBody, this.robotLed, this.statusRing]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    this.drawSelection(selected, path, now, ease);
    this.runIntro(now);
    this.runShift(now);
    this.runPov(now, ease);
    if (this.ceiling) this.ceiling.visible = this.camera.position.y < 7;
    if (this.roof) this.roof.visible = this.showRoof;
    // Fog follows the camera: the far hall fades out at eye level, nothing fades from above.
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      const dist = this.camera.position.distanceTo(this.controls.target);
      fog.near = dist * 1.6 + 16;
      fog.far = dist * 5 + 90;
    }
    this.controls.update();
    this.film.uniforms.time.value = (now / 1000) % 100; // moving grain, like film
    this.adaptQuality(now);
    this.composer.render();
  }

  private drawSelection(selected: number, path: number[] | null, now: number, ease: number): void {
    const on = selected >= 0 && selected < this.sim.positions.length;
    this.selectRing.visible = this.goalRing.visible = this.pathLine.visible = on;
    if (!on) return;
    const { previous, positions, goals } = this.sim;
    const x = this.wx(previous[selected]) + (this.wx(positions[selected]) - this.wx(previous[selected])) * ease;
    const z = this.wz(previous[selected]) + (this.wz(positions[selected]) - this.wz(previous[selected])) * ease;
    this.selectRing.position.set(x, 0.02, z);

    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    this.goalRing.position.set(this.wx(goals[selected]), 0.03, this.wz(goals[selected]));
    this.goalRing.scale.setScalar(0.9 + 0.35 * pulse);
    (this.goalRing.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * pulse;

    if (path) {
      const pts = [new THREE.Vector3(x, 0.06, z), ...path.slice(1).map((c) => new THREE.Vector3(this.wx(c), 0.06, this.wz(c)))];
      this.pathLine.geometry.dispose();
      this.pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      this.pathLine.computeLineDistances();
    }

    if (this.follow) {
      // Glide the orbit target onto the robot; the camera keeps its offset.
      const target = this.controls.target;
      this.v.set(x - target.x, 0, z - target.z).multiplyScalar(0.12);
      target.add(this.v);
      this.camera.position.add(this.v);
    }
  }

  private hit(px: number, py: number): THREE.Raycaster {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  cellAtPixel(px: number, py: number): number {
    const p = this.hit(px, py).ray.intersectPlane(this.floorPlane, new THREE.Vector3());
    if (!p) return -1;
    const { width, height } = this.sim.grid;
    const gx = Math.floor(p.x + width / 2);
    const gy = Math.floor(p.z + height / 2);
    if (gx < 0 || gy < 0 || gx >= width || gy >= height) return -1;
    return gy * width + gx;
  }

  /** Robot under the cursor (exact hit on its body), else the nearest one within 1.5 cells. */
  robotAtPixel(px: number, py: number): number {
    const hits = this.hit(px, py).intersectObject(this.robotBody, false);
    if (hits.length && hits[0].instanceId !== undefined) return hits[0].instanceId;
    const cell = this.cellAtPixel(px, py);
    if (cell < 0) return -1;
    const w = this.sim.grid.width;
    let best = -1;
    let bestD = 1.5 ** 2;
    this.sim.positions.forEach((c, i) => {
      const d = ((c % w) - (cell % w)) ** 2 + (Math.floor(c / w) - Math.floor(cell / w)) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }
}
