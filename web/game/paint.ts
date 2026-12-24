import type { Arena, Game, Phase } from './rules.ts';

/*
 * The words are paint on the warehouse floor. Both views use these canvases: the 3D floor as
 * textures, the 2D floor directly. A new coat goes down where robots drive, cell by cell.
 */

export const PX = 44; // canvas pixels per cell
export const INK = '#2b2530';
export const PAPER = '#fffaf1';
export const RED = '#e5301f';
const DEEP_RED = '#d42a1c'; // white text on this one has a contrast of 5

export const MINT = '#a9f0d2';
const GROUNDS = ['#2c8472', '#6a5a9f', '#2a6f9c', '#8c4a70']; // one floor colour per round

export interface Coat {
  words: Phase;
  crashes: number;
  ground: string;
}

export const coatFor = (phase: Phase, crashes: number, round: number): Coat => ({ words: phase, crashes, ground: GROUNDS[round % GROUNDS.length] });
export const coatKey = (coat: Coat, arena: Arena): string => `${coat.words}|${coat.crashes}|${arena.grid.width}`;

/** Which coat is on the floor, which one is going down, and how far each cell has got (0..255). */
export class Repaint {
  from: Coat;
  to: Coat;
  level: Uint8Array;
  private touched: Float64Array;
  private started = 0;
  private busy = false;

  constructor(first: Coat, cells: number) {
    this.from = this.to = first;
    this.level = new Uint8Array(cells).fill(255);
    this.touched = new Float64Array(cells);
  }

  start(to: Coat, now: number, instant: boolean): void {
    this.from = this.to;
    this.to = to;
    this.started = now;
    this.busy = !instant;
    this.level.fill(instant ? 255 : 0);
    this.touched.fill(0);
  }

  /** Cells turn when a robot drives over them; after a moment a wave from the red robot does the rest. */
  tick(now: number, positions: Int32Array, width: number): void {
    if (!this.busy) return;
    const reach = (now - this.started - 700) / 32; // cells per 32 ms
    const [rx, ry] = [positions[0] % width, Math.floor(positions[0] / width)];
    for (const c of positions) this.touched[c] ||= now;
    this.busy = false;
    for (let c = 0; c < this.level.length; c++) {
      if (!this.touched[c] && Math.hypot((c % width) - rx, Math.floor(c / width) - ry) < reach) this.touched[c] = now;
      this.level[c] = this.touched[c] ? Math.min(255, ((now - this.touched[c]) / 260) * 255) : 0;
      if (this.level[c] < 255) this.busy = true;
    }
  }
}

const canvas = (w: number, h: number): CanvasRenderingContext2D => {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c.getContext('2d')!;
};

/** Small repeatable random stream, so both views get the same scuffs. */
const noise = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

const WORDS: Record<Phase, (crashes: number, tall: boolean) => string[]> = {
  ready: (_, tall) => (tall ? ['TRY TO', 'MAKE', 'THEM', 'CRASH'] : ['TRY TO', 'MAKE THEM', 'CRASH']),
  play: (n, tall) => (tall ? [String(n), 'CRASHES', 'SO FAR'] : [String(n), 'CRASHES SO FAR']),
  over: (n) => (n === 0 ? ['NOT', 'ONE.'] : ['YOU', 'DID IT.']),
};

/** The painted words, white on nothing. Every line fills the plaza's width, like lettering on a road. */
export function drawWords(arena: Arena, coat: Coat): HTMLCanvasElement {
  const { grid, plaza } = arena;
  const tall = grid.height > grid.width;
  const g = canvas(grid.width * PX, grid.height * PX);
  const lines = WORDS[coat.words](coat.crashes, tall);
  g.font = '700 100px "IBM Plex Sans", system-ui, sans-serif';
  g.fillStyle = PAPER;
  g.textBaseline = 'alphabetic';
  const cap = 69.8; // cap height of the font at 100px
  const gap = 1;
  const pad = 1.2;
  // Last line of the headline stops short: the red robot stands there as its full stop.
  const widths = lines.map((_, i) => plaza.w - pad * 2 - (coat.words === 'ready' && i === lines.length - 1 ? 3 : 0));
  const inks = lines.map((line) => {
    const m = g.measureText(line);
    return { left: m.actualBoundingBoxLeft, width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight };
  });
  // The count itself is not stretched to the full width: it would be taller than the floor.
  const shares = lines.map((_, i) => (coat.words === 'play' && i === 0 ? (tall ? 0.5 : 0.42) : 1));
  const natural = lines.map((_, i) => ((widths[i] * shares[i]) / inks[i].width) * cap);
  const room = plaza.h - pad * 2 - gap * (lines.length - 1);
  const stretch = room / natural.reduce((a, b) => a + b, 0);
  let y = plaza.y + pad;
  lines.forEach((line, i) => {
    const sx = (widths[i] * shares[i]) / inks[i].width;
    const height = natural[i] * stretch;
    const x = plaza.x + pad + (widths[i] * (1 - shares[i])) / 2;
    y += height;
    g.setTransform(sx * PX, 0, 0, (height / cap) * PX, x * PX, y * PX);
    g.fillText(line, inks[i].left, 0);
    // Stencil bridges: an O cut from a sheet needs something to hold its middle.
    g.globalCompositeOperation = 'destination-out';
    [...line].forEach((ch, k) => {
      if (ch !== 'O' && ch !== '0') return;
      const from = g.measureText(line.slice(0, k)).width;
      const mid = inks[i].left + from + g.measureText(ch).width / 2;
      g.fillRect(mid - 1.6, -cap - 4, 3.2, cap + 8);
    });
    g.globalCompositeOperation = 'source-over';
    y += gap;
  });
  // Wear: tyres have been over this.
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  const rnd = noise(11);
  for (let i = 0; i < 900; i++) {
    g.globalAlpha = 0.15 + rnd() * 0.5;
    g.fillRect(rnd() * g.canvas.width, rnd() * g.canvas.height, 2 + rnd() * 26, 1 + rnd() * 1.6);
  }
  return g.canvas;
}

/** Everything painted that never changes: storage bays, station pads, joints in the concrete, dirt. */
export function drawMarks(arena: Arena): HTMLCanvasElement {
  const { grid, layout, plaza } = arena;
  const w = grid.width;
  const g = canvas(w * PX, grid.height * PX);
  g.scale(PX, PX);
  const rnd = noise(5);
  for (let i = 0; i < 260; i++) {
    const r = 0.6 + rnd() * 3;
    const [x, y] = [rnd() * w, rnd() * grid.height];
    const blot = g.createRadialGradient(x, y, 0, x, y, r);
    const tone = rnd() > 0.5 ? '255,255,255' : '20,16,30';
    blot.addColorStop(0, `rgba(${tone},0.05)`);
    blot.addColorStop(1, `rgba(${tone},0)`);
    g.fillStyle = blot;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.fillStyle = 'rgba(20,16,30,0.13)';
  for (let x = 6; x < w; x += 6) g.fillRect(x - 0.02, 0, 0.04, grid.height);
  for (let y = 6; y < grid.height; y += 6) g.fillRect(0, y - 0.02, w, 0.04);
  // Storage spots: a small corner mark each.
  g.strokeStyle = 'rgba(255,250,241,0.34)';
  g.lineWidth = 0.05;
  for (const c of layout.pods) {
    const [x, y] = [c % w, Math.floor(c / w)];
    g.strokeRect(x + 0.1, y + 0.1, 0.8, 0.8);
  }
  // Under the clock line, so you can still see where it was.
  g.strokeStyle = 'rgba(20,16,30,0.22)';
  g.lineWidth = CLOCK;
  const r = clockRect(plaza);
  g.strokeRect(r.x, r.y, r.w, r.h);
  // The foot of the walls is always a bit darker.
  for (const [x0, y0, x1, y1] of [[1, 0, 2.6, 0], [w - 1, 0, w - 2.6, 0], [0, 1, 0, 2.6], [0, grid.height - 1, 0, grid.height - 2.6]]) {
    const shade = g.createLinearGradient(x0, y0, x1, y1);
    shade.addColorStop(0, 'rgba(20,16,30,0.28)');
    shade.addColorStop(1, 'rgba(20,16,30,0)');
    g.fillStyle = shade;
    g.fillRect(0, 0, w, grid.height);
  }
  for (const c of layout.stations) {
    const [x, y] = [c % w, Math.floor(c / w)];
    g.fillStyle = MINT;
    g.beginPath();
    g.roundRect(x + 0.04, y + 0.04, 0.92, 0.92, 0.16);
    g.fill();
    g.strokeStyle = PAPER;
    g.lineWidth = 0.07;
    g.stroke();
  }
  return g.canvas;
}

/** The clock is a line of tape around the plaza that gets shorter; this wide, along this rectangle. */
export const CLOCK = 0.26;
/** The last five seconds are red. */
export const tapeColor = (game: Game): string => (game.phase === 'play' && game.timeLeft < 1 / 6 ? RED : PAPER);
export const clockRect = (p: Arena['plaza']) => ({ x: p.x + 0.35, y: p.y + 0.35, w: p.w - 0.7, h: p.h - 0.7 });

/** A small paper tag with a word on it. The tail is at the bottom centre. */
export function drawBubble(word: string, dark = false): HTMLCanvasElement {
  const font = '700 40px "IBM Plex Sans", system-ui, sans-serif';
  const probe = canvas(1, 1);
  probe.font = font;
  const w = probe.measureText(word).width + 44;
  const g = canvas(w + 8, 84);
  g.fillStyle = dark ? DEEP_RED : PAPER;
  g.beginPath();
  g.roundRect(4, 4, w, 58, 16);
  g.moveTo(w / 2 - 10, 61);
  g.lineTo(w / 2 + 4, 80);
  g.lineTo(w / 2 + 18, 61);
  g.fill();
  g.font = font;
  g.fillStyle = dark ? '#ffffff' : INK;
  g.textBaseline = 'middle';
  g.fillText(word, 26, 35);
  return g.canvas;
}
