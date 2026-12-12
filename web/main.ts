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
// Types only: the three.js code is a separate chunk, loaded in boot() after the 2D UI is up.
import type { Floor3DRenderer, Pov } from './render3d.ts';
import { Ambience } from './sound.ts';
import { SECRETS } from './world.ts';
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
const floor3dCanvas = $<HTMLCanvasElement>('floor3d');
const chartCanvas = $<HTMLCanvasElement>('chart');
const floorEl = floorCanvas.parentElement!;
const renderer2d = new FloorRenderer(floorCanvas);
let renderer3d: Floor3DRenderer | null = null; // set in boot() once the 3D chunk has loaded
let renderer: FloorRenderer | Floor3DRenderer = renderer2d;

/** WebGL can be missing (old GPU, blocked drivers) or the chunk can fail to load; stay on the 2D floor then. */
async function load3d(): Promise<void> {
  try {
    const { Floor3DRenderer } = await import('./render3d.ts');
    renderer3d = new Floor3DRenderer(floor3dCanvas);
  } catch {
    floorEl.dataset.view = '2d';
    (document.querySelector('input[name="view"][value="2d"]') as HTMLInputElement).checked = true;
    (document.querySelector('input[name="view"][value="3d"]') as HTMLInputElement).disabled = true;
  }
}

/** True if the pointer moved enough between down and up to count as an orbit drag, not a click. */
function isDrag(down: { x: number; y: number } | null, e: MouseEvent): boolean {
  return !!down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5;
}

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
  return { map: $<HTMLSelectElement>('map').value, algorithm, robots, assignment: radio('assignment') as AssignmentPolicy, battery: radio('battery') === 'on' };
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
  sim = new Simulation(grid, { robots: s.robots, algorithm: s.algorithm, assignment: s.assignment, battery: s.battery, seed: Date.now() % 100000 });
  renderer2d.setSimulation(sim);
  renderer3d?.setSimulation(sim);
  $('heroCount').textContent = String(s.robots);
  const algoName = { pibt: 'PIBT', pp: 'Prioritized', cbs: 'CBS' }[s.algorithm];
  $('setupSummary').textContent = `${algoName} · ${s.robots} robots · ${grid.width}×${grid.height}${s.battery ? ' · battery' : ''}`;
  selected = -1;
  chartPoints = [];
  msSmoothed = 0;
  $('robotsNote').textContent =
    s.algorithm === 'cbs' && Number($<HTMLInputElement>('robots').value) > CBS_MAX_ROBOTS
      ? `CBS is capped at ${CBS_MAX_ROBOTS} robots: its search grows exponentially with collisions.`
      : '';
  updatePanels();
}

const ambience = new Ambience();

function stepOnce(): void {
  const delivered = sim.tasks.deliveries.length;
  sim.step();
  let moving = 0;
  for (let i = 0; i < sim.positions.length; i++) if (sim.positions[i] !== sim.previous[i]) moving++;
  ambience.activity(moving / Math.max(1, sim.positions.length));
  if (sim.tasks.deliveries.length > delivered) ambience.chime();
  lastStepAt = performance.now();
  msSmoothed = msSmoothed === 0 ? sim.lastStepMs : msSmoothed * 0.9 + sim.lastStepMs * 0.1;
  renderer2d.recordStep();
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
  if (!$('shift').hidden) {
    // The title screen's bottom bar: real numbers from the simulation running behind it.
    $('liveRobots').textContent = number.format(sim.positions.length);
    $('liveSteps').textContent = number.format(sim.stepCount);
    $('liveDeliveries').textContent = number.format(sim.tasks.deliveries.length);
  }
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
  let state = 'driving to pod';
  if (sim.power?.isCharging(selected, sim.positions)) state = 'charging';
  else if (sim.power?.needsCharge[selected] && !task) state = 'battery low, driving to a bay';
  else if (sim.monitor.isOnDetour(selected)) state = 'detouring out of a jam';
  else if (!task) state = 'idle';
  else if (task.carrying) state = 'carrying pod to station';
  const remaining = sim.dist.get(goal)[sim.positions[selected]];
  info.className = '';
  info.innerHTML = `<dl class="robot-card">
    <dt>Robot</dt><dd>#${selected}</dd>
    <dt>State</dt><dd>${state}</dd>
    <dt>Position</dt><dd>${cellLabel(sim.positions[selected])}</dd>
    <dt>Heading to</dt><dd>${cellLabel(goal)}</dd>
    <dt>Distance left</dt><dd>${remaining} cells</dd>
    ${batteryRow()}
    ${task ? `<dt>Order</dt><dd>#${task.id}, ${sim.stepCount - task.createdAt} steps old</dd>` : ''}
  </dl>`;
}

/** Real level when the battery option is on; the 3D view's decorative cycle otherwise. */
function batteryRow(): string {
  const level = sim.power ? sim.battery[selected] : renderer3d?.battery(selected);
  if (level === undefined) return '';
  const face = ['🙂', '😑', '🙁'][level > 0.6 ? 0 : level > 0.3 ? 1 : 2];
  return `<dt>Battery</dt><dd>${Math.round(level * 100)}% ${face}${sim.power ? '' : ' (decorative)'}</dd>`;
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
let pointerDown: { x: number; y: number } | null = null;
floor3dCanvas.addEventListener('pointerdown', (e) => (pointerDown = { x: e.clientX, y: e.clientY }));

function onFloorClick(event: MouseEvent): void {
  // In 3D a drag orbits the camera; only a still click picks.
  if (event.currentTarget === floor3dCanvas && isDrag(pointerDown, event)) return;
  const canvas = event.currentTarget as HTMLCanvasElement;
  const rect = canvas.getBoundingClientRect();
  const px = event.clientX - rect.left;
  const py = event.clientY - rect.top;
  if (renderer3d && renderer === renderer3d) {
    const secret = renderer3d.secretAt(px, py);
    if (secret) {
      showSecret(secret);
      return;
    }
  }
  if (radio('tool') === 'obstacle') {
    const cell = renderer.cellAtPixel(px, py);
    if (cell < 0) return;
    const refused = sim.addObstacle(cell);
    if (refused) toast(`Can't block that cell: ${refused}.`);
    else {
      renderer2d.redrawStatic();
      renderer3d?.redrawStatic();
      toast(`Wall added at ${cellLabel(cell)}. Robots reroute from the next step.`);
    }
    return;
  }
  selected = renderer.robotAtPixel(px, py);
  updateRobotPanel();
}
floorCanvas.addEventListener('click', onFloorClick);
floor3dCanvas.addEventListener('click', onFloorClick);

$('view').addEventListener('change', () => {
  const view = radio('view');
  floorEl.dataset.view = view;
  renderer = view === '3d' && renderer3d ? renderer3d : renderer2d;
  renderer.resize();
});
$('follow').addEventListener('click', () => {
  if (!renderer3d) return;
  if (selected < 0 && !renderer3d.follow) {
    toast('Click a robot first, then Follow keeps the camera on it.');
    return;
  }
  renderer3d.follow = !renderer3d.follow;
  $('follow').setAttribute('aria-pressed', String(renderer3d.follow));
});
function setPov(pov: Pov): void {
  if (!renderer3d) return;
  (document.querySelector(`input[name="pov"][value="${pov}"]`) as HTMLInputElement).checked = true;
  const ridden = renderer3d.setPov(pov, selected, () => setPov('overview'));
  if (pov !== 'overview') setHero(false); // the intro card would cover the view
  if (pov === 'robot') {
    selected = ridden;
    updateRobotPanel();
  }
  // The camera flies to the new view; a caption names where you landed, then fades.
  const lines: Record<Pov, string> = {
    overview: 'The whole floor. Drag to orbit, scroll to zoom.',
    picker: 'Your station. The shelves come to you.',
    robot: `Riding robot #${ridden}. Press Esc to get off.`,
    inspector: 'Walking the catwalk. Press Esc to come down.',
    visitor: 'Arriving from the road.',
  };
  caption(lines[pov]);
  clearTimeout(povCaptionTimer);
  povCaptionTimer = window.setTimeout(() => caption(''), 3600);
  $('follow').setAttribute('aria-pressed', 'false');
}
let povCaptionTimer = 0;
$('pov').addEventListener('change', () => setPov(radio('pov') as Pov));
$('resetView').addEventListener('click', () => {
  setPov('overview');
  renderer3d?.resetView();
});

// ---------- secrets ----------
const FOUND_KEY = 'swarmgrid.secrets';
const found = new Set<string>(JSON.parse(localStorage.getItem(FOUND_KEY) ?? '[]'));
const updateSecrets = () => ($('secrets').textContent = `Secrets ${found.size}/${SECRETS.length}`);
updateSecrets();
function showSecret(id: string): void {
  const secret = SECRETS.find((s) => s.id === id);
  if (!secret) return;
  found.add(id);
  localStorage.setItem(FOUND_KEY, JSON.stringify([...found]));
  updateSecrets();
  $('lore-h').textContent = secret.title;
  $('loreText').textContent = secret.lore;
  $('loreCount').textContent = `${found.size}/${SECRETS.length}`;
  $('lore').hidden = false;
  if (found.size === SECRETS.length) toast('All secrets found. You know The Hive better than its manager.');
}
$('loreClose').addEventListener('click', () => ($('lore').hidden = true));
function setHero(show: boolean): void {
  $('hero').hidden = !show;
  $('heroShow').hidden = show;
}
$('heroHide').addEventListener('click', () => setHero(false));
$('heroShow').addEventListener('click', () => setHero(true));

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
$('battery').addEventListener('change', reset);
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
    $('lore').hidden = true;
    if (renderer3d && renderer3d.pov !== 'overview') {
      setPov('overview');
      return;
    }
    selected = -1;
    if (renderer3d) renderer3d.follow = false;
    $('follow').setAttribute('aria-pressed', 'false');
    updateRobotPanel();
  }
});

new ResizeObserver(() => {
  renderer.resize();
  drawChart(chartCanvas, chartPoints);
}).observe(floorEl);

// ---------- clock-in sequence ----------
const app = document.querySelector('.app') as HTMLElement;
let captionTimers: number[] = [];

function caption(text: string): void {
  const el = $('caption');
  el.classList.remove('show');
  window.setTimeout(() => {
    el.textContent = text;
    el.classList.toggle('show', text !== '');
  }, text ? 250 : 0);
}

function endShift(): void {
  captionTimers.forEach(clearTimeout);
  captionTimers = [];
  caption('');
  app.classList.remove('shifting');
  $('shift').hidden = true;
  setHero(true);
  $('mute').hidden = false;
  $('music').hidden = false;
  syncMusic();
}

function clockIn(): void {
  ambience.start();
  $('shift').classList.add('leaving');
  window.setTimeout(() => ($('shift').hidden = true), 900); // after the bars and headline have slid out
  const station = renderer3d!.playShift(endShift);
  const robots = sim.positions.length;
  const lines: [number, string][] = [
    [700, `Station ${station}. Your first shelf is on its way.`],
    [4600, 'Each blue pod is a shelf of products. A robot slides under it, lifts it, and brings it to you.'],
    [8600, `Now look up. ${robots} robots are doing this at the same time.`],
    [11800, 'Every step, the planner picks a move for every robot so that no two ever collide.'],
  ];
  captionTimers = lines.map(([at, text]) => window.setTimeout(() => caption(text), at));
}

$('clockIn').addEventListener('click', clockIn);
if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
  $('shift').addEventListener('pointermove', (e) => {
    const box = $('shift').getBoundingClientRect();
    renderer3d?.setDrift(((e.clientX - box.left) / box.width) * 2 - 1, ((e.clientY - box.top) / box.height) * 2 - 1);
  });
}
$('skipShift').addEventListener('click', () => {
  renderer3d?.skipShift();
  endShift();
});
function syncMusic(): void {
  const on = ambience.started && ambience.musicOn;
  $('music').setAttribute('aria-pressed', String(on));
  $('music').textContent = on ? 'Music on' : 'Music off';
}
$('music').addEventListener('click', () => {
  // After "Skip" nothing has started audio yet; this click is allowed to.
  const on = !(ambience.started && ambience.musicOn);
  ambience.start();
  ambience.setMusic(on);
  syncMusic();
});
$('mute').addEventListener('click', () => {
  const muted = !ambience.muted;
  ambience.setMuted(muted);
  $('mute').setAttribute('aria-pressed', String(muted));
  $('mute').textContent = muted ? 'Sound off' : 'Sound on';
});

const pad = (n: number) => String(n).padStart(2, '0');
const tick = () => ($('clock').textContent = `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`);
tick();
window.setInterval(tick, 10000);

$<HTMLButtonElement>('stepBtn').disabled = true;

async function boot(): Promise<void> {
  // The 2D floor and the rail work on their own; start them while three.js downloads.
  await reset();
  requestAnimationFrame(frame);
  await load3d();
  if (renderer3d) {
    renderer3d.waitingForShift = true; // before setSimulation, so it skips the intro swing
    renderer3d.setSimulation(sim);
    if (radio('view') === '3d') renderer = renderer3d;
    app.classList.add('shifting');
    $('shift').hidden = false;
    setHero(false);
    $('heroShow').hidden = true;
  }
  // Hide the loader once the first real frame is on screen.
  requestAnimationFrame(() => requestAnimationFrame(() => $('loader').classList.add('done')));
}
void boot();
