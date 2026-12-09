import type { Grid } from './grid.ts';
import type { DistanceCache } from './distance.ts';
import { UNREACHABLE } from './distance.ts';
import type { Rng } from './rng.ts';
import { randomInt } from './rng.ts';

const NONE = -1;

/**
 * Watches for robots that stopped making progress and gets them moving again.
 *
 * Detection: a robot is "stuck" when its best distance-to-goal has not improved
 * for `patience` steps. Among stuck robots we build a wait-for graph (each robot
 * points at whoever stands on its best next cell) and look for cycles: a cycle of
 * robots each waiting on the next is a true deadlock. Stuck robots outside a cycle
 * are livelocked (shuffling back and forth) or queued behind a deadlock.
 *
 * Recovery: every robot in a deadlock cycle, and any robot stuck for twice the
 * patience, gets a short detour: a temporary goal a few random steps away. Moving
 * off the contested cells breaks the cycle; once the detour is reached (or times
 * out) the robot goes back to its real order.
 */
export class DeadlockMonitor {
  deadlocksFound = 0; // cycles detected
  detoursIssued = 0;
  private patience: number;
  private bestDist: Uint16Array;
  private lastGoal: Int32Array;
  private stuckFor: Int32Array;
  private detourGoal: Int32Array;
  private detourUntil: Int32Array;
  lastCycles: number[][] = [];

  constructor(robotCount: number, patience = 16) {
    this.patience = patience;
    this.bestDist = new Uint16Array(robotCount).fill(UNREACHABLE);
    this.lastGoal = new Int32Array(robotCount).fill(NONE);
    this.stuckFor = new Int32Array(robotCount);
    this.detourGoal = new Int32Array(robotCount).fill(NONE);
    this.detourUntil = new Int32Array(robotCount);
  }

  /** Returns the goals the planner should use: the task goals, with detours swapped in. */
  update(step: number, grid: Grid, positions: Int32Array, taskGoals: Int32Array, dist: DistanceCache, rng: Rng): Int32Array {
    this.trackProgress(positions, taskGoals, dist);
    this.expireDetours(step, positions);

    const stuck = this.stuckRobots();
    if (stuck.length > 0) {
      this.lastCycles = this.findCycles(stuck, grid, positions, taskGoals, dist);
      this.deadlocksFound += this.lastCycles.length;
      const inCycle = new Set(this.lastCycles.flat());
      for (const robot of stuck) {
        if (this.detourGoal[robot] !== NONE) continue;
        if (inCycle.has(robot) || this.stuckFor[robot] >= 2 * this.patience) this.startDetour(step, robot, grid, positions, rng);
      }
    }

    const goals = taskGoals.slice();
    for (let i = 0; i < goals.length; i++) if (this.detourGoal[i] !== NONE) goals[i] = this.detourGoal[i];
    return goals;
  }

  isOnDetour(robot: number): boolean {
    return this.detourGoal[robot] !== NONE;
  }

  private trackProgress(positions: Int32Array, goals: Int32Array, dist: DistanceCache): void {
    for (let i = 0; i < positions.length; i++) {
      if (goals[i] !== this.lastGoal[i]) {
        this.lastGoal[i] = goals[i];
        this.bestDist[i] = UNREACHABLE;
        this.stuckFor[i] = 0;
      }
      const d = dist.get(goals[i])[positions[i]];
      if (d === 0 || d < this.bestDist[i]) {
        this.bestDist[i] = d;
        this.stuckFor[i] = 0;
      } else {
        this.stuckFor[i]++;
      }
    }
  }

  private expireDetours(step: number, positions: Int32Array): void {
    for (let i = 0; i < positions.length; i++) {
      if (this.detourGoal[i] === NONE) continue;
      if (positions[i] === this.detourGoal[i] || step >= this.detourUntil[i]) {
        this.detourGoal[i] = NONE;
        this.stuckFor[i] = 0;
        this.bestDist[i] = UNREACHABLE; // measure progress afresh from wherever the detour left us
      }
    }
  }

  private stuckRobots(): number[] {
    const stuck: number[] = [];
    for (let i = 0; i < this.stuckFor.length; i++) if (this.stuckFor[i] >= this.patience) stuck.push(i);
    return stuck;
  }

  /** Cycles in the wait-for graph restricted to stuck robots. */
  findCycles(stuck: number[], grid: Grid, positions: Int32Array, goals: Int32Array, dist: DistanceCache): number[][] {
    const robotAt = new Map<number, number>();
    for (let i = 0; i < positions.length; i++) robotAt.set(positions[i], i);
    const isStuck = new Set(stuck);

    const waitsOn = new Map<number, number>();
    for (const robot of stuck) {
      const d = dist.get(goals[robot]);
      const here = positions[robot];
      let best = NONE;
      for (let k = 0; k < 4; k++) {
        const n = grid.neighbors[here * 4 + k];
        if (n >= 0 && d[n] < d[here] && (best === NONE || d[n] < d[best])) best = n;
      }
      const blocker = best === NONE ? undefined : robotAt.get(best);
      if (blocker !== undefined && isStuck.has(blocker)) waitsOn.set(robot, blocker);
    }

    // Each node has at most one outgoing edge, so walking forward finds every cycle once.
    const cycles: number[][] = [];
    const state = new Map<number, number>(); // 1 = on current walk, 2 = finished
    for (const start of waitsOn.keys()) {
      if (state.has(start)) continue;
      const walk: number[] = [];
      let at: number | undefined = start;
      while (at !== undefined && !state.has(at)) {
        state.set(at, 1);
        walk.push(at);
        at = waitsOn.get(at);
      }
      if (at !== undefined && state.get(at) === 1) cycles.push(walk.slice(walk.indexOf(at)));
      for (const r of walk) state.set(r, 2);
    }
    return cycles;
  }

  /** Sends the robot on a short random walk away from where it is stuck. */
  private startDetour(step: number, robot: number, grid: Grid, positions: Int32Array, rng: Rng): void {
    let cell = positions[robot];
    const length = 3 + randomInt(rng, 6);
    for (let s = 0; s < length; s++) {
      const options: number[] = [];
      for (let k = 0; k < 4; k++) {
        const n = grid.neighbors[cell * 4 + k];
        if (n >= 0) options.push(n);
      }
      if (options.length === 0) return;
      cell = options[randomInt(rng, options.length)];
    }
    if (cell === positions[robot]) return;
    this.detourGoal[robot] = cell;
    this.detourUntil[robot] = step + 3 * length;
    this.detoursIssued++;
  }
}
