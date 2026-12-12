import type { Grid } from './grid.ts';
import { manhattan } from './grid.ts';
import type { DistanceCache } from './distance.ts';
import { UNREACHABLE } from './distance.ts';
import type { Layout } from './layout.ts';
import type { Rng } from './rng.ts';
import { randomInt } from './rng.ts';

/** A pick order: fetch the pod at `pickup`, carry it to `station`. */
export interface Task {
  id: number;
  pickup: number;
  station: number;
  createdAt: number;
  robot: number; // -1 while unassigned
  carrying: boolean; // true once the pod has been lifted
}

/**
 * - nearest: global greedy matching, closest (robot, pod) pair first. Cheap and close
 *   to optimal when only a few robots free up per step, which is the steady state.
 * - fifo: oldest open order goes to whichever robot is free (the baseline).
 */
export type AssignmentPolicy = 'nearest' | 'fifo';

/**
 * Keeps a pool of open orders, hands them to idle robots, and tracks deliveries.
 * Each pod can be in at most one order at a time.
 */
export class TaskManager {
  readonly policy: AssignmentPolicy;
  open: Task[] = [];
  readonly active: (Task | null)[];
  readonly deliveries: number[] = []; // step number of every delivery
  readonly waitTimes: number[] = []; // steps from order creation to delivery
  cancelled = 0;
  private lastArrival: Int32Array; // last step each robot reached a pickup or a station
  private longestGapSeen = 0;
  private grid: Grid;
  private layout: Layout;
  private rng: Rng;
  private podBusy = new Set<number>();
  private stationLoad: Map<number, number>;
  private nextId = 0;
  private poolSize: number;

  constructor(grid: Grid, layout: Layout, robotCount: number, policy: AssignmentPolicy, rng: Rng) {
    this.grid = grid;
    this.layout = layout;
    this.policy = policy;
    this.rng = rng;
    this.active = new Array(robotCount).fill(null);
    this.lastArrival = new Int32Array(robotCount);
    this.stationLoad = new Map(layout.stations.map((s) => [s, 0]));
    // Orders waiting in the pool: as many as robots, capped by how many pods exist.
    this.poolSize = Math.min(robotCount, Math.floor(layout.pods.length / 2));
  }

  /** Advances orders for robots that arrived, refills and assigns the pool, and returns each robot's goal. */
  /** `skip` marks robots that must not get a new order this step (for example, ones heading to charge). */
  update(step: number, positions: Int32Array, dist: DistanceCache, skip?: Uint8Array): Int32Array {
    this.advanceArrivals(step, positions);
    this.dropUnreachable(positions, dist);
    this.refillPool(step);
    this.assignIdleRobots(positions, skip);
    return Int32Array.from(positions, (cell, robot) => this.goalOf(robot) ?? cell);
  }

  /** Longest stretch any robot has gone without reaching a pickup or station (a starvation / deadlock signal). */
  longestGap(step: number): number {
    let gap = this.longestGapSeen;
    for (const last of this.lastArrival) gap = Math.max(gap, step - last);
    return gap;
  }

  goalOf(robot: number): number | null {
    const task = this.active[robot];
    if (!task) return null;
    return task.carrying ? task.station : task.pickup;
  }

  private advanceArrivals(step: number, positions: Int32Array): void {
    for (let robot = 0; robot < positions.length; robot++) {
      const task = this.active[robot];
      if (!task || positions[robot] !== this.goalOf(robot)) continue;
      this.longestGapSeen = Math.max(this.longestGapSeen, step - this.lastArrival[robot]);
      this.lastArrival[robot] = step;
      if (!task.carrying) {
        task.carrying = true;
        continue;
      }
      this.deliveries.push(step);
      this.waitTimes.push(step - task.createdAt);
      this.finish(robot, task);
    }
  }

  /** After an obstacle drop, an order may lead somewhere a robot can no longer reach. */
  private dropUnreachable(positions: Int32Array, dist: DistanceCache): void {
    for (let robot = 0; robot < positions.length; robot++) {
      const goal = this.goalOf(robot);
      if (goal !== null && dist.get(goal)[positions[robot]] === UNREACHABLE) {
        this.cancelled++;
        this.finish(robot, this.active[robot]!);
      }
    }
  }

  private finish(robot: number, task: Task): void {
    this.active[robot] = null;
    this.podBusy.delete(task.pickup);
    this.stationLoad.set(task.station, (this.stationLoad.get(task.station) ?? 1) - 1);
  }

  private refillPool(step: number): void {
    const pods = this.layout.pods;
    let guard = 0;
    while (this.open.length < this.poolSize && guard++ < pods.length * 2) {
      const pickup = pods[randomInt(this.rng, pods.length)];
      if (this.podBusy.has(pickup) || !this.grid.free[pickup]) continue;
      this.podBusy.add(pickup);
      const station = this.leastLoadedStation(pickup);
      this.stationLoad.set(station, this.stationLoad.get(station)! + 1);
      this.open.push({ id: this.nextId++, pickup, station, createdAt: step, robot: -1, carrying: false });
    }
  }

  /** Balances queues at picking stations: least busy first, nearest as tie-break. */
  private leastLoadedStation(pickup: number): number {
    let best = -1;
    let bestScore = Infinity;
    for (const [station, load] of this.stationLoad) {
      if (!this.grid.free[station]) continue;
      const score = load * 1000 + manhattan(this.grid, pickup, station);
      if (score < bestScore) {
        bestScore = score;
        best = station;
      }
    }
    return best;
  }

  private assignIdleRobots(positions: Int32Array, skip?: Uint8Array): void {
    const idle: number[] = [];
    for (let robot = 0; robot < positions.length; robot++) if (!this.active[robot] && !skip?.[robot]) idle.push(robot);
    if (idle.length === 0 || this.open.length === 0) return;
    if (this.policy === 'fifo') this.assignFifo(idle);
    else this.assignNearest(idle, positions);
  }

  private assignFifo(idle: number[]): void {
    for (const robot of idle) {
      const task = this.open.shift();
      if (!task) return;
      this.give(robot, task);
    }
  }

  /** Global greedy matching on Manhattan distance: sort all (robot, order) pairs, take the closest free pair. */
  private assignNearest(idle: number[], positions: Int32Array): void {
    const orders = this.open.length;
    const pairCount = idle.length * orders;
    // Pack (distance, robot slot, order slot) into one number so a plain typed-array
    // sort orders the pairs; no per-pair objects, which kept the garbage collector busy.
    const keys = new Float64Array(pairCount);
    for (let r = 0; r < idle.length; r++) {
      const from = positions[idle[r]];
      for (let t = 0; t < orders; t++) {
        keys[r * orders + t] = manhattan(this.grid, from, this.open[t].pickup) * pairCount + r * orders + t;
      }
    }
    keys.sort();
    const robotDone = new Uint8Array(idle.length);
    const orderDone = new Uint8Array(orders);
    let assigned = 0;
    for (let k = 0; k < pairCount && assigned < idle.length && assigned < orders; k++) {
      const slot = keys[k] % pairCount;
      const r = Math.floor(slot / orders);
      const t = slot % orders;
      if (robotDone[r] || orderDone[t]) continue;
      robotDone[r] = 1;
      orderDone[t] = 1;
      assigned++;
      this.give(idle[r], this.open[t]);
    }
    this.open = this.open.filter((_, t) => !orderDone[t]);
  }

  private give(robot: number, task: Task): void {
    task.robot = robot;
    this.active[robot] = task;
  }

  /** Hands a robot's order back to the pool if its pod is not lifted yet; a carried pod stays with the robot. */
  release(robot: number): void {
    const task = this.active[robot];
    if (!task || task.carrying) return;
    task.robot = -1;
    this.active[robot] = null;
    this.open.push(task);
  }

  /** A pod cell was walled off: forget it and any order that used it. */
  removeCell(cell: number): void {
    this.layout.pods = this.layout.pods.filter((p) => p !== cell);
    this.open = this.open.filter((t) => {
      if (t.pickup !== cell && t.station !== cell) return true;
      this.cancelled++;
      this.podBusy.delete(t.pickup);
      this.stationLoad.set(t.station, this.stationLoad.get(t.station)! - 1);
      return false;
    });
  }
}
