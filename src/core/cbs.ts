import type { Grid } from './grid.ts';
import type { Planner, PlanContext } from './planner.ts';
import { PrioritizedPlanner } from './prioritized.ts';
import type { Rng } from './rng.ts';
import type { MoveRules, TimedPath } from './spacetime.ts';
import { NO_RULES, SpaceTimeSearch } from './spacetime.ts';

interface Conflict {
  a: number;
  b: number;
  time: number;
  cell: number; // vertex conflict cell, or a's destination for an edge conflict
  from: number; // -1 for a vertex conflict, else a's origin for an edge conflict
}

interface CBSNode {
  constraints: Map<number, ConstraintSet>; // per robot
  paths: TimedPath[];
  cost: number;
}

/** The constraints CBS has placed on one robot, as a MoveRules for the low-level search. */
class ConstraintSet implements MoveRules {
  private vertices = new Set<number>();
  private edges = new Set<number>();
  private cells: number;

  constructor(cells: number) {
    this.cells = cells;
  }

  copy(): ConstraintSet {
    const c = new ConstraintSet(this.cells);
    c.vertices = new Set(this.vertices);
    c.edges = new Set(this.edges);
    return c;
  }

  forbidVertex(cell: number, time: number): void {
    this.vertices.add(time * this.cells + cell);
  }

  forbidEdge(from: number, to: number, time: number): void {
    this.edges.add((time * this.cells + from) * this.cells + to);
  }

  vertexFree(cell: number, time: number): boolean {
    return !this.vertices.has(time * this.cells + cell);
  }

  edgeFree(from: number, to: number, time: number): boolean {
    return !this.edges.has((time * this.cells + from) * this.cells + to);
  }
}

const cellAt = (path: number[], t: number) => path[Math.min(t, path.length - 1)];

/**
 * Windowed Conflict-Based Search (Sharon et al., AIJ 2015), optimal within the window.
 *
 * The high level searches a tree of constraint sets ordered by total cost. Each node
 * plans every robot alone, finds the earliest collision, and branches: one child
 * forbids robot A from that (cell, time), the other forbids robot B. It is exact but
 * exponential in the number of collisions, so it is only meant for small fleets.
 * When the node budget runs out, the step is handed to prioritized planning and
 * counted in `fallbacks`.
 */
export class CBSPlanner implements Planner {
  readonly name = 'CBS';
  fallbackSteps = 0;
  fallbacks = 0;
  private search: SpaceTimeSearch;
  private window: number;
  private nodeBudget: number;
  private backup: PrioritizedPlanner;
  private cells: number;
  private lastPaths: number[][] = [];

  constructor(grid: Grid, agentCount: number, rng: Rng, window = 8, nodeBudget = 300) {
    this.search = new SpaceTimeSearch(grid, window);
    this.window = window;
    this.nodeBudget = nodeBudget;
    this.cells = grid.free.length;
    this.backup = new PrioritizedPlanner(grid, agentCount, rng, window);
  }

  plan(ctx: PlanContext): Int32Array {
    const paths = this.solve(ctx);
    if (!paths) {
      this.fallbacks++;
      const next = this.backup.plan(ctx);
      this.fallbackSteps = this.backup.fallbackSteps;
      this.lastPaths = Array.from(next, (cell, i) => [ctx.positions[i], cell]);
      return next;
    }
    this.lastPaths = paths;
    return Int32Array.from(paths, (p) => cellAt(p, 1));
  }

  /** Returns conflict-free windowed paths, or null if the node budget ran out. */
  solve(ctx: PlanContext): number[][] | null {
    const n = ctx.positions.length;
    const root: CBSNode = { constraints: new Map(), paths: [], cost: 0 };
    for (let i = 0; i < n; i++) {
      const p = this.replan(i, ctx, undefined);
      if (!p) return null;
      root.paths.push(p);
      root.cost += p.cost;
    }

    const open: CBSNode[] = [root];
    for (let expanded = 0; open.length > 0 && expanded < this.nodeBudget; expanded++) {
      const node = popCheapest(open);
      const conflict = this.firstConflict(node.paths.map((p) => p.path));
      if (!conflict) return node.paths.map((p) => p.path);
      for (const agent of [conflict.a, conflict.b]) {
        const child = this.branch(node, agent, conflict, ctx);
        if (child) open.push(child);
      }
    }
    return null;
  }

  private branch(node: CBSNode, agent: number, conflict: Conflict, ctx: PlanContext): CBSNode | null {
    const constraints = new Map(node.constraints);
    const own = (constraints.get(agent) ?? new ConstraintSet(this.cells)).copy();
    if (conflict.from === -1) own.forbidVertex(conflict.cell, conflict.time);
    else if (agent === conflict.a) own.forbidEdge(conflict.from, conflict.cell, conflict.time);
    else own.forbidEdge(conflict.cell, conflict.from, conflict.time); // b moves the other way
    constraints.set(agent, own);

    const path = this.replan(agent, ctx, own);
    if (!path) return null;
    const paths = node.paths.slice();
    paths[agent] = path;
    return { constraints, paths, cost: node.cost - node.paths[agent].cost + path.cost };
  }

  private replan(agent: number, ctx: PlanContext, rules: MoveRules | undefined): TimedPath | null {
    const goal = ctx.goals[agent];
    return this.search.find(ctx.positions[agent], goal, ctx.dist.get(goal), rules ?? NO_RULES);
  }

  /** Earliest vertex or swap conflict inside the window. */
  private firstConflict(paths: number[][]): Conflict | null {
    for (let t = 1; t <= this.window; t++) {
      const seen = new Map<number, number>();
      for (let a = 0; a < paths.length; a++) {
        const cell = cellAt(paths[a], t);
        const b = seen.get(cell);
        if (b !== undefined) return { a: b, b: a, time: t, cell, from: -1 };
        seen.set(cell, a);
      }
      const before = new Map<number, number>();
      for (let a = 0; a < paths.length; a++) before.set(cellAt(paths[a], t - 1), a);
      for (let a = 0; a < paths.length; a++) {
        const from = cellAt(paths[a], t - 1);
        const to = cellAt(paths[a], t);
        if (from === to) continue;
        const b = before.get(to);
        if (b !== undefined && b !== a && cellAt(paths[b], t) === from) return { a, b, time: t, cell: to, from };
      }
    }
    return null;
  }

  intendedPath(agent: number, ctx: PlanContext): number[] {
    const planned = this.lastPaths[agent]?.slice(1) ?? [];
    return planned.length > 0 ? planned : [ctx.positions[agent]];
  }
}

function popCheapest(open: CBSNode[]): CBSNode {
  let best = 0;
  for (let i = 1; i < open.length; i++) if (open[i].cost < open[best].cost) best = i;
  const node = open[best];
  open[best] = open[open.length - 1];
  open.pop();
  return node;
}
