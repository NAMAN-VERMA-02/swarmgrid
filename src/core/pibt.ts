import { greedyRoute } from './distance.ts';
import type { Planner, PlanContext } from './planner.ts';
import { byPriority, initialPriorities, updatePriorities } from './planner.ts';
import type { Rng } from './rng.ts';

const NONE = -1;

/**
 * Priority Inheritance with Backtracking (Okumura et al., AIJ 2022).
 *
 * Each step, robots pick their next cell in priority order. A robot that wants a
 * cell occupied by a lower-priority robot lends it its priority and asks it to move
 * first (recursively). If the pushed robot has nowhere to go, the request fails and
 * the asker tries its next-best cell. Cost per step is roughly linear in the number
 * of robots, which is why it is the real-time default.
 */
export class PIBTPlanner implements Planner {
  readonly name = 'PIBT';
  fallbackSteps = 0; // PIBT never gives up a whole step
  private priority: Float64Array;
  private occupiedNow: Int32Array;
  private occupiedNext: Int32Array;
  private next: Int32Array;
  private ctx!: PlanContext;
  private goalDist: Uint16Array[] = [];
  private candidates: Int32Array[] = [];
  private candidateKeys: Float64Array[] = [];

  constructor(agentCount: number, cellCount: number, rng: Rng) {
    this.priority = initialPriorities(agentCount, rng);
    this.occupiedNow = new Int32Array(cellCount).fill(NONE);
    this.occupiedNext = new Int32Array(cellCount).fill(NONE);
    this.next = new Int32Array(agentCount);
    // Each recursion depth reuses its own scratch buffers (5 = 4 moves + wait).
    for (let i = 0; i < agentCount + 1; i++) {
      this.candidates.push(new Int32Array(5));
      this.candidateKeys.push(new Float64Array(5));
    }
  }

  plan(ctx: PlanContext): Int32Array {
    const { positions, goals } = ctx;
    this.ctx = ctx;
    this.goalDist = Array.from(goals, (g) => ctx.dist.get(g));
    updatePriorities(this.priority, ctx);

    this.next.fill(NONE);
    for (let i = 0; i < positions.length; i++) this.occupiedNow[positions[i]] = i;

    // The human goes first and the others plan around it: the planner can't talk them out of a move, only make room for it.
    if (ctx.human) this.push(ctx.human.robot, NONE, 0);
    for (const agent of byPriority(this.priority)) {
      if (this.next[agent] === NONE) this.push(agent, NONE, 0);
    }

    // Reset only the cells we touched; the arrays are as large as the map.
    for (let i = 0; i < positions.length; i++) {
      this.occupiedNow[positions[i]] = NONE;
      this.occupiedNext[this.next[i]] = NONE;
    }
    return this.next.slice();
  }

  /** Tries to give `agent` a next cell. `parent` is the robot pushing it (it may not swap with it). */
  private push(agent: number, parent: number, depth: number): boolean {
    const here = this.ctx.positions[agent];
    const count = this.rankCandidates(agent, here, depth);
    const cells = this.candidates[depth];

    for (let k = 0; k < count; k++) {
      const cell = cells[k];
      if (this.occupiedNext[cell] !== NONE) continue;
      if (parent !== NONE && this.ctx.positions[parent] === cell) continue; // would be a swap
      this.occupiedNext[cell] = agent;
      this.next[agent] = cell;
      const blocker = this.occupiedNow[cell];
      if (blocker !== NONE && blocker !== agent && this.next[blocker] === NONE) {
        if (!this.push(blocker, agent, depth + 1)) continue; // blocker could not move: try our next option
      }
      return true;
    }
    // Every option failed: stay put. The caller will treat this as a failed push.
    this.occupiedNext[here] = agent;
    this.next[agent] = here;
    return false;
  }

  /** Fills the scratch buffer with neighbors + "wait", best first. Returns how many. */
  private rankCandidates(agent: number, here: number, depth: number): number {
    const { grid, rng, human } = this.ctx;
    if (human?.robot === agent) {
      this.candidates[depth][0] = human.want;
      this.candidates[depth][1] = here;
      return human.want === here ? 1 : 2;
    }
    const dist = this.goalDist[agent];
    const cells = this.candidates[depth];
    const keys = this.candidateKeys[depth];
    let count = 0;
    for (let k = 0; k <= 4; k++) {
      const cell = k === 4 ? here : grid.neighbors[here * 4 + k];
      if (cell < 0) continue;
      // Closer to goal first; among ties prefer a cell nobody stands on; then random.
      const occupied = this.occupiedNow[cell] !== NONE && cell !== here ? 0.5 : 0;
      cells[count] = cell;
      keys[count] = dist[cell] + occupied + rng() * 0.1;
      count++;
    }
    // Insertion sort: at most five items.
    for (let i = 1; i < count; i++) {
      const c = cells[i];
      const key = keys[i];
      let j = i - 1;
      while (j >= 0 && keys[j] > key) {
        cells[j + 1] = cells[j];
        keys[j + 1] = keys[j];
        j--;
      }
      cells[j + 1] = c;
      keys[j + 1] = key;
    }
    return count;
  }

  intendedPath(agent: number, ctx: PlanContext): number[] {
    return greedyRoute(ctx.grid, ctx.dist.get(ctx.goals[agent]), ctx.positions[agent], 400);
  }
}
