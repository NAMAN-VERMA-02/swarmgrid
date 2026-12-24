/// <reference types="vite/client" />
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import './style.css';
import { Ambience } from '../sound.ts';
import type { View } from './motion.ts';
import { Repaint, coatFor } from './paint.ts';
import { Game, MAX_ROBOTS, MORE_ROBOTS, ROUND_STEPS, STEP_MS } from './rules.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = matchMedia('(pointer: coarse)').matches;
const isTall = () => innerHeight > innerWidth * 1.1;

let time = 0; // milliseconds of play; stands still while paused
let game = new Game(isTall(), 0, 1 + Math.floor(Math.random() * 1e6));
let paint = freshPaint();
let painted = '';
let view: View | null = null;
let paused = false;
let touched = false; // has the visitor done anything yet?

function freshPaint(): Repaint {
  return new Repaint(coatFor(game.phase, game.crashes, game.round), game.arena.grid.free.length);
}

// ---------- which view ----------
const RETRY = [1500, 4000, 10000, 25000, 60000]; // a browser that refuses 3D now often allows it a little later
let no3d = false;

function show(next: View): void {
  stage.append(next.canvas);
  next.resize();
  view?.dispose();
  view = next;
  frameWords();
  next.draw(game, paint, 1, time);
  $('headline').classList.add('painted');
}

async function show2d(): Promise<void> {
  const { View2D } = await import('./view2d.ts');
  const flat = await View2D.make(calm);
  if (!view) show(flat);
}

async function show3d(attempt = 0): Promise<void> {
  if (no3d) return;
  let next: View | null = null;
  try {
    const { View3D } = await import('./view3d.ts');
    next = new View3D(calm, () => {
      if (view !== next) return;
      view = null;
      next!.dispose();
      void show2d();
      again3d(0);
    });
    show(next);
  } catch (error) {
    console.info('No 3D right now, so the floor is drawn in 2D.', error);
    if (view === next) view = null;
    next?.dispose();
    if (!view) void show2d();
    again3d(attempt);
  }
}

function again3d(attempt: number): void {
  if (attempt < RETRY.length) setTimeout(() => void show3d(attempt + 1), RETRY[attempt]);
}

// ---------- steering ----------
let pointer: { x: number; y: number } | null = null;
let press: { x: number; y: number; at: number; drove: boolean } | null = null;
const held: number[] = []; // arrow keys that are down, newest last
const KEYS: Record<string, number> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };

function aim(): void {
  game.steer = held.at(-1) ?? -1;
  if (pointer && view) game.target = game.nearestFree(...view.floorAt(pointer.x, pointer.y));
}
function pointAt(x: number, y: number): void {
  pointer = { x, y };
  touched = true;
}
addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') return pointAt(e.clientX, e.clientY);
  if (!press) return;
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) press.drove = true;
  if (press.drove) pointAt(e.clientX, e.clientY);
});
stage.addEventListener('pointerdown', (e) => {
  press = { x: e.clientX, y: e.clientY, at: e.timeStamp, drove: false };
  if (e.pointerType !== 'mouse') stage.setPointerCapture(e.pointerId);
});
stage.addEventListener('pointerup', (e) => {
  if (press && !press.drove && e.button === 0 && e.timeStamp - press.at < 600) crate(() => game.dropCrate(game.nearestFree(...view!.floorAt(e.clientX, e.clientY)), time));
  if (e.pointerType !== 'mouse') pointer = null; // it finishes the way to where your finger was
  press = null;
});
stage.addEventListener('pointercancel', () => (press = pointer = null));
document.documentElement.addEventListener('pointerleave', () => (pointer = null));

addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const way = KEYS[e.code];
  const onButton = e.target instanceof Element && e.target.closest('a, button');
  if (way !== undefined) {
    e.preventDefault();
    if (!held.includes(way)) held.push(way);
    pointer = null;
    game.target = -1;
    touched = true;
  } else if (e.code === 'Space' && !onButton) {
    e.preventDefault();
    if (!e.repeat) crate(() => game.dropBehind(time));
  } else if (e.code === 'KeyP') $('pause').click();
});
addEventListener('keyup', (e) => {
  const at = held.indexOf(KEYS[e.code]);
  if (at >= 0) held.splice(at, 1);
});
addEventListener('blur', () => (held.length = 0));

function crate(drop: () => number): void {
  if (!view || paused) return;
  touched = true;
  if (drop() >= 0) setTimeout(() => sound.thud(), 270);
}

// ---------- the round ----------
const number = new Intl.NumberFormat('en-US');

function step(): void {
  const scares = game.scares;
  const orders = game.sim.tasks.deliveries.length;
  aim();
  game.step(time);
  if (game.scares > scares) sound.squeak(game.sim.lastRammed);
  if (game.sim.tasks.deliveries.length > orders) sound.chime();
  sync();
}

/** Brings the page and the paint in line with the game after a step or a click. */
function sync(): void {
  const coat = `${game.round}|${game.phase}|${game.crashes}`;
  if (coat !== painted) {
    if (painted) paint.start(coatFor(game.phase, game.crashes, game.round), time, calm);
    painted = coat;
    if (game.phase === 'over') showResult();
    if (game.phase === 'play' && game.crashes === 0) $('live').textContent = `The 30 seconds have started. ${game.sim.positions.length} robots are on the floor.`;
    $('hint').hidden = game.phase !== 'ready';
    $('score').hidden = game.phase !== 'play';
    $('result').hidden = game.phase !== 'over';
    frameWords();
  }
  $('crashes').textContent = String(game.crashes);
  $('tries').textContent = String(game.result.tries);
  $('left').textContent = String(Math.ceil((game.timeLeft * ROUND_STEPS * STEP_MS) / 1000 - 0.01));
}

function showResult(): void {
  const r = game.result;
  const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
  $('verdict').textContent = r.crashes ? `You did it: ${r.crashes === 1 ? 'one crash' : `${r.crashes} crashes`}.` : `You drove at them ${times(r.tries)}. Nobody got hit.`;
  $('rCrashes').textContent = String(r.crashes);
  $('rRobots').textContent = String(r.robots);
  $('rOrders').textContent = number.format(r.delivered);
  $('why').textContent = r.crashes
    ? 'That should be impossible, so you have found a bug. Please open an issue on GitHub and say what you did.'
    : 'The planner sees your move in the same step as everybody else’s. The robot in your way gets your right of way: it moves first, and pushes the next one along if it has to.' +
      (r.held ? ` ${times(r.held).replace(/^./, (c) => c.toUpperCase())} there was no room to make, so your own robot was held back.` : '');
  $('proof').textContent = `All ${r.steps} steps were checked for two robots in one square, or two swapping places. Each cross on the floor is one try, at most one a second per robot.`;
  $('againText').textContent = game.robots + MORE_ROBOTS <= MAX_ROBOTS ? `Again, with ${MORE_ROBOTS} more robots` : 'Again';
  $('live').textContent = `Time is up. ${$('verdict').textContent} ${r.crashes} crashes.`;
}

$('again').addEventListener('click', () => {
  game.again(time, isTall());
  if (paint.level.length !== game.arena.grid.free.length) paint = freshPaint();
  sync();
  stage.focus({ preventScroll: true });
});

/** Tells the view which edges of the screen are covered, so the painted words stay in the clear. */
function frameWords(): void {
  if (!view) return;
  const box = (id: string) => $(id).getBoundingClientRect();
  const inset = { top: box('top').bottom + 4, right: 0, bottom: 10, left: 0 };
  if (game.phase === 'over') {
    const card = box('result');
    if (card.width > innerWidth * 0.7) inset.bottom = innerHeight - card.top + 6;
    else inset.right = innerWidth - card.left;
  } else if (game.phase === 'ready' && game.tall) inset.bottom = innerHeight - box('hint').top + 6;
  else if (game.phase === 'ready' && innerHeight <= 480) inset.left = box('hint').right;
  else if (game.phase === 'play') inset.top = 0;
  view.inset = inset;
}

// ---------- page ----------
const sound = new Ambience();
$('sound').addEventListener('click', () => {
  if (!sound.started) sound.start();
  else sound.setMuted(!sound.muted);
  const on = sound.started && !sound.muted;
  $('sound').setAttribute('aria-pressed', String(on));
  $('sound').textContent = on ? 'Sound: on' : 'Sound: off';
});
$('pause').addEventListener('click', () => {
  paused = !paused;
  $('pause').setAttribute('aria-pressed', String(paused));
  $('pause').textContent = paused ? 'Go on' : 'Pause';
});
$('how').textContent = touch
  ? 'Drag your finger and it follows. Tap the floor to drop a crate in their way.'
  : 'It follows your mouse, or the arrow keys. Click the floor (or press Space) to drop a crate in their way.';

new ResizeObserver(() => {
  if (game.phase === 'ready' && isTall() !== game.tall) {
    game = new Game(isTall(), time);
    paint = freshPaint();
  }
  view?.resize();
  frameWords();
}).observe(stage);

let last = 0;
let clock = 0;
function frame(now: number): void {
  requestAnimationFrame(frame);
  const dt = Math.min(now - last, 250);
  last = now;
  if (!view) return;
  if (!paused) {
    time += dt;
    // Wait for everybody to land. With reduced motion nothing moves before you do.
    const standing = calm ? !touched : time - game.born < 1050;
    if (!standing) clock += dt;
    for (let n = 0; clock >= STEP_MS && n < 2; n++) {
      clock -= STEP_MS;
      step();
    }
    clock = Math.min(clock, STEP_MS); // a long pause is skipped, not caught up on
    paint.tick(time, game.sim.positions, game.arena.grid.width);
  }
  view.draw(game, paint, Math.min(1, clock / STEP_MS), time);
  if (view.tooSlow) {
    no3d = true;
    view.dispose();
    view = null;
    void show2d();
  }
}

// For the browser console: every number on the page comes from this object.
Object.defineProperty(window, 'game', { get: () => game });

async function boot(): Promise<void> {
  sync();
  await Promise.race([document.fonts.load('700 100px "IBM Plex Sans"', 'TRY'), new Promise((ok) => setTimeout(ok, 1500))]);
  requestAnimationFrame(frame);
  void show3d();
  setTimeout(() => !view && void show2d(), 3000);
}
void boot();
