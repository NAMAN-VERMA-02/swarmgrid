import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Simulation } from '../src/core/sim.ts';
import type { Pov } from './camera3d.ts';
import { CameraRig } from './camera3d.ts';
import { PostFx } from './post3d.ts';
import { RobotMeshes } from './robots3d.ts';
import type { StaticWorld } from './world3d.ts';
import { C, ROBOT_H, buildStaticWorld, cellX, cellZ, disposeTree, instanced, podTexture, rackTexture } from './world3d.ts';

export type { Pov } from './camera3d.ts';

/*
 * The 3D floor, built the way large warehouse viewers are: one InstancedMesh per kind of
 * object (racks, pods, robot bodies...), so 800 robots and ~8k rack cells cost a handful of
 * draw calls. One grid cell = one world unit; the floor lies in the XZ plane.
 *
 * This file wires the parts together: world3d.ts (static floor and textures), robots3d.ts
 * (everything that moves), camera3d.ts (camera and points of view), post3d.ts (effects).
 */
export class Floor3DRenderer {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private rig: CameraRig;
  private post: PostFx;
  private sim!: Simulation;
  private world = new THREE.Group(); // rebuilt per simulation
  private statics?: StaticWorld;
  private robots?: RobotMeshes;
  private dynamicObstacles?: THREE.InstancedMesh;
  private selectRing: THREE.Mesh;
  private goalRing: THREE.Mesh;
  private pathLine: THREE.Line;
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  // Shared across rebuilds, so disposeTree leaves them alone.
  private podTex = podTexture();
  private rackTex = rackTexture();
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();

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

    this.rig = new CameraRig(canvas, this.scene);
    this.post = new PostFx(this.renderer, this.scene, this.rig.camera);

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

  // ---------- camera state the page reads and sets ----------
  get pov(): Pov {
    return this.rig.pov;
  }
  get follow(): boolean {
    return this.rig.follow;
  }
  set follow(on: boolean) {
    this.rig.follow = on;
  }
  get waitingForShift(): boolean {
    return this.rig.waitingForShift;
  }
  set waitingForShift(on: boolean) {
    this.rig.waitingForShift = on;
  }

  setSimulation(sim: Simulation): void {
    const sameMap = this.sim && this.sim.grid.width === sim.grid.width && this.sim.grid.height === sim.grid.height;
    this.sim = sim;
    this.rig.sim = sim;
    this.buildWorld();
    this.resize();
    if (!sameMap) this.rig.frameCamera();
  }

  recordStep(): void {}

  /**
   * "Clock in": the camera starts at a picker's eye height at one station, holds while
   * robots bring pods in, then cranes up and pulls back to reveal the whole floor.
   * Returns the station number used, so the page can caption it.
   */
  playShift(done: () => void): number {
    return this.rig.playShift(done);
  }

  /**
   * Switches the point of view. 'robot' rides robotId (or a random one), 'inspector'
   * patrols the catwalk, 'picker' stands at a station, 'visitor' flies in from the road.
   * Returns the robot ridden, if any.
   */
  setPov(pov: Pov, robotId = -1, done?: () => void): number {
    return this.rig.setPov(pov, robotId, done);
  }

  /** Pointer over the title screen, -1..1 on each axis. */
  setDrift(x: number, y: number): void {
    this.rig.drift.set(x, y);
  }

  skipShift(): void {
    this.rig.skipShift();
  }

  /** Back to the overview after the user has orbited around. */
  resetView(): void {
    this.rig.resetView();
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
    const exterior = this.statics?.exterior;
    if (!exterior) return null;
    const hits = this.hit(px, py).intersectObjects(exterior.secretTargets, true);
    const visible = hits.find((h) => h.object.visible && (h.object.userData.secret !== 'sign' || !this.rig.showRoof));
    return (visible?.object.userData.secret as string) ?? null;
  }

  private buildWorld(): void {
    // Free the old world's GPU memory: geometries, materials, instance buffers and the
    // canvas textures (building signs, rack tops) that are drawn fresh on every build.
    const keep = new Set<THREE.Texture>([this.podTex, this.rackTex]);
    for (const child of [...this.world.children]) {
      this.world.remove(child);
      disposeTree(child, keep);
    }
    this.statics = buildStaticWorld(this.sim, this.scene, this.world, this.rackTex);
    this.robots = new RobotMeshes(this.world, this.sim.positions.length, this.sim.layout.pods.length, this.podTex);
    this.rig.exterior = this.statics.exterior;
    this.rig.workerMeshes = this.statics.workerMeshes;
    this.rig.headings = this.robots.headings;
    this.dynamicObstacles = undefined;
    this.redrawStatic();
  }

  /** Called after an obstacle is dropped. */
  redrawStatic(): void {
    if (!this.sim) return;
    const cells = this.sim.droppedObstacles;
    if (this.dynamicObstacles) {
      this.world.remove(this.dynamicObstacles);
      disposeTree(this.dynamicObstacles);
    }
    this.dynamicObstacles = instanced(
      this.world,
      new THREE.BoxGeometry(0.9, 0.6, 0.9).translate(0, 0.3, 0),
      new THREE.MeshStandardMaterial({ color: C.dropped, emissive: C.dropped, emissiveIntensity: 0.25 }),
      cells.length,
    );
    cells.forEach((c, i) => this.dynamicObstacles!.setMatrixAt(i, this.m.makeTranslation(cellX(this.sim, c), 0, cellZ(this.sim, c))));
  }

  resize(): void {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const { camera } = this.rig;
    this.renderer.setSize(box.width, box.height, true);
    this.post.setSize(box.width, box.height);
    camera.aspect = box.width / Math.max(1, box.height);
    // On wide screens the control panel covers the right 372px; shift the image so the
    // orbit centre sits in the middle of the part you can actually see.
    if (box.width > 860) camera.setViewOffset(box.width, box.height, 186, 0, box.width, box.height);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  draw(progress: number, selected: number, path: number[] | null, now: number): void {
    const { sim, rig } = this;
    const statics = this.statics!;
    // Linear: robots keep a constant speed across cells, no stop at every cell boundary.
    const ease = progress;
    this.robots!.update(sim, ease, now, (i) => this.battery(i, now), (i, x, z) => {
      // Unit 0's hat rides on its pod when it carries one.
      if (i === 0) statics.exterior.hat.position.set(x, sim.tasks.active[0]?.carrying ? 1.6 : ROBOT_H + 0.3, z);
      if (i === rig.povRobot) rig.povPos.set(x, 0, z);
    });

    this.drawSelection(selected, path, now, ease);
    rig.update(now);
    // Charger LEDs breathe.
    (statics.chargerLed.material as THREE.MeshBasicMaterial).color.setHSL(0.39, 1, 0.42 + 0.18 * Math.sin(now / 700));
    statics.ceiling.visible = rig.camera.position.y < 7;
    statics.exterior.roof.visible = rig.showRoof;
    // Fog follows the camera: the far hall fades out at eye level, nothing fades from above.
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) {
      const dist = rig.camera.position.distanceTo(rig.controls.target);
      fog.near = dist * 1.6 + 16;
      fog.far = dist * 5 + 90;
    }
    rig.controls.update();
    this.post.render(now);
  }

  private drawSelection(selected: number, path: number[] | null, now: number, ease: number): void {
    const on = selected >= 0 && selected < this.sim.positions.length;
    this.selectRing.visible = this.goalRing.visible = this.pathLine.visible = on;
    if (!on) return;
    const { previous, positions, goals } = this.sim;
    const wx = (cell: number) => cellX(this.sim, cell);
    const wz = (cell: number) => cellZ(this.sim, cell);
    const x = wx(previous[selected]) + (wx(positions[selected]) - wx(previous[selected])) * ease;
    const z = wz(previous[selected]) + (wz(positions[selected]) - wz(previous[selected])) * ease;
    this.selectRing.position.set(x, 0.02, z);

    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    this.goalRing.position.set(wx(goals[selected]), 0.03, wz(goals[selected]));
    this.goalRing.scale.setScalar(0.9 + 0.35 * pulse);
    (this.goalRing.material as THREE.MeshBasicMaterial).opacity = 0.55 + 0.45 * pulse;

    if (path) {
      const pts = [new THREE.Vector3(x, 0.06, z), ...path.slice(1).map((c) => new THREE.Vector3(wx(c), 0.06, wz(c)))];
      this.pathLine.geometry.dispose();
      this.pathLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      this.pathLine.computeLineDistances();
    }

    if (this.rig.follow) {
      // Glide the orbit target onto the robot; the camera keeps its offset.
      const target = this.rig.controls.target;
      this.v.set(x - target.x, 0, z - target.z).multiplyScalar(0.12);
      target.add(this.v);
      this.rig.camera.position.add(this.v);
    }
  }

  private hit(px: number, py: number): THREE.Raycaster {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.rig.camera);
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
    const hits = this.hit(px, py).intersectObject(this.robots!.body, false);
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
