import { Batteries, chargingBays } from './battery.ts';
import { CBSPlanner } from './cbs.ts';
import { DeadlockMonitor } from './deadlock.ts';
import { DistanceCache } from './distance.ts';
import type { Grid } from './grid.ts';
import { blockCell, freeCells } from './grid.ts';
import type { Layout } from './layout.ts';
import { warehouseLayout } from './layout.ts';
import { PIBTPlanner } from './pibt.ts';
import type { Planner, PlanContext } from './planner.ts';
import { PrioritizedPlanner } from './prioritized.ts';
import type { Rng } from './rng.ts';
import { makeRng, shuffle } from './rng.ts';
import type { AssignmentPolicy } from './tasks.ts';
import { TaskManager } from './tasks.ts';
import { assertValidStep } from './validate.ts';

export type Algorithm = 'pibt' | 'pp' | 'cbs';

export interface SimOptions {
  robots: number;
  algorithm: Algorithm;
  assignment?: AssignmentPolicy;
  seed?: number;
  window?: number; // planning horizon for PP and CBS
  recovery?: boolean; // deadlock detection + detours
  battery?: boolean; // robots drain, run low and recharge at bays (off by default, so benchmarks stay comparable)
}

/**
 * One warehouse run: task manager -> deadlock monitor -> planner -> validator.
 * Each call to step() advances every robot by one cell (or a wait).
 */
export class Simulation {
  readonly grid: Grid;
  readonly layout: Layout;
  readonly dist: DistanceCache;
  readonly planner: Planner;
  readonly tasks: TaskManager;
  readonly monitor: DeadlockMonitor;
  readonly options: Required<SimOptions>;
  positions: Int32Array;
  previous: Int32Array;
  goals: Int32Array;
  taskGoals: Int32Array;
  stepCount = 0;
  lastStepMs = 0;
  lastPlanMs = 0;
  droppedObstacles: number[] = [];
  /** Charging bays along the north edge. Drawn always; only used by robots when `battery` is on. */
  readonly bays: number[];
  /** Battery level per robot, 0..1. Stays at 1 when the battery option is off. */
  readonly battery: Float64Array;
  readonly power: Batteries | null;
  private rng: Rng;

  constructor(grid: Grid, options: SimOptions) {
    this.options = { assignment: 'nearest', seed: 1, window: 8, recovery: true, battery: false, ...options };
    const { robots, seed } = this.options;
    this.grid = grid;
    this.rng = makeRng(seed);
    this.layout = warehouseLayout(grid);
    this.bays = chargingBays(grid, this.layout.stations);
    if (this.options.battery) {
      // A bay is not a storage spot, or robots would queue to charge under a pod.
      const bays = new Set(this.bays);
      this.layout.pods = this.layout.pods.filter((c) => !bays.has(c));
    }
    this.dist = new DistanceCache(grid);

    const starts = shuffle(this.rng, freeCells(grid));
    if (robots > starts.length) throw new Error(`map has ${starts.length} free cells, cannot place ${robots} robots`);
    this.positions = Int32Array.from(starts.slice(0, robots));
    this.previous = this.positions.slice();
    this.goals = this.positions.slice();
    this.taskGoals = this.positions.slice();

    this.planner = makePlanner(grid, this.options, this.rng);
    this.tasks = new TaskManager(grid, this.layout, robots, this.options.assignment, this.rng);
    this.monitor = new DeadlockMonitor(robots);
    // Own random stream, so turning the battery on does not reshuffle the planners' draws.
    this.power = this.options.battery ? new Batteries(robots, this.bays, makeRng(seed + 7919)) : null;
    this.battery = this.power ? this.power.level : new Float64Array(robots).fill(1);
  }

  step(): void {
    const started = performance.now();
    this.taskGoals = this.tasks.update(this.stepCount, this.positions, this.dist, this.power?.needsCharge);
    this.power?.route(this.positions, this.dist, this.tasks, this.taskGoals);
    this.goals = this.options.recovery
      ? this.monitor.update(this.stepCount, this.grid, this.positions, this.taskGoals, this.dist, this.rng)
      : this.taskGoals;

    const planStarted = performance.now();
    const next = this.planner.plan(this.context());
    this.lastPlanMs = performance.now() - planStarted;

    assertValidStep(this.grid, this.positions, next);
    this.previous = this.positions;
    this.positions = next;
    this.power?.afterStep(this.previous, this.positions, this.tasks);
    this.stepCount++;
    this.lastStepMs = performance.now() - started;
  }

  context(): PlanContext {
    return { grid: this.grid, dist: this.dist, positions: this.positions, goals: this.goals, taskGoals: this.taskGoals, rng: this.rng };
  }

  intendedPath(robot: number): number[] {
    return this.planner.intendedPath(robot, this.context());
  }

  /** Deliveries in the last `window` steps, scaled to deliveries per 1000 steps. */
  throughput(window = 1000): number {
    const since = this.stepCount - window;
    const recent = this.tasks.deliveries.filter((s) => s >= since).length;
    return (recent * 1000) / Math.max(1, Math.min(window, this.stepCount));
  }

  /**
   * Walls off a cell. Refused (returns a reason) if a robot stands there or it is a
   * picking station; orders that used the cell are cancelled.
   */
  addObstacle(cell: number): string | null {
    if (!this.grid.free[cell]) return 'already blocked';
    if (this.positions.includes(cell)) return 'a robot is standing there';
    if (this.layout.stations.includes(cell)) return 'that is a picking station';
    if (this.power && this.bays.includes(cell)) return 'that is a charging bay';
    blockCell(this.grid, cell);
    this.droppedObstacles.push(cell);
    this.tasks.removeCell(cell);
    return null;
  }
}

function makePlanner(grid: Grid, options: Required<SimOptions>, rng: Rng): Planner {
  const cells = grid.free.length;
  if (options.algorithm === 'pibt') return new PIBTPlanner(options.robots, cells, rng);
  if (options.algorithm === 'pp') return new PrioritizedPlanner(grid, options.robots, rng, options.window);
  return new CBSPlanner(grid, options.robots, rng, options.window);
}
