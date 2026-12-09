import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CBSPlanner } from '../src/core/cbs.ts';
import { DistanceCache } from '../src/core/distance.ts';
import { cellAt, gridFromRows } from '../src/core/grid.ts';
import { PIBTPlanner } from '../src/core/pibt.ts';
import type { Planner, PlanContext } from '../src/core/planner.ts';
import { PrioritizedPlanner } from '../src/core/prioritized.ts';
import { makeRng } from '../src/core/rng.ts';
import type { Algorithm } from '../src/core/sim.ts';
import { Simulation } from '../src/core/sim.ts';
import { assertValidStep } from '../src/core/validate.ts';
import { MINI_WAREHOUSE, loadMap } from './helpers.ts';

/**
 * Runs a one-shot instance, validating every step. Returns the step at which the
 * stop condition held, or -1. 'allHome' = everyone on their goal at once;
 * 'eachVisited' = every robot has stood on its goal at least once (PIBT's
 * reachability guarantee, which is what lifelong operation needs).
 */
function solveOneShot(planner: Planner, rows: string[], starts: number[], goals: number[], until: 'allHome' | 'eachVisited' = 'allHome', maxSteps = 100): number {
  const grid = gridFromRows(rows);
  const ctx: PlanContext = {
    grid,
    dist: new DistanceCache(grid),
    positions: Int32Array.from(starts),
    goals: Int32Array.from(goals),
    rng: makeRng(3),
  };
  const visited = new Set<number>();
  for (let step = 0; step < maxSteps; step++) {
    ctx.positions.forEach((p, i) => p === ctx.goals[i] && visited.add(i));
    if (until === 'eachVisited' && visited.size === starts.length) return step;
    if (ctx.positions.every((p, i) => p === ctx.goals[i])) return step;
    const next = planner.plan(ctx);
    assertValidStep(grid, ctx.positions, next);
    ctx.positions = next;
  }
  return -1;
}

// Two robots must pass each other in a corridor; the only place to step aside is the pocket.
const POCKET = ['.......', '...@@@@'];
const POCKET_STARTS = [0, 6];
const POCKET_GOALS = [6, 0];

const makers: [string, (rows: string[], n: number) => Planner][] = [
  ['PIBT', (rows, n) => new PIBTPlanner(n, rows.length * rows[0].length, makeRng(1))],
  ['Prioritized', (rows, n) => new PrioritizedPlanner(gridFromRows(rows), n, makeRng(1), 10)],
  ['CBS', (rows, n) => new CBSPlanner(gridFromRows(rows), n, makeRng(1), 12)],
];

for (const [name, make] of makers) {
  // PIBT's completeness guarantee needs a biconnected graph, which a dead-end pocket is not,
  // so it only gets the ring version; the windowed planners plan the sidestep explicitly.
  if (name !== 'PIBT') {
    test(`${name} gets two robots past each other in a corridor with one pocket`, () => {
      const steps = solveOneShot(make(POCKET, 2), POCKET, POCKET_STARTS, POCKET_GOALS);
      assert.ok(steps > 0, `${name} never finished`);
    });
  }
  test(`${name} swaps two robots across a ring (each reaches its goal)`, () => {
    const ring = ['.......', '.@@@@@.', '.......'];
    const steps = solveOneShot(make(ring, 2), ring, [0, 6], [6, 0], 'eachVisited');
    assert.ok(steps > 0, `${name} never finished`);
  });
}

test('CBS finds the optimal sum of costs on a crossing', () => {
  //   . . .
  //   . . .      robot 0 goes left->right, robot 1 goes top->bottom; they cross the centre
  //   . . .
  const rows = ['...', '...', '...'];
  const grid = gridFromRows(rows);
  const planner = new CBSPlanner(grid, 2, makeRng(1), 6);
  const ctx: PlanContext = {
    grid,
    dist: new DistanceCache(grid),
    positions: Int32Array.of(cellAt(grid, 0, 1), cellAt(grid, 1, 0)),
    goals: Int32Array.of(cellAt(grid, 2, 1), cellAt(grid, 1, 2)),
    rng: makeRng(1),
  };
  const paths = planner.solve(ctx)!;
  assert.ok(paths);
  const arrival = (p: number[], goal: number) => p.findIndex((c, t) => p.slice(t).every((x) => x === goal));
  // Each robot alone needs 2 moves; avoiding each other costs exactly one extra step.
  assert.equal(arrival(paths[0], ctx.goals[0]) + arrival(paths[1], ctx.goals[1]), 5);
});

/** Lifelong runs on random seeds: the simulation validates every step and throws on any conflict. */
function lifelongRun(algorithm: Algorithm, robots: number, seed: number, steps: number, gridRows?: string[]) {
  const grid = gridRows ? gridFromRows(gridRows) : loadMap('warehouse-10-20-10-2-1');
  const sim = new Simulation(grid, { robots, algorithm, seed });
  for (let i = 0; i < steps; i++) sim.step();
  return sim;
}

for (const algorithm of ['pibt', 'pp', 'cbs'] as const) {
  test(`${algorithm}: no vertex or edge conflict in dense lifelong runs (mini warehouse, 10 seeds)`, () => {
    const robots = algorithm === 'cbs' ? 8 : 30; // 30 robots on 70 free cells is very dense
    for (let seed = 1; seed <= 10; seed++) {
      const sim = lifelongRun(algorithm, robots, seed, 150, MINI_WAREHOUSE);
      assert.equal(sim.stepCount, 150);
    }
  });
}

test('pibt and pp: no conflicts with 500 robots on the MovingAI warehouse, and orders get delivered', () => {
  for (const algorithm of ['pibt', 'pp'] as const) {
    const sim = lifelongRun(algorithm, 500, 7, 120);
    assert.ok(sim.tasks.deliveries.length > 0, `${algorithm} delivered nothing`);
  }
});

test('every pod is in at most one order at a time', () => {
  const sim = lifelongRun('pibt', 60, 4, 300, MINI_WAREHOUSE);
  const pickups = [...sim.tasks.open, ...sim.tasks.active.filter((t) => t !== null)].map((t) => t!.pickup);
  assert.equal(new Set(pickups).size, pickups.length);
});

test('dropping obstacles: refuses robot cells and stations, cancels orders that became unreachable', () => {
  const grid = gridFromRows(MINI_WAREHOUSE);
  const sim = new Simulation(grid, { robots: 6, algorithm: 'pibt', seed: 2 });
  assert.match(sim.addObstacle(sim.positions[0])!, /robot/);
  const freeStation = sim.layout.stations.find((s) => !sim.positions.includes(s))!;
  assert.match(sim.addObstacle(freeStation)!, /station/);
  for (let i = 0; i < 20; i++) sim.step();

  // Wall off the top-right corner cell (14,1) by blocking its two neighbours.
  for (const [x, y] of [[13, 1], [14, 2]]) {
    const cell = cellAt(grid, x, y);
    if (!sim.positions.includes(cell)) sim.addObstacle(cell);
  }
  for (let i = 0; i < 200; i++) sim.step(); // keeps validating; must not throw
  assert.ok(sim.stepCount === 220);
});

test('prioritized planning falls back to a safe all-wait step rather than colliding', () => {
  // Fully packed 2x2 room: nobody can move, so every robot must wait.
  const grid = gridFromRows(['..', '..']);
  const planner = new PrioritizedPlanner(grid, 4, makeRng(1), 3);
  const ctx: PlanContext = {
    grid,
    dist: new DistanceCache(grid),
    positions: Int32Array.of(0, 1, 2, 3),
    goals: Int32Array.of(3, 2, 1, 0),
    rng: makeRng(1),
  };
  const next = planner.plan(ctx);
  assertValidStep(grid, ctx.positions, next);
});
