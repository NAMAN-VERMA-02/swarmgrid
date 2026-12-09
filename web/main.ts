/// <reference types="vite/client" />
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import './style.css';
import { parseMovingAIMap, xOf, yOf } from '../src/core/grid.ts';
import type { Algorithm } from '../src/core/sim.ts';
import { Simulation } from '../src/core/sim.ts';
import type { AssignmentPolicy } from '../src/core/tasks.ts';
import { drawChart } from './chart.ts';
import { FloorRenderer } from './render.ts';
const mapText = new Map<string, string>();
async function loadMap(name: string): Promise<string> {
  if (!mapText.has(name)) {
    const response = await fetch(`./${name}.map`);
    if (!response.ok) throw new Error(`could not load map ${name}: HTTP ${response.status}`);
    mapText.set(name, await response.text());
  }
  return mapText.get(name)!;
}
// CBS is exponential in collisions; past this many robots it would mostly run its fallback.
const CBS_MAX_ROBOTS = 40;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const radio = (name: string) => (document.querySelector(`input[name="${name}"]:checked`) as HTMLInputElement).value;

const floorCanvas = $<HTMLCanvasElement>('floor');
const chartCanvas = $<HTMLCanvasElement>('chart');
const renderer = new FloorRenderer(floorCanvas);

let sim: Simulation;
let playing = true;
let lastStepAt = performance.now();
let selected = -1;
let chartPoints: number[] = [];
let msSmoothed = 0;

function settings() {
  const algorithm = radio('algorithm') as Algorithm;
  let robots = Number($<HTMLInputElement>('robots').value);
  if (algorithm === 'cbs') robots = Math.min(robots, CBS_MAX_ROBOTS);
  return { map: $<HTMLSelectElement>('map').value, algorithm, robots, assignment: radio('assignment') as AssignmentPolicy };
}

async function reset(): Promise<void> {
  const s = settings();
  let grid;
  try {
    grid = parseMovingAIMap(await loadMap(s.map));
  } catch (error) {
    toast(String(error instanceof Error ? error.message : error));
    return;
  }
  sim = new Simulation(grid, { robots: s.robots, algorithm: s.algorithm, assignment: s.assignment, seed: Date.now() % 100000 });
  renderer.setSimulation(sim);
  selected = -1;
  chartPoints = [];
  msSmoothed = 0;
  $('robotsNote').textContent =
    s.algorithm === 'cbs' && Number($<HTMLInputElement>('robots').value) > CBS_MAX_ROBOTS
      ? `CBS is capped at ${CBS_MAX_ROBOTS} robots: its search grows exponentially with collisions.`
      : '';
  updatePanels();
}

function stepOnce(): void {
  sim.step();
  lastStepAt = performance.now();
  msSmoothed = msSmoothed === 0 ? sim.lastStepMs : msSmoothed * 0.9 + sim.lastStepMs * 0.1;
  renderer.recordStep();
  if (sim.stepCount % 5 === 0) {
    chartPoints.push(sim.throughput(200));
    if (chartPoints.length > 200) chartPoints.shift();
  }
  updatePanels();
}

function stepInterval(): number {
  return 1000 / Number($<HTMLInputElement>('speed').value);
}

function frame(now: number): void {
  if (playing && now - lastStepAt >= stepInterval()) stepOnce();
  const progress = playing ? Math.min(1, (now - lastStepAt) / stepInterval()) : 1;
  renderer.draw(progress, selected, selected >= 0 ? sim.intendedPath(selected) : null, now);
  requestAnimationFrame(frame);
}

// ---------- panels ----------
const number = new Intl.NumberFormat('en-US');

function updatePanels(): void {
  $('sStep').textContent = number.format(sim.stepCount);
  $('sDeliveries').textContent = number.format(sim.tasks.deliveries.length);
  $('sThroughput').textContent = number.format(Math.round(sim.throughput(200)));
  $('sMs').textContent = msSmoothed.toFixed(1);
  $('sDeadlocks').textContent = number.format(sim.monitor.deadlocksFound);
  $('sFallback').textContent = number.format(sim.planner.fallbackSteps);
  drawChart(chartCanvas, chartPoints);
  updateRobotPanel();
}

function cellLabel(cell: number): string {
  return `(${xOf(sim.grid, cell)}, ${yOf(sim.grid, cell)})`;
}

function updateRobotPanel(): void {
  const info = $('robotInfo');
  if (selected < 0) {
    info.className = 'muted';
    info.textContent = 'Click a robot on the floor to follow it and see its planned path.';
    return;
  }
  const task = sim.tasks.active[selected];
  const goal = sim.goals[selected];
  const state = sim.monitor.isOnDetour(selected)
    ? 'detouring out of a jam'
    : !task
      ? 'idle'
      : task.carrying
        ? 'carrying pod to station'
        : 'driving to pod';
  const remaining = sim.dist.get(goal)[sim.positions[selected]];
  info.className = '';
  info.innerHTML = `<dl class="robot-card">
    <dt>Robot</dt><dd>#${selected}</dd>
    <dt>State</dt><dd>${state}</dd>
    <dt>Position</dt><dd>${cellLabel(sim.positions[selected])}</dd>
    <dt>Heading to</dt><dd>${cellLabel(goal)}</dd>
    <dt>Distance left</dt><dd>${remaining} cells</dd>
    ${task ? `<dt>Order</dt><dd>#${task.id}, ${sim.stepCount - task.createdAt} steps old</dd>` : ''}
  </dl>`;
}

let toastTimer = 0;
function toast(message: string): void {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------- input ----------
floorCanvas.addEventListener('click', (event) => {
  const rect = floorCanvas.getBoundingClientRect();
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  if (radio('tool') === 'obstacle') {
    const cell = renderer.cellAtPixel(px, py);
    if (cell < 0) return;
    const refused = sim.addObstacle(cell);
    if (refused) toast(`Can't block that cell: ${refused}.`);
    else {
      renderer.redrawStatic();
      toast(`Wall added at ${cellLabel(cell)}. Robots reroute from the next step.`);
    }
    return;
  }
  selected = renderer.robotAtPixel(px, py);
  updateRobotPanel();
});

$('play').addEventListener('click', () => {
  playing = !playing;
  $('play').setAttribute('aria-pressed', String(playing));
  $('play').querySelector('span')!.textContent = playing ? 'Pause' : 'Play';
  $<HTMLButtonElement>('stepBtn').disabled = playing;
  lastStepAt = performance.now();
});
$('stepBtn').addEventListener('click', stepOnce);
$('reset').addEventListener('click', reset);
$('map').addEventListener('change', reset);
$('algorithm').addEventListener('change', reset);
$('assignment').addEventListener('change', reset);
$('tool').addEventListener('change', () => {
  floorCanvas.parentElement!.dataset.tool = radio('tool');
});

const robotsInput = $<HTMLInputElement>('robots');
robotsInput.addEventListener('input', () => ($('robotsOut').textContent = robotsInput.value));
robotsInput.addEventListener('change', reset);
const speedInput = $<HTMLInputElement>('speed');
speedInput.addEventListener('input', () => ($('speedOut').textContent = `${speedInput.value} steps/s`));

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
  if (event.code === 'Space') {
    event.preventDefault();
    $('play').click();
  } else if (event.key === 'Escape') {
    selected = -1;
    updateRobotPanel();
  }
});

new ResizeObserver(() => {
  renderer.resize();
  drawChart(chartCanvas, chartPoints);
}).observe(floorCanvas.parentElement!);

$<HTMLButtonElement>('stepBtn').disabled = true;
reset().then(() => requestAnimationFrame(frame));
