import type { Grid } from './grid.ts';
import type { DistanceCache } from './distance.ts';
import type { Rng } from './rng.ts';

/** Everything a planner sees at one timestep. */
export interface PlanContext {
  grid: Grid;
  dist: DistanceCache;
  positions: Int32Array; // current cell of each robot (all distinct)
  goals: Int32Array; // cell each robot is heading to right now
  rng: Rng;
}

/**
 * All three solvers share this shape: given where everyone is and wants to go,
 * return where everyone is one step later. The simulation validates the answer
 * (no vertex or edge conflicts) before applying it.
 */
export interface Planner {
  readonly name: string;
  plan(ctx: PlanContext): Int32Array;
  /** The route the planner currently intends for one robot (for the UI). */
  intendedPath(agent: number, ctx: PlanContext): number[];
  /** Steps where the planner gave up and held every robot in place. */
  fallbackSteps: number;
}

/**
 * Shared priority rule (from PIBT): a robot's priority grows by one every step it
 * has not reached its goal, and drops back to its small unique tie-breaker when it
 * does. Robots that have waited longest therefore get to push others aside.
 */
export function updatePriorities(priority: Float64Array, positions: Int32Array, goals: Int32Array): void {
  for (let i = 0; i < priority.length; i++) {
    if (positions[i] === goals[i]) priority[i] -= Math.floor(priority[i]);
    else priority[i] += 1;
  }
}

export function initialPriorities(count: number, rng: Rng): Float64Array {
  const priority = new Float64Array(count);
  for (let i = 0; i < count; i++) priority[i] = rng() * 0.999;
  return priority;
}

/** Agent ids sorted by priority, highest first. */
export function byPriority(priority: Float64Array): number[] {
  const order = Array.from(priority.keys());
  order.sort((a, b) => priority[b] - priority[a]);
  return order;
}
