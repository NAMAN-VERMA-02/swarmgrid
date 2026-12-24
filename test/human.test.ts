import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Grid } from '../src/core/grid.ts';
import { cellAt, freeCells, gridFromRows, manhattan } from '../src/core/grid.ts';
import { makeRng, randomInt } from '../src/core/rng.ts';
import { Simulation } from '../src/core/sim.ts';
import { MINI_WAREHOUSE, loadMap } from './helpers.ts';

/** Steers at the nearest other robot: the worst driver the planner can meet. */
function hunt(sim: Simulation): number {
  const { grid, positions } = sim;
  const here = positions[0];
  let target = -1;
  for (let i = 1; i < positions.length; i++) if (target < 0 || manhattan(grid, here, positions[i]) < manhattan(grid, here, target)) target = positions[i];
  let best = -1;
  for (let k = 0; k < 4; k++) {
    const n = grid.neighbors[here * 4 + k];
    if (n >= 0 && (best < 0 || manhattan(grid, n, target) < manhattan(grid, grid.neighbors[here * 4 + best], target))) best = k;
  }
  return best;
}

/** step() throws on any vertex or edge conflict, so getting to the end is the proof. */
function rampage(grid: Grid, robots: number, seed: number, steps: number, each: (sim: Simulation, step: number) => void = () => {}): Simulation {
  const sim = new Simulation(grid, { robots, algorithm: 'pibt', seed, human: true });
  for (let step = 0; step < steps; step++) {
    sim.steer = hunt(sim);
    each(sim, step);
    sim.step();
  }
  return sim;
}

test('the human drives where they steer, stops at walls and never gets an order', () => {
  const sim = new Simulation(gridFromRows(['@@@@@', '@...@', '@@@@@']), { robots: 1, algorithm: 'pibt', human: true });
  sim.positions[0] = cellAt(sim.grid, 1, 1);
  sim.steer = 1; // east
  sim.step();
  assert.equal(sim.positions[0], cellAt(sim.grid, 2, 1));
  sim.step();
  sim.step();
  assert.equal(sim.positions[0], cellAt(sim.grid, 3, 1));
  assert.equal(sim.tasks.active[0], null);
});

test('a robot that is driven at makes room in the same step', () => {
  const sim = new Simulation(gridFromRows(['.....', '.....', '.....']), { robots: 2, algorithm: 'pibt', human: true });
  sim.positions = Int32Array.from([cellAt(sim.grid, 1, 1), cellAt(sim.grid, 2, 1)]);
  sim.steer = 1;
  sim.step();
  assert.equal(sim.positions[0], cellAt(sim.grid, 2, 1));
  assert.notEqual(sim.positions[1], cellAt(sim.grid, 2, 1));
  assert.equal(sim.rams, 1);
  assert.equal(sim.lastRammed, 1);
});

test('with nowhere to go for the other robot, the human is held back instead', () => {
  const sim = new Simulation(gridFromRows(['...']), { robots: 2, algorithm: 'pibt', human: true });
  sim.positions = Int32Array.from([cellAt(sim.grid, 1, 0), cellAt(sim.grid, 2, 0)]);
  sim.steer = 1;
  sim.step();
  assert.equal(sim.positions[0], cellAt(sim.grid, 1, 0));
  assert.equal(sim.heldBack, true);
});

test('hunting robots for thousands of steps never causes a collision', () => {
  for (const [rows, robots] of [[MINI_WAREHOUSE, 20], [MINI_WAREHOUSE, 45]] as const) {
    for (let seed = 1; seed <= 5; seed++) assert.ok(rampage(gridFromRows([...rows]), robots, seed, 2000).rams > 100);
  }
  const big = rampage(loadMap('warehouse-10-20-10-2-1'), 400, 2, 600);
  assert.ok(big.rams > 50);
  assert.ok(big.tasks.deliveries.length > 200, 'orders still arrive while somebody is trying to wreck the place');
});

test('hunting while walls keep falling never causes a collision either', () => {
  const rng = makeRng(9);
  const sim = rampage(gridFromRows([...MINI_WAREHOUSE]), 16, 4, 1500, (s, step) => {
    const free = freeCells(s.grid);
    if (step % 60 === 0 && free.length > 70) s.addObstacle(free[randomInt(rng, free.length)]);
  });
  assert.ok(sim.droppedObstacles.length > 5);
});

test('the slower planners refuse a human driver', () => {
  assert.throws(() => new Simulation(gridFromRows(['...']), { robots: 1, algorithm: 'pp', human: true }), /only PIBT/);
});
