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
  private rng: Rng;

  constructor(grid: Grid, options: SimOptions) {
    this.options = { assignment: 'nearest', seed: 1, window: 8, recovery: true, ...options };
    const { robots, seed } = this.options;
    this.grid = grid;
    this.rng = makeRng(seed);
    this.layout = warehouseLayout(grid);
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
  }

  step(): void {
    const started = performance.now();
    this.taskGoals = this.tasks.update(this.stepCount, this.positions, this.dist);
    this.goals = this.options.recovery
      ? this.monitor.update(this.stepCount, this.grid, this.positions, this.taskGoals, this.dist, this.rng)
      : this.taskGoals;

    const planStarted = performance.now();
    const next = this.planner.plan(this.context());
    this.lastPlanMs = performance.now() - planStarted;

    assertValidStep(this.grid, this.positions, next);
    this.previous = this.positions;
    this.positions = next;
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
