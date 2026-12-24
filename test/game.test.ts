import assert from 'node:assert/strict';
import { test } from 'node:test';
import { manhattan } from '../src/core/grid.ts';
import { Crowd } from '../web/game/motion.ts';
import { Game, MAX_CRATES, MAX_ROBOTS, MORE_ROBOTS, ROUND_STEPS, STEP_MS, makeArena } from '../web/game/rules.ts';

/** Points the red robot at whoever is nearest, picking again every few steps, and drops crates on the way. */
function play(game: Game, from = 0, crates = false): number {
  let t = from;
  for (let step = 0; step < 1000 && game.phase !== 'over'; step++) {
    const { positions, grid } = game.sim;
    if (step % 5 === 0) {
      let near = 1;
      for (let i = 1; i < positions.length; i++) if (manhattan(grid, positions[0], positions[i]) < manhattan(grid, positions[0], positions[near])) near = i;
      game.target = positions[near];
    }
    if (crates && step % 6 === 0) game.dropBehind(t);
    game.step((t += STEP_MS));
  }
  return t;
}

test('both floors have room, and every pod and station is on a free cell', () => {
  for (const tall of [false, true]) {
    const { grid, layout, start, robots } = makeArena(tall);
    assert.equal(grid.height > grid.width, tall);
    assert.ok(layout.pods.length > robots && layout.stations.length >= 10);
    for (const c of [...layout.pods, ...layout.stations, start]) assert.equal(grid.free[c], 1);
  }
});

test('the clock starts with your first try, runs 210 steps, and the result then stands still', () => {
  const game = new Game(false, 0, 3);
  let t = 0;
  for (let i = 0; i < 40; i++) game.step((t += STEP_MS));
  assert.equal(game.phase, 'ready'); // nobody was driven at
  t = play(game, t);
  const { result } = game;
  assert.equal(game.phase, 'over');
  assert.equal(result.steps, ROUND_STEPS);
  assert.equal(result.tries, game.crosses.length);
  assert.ok(result.tries > 10 && result.delivered > 100, JSON.stringify(result));
  assert.equal(result.crashes, 0);
  for (let i = 0; i < 20; i++) game.step((t += STEP_MS));
  assert.deepEqual(game.result, result);
});

test('five rounds with more robots each time, crates everywhere, and still no crash', () => {
  for (const tall of [false, true]) {
    const game = new Game(tall, 0, 8);
    const first = game.sim.positions.length;
    let t = play(game, 0, true);
    for (let round = 1; round <= 5; round++) {
      game.again(t);
      assert.equal(game.sim.positions.length, Math.min(MAX_ROBOTS, first + round * MORE_ROBOTS));
      t = play(game, t, true);
      assert.equal(game.result.crashes, 0);
      assert.equal(game.landedAt.size, game.sim.droppedObstacles.length);
      assert.ok(game.landedAt.size > 0 && game.landedAt.size <= MAX_CRATES);
    }
  }
});

test('you cannot wall yourself in with your own crates', () => {
  const game = new Game(false, 0, 5);
  const { grid } = game.sim;
  for (let i = 0; i < 60; i++) game.dropCrate(game.sim.positions[0], i); // every one lands next to the red robot
  const here = game.sim.positions[0];
  assert.ok([0, 1, 2, 3].some((k) => grid.neighbors[here * 4 + k] >= 0));
});

test('pushing one robot along is one try a second, not one a step', () => {
  const game = new Game(false, 0, 3);
  game.again(0);
  const before = game.result.tries;
  // 14 steps against the same robot, which is put back in front of the red one every time
  for (let i = 0; i < 14; i++) {
    const { positions, grid } = game.sim;
    const ahead = grid.neighbors[positions[0] * 4 + 3];
    const other = positions.indexOf(ahead);
    if (other > 1) positions[other] = positions[1];
    positions[1] = ahead;
    game.steer = 3;
    game.step(i * STEP_MS);
  }
  assert.equal(game.result.tries - before, 2);
});

test('a planner that lets two robots collide would be counted as a crash', () => {
  const game = new Game(false, 0, 3);
  game.sim.planner.plan = (ctx) => Int32Array.from(ctx.positions, (c, i) => (i === 1 ? ctx.positions[0] : c));
  game.sim.positions[1] = game.sim.grid.neighbors[game.sim.positions[0] * 4];
  game.step(0);
  assert.equal(game.crashes, 1);
});

test('robots 0.70 wide never touch on the screen either, at any moment of any step', () => {
  const game = new Game(false, -1e6, 4);
  game.again(-1e6); // long ago, so nobody is still falling in
  const crowd = new Crowd();
  let closest = Infinity;
  for (let step = 0; step < 200; step++) {
    game.target = game.sim.positions[1 + (step % 9)];
    game.step(step * STEP_MS);
    for (const alpha of [0, 0.25, 0.5, 0.75, 1]) {
      const poses = crowd.update(game, alpha, (step + alpha) * STEP_MS, STEP_MS / 4, false).slice(0, game.sim.positions.length);
      poses.forEach((a, i) => {
        for (let j = 0; j < i; j++) closest = Math.min(closest, Math.hypot(a.x - poses[j].x, a.y - poses[j].y));
      });
    }
  }
  assert.ok(closest > 0.7 && closest < 0.71, `closest ${closest}`);
});
