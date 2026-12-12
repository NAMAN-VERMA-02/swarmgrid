/**
 * Benchmark: lifelong warehouse runs on the MovingAI warehouse maps.
 *
 *   node bench/run.ts           full sweep (~10 min), writes results/ and the README table
 *   node bench/run.ts --quick   one seed, fewer sizes (smoke test)
 *
 * Every number in the README comes from results/bench.json written here.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import { parseMovingAIMap } from '../src/core/grid.ts';
import type { Algorithm, SimOptions } from '../src/core/sim.ts';
import { Simulation } from '../src/core/sim.ts';
import type { AssignmentPolicy } from '../src/core/tasks.ts';

const QUICK = process.argv.includes('--quick');
const STEPS = QUICK ? 300 : 1000;
const SEEDS = QUICK ? [1] : [1, 2, 3];
const ROOT = new URL('../', import.meta.url);
// Timing skips the first steps, where every new goal still needs its BFS distance map built.
const WARMUP = 100;
// A robot that goes longer than this many (width + height) without reaching a pickup or a
// station counts as starved. Was 3; every row scored 100 %, so the bar told nothing apart.
const STARVATION_FACTOR = 1.5;

interface RunConfig {
  group: string;
  map: string;
  algorithm: Algorithm;
  robots: number;
  assignment: AssignmentPolicy;
  recovery: boolean;
}

interface RunResult extends RunConfig {
  seed: number;
  steps: number;
  deliveries: number;
  throughput: number; // deliveries per 1000 steps
  msPerStep: number; // whole step: assignment + deadlock monitor + planning + validation
  msPerStepP95: number;
  planMsPerStep: number; // planner alone
  fallbackSteps: number; // steps where the planner held everyone in place
  deadlockCycles: number;
  detours: number;
  longestGap: number;
  success: boolean;
}

function configs(): RunConfig[] {
  const list: RunConfig[] = [];
  const add = (group: string, map: string, algorithm: Algorithm, robots: number[], extra: Partial<RunConfig> = {}) => {
    for (const r of robots) list.push({ group, map, algorithm, robots: r, assignment: 'nearest', recovery: true, ...extra });
  };
  const small = 'warehouse-10-20-10-2-1';
  const scale = QUICK ? [100, 500] : [50, 100, 200, 300, 400, 500];
  add('scaling', small, 'pibt', scale);
  add('scaling', small, 'pp', scale);
  add('scaling', small, 'cbs', QUICK ? [10] : [5, 10, 20, 30]);
  if (!QUICK) {
    for (const map of ['warehouse-10-20-10-2-2', 'warehouse-20-40-10-2-1']) {
      add('larger maps', map, 'pibt', [500, 1000]);
      add('larger maps', map, 'pp', [500, 1000]);
    }
  }
  for (const algorithm of ['pibt', 'pp'] as const) {
    add('assignment', small, algorithm, [300], { assignment: 'fifo' });
    add('recovery', small, algorithm, [300], { recovery: false });
  }
  return list;
}

function runOnce(config: RunConfig, seed: number): RunResult {
  const grid = parseMovingAIMap(readFileSync(new URL(`maps/${config.map}.map`, ROOT), 'utf8'));
  const options: SimOptions = { robots: config.robots, algorithm: config.algorithm, assignment: config.assignment, recovery: config.recovery, seed };
  const sim = new Simulation(grid, options);
  const stepMs: number[] = [];
  let planMs = 0;
  for (let i = 0; i < STEPS; i++) {
    sim.step(); // throws on any vertex/edge conflict, so a finished run is a valid run
    if (i < WARMUP) continue;
    stepMs.push(sim.lastStepMs);
    planMs += sim.lastPlanMs;
  }
  stepMs.sort((a, b) => a - b);
  const deliveries = sim.tasks.deliveries.length;
  const longestGap = sim.tasks.longestGap(STEPS);
  return {
    ...config,
    seed,
    steps: STEPS,
    deliveries,
    throughput: (deliveries * 1000) / STEPS,
    msPerStep: stepMs.reduce((a, b) => a + b, 0) / stepMs.length,
    msPerStepP95: stepMs[Math.floor(stepMs.length * 0.95)],
    planMsPerStep: planMs / stepMs.length,
    fallbackSteps: sim.planner.fallbackSteps,
    deadlockCycles: sim.monitor.deadlocksFound,
    detours: sim.monitor.detoursIssued,
    longestGap,
    // Success: no robot starved. Every robot reached a pickup or station at least every
    // STARVATION_FACTOR x (width + height) steps, which rules out local deadlocks, not just full freezes.
    success: deliveries > 0 && longestGap <= STARVATION_FACTOR * (grid.width + grid.height),
  };
}

interface Row {
  config: RunConfig;
  runs: RunResult[];
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const fmt = (x: number, digits = 1) => x.toFixed(digits);
const ALGO_NAME: Record<Algorithm, string> = { pibt: 'PIBT', pp: 'Prioritized (w=8)', cbs: 'CBS (w=8)' };

function tableRow(row: Row): string {
  const r = row.runs;
  const c = row.config;
  const okRate = (100 * r.filter((x) => x.success).length) / r.length;
  const fallbackPct = (100 * mean(r.map((x) => x.fallbackSteps))) / STEPS;
  return `| ${c.map} | ${ALGO_NAME[c.algorithm]} | ${c.robots} | ${fmt(mean(r.map((x) => x.throughput)))} | ${fmt(mean(r.map((x) => x.msPerStep)), 2)} | ${fmt(mean(r.map((x) => x.msPerStepP95)), 2)} | ${fmt(okRate, 0)}% | ${fmt(fallbackPct)}% | ${fmt(mean(r.map((x) => x.deadlockCycles)), 0)} |`;
}

function ablationRow(row: Row, label: string): string {
  const r = row.runs;
  return `| ${ALGO_NAME[row.config.algorithm]} | ${label} | ${fmt(mean(r.map((x) => x.throughput)))} | ${fmt(mean(r.map((x) => x.longestGap)), 0)} | ${fmt((100 * r.filter((x) => x.success).length) / r.length, 0)}% |`;
}

function markdown(rows: Row[]): string {
  const header =
    '| Map | Algorithm | Robots | Throughput (deliveries / 1000 steps) | ms / step (mean) | ms / step (p95) | Success | All-wait steps | Deadlock cycles found |\n|---|---|---:|---:|---:|---:|---:|---:|---:|';
  const byGroup = (g: string) => rows.filter((r) => r.config.group === g);
  const find = (algorithm: Algorithm, pred: (c: RunConfig) => boolean) =>
    rows.find((r) => r.config.algorithm === algorithm && r.config.robots === 300 && r.config.map === 'warehouse-10-20-10-2-1' && pred(r.config));

  const ablation: string[] = [];
  for (const algorithm of ['pibt', 'pp'] as const) {
    const base = find(algorithm, (c) => c.group === 'scaling');
    const fifo = find(algorithm, (c) => c.group === 'assignment');
    const noRec = find(algorithm, (c) => c.group === 'recovery');
    if (base) ablation.push(ablationRow(base, 'nearest assignment + recovery (default)'));
    if (fifo) ablation.push(ablationRow(fifo, 'FIFO assignment'));
    if (noRec) ablation.push(ablationRow(noRec, 'no deadlock recovery'));
  }

  const machine = `${os.cpus()[0]?.model.trim()} · Node ${process.version} · ${STEPS} steps × ${SEEDS.length} seed(s) per row · timing excludes the first ${WARMUP} steps`;
  return [
    `_Measured ${new Date().toISOString().slice(0, 10)} on ${machine}._`,
    '',
    '**Scaling on warehouse-10-20-10-2-1 (161×63)**',
    '',
    header,
    ...byGroup('scaling').map(tableRow),
    ...(byGroup('larger maps').length
      ? ['', '**Larger MovingAI warehouses**', '', header, ...byGroup('larger maps').map(tableRow)]
      : []),
    '',
    '**Ablations at 300 robots on warehouse-10-20-10-2-1**',
    '',
    '| Algorithm | Variant | Throughput | Longest gap (steps) | Success |\n|---|---|---:|---:|---:|',
    ...ablation,
  ].join('\n');
}

function main(): void {
  const rows: Row[] = [];
  for (const config of configs()) {
    const runs = SEEDS.map((seed) => runOnce(config, seed));
    rows.push({ config, runs });
    const r = runs[0];
    console.log(
      `${config.group.padEnd(12)} ${config.map} ${config.algorithm.padEnd(4)} n=${String(config.robots).padStart(4)} ` +
        `${config.assignment}${config.recovery ? '' : ' no-recovery'}  tp=${fmt(mean(runs.map((x) => x.throughput)))} ` +
        `ms=${fmt(mean(runs.map((x) => x.msPerStep)), 2)} ok=${runs.filter((x) => x.success).length}/${runs.length} gap=${r.longestGap}`,
    );
  }

  const outDir = new URL('results/', ROOT);
  mkdirSync(outDir, { recursive: true });
  const table = markdown(rows);
  const suffix = QUICK ? '-quick' : '';
  writeFileSync(new URL(`bench${suffix}.json`, outDir), JSON.stringify(rows.flatMap((r) => r.runs), null, 2));
  writeFileSync(new URL(`RESULTS${suffix}.md`, outDir), table + '\n');

  if (!QUICK) {
    const readmeUrl = new URL('README.md', ROOT);
    try {
      const readme = readFileSync(readmeUrl, 'utf8');
      const updated = readme.replace(/<!-- results:start -->[\s\S]*<!-- results:end -->/, `<!-- results:start -->\n${table}\n<!-- results:end -->`);
      writeFileSync(readmeUrl, updated);
    } catch {
      // no README yet: results/RESULTS.md is still written
    }
  }
  console.log('\n' + table);
}

main();
