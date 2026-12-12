import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Simulation } from '../src/core/sim.ts';
import { C, LIFT, POD_LEGS, ROBOT_H, cellX, cellZ, instanced, podGeometry } from './world3d.ts';

/*
 * Story on screen (Kiva style): blue pods wait in the aisles on short legs, a cream robot
 * drives under one, lifts it, and carries it to a teal picking station where a worker stands.
 */

/** Every moving thing: robot bodies, faces, status rings, and the pods (waiting and carried). */
export class RobotMeshes {
  readonly body: THREE.InstancedMesh;
  /** Turned towards the direction of travel, smoothed; the robot POV camera reads it. */
  readonly headings: Float32Array;
  private top: THREE.InstancedMesh;
  private nose: THREE.InstancedMesh;
  private led: THREE.InstancedMesh;
  /** Flat status ring on top of each robot (or its pod), readable from the far overview. */
  private statusRing: THREE.InstancedMesh;
  /** Mouths: [happy, flat, sad], chosen per robot from its battery level. */
  private mouths: THREE.InstancedMesh[];
  private carriedPods: THREE.InstancedMesh;
  private waitingPods: THREE.InstancedMesh;
  private wasCarrying: Uint8Array;
  private liftStart: Float64Array;
  private drops: { x: number; z: number; start: number }[] = [];

  private m = new THREE.Matrix4();
  private part = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private one = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);
  private color = new THREE.Color();

  constructor(world: THREE.Group, robots: number, pods: number, podTex: THREE.Texture) {
    const n = robots;
    this.headings = new Float32Array(n);
    this.wasCarrying = new Uint8Array(n);
    this.liftStart = new Float64Array(n);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], count: number, shadow = true) => instanced(world, geo, mat, count, shadow);

    // Robots: body, lift plate, and a dark nose that shows which way it faces.
    this.body = add(new RoundedBoxGeometry(0.78, ROBOT_H, 0.78, 4, 0.12).translate(0, ROBOT_H / 2 + 0.02, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35 }), n);
    this.body.setColorAt(0, this.color.set(C.robot)); // allocates instanceColor
    this.top = add(new THREE.CylinderGeometry(0.27, 0.27, 0.05, 20).translate(0, ROBOT_H + 0.045, 0), new THREE.MeshStandardMaterial({ color: C.robotTop, metalness: 0.6, roughness: 0.4 }), n);
    // Face: a dark rounded screen on the front with two glowing eyes.
    this.nose = add(new RoundedBoxGeometry(0.48, 0.17, 0.05, 2, 0.025).translate(0, ROBOT_H / 2 + 0.03, 0.385), new THREE.MeshStandardMaterial({ color: 0x2e2a35, roughness: 0.25 }), n, false);
    // Status LED strip on the nose: amber driving, teal carrying, violet detouring. It feeds the bloom.
    const eyes = mergeGeometries([-0.1, 0.1].map((x) => new THREE.SphereGeometry(0.042, 12, 8).scale(1, 1.25, 0.5).translate(x, 0, 0)));
    this.led = add(eyes, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n, false);
    const mouthMat = new THREE.MeshBasicMaterial({ color: 0xfff1e6, toneMapped: false });
    const arc = () => new THREE.TorusGeometry(0.045, 0.011, 6, 14, Math.PI);
    this.mouths = [
      add(arc().rotateZ(Math.PI).translate(0, 0.035, 0), mouthMat, n, false), // smile
      add(new THREE.BoxGeometry(0.085, 0.018, 0.012), mouthMat, n, false), // flat 😑
      add(arc().translate(0, -0.03, 0), mouthMat, n, false), // sad
    ];
    this.led.setColorAt(0, this.color.set(C.robot));
    this.statusRing = add(new THREE.RingGeometry(0.15, 0.3, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), n, false);
    this.statusRing.setColorAt(0, this.color.set(C.robot));

    // Pods: one mesh for pods riding on robots, one for pods waiting in the aisles.
    // Low env reflection keeps the pods saturated blue instead of washing out to white.
    const podMats = [
      new THREE.MeshStandardMaterial({ map: podTex, roughness: 0.85, envMapIntensity: 0.15, emissive: 0x0b2a66, emissiveIntensity: 0.2 }),
      new THREE.MeshStandardMaterial({ color: 0x1b2a3d, metalness: 0.5 }),
    ];
    this.carriedPods = add(podGeometry(), podMats, n * 2);
    this.waitingPods = add(podGeometry(), podMats, Math.max(1, pods));
  }

  /**
   * Places every robot and pod for this frame. `ease` (0..1) is how far through the current
   * step we are; `onRobot` gets each robot's interpolated position (for the hat and POV camera).
   */
  update(sim: Simulation, ease: number, now: number, battery: (robot: number) => number, onRobot: (robot: number, x: number, z: number) => void): void {
    const prev = sim.previous;
    const cur = sim.positions;
    let carried = 0;
    const moodCount = [0, 0, 0];

    for (let i = 0; i < cur.length; i++) {
      const x0 = cellX(sim, prev[i]);
      const z0 = cellZ(sim, prev[i]);
      const x1 = cellX(sim, cur[i]);
      const z1 = cellZ(sim, cur[i]);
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
      onRobot(i, x, z);
      this.body.setMatrixAt(i, this.m);
      this.top.setMatrixAt(i, this.m);
      this.nose.setMatrixAt(i, this.m);
      // Eyes sit on the face; each robot blinks on its own rhythm.
      const blink = ((now / 1000 + i * 0.731) % 4.2) < 0.13 ? 0.12 : 1;
      this.part.compose(this.v.set(0, ROBOT_H / 2 + 0.06, 0.415), this.q.identity(), this.v2.set(1, blink, 1));
      this.q.setFromAxisAngle(this.up, this.headings[i]);
      this.led.setMatrixAt(i, this.m2.copy(this.m).multiply(this.part));
      const detour = sim.monitor.isOnDetour(i);
      this.body.setColorAt(i, this.color.set(detour ? C.detour : C.robot));
      const level = battery(i);
      const mood = level > 0.6 ? 0 : level > 0.3 ? 1 : 2;
      this.part.makeTranslation(0, ROBOT_H / 2 + 0.005, 0.415);
      this.mouths[mood].setMatrixAt(moodCount[mood]++, this.m2.copy(this.m).multiply(this.part));
      const charging = !!sim.power?.isCharging(i, cur);
      const status = charging ? 0x5dff9a : detour ? 0xb79bff : sim.tasks.active[i]?.carrying ? 0x4fe0b0 : 0xff9f7a;
      this.statusRing.setColorAt(i, this.color.set(status));
      // Charging: eyes breathe green. Otherwise a steady glow for the bloom.
      this.led.setColorAt(i, this.color.set(status).multiplyScalar(charging ? 0.9 + 0.9 * (0.5 + 0.5 * Math.sin(now / 350 + i)) : 1.7));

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
      if (waiting < max) this.waitingPods.setMatrixAt(waiting++, this.m.makeTranslation(cellX(sim, cell), 0, cellZ(sim, cell)));
    };
    for (const t of sim.tasks.open) place(t.pickup);
    for (const t of sim.tasks.active) if (t && !t.carrying) place(t.pickup);
    this.waitingPods.count = waiting;

    this.mouths.forEach((mesh, k) => {
      mesh.count = moodCount[k];
      mesh.instanceMatrix.needsUpdate = true;
    });
    for (const mesh of [this.body, this.top, this.nose, this.led, this.statusRing, this.carriedPods, this.waitingPods]) mesh.instanceMatrix.needsUpdate = true;
    for (const mesh of [this.body, this.led, this.statusRing]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }
}
