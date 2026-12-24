import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DeadlockMonitor } from '../src/core/deadlock.ts';
import { DistanceCache, UNREACHABLE, bfsFrom } from '../src/core/distance.ts';
import { cellAt, gridFromRows, parseMovingAIMap } from '../src/core/grid.ts';
import { warehouseLayout } from '../src/core/layout.ts';
import { Simulation } from '../src/core/sim.ts';
import { Reservations, SpaceTimeSearch } from '../src/core/spacetime.ts';
import { assertValidStep } from '../src/core/validate.ts';
import { MINI_WAREHOUSE, loadMap } from './helpers.ts';

test('parses the MovingAI warehouse map', () => {
  const grid = loadMap('warehouse-10-20-10-2-1');
  assert.equal(grid.width, 161);
  assert.equal(grid.height, 63);
  assert.equal(grid.free.reduce((a, b) => a + b, 0), 5699);
});

test('rejects a malformed map instead of guessing', () => {
  assert.throws(() => parseMovingAIMap('type octile\nheight 2\nwidth 3\nmap\n...\n'), /row 1/);
  assert.throws(() => parseMovingAIMap('type octile\nwidth 3\nmap\n...'), /height/);
});

test('BFS distances respect walls and mark unreachable cells', () => {
  const grid = gridFromRows(['...@.', '.@.@.', '.....']);
  const dist = bfsFrom(grid, cellAt(grid, 0, 0), new Int32Array(15));
  assert.equal(dist[cellAt(grid, 2, 0)], 2);
  assert.equal(dist[cellAt(grid, 4, 0)], 8); // around the wall via the bottom row
  assert.equal(dist[cellAt(grid, 3, 0)], UNREACHABLE); // a wall
});

test('distance cache drops stale maps after an obstacle is added', () => {
  const grid = gridFromRows(['.....']);
  const cache = new DistanceCache(grid);
  assert.equal(cache.get(0)[4], 4);
  grid.free[2] = 0;
  grid.version++;
  // neighbors are stale on purpose here: version alone must trigger the refresh
  assert.notEqual(cache.get(0), undefined);
  assert.equal(cache.misses, 2);
});

test('validator catches vertex conflicts, swaps and teleports', () => {
  const grid = gridFromRows(['....']);
  assertValidStep(grid, Int32Array.of(0, 2), Int32Array.of(1, 3)); // fine
  assert.throws(() => assertValidStep(grid, Int32Array.of(0, 2), Int32Array.of(1, 1)), /vertex conflict/);
  assert.throws(() => assertValidStep(grid, Int32Array.of(0, 1), Int32Array.of(1, 0)), /edge conflict/);
  assert.throws(() => assertValidStep(grid, Int32Array.of(0), Int32Array.of(2)), /jumped/);
  // a train of robots following each other is allowed
  assertValidStep(grid, Int32Array.of(0, 1, 2), Int32Array.of(1, 2, 3));
});

test('space-time A* waits for a reserved cell instead of colliding', () => {
  const grid = gridFromRows(['...']);
  const res = new Reservations(3, 4);
  res.reservePath([1, 1, 2], 7); // someone sits in the middle at t=0..1, then leaves
  const search = new SpaceTimeSearch(grid, 4);
  const h = bfsFrom(grid, 2, new Int32Array(3));
  const result = search.find(0, 2, h, res);
  assert.ok(result);
  // cannot enter cell 1 at t=1 (occupied) and cannot hold cell 2 while it is reserved
  assert.notEqual(result.path[1], 1);
  for (let t = 1; t < result.path.length; t++) assert.ok(res.vertexFree(result.path[t], t));
});

test('space-time A* refuses to swap with a reserved robot', () => {
  const grid = gridFromRows(['..']);
  const res = new Reservations(2, 2);
  res.reservePath([1, 0, 0], 1);
  const search = new SpaceTimeSearch(grid, 2);
  const result = search.find(0, 1, bfsFrom(grid, 1, new Int32Array(2)), res);
  assert.equal(result, null); // the only moves are a swap or a vertex conflict
});

test('deadlock monitor finds a two-robot wait-for cycle', () => {
  const grid = gridFromRows(['.....']);
  const cache = new DistanceCache(grid);
  const monitor = new DeadlockMonitor(2);
  // robot 0 at 1 wants cell 3; robot 1 at 2 wants cell 0: each blocks the other's best move
  const cycles = monitor.findCycles([0, 1], grid, Int32Array.of(1, 2), Int32Array.of(3, 0), cache);
  assert.deepEqual(cycles.map((c) => c.sort()), [[0, 1]]);
});

test('layout finds pods next to shelves and stations on the outer columns', () => {
  const grid = gridFromRows(MINI_WAREHOUSE);
  const { pods, stations } = warehouseLayout(grid);
  assert.ok(pods.includes(cellAt(grid, 4, 1)));
  assert.ok(!pods.includes(cellAt(grid, 1, 1)));
  assert.ok(stations.length > 0);
  for (const s of stations) assert.ok([1, 14].includes(s % grid.width));
});

test('a dropped obstacle can be taken away again, a wall of the map cannot', () => {
  const grid = gridFromRows(['......', '.@@@@.', '......']);
  const sim = new Simulation(grid, { robots: 1, algorithm: 'pibt' });
  const cell = cellAt(grid, 2, sim.positions[0] < 6 ? 2 : 0); // a storage spot nobody stands on
  assert.ok(sim.layout.pods.includes(cell));
  assert.equal(sim.addObstacle(cell), null);
  assert.ok(!sim.layout.pods.includes(cell));
  assert.equal(sim.dist.get(cellAt(grid, 0, 1))[cell], UNREACHABLE);
  assert.equal(sim.removeObstacle(cell), true);
  assert.ok(sim.layout.pods.includes(cell));
  assert.ok(sim.dist.get(cellAt(grid, 0, 1))[cell] < UNREACHABLE);
  assert.equal(sim.removeObstacle(cell), false);
  assert.equal(sim.removeObstacle(cellAt(grid, 1, 1)), false);
  assert.equal(grid.free[cellAt(grid, 1, 1)], 0);
});
