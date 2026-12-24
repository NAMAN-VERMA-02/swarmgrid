import type { Game } from './rules.ts';
import { MAX_ROBOTS } from './rules.ts';
import type { Repaint } from './paint.ts';

/* How things move on screen, shared by the 3D and the 2D view. Positions are in cells. */

export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** What the page needs from a view. The page can swap one for the other in the middle of a round. */
export interface View {
  readonly canvas: HTMLCanvasElement;
  /** Screen edges covered by text, in CSS pixels: the picture is framed inside what is left. */
  inset: Inset;
  /** This machine cannot keep up even with the smallest picture. */
  readonly tooSlow: boolean;
  draw(game: Game, paint: Repaint, alpha: number, now: number): void;
  resize(): void;
  floorAt(px: number, py: number): [number, number];
  dispose(): void;
}

export interface Frame {
  x: number;
  y: number;
  /** Cells across the free part of the screen. */
  span: number;
  /** Camera angle above the floor, in radians; the 2D view has one fixed angle. */
  pitch: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Where the camera wants to be: over the words before and after a round, down with the red robot during one. */
export function frameFor(game: Game, robot: Pose, w: number, h: number, calm: boolean, pitch?: number): Frame {
  const { grid, plaza } = game.arena;
  const words = game.phase !== 'play';
  const angle = pitch ?? rad(calm ? 66 : words ? 72 : 54);
  const flat = Math.sin(angle);
  const fit = (cw: number, ch: number) => Math.max(cw, (ch * flat * w) / h);
  const middle = { x: plaza.x + plaza.w / 2, y: plaza.y + plaza.h / 2, pitch: angle };
  if (words) {
    const span = fit(plaza.w + 1.5, plaza.h + 2.5);
    return { ...middle, span: Math.max(span, Math.min(grid.width + 1.5, span * 1.12)) }; // the whole floor, if it nearly fits
  }
  if (calm) return { x: grid.width / 2, y: grid.height / 2, span: fit(grid.width, grid.height + 1), pitch: angle };
  const cell = Math.max(40, Math.min(86, 29 + w * 0.031)); // bigger robots on bigger screens
  const span = Math.min(w / cell, fit(grid.width, grid.height));
  const deep = (span * h) / w / flat;
  const keep = (at: number, size: number, seen: number) => (seen >= size + 2 ? size / 2 : Math.max(seen / 2 - 1, Math.min(size - seen / 2 + 1, at)));
  return { x: keep(robot.x, grid.width, span), y: keep(robot.y, grid.height, deep), span, pitch: angle };
}

export interface Pose {
  x: number;
  y: number;
  /** Height above the floor. */
  up: number;
  /** 1 = normal; below 1 flat and wide. */
  squash: number;
  /** 0..1, how frightened it looks. */
  scared: number;
  /** 0 faces the camera (south), then counter-clockwise seen from above. */
  heading: number;
}

const TURN = Math.PI * 2;
const between = (a: number, b: number) => ((((b - a) % TURN) + TURN * 1.5) % TURN) - Math.PI;

/** Every robot's pose for this frame. Remembers which way they face, so keep one per view. */
export class Crowd {
  readonly poses: Pose[] = Array.from({ length: MAX_ROBOTS }, () => ({ x: 0, y: 0, up: 0, squash: 1, scared: 0, heading: 0 }));

  update(game: Game, alpha: number, now: number, dt: number, calm: boolean): Pose[] {
    const { previous, positions, grid } = game.sim;
    const w = grid.width;
    const red = this.poses[0];
    for (let i = 0; i < positions.length; i++) {
      const p = this.poses[i];
      const [x0, y0] = [previous[i] % w, Math.floor(previous[i] / w)];
      const [dx, dy] = [(positions[i] % w) - x0, Math.floor(positions[i] / w) - y0];
      p.x = x0 + dx * alpha + 0.5;
      p.y = y0 + dy * alpha + 0.5;
      const fear = (now - game.fright[i]) / 1000;
      p.scared = fear < 0.9 ? Math.min(1, (0.9 - fear) * 4) : 0;
      let face = p.heading;
      if (p.scared > 0) face = Math.atan2(red.x - p.x, red.y - p.y); // back off, but keep looking
      else if (dx || dy) face = Math.atan2(dx, dy);
      p.heading += between(p.heading, face) * (1 - Math.exp(-dt * 0.016));
      p.up = 0;
      p.squash = 1;
      if (calm) continue;
      if (fear < 0.5) p.up = Math.abs(Math.sin((fear * Math.PI) / 0.25)) * 0.42 * (1 - fear);
      this.dropIn(p, now - game.born - ((i * 0.618) % 1) * 650);
      if (game.phase === 'over' && i > 0) p.up += this.wave(now - game.since - 500 - Math.hypot(p.x - red.x, p.y - red.y) * 42);
    }
    const held = (now - game.heldAt) / 1000;
    if (!calm && held < 0.5) red.squash = 1 - 0.4 * Math.exp(-held * 7) * Math.cos(held * 26);
    return this.poses;
  }

  /** New robots fall in from above, land and settle. */
  private dropIn(p: Pose, t: number): void {
    if (t > 800) return;
    if (t < 420) p.up = 11 * (1 - Math.max(0, t / 420) ** 2);
    else p.squash = 1 - 0.32 * Math.exp((420 - t) / 90) * Math.cos((t - 420) / 45);
  }

  /** The crowd's wave after a round: twice around. */
  private wave(t: number): number {
    if (t < 0 || t > 3000) return 0;
    return Math.max(0, Math.sin(((t % 1500) / 380) * Math.PI)) * (t % 1500 < 380 ? 0.8 : 0);
  }
}

/** What the red robot itself has to say, if anything. */
export function ownWord(game: Game, now: number): { word: string; at: number } | null {
  if (game.phase === 'over') return { word: game.crashes ? 'got one!' : 'I give up', at: game.since + 900 };
  return game.phase === 'ready' || now - game.born < 2500 ? { word: 'you', at: game.born + 700 } : null;
}

/** Moves `from` towards `to`, the same way at any frame rate. */
export const glide = (from: number, to: number, dt: number, perSecond: number) => from + (to - from) * (1 - Math.exp((-dt * perSecond) / 1000));
