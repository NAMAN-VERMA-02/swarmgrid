import { greedyRoute } from './distance.ts';
import type { Planner, PlanContext } from './planner.ts';
import { byPriority, initialPriorities, updatePriorities } from './planner.ts';
import type { Rng } from './rng.ts';
import { Reservations, SpaceTimeSearch } from './spacetime.ts';
import type { Grid } from './grid.ts';

/**
 * Windowed prioritized planning (the baseline).
 *
 * Robots plan one at a time in priority order with space-time A*; each plan is
 * written into a reservation table that every later robot must avoid. Plans cover
 * `window` steps and are redone every step. When some robot finds no path, it is
 * moved to the front of the order and planning restarts (up to `restarts` times).
 * If that still fails, every robot waits one step: always conflict-free, but it
 * costs throughput, and repeated waits are exactly what the deadlock monitor sees.
 */
export class PrioritizedPlanner implements Planner {
  readonly name = 'Prioritized';
  fallbackSteps = 0;
  restartsUsed = 0;
  private priority: Float64Array;
  private reservations: Reservations;
  private search: SpaceTimeSearch;
  private paths: number[][];
  private restarts: number;

  constructor(grid: Grid, agentCount: number, rng: Rng, window = 8, restarts = 3) {
    this.priority = initialPriorities(agentCount, rng);
    this.reservations = new Reservations(grid.free.length, window);
    this.search = new SpaceTimeSearch(grid, window);
    this.paths = Array.from({ length: agentCount }, () => []);
    this.restarts = restarts;
  }

  plan(ctx: PlanContext): Int32Array {
    updatePriorities(this.priority, ctx.positions, ctx.goals);
    const order = byPriority(this.priority);

    for (let attempt = 0; attempt <= this.restarts; attempt++) {
      const failed = this.planInOrder(order, ctx);
      if (failed === -1) return Int32Array.from(this.paths, (p) => p[Math.min(1, p.length - 1)]);
      this.restartsUsed++;
      // Promote the robot that got boxed in, and keep the promotion for later steps.
      order.splice(order.indexOf(failed), 1);
      order.unshift(failed);
      this.priority[failed] += 1000;
    }

    this.fallbackSteps++;
    for (let i = 0; i < this.paths.length; i++) this.paths[i] = [ctx.positions[i]];
    return ctx.positions.slice();
  }

  /** Plans every robot in `order`. Returns -1 on success, or the first robot that failed. */
  planInOrder(order: number[], ctx: PlanContext): number {
    this.reservations.clear();
    for (const agent of order) {
      const h = ctx.dist.get(ctx.goals[agent]);
      const result = this.search.find(ctx.positions[agent], ctx.goals[agent], h, this.reservations);
      if (!result) return agent;
      this.paths[agent] = result.path;
      this.reservations.reservePath(result.path, agent);
    }
    return -1;
  }

  intendedPath(agent: number, ctx: PlanContext): number[] {
    // The windowed plan (minus the step already taken), then the shortest route onward.
    const dist = ctx.dist.get(ctx.goals[agent]);
    const planned = this.paths[agent].slice(1);
    if (planned.length === 0) return greedyRoute(ctx.grid, dist, ctx.positions[agent], 400);
    return [...planned.slice(0, -1), ...greedyRoute(ctx.grid, dist, planned[planned.length - 1], 400)];
  }
}
