import type { Grid } from '../../src/core/grid.ts';
import { freeCells, gridFromRows, manhattan, xOf, yOf } from '../../src/core/grid.ts';
import { UNREACHABLE } from '../../src/core/distance.ts';
import type { Layout } from '../../src/core/layout.ts';
import { Simulation } from '../../src/core/sim.ts';

/*
 * "Try to make them crash", without a screen: you drive robot 0, PIBT drives the rest.
 * Nothing in here knows how it is drawn, so the 3D view, the 2D view and the tests share it.
 */

export const STEP_MS = 1000 / 7;
export const ROUND_STEPS = 210; // 30 seconds
export const MORE_ROBOTS = 40;
export const MAX_ROBOTS = 310;
export const MAX_CRATES = 14;
const READ_STEPS = 18; // the headline stays at least this long, however fast somebody starts ramming
const TRY_STEPS = 7; // pushing the same robot along counts as a new try once a second, not on every step
const POLITE = ['after you', 'eep!', 'go ahead', 'whoa', 'excuse me', 'nope'];

export type Phase = 'ready' | 'play' | 'over';

/** The open middle of the floor, in cells: this is where the words are painted. */
export interface Plaza {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Arena {
  grid: Grid;
  layout: Layout;
  plaza: Plaza;
  robots: number;
  /** Where you begin: the full stop of the sentence painted on the floor. */
  start: number;
}

/**
 * An open floor with a storage zone and a row of picking stations at both short ends, so half of
 * all orders have to cross the middle. The tall one is for phones held upright.
 */
export function makeArena(tall: boolean): Arena {
  const w = tall ? 22 : 48;
  const h = tall ? 44 : 26;
  const edge = (x: number, y: number) => x === 0 || y === 0 || x === w - 1 || y === h - 1;
  const grid = gridFromRows(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (edge(x, y) ? '@' : '.')).join('')));
  const layout: Layout = { pods: [], stations: [] };
  for (const c of freeCells(grid)) {
    const [along, across] = tall ? [yOf(grid, c), xOf(grid, c)] : [xOf(grid, c), yOf(grid, c)];
    const depth = Math.min(along, (tall ? h : w) - 1 - along); // cells from the short wall
    if (depth === 1 && across % 4 === 3) layout.stations.push(c);
    else if (depth >= 2 && depth <= 8 && depth !== 5) layout.pods.push(c);
  }
  const plaza = tall ? { x: 1, y: 9, w: w - 2, h: h - 18 } : { x: 9, y: 1, w: w - 18, h: h - 2 };
  return { grid, layout, plaza, robots: tall ? 100 : 130, start: (plaza.y + plaza.h - 3) * w + plaza.x + plaza.w - 2 };
}

export interface Result {
  tries: number;
  crashes: number;
  held: number;
  delivered: number;
  steps: number;
  robots: number;
}

export class Game {
  tall: boolean;
  arena: Arena;
  sim: Simulation;
  round = 0;
  phase: Phase = 'ready';
  /** When this crowd arrived, in the caller's milliseconds; every robot drops in from there. */
  born: number;
  /** When the current phase began. */
  since: number;
  /** Cell the red robot is chasing, or -1; `steer` (0 north, 1 east, 2 south, 3 west) wins over it. */
  target = -1;
  steer = -1;
  crashes = 0;
  /** When each robot last got a fright, and what the last few of them said about it. */
  fright: Float64Array;
  scares = 0;
  says: { robot: number; word: string; at: number }[] = [];
  heldAt = -1e9;
  landedAt = new Map<number, number>(); // crate cell -> when it was dropped
  trail: number[] = []; // every cell the red robot was on this round
  crosses: number[] = []; // where it drove at somebody
  private start = { held: 0, delivered: 0, step: 0 };
  private held = 0;
  private lastTry!: Float64Array; // per robot, the step of your last try at it
  private final: Result | null = null; // the crowd keeps working after the round; the result does not move
  private seed: number;

  constructor(tall: boolean, now: number, seed = 1) {
    this.tall = tall;
    this.seed = seed;
    this.born = this.since = now;
    this.arena = makeArena(tall);
    this.sim = this.crowd();
    this.fright = this.nobody();
    this.lastTry = this.nobody();
  }

  private nobody(): Float64Array {
    return new Float64Array(this.sim.positions.length).fill(-1e9);
  }

  get robots(): number {
    return Math.min(MAX_ROBOTS, this.arena.robots + this.round * MORE_ROBOTS);
  }

  /** 1 at the start of the 30 seconds, 0 at the end. */
  get timeLeft(): number {
    if (this.phase === 'ready') return 1;
    return this.phase === 'over' ? 0 : 1 - (this.sim.stepCount - this.start.step) / ROUND_STEPS;
  }

  get result(): Result {
    if (this.final) return this.final;
    return {
      tries: this.phase === 'ready' ? 0 : this.crosses.length,
      crashes: this.crashes,
      held: this.held - this.start.held,
      delivered: this.sim.tasks.deliveries.length - this.start.delivered,
      steps: this.sim.stepCount - this.start.step,
      robots: this.sim.positions.length,
    };
  }

  private crowd(): Simulation {
    // First come, first served keeps sending robots right across the floor. Nearest-first delivers more, but empties the middle.
    const sim = new Simulation(this.arena.grid, { robots: this.robots, algorithm: 'pibt', assignment: 'fifo', human: true, seed: this.seed + this.round }, this.arena.layout);
    // Whoever stood on your spot takes the one you were dealt.
    const { start } = this.arena;
    const other = sim.positions.indexOf(start);
    if (other > 0) sim.positions[other] = sim.positions[0];
    sim.positions[0] = start;
    sim.previous = sim.positions.slice();
    return sim;
  }

  /** A fresh floor with more robots on it. The clock starts at once: you know the game by now. */
  again(now: number, tall = this.tall): void {
    this.round++;
    this.tall = tall;
    this.arena = makeArena(this.tall);
    this.sim = this.crowd();
    this.fright = this.nobody();
    this.lastTry = this.nobody();
    this.final = null;
    this.says = [];
    this.landedAt.clear();
    this.crashes = this.held = 0;
    this.target = this.steer = -1;
    this.born = now;
    this.begin(now);
  }

  private begin(now: number): void {
    this.phase = 'play';
    this.since = now;
    this.trail = [this.sim.positions[0]];
    this.crosses = [];
    this.start = { held: this.held, delivered: this.sim.tasks.deliveries.length, step: this.sim.stepCount };
  }

  /** Moves everybody one cell. The planner gets your move together with everyone else's. */
  step(now: number): void {
    const { sim } = this;
    const before = sim.rams;
    sim.steer = this.phase === 'over' ? -1 : this.steer >= 0 ? this.steer : chase(sim, this.target);
    try {
      sim.step();
    } catch (error) {
      // assertValidStep refused the planner's answer: that would be the crash you were after.
      if (!/conflict/.test(String(error))) throw error;
      this.crashes++;
      return;
    }
    const rammed = sim.rams > before ? sim.lastRammed : -1;
    const tried = rammed >= 0 && sim.stepCount - this.lastTry[rammed] >= TRY_STEPS;
    if (this.phase === 'ready' && tried && sim.stepCount >= READ_STEPS) this.begin(now);
    if (sim.heldBack) {
      this.held++;
      this.heldAt = now;
    }
    if (tried) {
      this.lastTry[rammed] = sim.stepCount;
      this.scare(rammed, now);
    }
    if (this.phase !== 'play') return;
    if (tried) this.crosses.push(sim.previous[rammed]);
    this.trail.push(sim.positions[0]);
    if (sim.stepCount - this.start.step < ROUND_STEPS) return;
    this.final = this.result;
    this.phase = 'over';
    this.since = now;
  }

  private scare(robot: number, now: number): void {
    this.fright[robot] = now;
    this.scares++;
    this.says = this.says.filter((s) => now - s.at < 1100 && s.robot !== robot);
    if (this.says.length < 3) this.says.push({ robot, word: POLITE[this.scares % POLITE.length], at: now });
  }

  /**
   * Drops a crate on the cell, or next to it if a robot is in the way. Returns where it landed, or -1.
   * A crate that would wall the red robot in is not dropped: standing still for 30 seconds is no game.
   */
  dropCrate(cell: number, now: number): number {
    const { sim } = this;
    if (this.phase === 'over' || cell < 0) return -1;
    const near = [cell, ...Array.from({ length: 4 }, (_, k) => sim.grid.neighbors[cell * 4 + k])];
    for (const c of near) {
      if (c < 0 || sim.addObstacle(c) !== null) continue;
      if (this.walledIn()) {
        sim.removeObstacle(c);
        continue;
      }
      this.landedAt.set(c, now);
      if (sim.droppedObstacles.length > MAX_CRATES) {
        const oldest = sim.droppedObstacles[0];
        sim.removeObstacle(oldest);
        this.landedAt.delete(oldest);
      }
      return c;
    }
    return -1;
  }

  private walledIn(): boolean {
    const { grid, dist, positions } = this.sim;
    const away = dist.get(positions[0]);
    let free = 0;
    let reached = 0;
    for (let c = 0; c < away.length; c++) {
      free += grid.free[c];
      if (away[c] !== UNREACHABLE) reached++;
    }
    return reached < free / 2;
  }

  /** For the keyboard: the crate lands on the cell you just left. */
  dropBehind(now: number): number {
    return this.dropCrate(this.sim.previous[0], now);
  }

  /** The free cell closest to a point on the floor (in cells), so pointing at a rack still means something. */
  nearestFree(x: number, y: number): number {
    const { grid } = this.arena;
    const cx = Math.max(1, Math.min(grid.width - 2, Math.floor(x)));
    const cy = Math.max(1, Math.min(grid.height - 2, Math.floor(y)));
    const at = cy * grid.width + cx;
    if (grid.free[at]) return at;
    let best = -1;
    for (let c = 0; c < grid.free.length; c++) if (grid.free[c] && (best < 0 || manhattan(grid, at, c) < manhattan(grid, at, best))) best = c;
    return best;
  }
}

/** One step along a shortest way to the target; on open floor, along the longer side first, so it drives where you point. */
function chase(sim: Simulation, target: number): number {
  const { grid, positions } = sim;
  const here = positions[0];
  if (target < 0 || here === target || !grid.free[target]) return -1;
  const dist = sim.dist.get(target);
  const wide = Math.abs(xOf(grid, target) - xOf(grid, here)) >= Math.abs(yOf(grid, target) - yOf(grid, here));
  let best = -1;
  let bestKey = dist[here];
  for (let k = 0; k < 4; k++) {
    const n = grid.neighbors[here * 4 + k];
    if (n < 0) continue;
    const key = dist[n] - (wide === (k % 2 === 1) ? 0.5 : 0);
    if (key < bestKey) {
      best = k;
      bestKey = key;
    }
  }
  return best;
}
