import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { disposeTree, instanced } from '../world3d.ts';
import type { Game } from './rules.ts';
import { MAX_CRATES, MAX_ROBOTS, ROUND_STEPS } from './rules.ts';
import type { Coat, Repaint } from './paint.ts';
import { CLOCK, INK, PAPER, RED, clockRect, coatFor, coatKey, drawBubble, drawMarks, drawWords, tapeColor } from './paint.ts';
import type { Frame, Inset, Pose, View } from './motion.ts';
import { Crowd, frameFor, glide, ownWord } from './motion.ts';
import { EYE, browGeometry, crateGeometry, crossGeometry, deskGeometry, eyeGeometry, eyePose, flagTexture, gaspGeometry, hatchGeometry, mastGeometry, parcelGeometry, podGeometry, robotGeometry, smileGeometry } from './models.ts';

const FOV = 30;
const CARRY = 0.42; // a pod rides this high
const PAGE = '#f4ecdf';

/** The floor in three.js: no effect passes, one mesh per kind of thing, sharp shadows. */
export class View3D implements View {
  readonly canvas = document.createElement('canvas');
  inset: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
  tooSlow = false;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 220);
  private sun = new THREE.DirectionalLight(0xfff8ec, 2.05);
  private world = new THREE.Group();
  private game!: Game;
  private calm: boolean;
  private crowd = new Crowd();
  private frame: Frame | null = null;
  private shift = { x: 0, y: 0 };
  private size = { w: 1, h: 1 };
  private lastNow = 0;
  private gone = false;

  private uniforms = {
    uA: { value: null as THREE.Texture | null },
    uB: { value: null as THREE.Texture | null },
    uMask: { value: null as THREE.DataTexture | null },
    uMarks: { value: null as THREE.Texture | null },
    uGroundA: { value: new THREE.Color() },
    uGroundB: { value: new THREE.Color() },
    uCells: { value: new THREE.Vector2() },
    uClock: { value: new THREE.Vector4() },
    uLeft: { value: 1 },
    uTape: { value: new THREE.Color(PAPER) },
  };
  private coats: { key: string; texture: THREE.CanvasTexture }[] = [];

  private robots!: THREE.InstancedMesh;
  private eyes!: THREE.InstancedMesh;
  private smiles!: THREE.InstancedMesh;
  private gasps!: THREE.InstancedMesh;
  private pods!: THREE.InstancedMesh;
  private hatches!: THREE.InstancedMesh;
  private crates!: THREE.InstancedMesh;
  private parcels!: THREE.InstancedMesh;
  private trail!: THREE.InstancedMesh;
  private crosses!: THREE.InstancedMesh;
  private halo!: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private red = new THREE.Group();
  private brows: THREE.Mesh[] = [];
  private flag!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private flags = [flagTexture(false), flagTexture(true)];
  private tags: THREE.Sprite[] = [];
  private words = new Map<string, THREE.CanvasTexture>();
  private lifted = new Float64Array(MAX_ROBOTS).fill(-1);
  private bumped = new Map<number, number>();
  private delivered = 0;

  private ratio = 1;
  private topRatio = 1;
  private times: number[] = [];
  private smoothFor = 0;

  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private q = new THREE.Quaternion();
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private ray = new THREE.Raycaster();
  private plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  /** Throws when the browser gives no hardware 3D; a software one would be slower than the 2D view. */
  constructor(calm: boolean, onLost: () => void) {
    this.calm = calm;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, failIfMajorPerformanceCaveat: true, powerPreference: 'high-performance' });
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (!this.gone) onLost();
    });
    this.renderer.debug.onShaderError = () => (this.tooSlow = true); // a driver that cannot build the floor gets the 2D one
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.scene.background = new THREE.Color(PAGE);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environmentIntensity = 0.3;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.world, this.sun, this.sun.target, new THREE.HemisphereLight(0xffffff, 0xe4dcd2, 1.4));
    this.topRatio = this.ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  }

  dispose(): void {
    this.gone = true;
    disposeTree(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }

  resize(): void {
    this.size = { w: this.canvas.clientWidth || 1, h: this.canvas.clientHeight || 1 };
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(this.size.w, this.size.h, false);
    this.camera.aspect = this.size.w / this.size.h;
  }

  floorAt(px: number, py: number): [number, number] {
    const at = new THREE.Vector2((px / this.size.w) * 2 - 1, 1 - (py / this.size.h) * 2);
    this.ray.setFromCamera(at, this.camera);
    const p = this.ray.ray.intersectPlane(this.plane, this.v) ?? this.v.set(0, 0, 0);
    const { width, height } = this.game.arena.grid;
    return [p.x + width / 2, p.z + height / 2];
  }

  /** Everything that depends on the floor plan. The crowd's meshes are made once, big enough for the last round. */
  private build(game: Game): void {
    const { grid, layout, plaza } = game.arena;
    const [w, h] = [grid.width, grid.height];
    disposeTree(this.world, new Set(this.flags));
    this.world.clear();
    this.red.clear();
    for (const c of this.coats) c.texture.dispose();
    this.coats = [];
    this.tags = [];
    this.game = game;

    this.sun.position.set(-20, 34, 15);
    const cam = this.sun.shadow.camera;
    const reach = Math.hypot(w, h) / 2 + 1;
    Object.assign(cam, { left: -reach, right: reach, top: reach * 0.8, bottom: -reach * 0.8, near: 1, far: 100 });
    cam.updateProjectionMatrix();

    const u = this.uniforms;
    u.uCells.value.set(w, h);
    u.uMarks.value = this.texture(drawMarks(game.arena), true);
    const mask = new THREE.DataTexture(new Uint8Array(w * h).fill(255), w, h, THREE.RedFormat);
    mask.magFilter = mask.minFilter = THREE.LinearFilter;
    mask.unpackAlignment = 1;
    u.uMask.value = mask;
    const c = clockRect(plaza);
    u.uClock.value.set(c.x, c.y, c.x + c.w, c.y + c.h);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2), this.floorMaterial());
    floor.receiveShadow = true;
    this.world.add(floor);

    // Outside the building there is only paper.
    const outside = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ color: PAGE }));
    this.world.add(outside);
    const wall = new THREE.MeshLambertMaterial({ color: '#fff4e4' });
    for (const [x, z, ww, d] of [[0, -h / 2 + 0.5, w, 1], [0, h / 2 - 0.5, w, 1], [-w / 2 + 0.5, 0, 1, h], [w / 2 - 0.5, 0, 1, h]]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(ww, 1, d).translate(x, 0, z), wall);
      side.castShadow = side.receiveShadow = true;
      this.world.add(side);
    }

    const shell = (roughness = 0.42) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness });
    const flat = () => new THREE.MeshBasicMaterial({ vertexColors: true });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, shadow = true) => {
      const mesh = instanced(this.world, geo, mat, n, shadow);
      mesh.frustumCulled = false; // its instances are all over the floor
      return mesh;
    };
    this.robots = add(robotGeometry(false), shell(), MAX_ROBOTS);
    this.eyes = add(eyeGeometry(), shell(0.18), MAX_ROBOTS * 2, false);
    this.smiles = add(smileGeometry(), flat(), MAX_ROBOTS, false);
    this.gasps = add(gaspGeometry(), flat(), MAX_ROBOTS, false);
    this.pods = add(podGeometry(), shell(0.7), MAX_ROBOTS);
    this.hatches = add(hatchGeometry(), shell(0.6), layout.pods.length, false);
    this.crates = add(crateGeometry(), shell(0.8), MAX_CRATES + 1);
    const desks = add(deskGeometry(), shell(0.6), layout.stations.length);
    this.parcels = add(parcelGeometry(), shell(0.8), layout.stations.length);
    layout.stations.forEach((cell, i) => {
      const [x, z, turn] = this.deskAt(cell);
      desks.setMatrixAt(i, this.m.compose(this.v.set(x, 0, z), this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), this.s.set(1, 1, 1)));
    });
    const stripe = new THREE.PlaneGeometry(1, 0.17).rotateX(-Math.PI / 2);
    this.trail = add(stripe, new THREE.MeshLambertMaterial({ color: RED }), ROUND_STEPS + 2, false);
    this.crosses = add(crossGeometry(), new THREE.MeshLambertMaterial({ color: INK }), ROUND_STEPS + 2, false);

    this.halo = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: RED, transparent: true }));
    this.world.add(this.halo);

    const body = new THREE.Mesh(robotGeometry(true), shell(0.35));
    body.castShadow = true;
    this.brows = [-1, 1].map(() => new THREE.Mesh(browGeometry(), shell()));
    const mast = new THREE.Mesh(mastGeometry(), shell());
    mast.position.set(0, 0.38, -0.12);
    mast.castShadow = true;
    this.flag = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.46, 8, 1).translate(0.36, 0, 0), new THREE.MeshBasicMaterial({ map: this.flags[0], side: THREE.DoubleSide }));
    this.flag.position.set(0, 1.12, -0.12);
    this.flag.castShadow = true;
    this.red.add(body, ...this.brows, mast, this.flag);
    this.world.add(this.red);

    for (let i = 0; i < 4; i++) {
      const tag = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, transparent: true }));
      tag.center.set(0.5, 0);
      tag.visible = false;
      this.tags.push(tag);
      this.world.add(tag);
    }
    this.delivered = 0;
    this.bumped.clear();
  }

  /** The desk stands in the wall behind its station and faces it. */
  private deskAt(cell: number): [number, number, number] {
    const { width: w, height: h } = this.game.arena.grid;
    const [x, y] = [cell % w, Math.floor(cell / w)];
    const [dx, dy] = this.game.tall ? [0, y < h / 2 ? -1 : 1] : [x < w / 2 ? -1 : 1, 0];
    return [x + 0.5 - w / 2 + dx * 0.95, y + 0.5 - h / 2 + dy * 0.95, Math.atan2(-dx, -dy)];
  }

  private texture(canvas: HTMLCanvasElement, color: boolean): THREE.CanvasTexture {
    const t = new THREE.CanvasTexture(canvas);
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.premultiplyAlpha = true;
    return t;
  }

  private floorMaterial(): THREE.MeshLambertMaterial {
    const mat = new THREE.MeshLambertMaterial();
    mat.defines = { USE_UV: '' };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uA, uB, uMask, uMarks;
          uniform vec3 uGroundA, uGroundB;
          uniform vec2 uCells;
          uniform vec4 uClock;
          uniform vec3 uTape;
          uniform float uLeft;`,
        )
        .replace(
          '#include <map_fragment>',
          `vec2 down = vec2(vUv.x, 1.0 - vUv.y);
          vec4 marks = texture2D(uMarks, vUv);
          // The edge of the new coat is streaky, as from a roller pushed along the floor.
          float bristle = fract(sin(dot(floor(down * uCells * vec2(1.7, 17.0)), vec2(12.9898, 78.233))) * 43758.5453);
          float done = smoothstep(0.42, 0.58, texture2D(uMask, down).r + (bristle - 0.5) * 0.5);
          float ink = mix(texture2D(uA, vUv).a, texture2D(uB, vUv).a, done);
          vec3 ground = mix(uGroundA, uGroundB, done) * (1.0 - marks.a) + marks.rgb;
          vec3 paper = vec3(${new THREE.Color(PAPER).toArray().map((x) => x.toFixed(4)).join(', ')});
          ground = mix(ground, paper, ink * 0.95);
          // The clock: a line around the plaza that gets eaten clockwise from the top left corner.
          vec2 at = down * uCells;
          vec2 mid = (uClock.xy + uClock.zw) * 0.5, half_ = (uClock.zw - uClock.xy) * 0.5;
          vec2 rel = at - mid, over = abs(rel) - half_;
          float along = over.y > over.x
            ? (rel.y < 0.0 ? rel.x + half_.x : 2.0 * half_.x + 2.0 * half_.y + half_.x - rel.x)
            : (rel.x > 0.0 ? 2.0 * half_.x + rel.y + half_.y : 4.0 * half_.x + 2.0 * half_.y + half_.y - rel.y);
          float line = 1.0 - smoothstep(${(CLOCK / 2 - 0.02).toFixed(3)}, ${(CLOCK / 2 + 0.02).toFixed(3)}, abs(max(over.x, over.y)));
          float left = step(1.0 - uLeft, along / (4.0 * (half_.x + half_.y)));
          diffuseColor.rgb = mix(ground, uTape, line * left);`,
        );
    };
    return mat;
  }

  /** Keeps the two coats the floor needs as textures: the one going down and the one under it. */
  private coat(coat: Coat): THREE.Texture {
    const key = coatKey(coat, this.game.arena);
    let hit = this.coats.find((c) => c.key === key);
    if (!hit) {
      hit = { key, texture: this.texture(drawWords(this.game.arena, coat), false) };
      this.coats.push(hit);
      if (this.coats.length > 4) this.coats.shift()!.texture.dispose();
    }
    return hit.texture;
  }

  draw(game: Game, paint: Repaint, alpha: number, now: number): void {
    const dt = Math.min(100, now - this.lastNow || 16);
    this.lastNow = now;
    if (!this.game || this.game.arena.grid.width !== game.arena.grid.width) this.build(game);
    this.game = game;
    // Have the next words ready while nothing else is going on, so changing them costs no frame.
    if (now - game.since > 1800) this.renderer.initTexture(this.coat(coatFor(game.phase === 'ready' ? 'play' : 'over', 0, game.round)));
    const u = this.uniforms;
    u.uA.value = this.coat(paint.from);
    u.uB.value = this.coat(paint.to);
    u.uGroundA.value.set(paint.from.ground);
    u.uGroundB.value.set(paint.to.ground);
    u.uLeft.value = game.timeLeft - (game.phase === 'play' ? alpha / ROUND_STEPS : 0);
    u.uTape.value.set(tapeColor(game));
    if (u.uMask.value!.image.data !== paint.level) u.uMask.value!.image.data = paint.level;
    u.uMask.value!.needsUpdate = true;

    const poses = this.crowd.update(game, alpha, now, dt, this.calm);
    this.drawRobots(game, poses, now);
    this.drawGoods(game, poses, now);
    this.drawPaintMarks(game, poses[0]);
    this.drawHalo(game, poses[0], now);
    this.drawTags(game, poses, now);
    this.moveCamera(game, poses[0], dt);
    this.renderer.render(this.scene, this.camera);
    this.adapt(dt);
  }

  private drawRobots(game: Game, poses: Pose[], now: number): void {
    const { grid } = game.arena;
    const n = game.sim.positions.length;
    const [ox, oz] = [grid.width / 2, grid.height / 2];
    const red = poses[0];
    let smiles = 0;
    let gasps = 0;
    for (let i = 0; i < n; i++) {
      const p = poses[i];
      const wide = 1 + (1 - p.squash) * 0.35;
      this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, p.heading);
      this.m.compose(this.v.set(p.x - ox, p.up, p.y - oz), this.q, this.s.set(wide, p.squash, wide));
      if (i > 0) {
        this.robots.setMatrixAt(i - 1, this.m);
        if (p.scared > 0.3) this.gasps.setMatrixAt(gasps++, this.m);
        else this.smiles.setMatrixAt(smiles++, this.m);
      } else {
        this.red.matrixAutoUpdate = false;
        this.red.matrix.copy(this.m);
      }
      // Eyes follow the red robot when it is close; its own look where it is going.
      const near = i > 0 && Math.hypot(red.x - p.x, red.y - p.y) < 6;
      const gaze = near ? Math.atan2(red.x - p.x, red.y - p.y) - p.heading : 0;
      const yaw = Math.max(-1.1, Math.min(1.1, Math.atan2(Math.sin(gaze), Math.cos(gaze))));
      const lid = (now / 1000 + i * 0.731) % 4.2 < 0.12 ? 0.12 : 1;
      const eye = eyePose(p.scared);
      for (const side of [-1, 1]) {
        this.q.setFromEuler(this.euler.set(-0.5, yaw, 0));
        this.m2.compose(this.v.set(side * EYE.x, eye.y, eye.z), this.q, this.s.set(eye.wide, eye.tall * lid, eye.wide));
        this.eyes.setMatrixAt(i * 2 + (side + 1) / 2, this.m2.premultiply(this.m));
      }
    }
    this.robots.count = n - 1;
    this.eyes.count = n * 2;
    this.smiles.count = smiles;
    this.gasps.count = gasps;
    for (const mesh of [this.robots, this.eyes, this.smiles, this.gasps]) mesh.instanceMatrix.needsUpdate = true;

    const lost = game.phase === 'over';
    this.brows.forEach((brow, k) => {
      const side = k * 2 - 1;
      brow.position.set(side * EYE.x * 1.02, EYE.y + 0.125, EYE.z + 0.045);
      brow.rotation.set(-0.5, 0, side * (lost ? -0.4 : 0.42));
    });
    this.flag.material.map = this.flags[lost ? 1 : 0];
    this.flag.rotation.y = -red.heading * 0.6 + 0.35; // mostly side on, whichever way it drives
    const wave = this.flag.geometry.attributes.position;
    for (let k = 0; k < wave.count; k++) wave.setZ(k, this.calm ? 0 : Math.sin(wave.getX(k) * 8 - now / 90) * 0.09 * wave.getX(k));
    wave.needsUpdate = true;
  }

  private drawGoods(game: Game, poses: Pose[], now: number): void {
    const { sim } = game;
    const { width: w, height: h } = game.arena.grid;
    const put = (mesh: THREE.InstancedMesh, at: number, x: number, y: number, z: number, sx = 1, sy = sx) =>
      mesh.setMatrixAt(at, this.m.compose(this.v.set(x - w / 2, y, z - h / 2), this.q.identity(), this.s.set(sx, sy, sx)));
    let pods = 0;
    let hatches = 0;
    sim.tasks.active.forEach((task, i) => {
      if (!task?.carrying) {
        this.lifted[i] = -1;
        return;
      }
      if (this.lifted[i] < 0) this.lifted[i] = now;
      // It jumps out of its hatch onto the robot's back.
      const t = this.calm ? 1 : Math.min(1, (now - this.lifted[i]) / 340);
      const p = poses[i];
      put(this.pods, pods++, p.x - Math.sin(p.heading) * 0.09, p.up + CARRY * t + Math.sin(t * Math.PI) * 0.75, p.y - Math.cos(p.heading) * 0.09, 0.4 + 0.6 * t);
    });
    const wait = (cell: number) => put(this.hatches, hatches++, (cell % w) + 0.5, 0, Math.floor(cell / w) + 0.5);
    for (const task of sim.tasks.open) wait(task.pickup);
    for (const task of sim.tasks.active) if (task && !task.carrying) wait(task.pickup);
    this.pods.count = pods;
    this.hatches.count = hatches;

    let crates = 0;
    for (const [cell, at] of game.landedAt) {
      const t = (now - at) / 280;
      const fall = this.calm ? 0 : Math.max(0, 1 - t * t) * 7;
      const flat = this.calm || t < 1 ? 1 : 1 - 0.25 * Math.exp(-(t - 1) * 4) * Math.cos((t - 1) * 9);
      put(this.crates, crates++, (cell % w) + 0.5, fall, Math.floor(cell / w) + 0.5, 2 - flat, flat);
    }
    this.crates.count = crates;

    // A delivery makes the parcel on that desk jump.
    if (sim.tasks.deliveries.length !== this.delivered) {
      this.delivered = sim.tasks.deliveries.length;
      for (let i = 0; i < sim.positions.length; i++) if (game.arena.layout.stations.includes(sim.positions[i])) this.bumped.set(sim.positions[i], now);
    }
    game.arena.layout.stations.forEach((cell, i) => {
      const t = (now - (this.bumped.get(cell) ?? -1e9)) / 420;
      const [x, z] = this.deskAt(cell);
      put(this.parcels, i, x + w / 2, 0.68 + (t < 1 && !this.calm ? Math.sin(t * Math.PI) * 0.55 : 0), z + h / 2);
    });
    for (const mesh of [this.pods, this.hatches, this.crates, this.parcels]) mesh.instanceMatrix.needsUpdate = true;
  }

  /** Your red line across the floor, and a cross wherever you drove at somebody. */
  private drawPaintMarks(game: Game, red: Pose): void {
    const { width: w, height: h } = game.arena.grid;
    const { trail, crosses } = game;
    const last = trail.length - 1;
    for (let i = 0; i < last; i++) {
      const [x0, y0] = [(trail[i] % w) + 0.5, Math.floor(trail[i] / w) + 0.5];
      let [x1, y1] = [(trail[i + 1] % w) + 0.5, Math.floor(trail[i + 1] / w) + 0.5];
      if (i === last - 1 && game.phase === 'play') [x1, y1] = [red.x, red.y];
      const long = Math.abs(x1 - x0) + Math.abs(y1 - y0);
      this.q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, x0 === x1 ? Math.PI / 2 : 0);
      this.trail.setMatrixAt(i, this.m.compose(this.v.set((x0 + x1) / 2 - w / 2, 0.036, (y0 + y1) / 2 - h / 2), this.q, this.s.set(long + 0.17, 1, 1)));
    }
    this.trail.count = Math.max(0, last);
    crosses.forEach((cell, i) => this.crosses.setMatrixAt(i, this.m.makeTranslation((cell % w) + 0.5 - w / 2, 0.04, Math.floor(cell / w) + 0.5 - h / 2)));
    this.crosses.count = crosses.length;
    this.trail.instanceMatrix.needsUpdate = this.crosses.instanceMatrix.needsUpdate = true;
  }

  /** Until the first drive, rings run out from the red robot: this one is you. */
  private drawHalo(game: Game, red: Pose, now: number): void {
    const { width: w, height: h } = game.arena.grid;
    const t = this.calm ? 0.35 : (now % 1500) / 1500;
    this.halo.visible = game.phase === 'ready';
    this.halo.position.set(red.x - w / 2, 0.03, red.y - h / 2);
    this.halo.scale.setScalar(0.5 + t * 1.6);
    this.halo.material.opacity = 1 - t;
  }

  private drawTags(game: Game, poses: Pose[], now: number): void {
    const says = game.says.filter((s) => now - s.at < 1100).map((s) => ({ ...s, dark: false }));
    const own = ownWord(game, now);
    if (own) says.push({ robot: 0, ...own, dark: true });
    const { width: w, height: h } = game.arena.grid;
    this.tags.forEach((tag, i) => {
      const say = says[i];
      tag.visible = !!say && now > say.at;
      if (!say || !tag.visible) return;
      let map = this.words.get(say.word);
      if (!map) {
        map = this.texture(drawBubble(say.word, say.dark), true);
        map.premultiplyAlpha = false;
        this.words.set(say.word, map);
      }
      if (tag.material.map !== map) {
        tag.material.map = map;
        tag.material.needsUpdate = true;
      }
      const p = poses[say.robot];
      const pop = this.calm ? 1 : Math.min(1, (now - say.at) / 120);
      const size = (0.8 + (this.frame ? this.frame.span * 0.012 : 0.4)) * pop;
      tag.position.set(p.x - w / 2, p.up + (say.robot === 0 ? 1.45 : 1.05), p.y - h / 2);
      tag.scale.set((map.image.width / map.image.height) * size, size, 1);
    });
  }

  private moveCamera(game: Game, red: Pose, dt: number): void {
    const { width, height } = game.arena.grid;
    const { inset, size } = this;
    const free = { w: size.w - inset.left - inset.right, h: size.h - inset.top - inset.bottom };
    const want = frameFor(game, red, free.w, free.h, this.calm);
    const f = this.frame;
    const aim = { x: (inset.right - inset.left) / 2, y: (inset.bottom - inset.top) / 2 };
    if (!f || this.calm) {
      this.frame = want;
      this.shift = aim;
    } else {
      const pace = game.phase === 'play' ? 2.4 : 1.7;
      for (const k of ['x', 'y', 'span', 'pitch'] as const) f[k] = glide(f[k], want[k], dt, pace);
      this.shift = { x: glide(this.shift.x, aim.x, dt, pace), y: glide(this.shift.y, aim.y, dt, pace) };
    }
    const { x, y, span, pitch } = this.frame!;
    const across = (span * size.w) / free.w; // cells across the whole screen
    const back = across / 2 / (Math.tan((FOV * Math.PI) / 360) * this.camera.aspect);
    const [cx, cz] = [x - width / 2, y - height / 2];
    this.camera.position.set(cx, Math.sin(pitch) * back, cz + Math.cos(pitch) * back);
    this.camera.lookAt(cx, 0, cz);
    this.camera.setViewOffset(size.w, size.h, this.shift.x, this.shift.y, size.w, size.h);
  }

  /**
   * Keeps the pace: a smaller picture when frames take too long, a bigger one again after a
   * smooth stretch. If the smallest is still slow, the page goes over to the 2D view.
   */
  private adapt(dt: number): void {
    this.times.push(dt);
    if (this.times.length < 40) return;
    const typical = this.times.sort((a, b) => a - b)[20];
    this.times = [];
    const before = this.ratio;
    if (typical > 21) {
      if (this.ratio <= 0.6) this.tooSlow = typical > 50;
      if (this.smoothFor > 0) this.topRatio = Math.max(0.6, this.ratio - 0.1); // it did not hold: do not try that size again
      this.ratio = Math.max(0.6, this.ratio * 0.82);
      this.smoothFor = 0;
    } else if (++this.smoothFor >= 5 && this.ratio < this.topRatio) {
      this.ratio = Math.min(this.topRatio, this.ratio * 1.15);
      this.smoothFor = 1;
    }
    if (before !== this.ratio) this.resize();
  }
}
