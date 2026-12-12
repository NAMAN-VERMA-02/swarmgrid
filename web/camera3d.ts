import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Simulation } from '../src/core/sim.ts';
import type { Exterior } from './world.ts';
import { C, cellX, cellZ } from './world3d.ts';

export type Pov = 'overview' | 'picker' | 'robot' | 'inspector' | 'visitor';

type Key = { t: number; pos: THREE.Vector3; target: THREE.Vector3 };

const FLY_MS = 1600; // camera flight between points of view

/** The camera and everything that moves it: orbit controls, the opening swing, the clock-in shot and the points of view. */
export class CameraRig {
  readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2000);
  readonly controls: OrbitControls;
  pov: Pov = 'overview';
  povRobot = -1;
  /** The ridden robot's position this frame, written by the robot pass. */
  readonly povPos = new THREE.Vector3();
  /** While true the camera holds a slow aerial drift behind the clock-in screen. */
  waitingForShift = false;
  follow = false;
  /** The visitor fly-in shows the roof for its first seconds. */
  showRoof = false;
  /** Pointer position over the title screen, -1..1 on each axis; the waiting drift leans toward it. */
  readonly drift = new THREE.Vector2();
  private driftNow = new THREE.Vector2();
  sim!: Simulation;
  exterior?: Exterior;
  workerMeshes: THREE.InstancedMesh[] = [];
  headings: Float32Array = new Float32Array(0);
  private scene: THREE.Scene;
  private intro: { from: THREE.Vector3; to: THREE.Vector3; start: number } | null = null;
  private home = { pos: new THREE.Vector3(), target: new THREE.Vector3() };
  private shift: { keys: Key[]; start: number; done: () => void; roofUntil?: number } | null = null;
  private povLook = new THREE.Vector3();
  /** Where the camera was when the point of view changed; it flies from here to the new view. */
  private fly: { pos: THREE.Vector3; target: THREE.Vector3; start: number } | null = null;
  private wantPos = new THREE.Vector3();
  private wantTarget = new THREE.Vector3();
  private m = new THREE.Matrix4();
  private v = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, scene: THREE.Scene) {
    this.scene = scene;
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.47; // never go under the floor
    this.controls.screenSpacePanning = false;
  }

  /** Runs the scripted moves for this frame: opening swing, clock-in or fly-in, and the POV cameras. */
  update(now: number): void {
    this.runIntro(now);
    this.runShift(now);
    this.runPov(now);
  }

  frameCamera(): void {
    const { width, height } = this.sim.grid;
    // The whole map is too far away to read robots, so open on the busy left edge
    // (picking stations) at about 40 cells across; scrolling out shows the rest.
    const whole = Math.max(width / Math.max(this.camera.aspect, 0.6), height * 1.4);
    const span = Math.min(whole, 40);
    const d = span / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    // Look in from behind the left wall: the station row runs across the foreground with
    // its workers, and robots stream back into the rack field.
    const focusX = -width / 2 + Math.min(width / 2, span * 0.3);
    this.fly = null;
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
    const x = cellX(this.sim, s);
    const z = cellZ(this.sim, s);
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
    this.fly = null;
    return stationIndex + 1;
  }

  private restoreWorkers(): void {
    const { stations } = this.sim.layout;
    const w = this.sim.grid.width;
    stations.forEach((c, i) => {
      const side = c % w < w / 2 ? -1 : 1;
      this.m.makeTranslation(cellX(this.sim, c) + side * 0.95, 0, cellZ(this.sim, c));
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
      pos: new THREE.Vector3(cellX(this.sim, s) + side * 0.85, 1.5, cellZ(this.sim, s)),
      target: new THREE.Vector3(cellX(this.sim, s) - side * 6, 0.45, cellZ(this.sim, s)),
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
    this.povRobot = -1;
    this.intro = null;
    // Fly from wherever the camera is now; the visitor tour has its own path from the road.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.fly = reduced || pov === 'visitor' ? null : { pos: this.camera.position.clone(), target: this.controls.target.clone(), start: performance.now() };
    this.controls.enabled = pov === 'overview' && !this.fly;
    if (pov === 'overview') {
      if (!this.fly) {
        this.camera.position.copy(this.home.pos);
        this.controls.target.copy(this.home.target);
      }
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

  private runPov(now: number): void {
    const want = this.wantPos;
    const look = this.wantTarget;
    if (this.pov === 'robot' && this.povRobot >= 0) {
      // Chase camera: just behind and above the robot, so you see it and the aisle ahead.
      // Smoothed, because PIBT robots stop and turn on a cell.
      const h = this.headings[this.povRobot];
      const fx = Math.sin(h);
      const fz = Math.cos(h);
      // Below rack height (1.5), so the racks become the walls of the aisle.
      want.set(this.povPos.x - fx * 1.7, 1.25, this.povPos.z - fz * 1.7);
      look.set(this.povPos.x + fx * 3, 0.4, this.povPos.z + fz * 3);
      if (this.fly) this.povLook.copy(look); // so the chase smoothing starts where the flight ends
      else {
        if (this.povLook.lengthSq() === 0) {
          this.camera.position.copy(want);
          this.povLook.copy(look);
        }
        this.camera.position.lerp(want, 0.08);
        this.povLook.lerp(look, 0.1);
        this.controls.target.copy(this.povLook);
        this.camera.lookAt(this.povLook);
        return;
      }
    } else if (this.pov === 'inspector' && this.exterior) {
      // Walk the catwalk end to end and back, about 1.6 cells a second.
      const len = this.sim.grid.width - 6;
      const s = ((now / 1000) * 1.6) % (len * 2);
      const along = s < len ? s : len * 2 - s;
      const dir = s < len ? 1 : -1;
      const x = -this.sim.grid.width / 2 + 3 + along;
      const { catwalkY, catwalkZ } = this.exterior;
      want.set(x, catwalkY + 1.65, catwalkZ);
      look.set(x + dir * 7, 0, catwalkZ + 6 + Math.sin(now / 4000) * 3);
    } else if (this.pov === 'picker') {
      const p = this.pickerPose();
      want.copy(p.pos);
      look.copy(p.target);
    } else if (this.pov === 'overview' && this.fly) {
      want.copy(this.home.pos);
      look.copy(this.home.target);
    } else return;

    if (this.fly) {
      // Ease from the old view to the moving new one, arcing up on long flights.
      const u = Math.min(1, (now - this.fly.start) / FLY_MS);
      const e = u * u * u * (u * (u * 6 - 15) + 10); // smootherstep
      const lift = Math.min(14, this.fly.pos.distanceTo(want) * 0.25);
      this.camera.position.lerpVectors(this.fly.pos, want, e);
      this.camera.position.y += Math.sin(e * Math.PI) * lift;
      this.controls.target.lerpVectors(this.fly.target, look, e);
      this.camera.lookAt(this.controls.target);
      if (u >= 1) {
        this.fly = null;
        this.controls.enabled = this.pov === 'overview';
      }
      return;
    }
    this.camera.position.copy(want);
    this.controls.target.copy(look);
    this.camera.lookAt(look);
  }

  skipShift(): void {
    this.fly = null;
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
      // Slow orbit behind the clock-in screen, leaning a little toward the pointer.
      this.driftNow.lerp(this.drift, 0.04);
      const a = now / 26000 + this.driftNow.x * 0.18;
      const r = this.home.pos.distanceTo(this.home.target) * 1.15;
      this.camera.position.set(this.home.target.x + Math.sin(a) * r * 0.6, r * (0.75 - this.driftNow.y * 0.06), this.home.target.z + Math.cos(a) * r * 0.6);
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
}
