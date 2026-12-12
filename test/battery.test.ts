import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATTERY } from '../src/core/battery.ts';
import { gridFromRows } from '../src/core/grid.ts';
import type { Algorithm } from '../src/core/sim.ts';
import { Simulation } from '../src/core/sim.ts';
import { MINI_WAREHOUSE } from './helpers.ts';

const make = (robots = 4, algorithm: Algorithm = 'pibt') =>
  new Simulation(gridFromRows(MINI_WAREHOUSE), { robots, algorithm, seed: 5, battery: true });

test('battery is off by default and stays full', () => {
  const sim = new Simulation(gridFromRows(MINI_WAREHOUSE), { robots: 4, algorithm: 'pibt', seed: 5 });
  for (let i = 0; i < 20; i++) sim.step();
  assert.equal(sim.power, null);
  assert.ok(sim.battery.every((l) => l === 1));
});

test('bays sit on row 1, every fourth column, and are not pods when the battery is on', () => {
  const sim = make();
  assert.deepEqual(sim.bays, [3, 7, 11].map((x) => sim.grid.width + x));
  for (const bay of sim.bays) assert.ok(!sim.layout.pods.includes(bay));
});

test('a move drains more than a wait', () => {
  const sim = make();
  const before = sim.battery.slice();
  sim.step();
  for (let i = 0; i < sim.battery.length; i++) {
    const cost = sim.positions[i] !== sim.previous[i] ? BATTERY.move : BATTERY.wait;
    assert.ok(Math.abs(before[i] - cost - sim.battery[i]) < 1e-12, `robot ${i}`);
  }
  assert.ok(BATTERY.move > BATTERY.wait);
});

test('a low robot drops its order and heads to a bay', () => {
  const sim = make();
  sim.battery[0] = BATTERY.low - 0.01;
  let reserved = false;
  for (let i = 0; i < 100 && !reserved; i++) {
    sim.step();
    reserved = sim.power!.bayOf[0] >= 0;
  }
  assert.ok(reserved, 'robot 0 never reserved a bay');
  assert.equal(sim.tasks.active[0], null);
  assert.equal(sim.taskGoals[0], sim.bays[sim.power!.bayOf[0]]);
});

test('a robot charges back to full and rejoins the order pool', () => {
  const sim = make();
  sim.battery[0] = BATTERY.low - 0.01;
  let charged = false;
  let full = false;
  let rejoined = false;
  for (let i = 0; i < 600 && !rejoined; i++) {
    sim.step();
    if (sim.power!.isCharging(0, sim.positions)) charged = true;
    if (charged && !sim.power!.needsCharge[0] && sim.battery[0] === 1) full = true;
    if (full && sim.tasks.active[0]) rejoined = true;
  }
  assert.ok(charged, 'never reached a bay');
  assert.ok(full, 'never charged to full');
  assert.ok(rejoined, 'never took another order');
});

test('never two robots on one bay, and every step stays valid', () => {
  for (const algorithm of ['pibt', 'pp', 'cbs'] as const) {
    // Six robots, three bays: everyone low at once forces a queue.
    const sim = make(6, algorithm);
    sim.battery.fill(0.1);
    let charging = 0;
    for (let step = 0; step < 300; step++) {
      sim.step(); // runs assertValidStep, so this throws on any collision
      const reserved = [...sim.power!.bayOf].filter((b) => b >= 0);
      assert.equal(new Set(reserved).size, reserved.length, `${algorithm}: a bay was reserved twice`);
      for (let i = 0; i < 6; i++) if (sim.power!.isCharging(i, sim.positions)) charging++;
    }
    assert.ok(charging > 0, `${algorithm}: no robot ever charged`);
  }
});
