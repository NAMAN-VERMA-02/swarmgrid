import type { DistanceCache } from './distance.ts';
import { UNREACHABLE } from './distance.ts';
import type { Grid } from './grid.ts';
import type { Rng } from './rng.ts';
import type { TaskManager } from './tasks.ts';

/** Per-step battery costs, as fractions of a full charge. */
export const BATTERY = {
  move: 0.0015, // about 500 moves from full down to the low mark
  wait: 0.0003, // standing still still runs the electronics
  charge: 0.04, // about 19 steps on a bay from the low mark back to full
  low: 0.25, // below this a robot takes no new orders and heads for a bay
};

/** Charging bays: free cells on the row just inside the north wall, every fourth column. */
export function chargingBays(grid: Grid, stations: number[]): number[] {
  const bays: number[] = [];
  for (let x = 3; x < grid.width - 3; x += 4) {
    const cell = grid.width + x; // row 1
    if (grid.free[cell] && !stations.includes(cell)) bays.push(cell);
  }
  return bays;
}

/**
 * Battery level per robot, and who is charging where.
 * A robot that drops below BATTERY.low drops an order it has not lifted yet (a pod it is
 * already carrying gets delivered first), reserves the nearest free bay, drives there,
 * charges to full, frees the bay and goes back to the order pool.
 */
export class Batteries {
  readonly level: Float64Array;
  readonly bays: number[];
  /** Index into `bays` each robot has reserved, -1 if none. Each bay has at most one robot. */
  readonly bayOf: Int32Array;
  /** 1 from the step a robot runs low until it is full again. */
  readonly needsCharge: Uint8Array;
  private bayTaken: Uint8Array;

  constructor(robots: number, bays: number[], rng: Rng) {
    this.bays = bays;
    // Staggered start (40-100 %), so the whole fleet does not run low on the same step.
    this.level = Float64Array.from({ length: robots }, () => 0.4 + 0.6 * rng());
    this.bayOf = new Int32Array(robots).fill(-1);
    this.needsCharge = new Uint8Array(robots);
    this.bayTaken = new Uint8Array(bays.length);
  }

  isCharging(robot: number, positions: Int32Array): boolean {
    const bay = this.bayOf[robot];
    return bay >= 0 && positions[robot] === this.bays[bay];
  }

  /** Before planning: low robots without a task reserve a bay, and their goal becomes that bay. */
  route(positions: Int32Array, dist: DistanceCache, tasks: TaskManager, goals: Int32Array): void {
    for (let robot = 0; robot < positions.length; robot++) {
      if (!this.needsCharge[robot]) continue;
      if (this.bayOf[robot] < 0 && !tasks.active[robot]) this.reserve(robot, positions[robot], dist);
      const bay = this.bayOf[robot];
      if (bay >= 0) goals[robot] = this.bays[bay];
    }
  }

  /** After the move: drain or charge, and flag robots that just ran low. */
  afterStep(before: Int32Array, after: Int32Array, tasks: TaskManager): void {
    for (let robot = 0; robot < after.length; robot++) {
      if (before[robot] !== after[robot]) this.level[robot] = Math.max(0, this.level[robot] - BATTERY.move);
      else if (this.isCharging(robot, after)) {
        this.level[robot] = Math.min(1, this.level[robot] + BATTERY.charge);
        if (this.level[robot] === 1) {
          this.bayTaken[this.bayOf[robot]] = 0;
          this.bayOf[robot] = -1;
          this.needsCharge[robot] = 0;
        }
        continue;
      } else this.level[robot] = Math.max(0, this.level[robot] - BATTERY.wait);
      if (this.level[robot] < BATTERY.low) this.needsCharge[robot] = 1;
      if (this.needsCharge[robot]) tasks.release(robot);
    }
  }

  private reserve(robot: number, from: number, dist: DistanceCache): void {
    let best = -1;
    let bestD = UNREACHABLE;
    for (let b = 0; b < this.bays.length; b++) {
      if (this.bayTaken[b]) continue;
      const d = dist.get(this.bays[b])[from];
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    // shortcut: no free bay means the robot waits where it is and retries next step.
    if (best < 0) return;
    this.bayTaken[best] = 1;
    this.bayOf[robot] = best;
  }
}
