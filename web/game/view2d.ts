import sheetUrl from './sprites.webp';
import type { Game } from './rules.ts';
import { MAX_ROBOTS, ROUND_STEPS } from './rules.ts';
import type { Coat, Repaint } from './paint.ts';
import { CLOCK, INK, PAPER, PX, RED, clockRect, coatKey, drawBubble, drawMarks, drawWords, tapeColor } from './paint.ts';
import type { Frame, Inset, Pose, View } from './motion.ts';
import { Crowd, frameFor, glide, ownWord } from './motion.ts';
import type { Mood, Thing } from './sheet.ts';
import { MOODS, PITCH, ROBOT, S, THING, THINGS, TURNS } from './sheet.ts';

/*
 * The same game on a plain 2D canvas, for browsers that will not do 3D. Seen from the same side
 * as the 3D view but without perspective: across is across, away is squeezed, height goes up.
 * Everything that moves is a stamp from one picture of the 3D models.
 */

const AWAY = Math.sin(PITCH); // screen height of one cell of floor, in cells
const UP = Math.cos(PITCH); // screen height of one cell of height
const PAGE = '#f4ecdf';
const WALL = ['#fbead2', '#d9c7ae']; // top, front
const CARRY = 0.42;

export class View2D implements View {
  readonly canvas = document.createElement('canvas');
  readonly tooSlow = false; // there is nothing simpler to fall back to
  inset: Inset = { top: 0, right: 0, bottom: 0, left: 0 };
  private g = this.canvas.getContext('2d', { alpha: false })!;
  private sheet: HTMLImageElement;
  private calm: boolean;
  private crowd = new Crowd();
  private frame: Frame | null = null;
  private shift = { x: 0, y: 0 };
  private size = { w: 1, h: 1 };
  private ratio = 1;
  private topRatio = 1;
  private times: number[] = [];
  private smoothFor = 0;
  private lastNow = 0;

  private floor: CanvasRenderingContext2D | null = null; // what lies on the floor now, looked at from straight above
  private floorOf = '';
  private laid = new Uint8Array(0); // cells of the new coat already copied onto it
  private marks: HTMLCanvasElement | null = null;
  private coats = new Map<string, HTMLCanvasElement>();
  private shadow = blur();
  private tags = new Map<string, HTMLCanvasElement>();
  private lifted = new Float64Array(MAX_ROBOTS).fill(-1);
  private bumped = new Map<number, number>();
  private delivered = 0;

  static async make(calm: boolean): Promise<View2D> {
    const sheet = new Image();
    sheet.src = sheetUrl;
    await sheet.decode();
    return new View2D(sheet, calm);
  }

  private constructor(sheet: HTMLImageElement, calm: boolean) {
    this.sheet = sheet;
    this.calm = calm;
    this.topRatio = this.ratio = Math.min(window.devicePixelRatio || 1, 1.5);
  }

  dispose(): void {
    this.canvas.remove();
  }

  resize(): void {
    this.size = { w: this.canvas.clientWidth || 1, h: this.canvas.clientHeight || 1 };
    this.canvas.width = Math.round(this.size.w * this.ratio);
    this.canvas.height = Math.round(this.size.h * this.ratio);
  }

  /** Pixels per cell, and where floor point (0, 0) is on the screen. */
  private place(): { u: number; ox: number; oy: number } {
    const f = this.frame!;
    const u = (this.size.w - this.inset.left - this.inset.right) / f.span;
    return { u, ox: this.size.w / 2 - this.shift.x - f.x * u, oy: this.size.h / 2 - this.shift.y - f.y * u * AWAY };
  }

  floorAt(px: number, py: number): [number, number] {
    if (!this.frame) return [0, 0];
    const { u, ox, oy } = this.place();
    return [(px - ox) / u, (py - oy) / (u * AWAY)];
  }

  draw(game: Game, paint: Repaint, alpha: number, now: number): void {
    const dt = Math.min(100, now - this.lastNow || 16);
    this.lastNow = now;
    const poses = this.crowd.update(game, alpha, now, dt, this.calm);
    this.moveCamera(game, poses[0], dt);
    this.layPaint(game, paint);

    const { g, size } = this;
    const { width: w, height: h } = game.arena.grid;
    const { u, ox, oy } = this.place();
    const r = this.ratio;
    g.setTransform(r, 0, 0, r, 0, 0);
    g.fillStyle = PAGE;
    g.fillRect(0, 0, size.w, size.h);
    // Only the part of the floor that is on the screen.
    const [x0, y0] = this.floorAt(0, 0).map((v) => Math.max(0, v));
    const [x1, y1] = this.floorAt(size.w, size.h).map((v, i) => Math.min(i ? h : w, v));
    if (x1 > x0 && y1 > y0) g.drawImage(this.floor!.canvas, x0 * PX, y0 * PX, (x1 - x0) * PX, (y1 - y0) * PX, ox + x0 * u, oy + y0 * u * AWAY, (x1 - x0) * u, (y1 - y0) * u * AWAY);

    this.drawHatches(game);
    this.drawLines(game, poses[0], alpha, now);
    this.drawWall(0, 0, w, 1);
    this.drawWall(0, 1, 1, h - 2);
    this.drawWall(w - 1, 1, 1, h - 2);
    this.drawStanding(game, poses, now);
    this.drawWall(0, h - 1, w, 1);
    if (game.tall) this.drawDesks(game, now, true); // these stand on the wall nearest to you
    this.drawTags(game, poses, now);
    this.adapt(dt);
  }

  private moveCamera(game: Game, red: Pose, dt: number): void {
    const { inset, size } = this;
    const want = frameFor(game, red, size.w - inset.left - inset.right, size.h - inset.top - inset.bottom, this.calm, PITCH);
    const aim = { x: (inset.right - inset.left) / 2, y: (inset.bottom - inset.top) / 2 };
    const f = this.frame;
    if (!f || this.calm) {
      this.frame = want;
      this.shift = aim;
      return;
    }
    const pace = game.phase === 'play' ? 2.4 : 1.7;
    for (const k of ['x', 'y', 'span'] as const) f[k] = glide(f[k], want[k], dt, pace);
    this.shift = { x: glide(this.shift.x, aim.x, dt, pace), y: glide(this.shift.y, aim.y, dt, pace) };
  }

  // ---------- floor ----------
  private coat(game: Game, coat: Coat): HTMLCanvasElement {
    const key = coatKey(coat, game.arena) + coat.ground;
    let c = this.coats.get(key);
    if (!c) {
      this.marks ??= drawMarks(game.arena);
      c = document.createElement('canvas');
      c.width = this.marks.width;
      c.height = this.marks.height;
      const g = c.getContext('2d', { alpha: false })!;
      g.fillStyle = coat.ground;
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(this.marks, 0, 0);
      g.drawImage(drawWords(game.arena, coat), 0, 0);
      if (this.coats.size > 1) this.coats.delete(this.coats.keys().next().value!);
      this.coats.set(key, c);
    }
    return c;
  }

  /** Copies the new coat onto the floor cell by cell, as far as the crowd has got with it. */
  private layPaint(game: Game, paint: Repaint): void {
    const { width: w } = game.arena.grid;
    const plan = `${w}|${game.round}`;
    const key = `${plan}|${coatKey(paint.from, game.arena)}|${coatKey(paint.to, game.arena)}`;
    if (this.floorOf !== key) {
      if (this.floorOf && !this.floorOf.startsWith(`${w}|`)) {
        this.marks = null;
        this.coats.clear();
      }
      const under = this.coat(game, paint.from);
      if (!this.floor || this.floor.canvas.width !== under.width || this.floor.canvas.height !== under.height) {
        const c = document.createElement('canvas');
        c.width = under.width;
        c.height = under.height;
        this.floor = c.getContext('2d', { alpha: false })!;
      }
      this.floor.drawImage(under, 0, 0);
      this.laid = new Uint8Array(paint.level.length);
      this.floorOf = key;
    }
    const over = this.coat(game, paint.to);
    for (let c = 0; c < paint.level.length; c++) {
      if (this.laid[c] || paint.level[c] < 128) continue;
      this.laid[c] = 1;
      const [x, y] = [(c % w) * PX, Math.floor(c / w) * PX];
      this.floor!.drawImage(over, x, y, PX, PX, x, y, PX, PX);
    }
  }

  private onFloor(): void {
    const { u, ox, oy } = this.place();
    const r = this.ratio;
    this.g.setTransform(r * u, 0, 0, r * u * AWAY, r * ox, r * oy);
  }

  private onScreen(): void {
    this.g.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
  }

  private drawHatches(game: Game): void {
    const w = game.arena.grid.width;
    const wait = (cell: number) => this.thing('hatch', (cell % w) + 0.5, Math.floor(cell / w) + 0.5, 0);
    for (const task of game.sim.tasks.open) wait(task.pickup);
    for (const task of game.sim.tasks.active) if (task && !task.carrying) wait(task.pickup);
  }

  /** The clock line, your trail and your crosses, and the rings that say "this one is you". */
  private drawLines(game: Game, red: Pose, alpha: number, now: number): void {
    const { g } = this;
    const w = game.arena.grid.width;
    this.onFloor();
    const c = clockRect(game.arena.plaza);
    const all = 2 * (c.w + c.h);
    const left = Math.max(0, game.timeLeft - (game.phase === 'play' ? alpha / ROUND_STEPS : 0)) * all;
    g.lineJoin = 'miter';
    g.lineWidth = CLOCK;
    g.strokeStyle = tapeColor(game);
    if (left > 0.01) {
      g.setLineDash(left >= all ? [] : [left, all]);
      g.lineDashOffset = -(all - left);
      g.strokeRect(c.x, c.y, c.w, c.h);
      g.setLineDash([]);
    }
    if (game.phase === 'ready') {
      const t = this.calm ? 0.35 : (now % 1500) / 1500;
      g.globalAlpha = 1 - t;
      g.strokeStyle = RED;
      g.lineWidth = 0.12;
      g.beginPath();
      g.arc(red.x, red.y, 0.5 + t * 1.5, 0, 7);
      g.stroke();
      g.globalAlpha = 1;
      this.onScreen();
      return;
    }
    const { trail, crosses } = game;
    g.strokeStyle = RED;
    g.lineWidth = 0.17;
    g.beginPath();
    const last = game.phase === 'play' ? trail.length - 1 : trail.length;
    for (let i = 0; i < last; i++) g.lineTo((trail[i] % w) + 0.5, Math.floor(trail[i] / w) + 0.5);
    if (game.phase === 'play') g.lineTo(red.x, red.y);
    g.stroke();
    g.strokeStyle = INK;
    g.lineWidth = 0.13;
    g.beginPath();
    for (const cell of crosses) {
      const [x, y] = [(cell % w) + 0.5, Math.floor(cell / w) + 0.5];
      g.moveTo(x - 0.24, y - 0.24);
      g.lineTo(x + 0.24, y + 0.24);
      g.moveTo(x + 0.24, y - 0.24);
      g.lineTo(x - 0.24, y + 0.24);
    }
    g.stroke();
    this.onScreen();
  }

  private drawWall(x: number, y: number, w: number, d: number): void {
    const { u, ox, oy } = this.place();
    const high = 0.5 * UP * u;
    const [left, top] = [ox + x * u, oy + y * u * AWAY];
    this.g.fillStyle = WALL[1];
    this.g.fillRect(left, top + d * u * AWAY - high, w * u, high);
    this.g.fillStyle = WALL[0];
    this.g.fillRect(left, top - high, w * u, d * u * AWAY);
  }

  // ---------- stamps ----------
  private thing(name: Thing, x: number, y: number, up: number, wide = 1, tall = wide): void {
    const { u, ox, oy } = this.place();
    const k = u / S;
    const [w, h] = [THING.w * k * wide, THING.h * k * tall];
    this.g.drawImage(this.sheet, THINGS.indexOf(name) * THING.w, MOODS.length * ROBOT.h, THING.w, THING.h, ox + x * u - w / 2, oy + (y * AWAY - up * UP) * u - THING.foot * k * tall, w, h);
  }

  private robot(mood: Mood, p: Pose): void {
    const { u, ox, oy } = this.place();
    const k = u / S;
    const turn = ((Math.round((p.heading / (Math.PI * 2)) * TURNS) % TURNS) + TURNS) % TURNS;
    const [w, h] = [ROBOT.w * k * (1 + (1 - p.squash) * 0.35), ROBOT.h * k * p.squash];
    this.g.drawImage(this.sheet, turn * ROBOT.w, MOODS.indexOf(mood) * ROBOT.h, ROBOT.w, ROBOT.h, ox + p.x * u - w / 2, oy + (p.y * AWAY - p.up * UP) * u - ROBOT.foot * k * p.squash, w, h);
  }

  /** The sun stands to the lower left, so shadows fall up and to the right, further for higher things. */
  private drawShadow(x: number, y: number, up: number, size: number): void {
    const { u, ox, oy } = this.place();
    const w = size * u * 1.5;
    this.g.globalAlpha = 0.42 / (1 + up * 0.35);
    this.g.drawImage(this.shadow, ox + (x + 0.13 + up * 0.55) * u - w / 2, oy + (y - 0.1 - up * 0.42) * u * AWAY - (w * AWAY) / 2, w, w * AWAY);
    this.g.globalAlpha = 1;
  }

  private drawDesks(game: Game, now: number, near: boolean): void {
    const { width: w, height: h } = game.arena.grid;
    for (const cell of game.arena.layout.stations) {
      const [x, y] = [cell % w, Math.floor(cell / w)];
      const south = game.tall && y > h / 2;
      if (south !== near) continue;
      const [dx, dy] = game.tall ? [0, south ? 1 : -1] : [x < w / 2 ? -1 : 1, 0];
      const face = game.tall ? (south ? 'deskNorth' : 'deskSouth') : dx < 0 ? 'deskEast' : 'deskWest';
      const [px, py] = [x + 0.5 + dx * 0.95, y + 0.5 + dy * 0.95];
      const t = (now - (this.bumped.get(cell) ?? -1e9)) / 420;
      this.thing(face, px, py, 0);
      this.thing('parcel', px, py, 0.68 + (t < 1 && !this.calm ? Math.sin(t * Math.PI) * 0.55 : 0));
    }
  }

  /** Everything that stands up, from the back of the floor to the front. */
  private drawStanding(game: Game, poses: Pose[], now: number): void {
    const { sim } = game;
    const w = game.arena.grid.width;
    const n = sim.positions.length;
    if (sim.tasks.deliveries.length !== this.delivered) {
      this.delivered = sim.tasks.deliveries.length;
      for (let i = 0; i < n; i++) if (game.arena.layout.stations.includes(sim.positions[i])) this.bumped.set(sim.positions[i], now);
    }
    this.drawDesks(game, now, false);

    const { u } = this.place();
    const [x0, y0] = this.floorAt(-u, -u);
    const [x1, y1] = this.floorAt(this.size.w + u, this.size.h + u * 2);
    const items: { y: number; draw: () => void }[] = [];
    for (const [cell, at] of game.landedAt) {
      const [x, y] = [(cell % w) + 0.5, Math.floor(cell / w) + 0.5];
      const t = (now - at) / 280;
      const up = this.calm ? 0 : Math.max(0, 1 - t * t) * 7;
      const flat = this.calm || t < 1 ? 1 : 1 - 0.25 * Math.exp(-(t - 1) * 4) * Math.cos((t - 1) * 9);
      this.drawShadow(x, y, up, 1);
      this.drawShadow(x + 0.3, y - 0.2, up, 0.9);
      items.push({ y, draw: () => this.thing('crate', x, y, up, 2 - flat, flat) });
    }
    for (let i = 0; i < n; i++) {
      const p = poses[i];
      const carrying = !!sim.tasks.active[i]?.carrying;
      if (!carrying) this.lifted[i] = -1;
      else if (this.lifted[i] < 0) this.lifted[i] = now;
      if (p.x < x0 || p.x > x1 || p.y - p.up < y0 || p.y > y1) continue;
      this.drawShadow(p.x, p.y, p.up, 0.72);
      if (carrying) this.drawShadow(p.x + 0.26, p.y - 0.2, p.up, 0.6);
      const blink = (now / 1000 + i * 0.731) % 4.2 < 0.12;
      const mood: Mood = i === 0 ? (game.phase === 'over' ? 'lost' : 'hunt') : p.scared > 0.3 ? 'scared' : blink ? 'blink' : 'calm';
      items.push({
        y: p.y,
        draw: () => {
          // A pod sits a little behind the eyes, so it is drawn first when the robot faces you.
          const facing = Math.cos(p.heading) > 0.2;
          const pod = () => {
            const t = this.calm ? 1 : Math.min(1, (now - this.lifted[i]) / 340);
            this.thing('pod', p.x - Math.sin(p.heading) * 0.09, p.y - Math.cos(p.heading) * 0.09, p.up + CARRY * t + Math.sin(t * Math.PI) * 0.75, 0.4 + 0.6 * t);
          };
          this.robot(mood, p);
          if (carrying) pod();
          if (carrying && facing) this.face(mood, p);
          if (i === 0) this.flag(p, now, game.phase === 'over');
        },
      });
    }
    items.sort((a, b) => a.y - b.y);
    for (const item of items) item.draw();
  }

  /** The lower part of a robot once more, over the pod it carries: its eyes are in front of the shelf. */
  private face(mood: Mood, p: Pose): void {
    const { g } = this;
    const { u, ox, oy } = this.place();
    g.save();
    g.beginPath();
    g.rect(ox + (p.x - 0.5) * u, oy + (p.y * AWAY - (p.up + 0.44) * UP + 0.06) * u, u, u);
    g.clip();
    this.robot(mood, p);
    g.restore();
  }

  private flag(p: Pose, now: number, white: boolean): void {
    const { g } = this;
    const { u, ox, oy } = this.place();
    const at = (x: number, up: number): [number, number] => [ox + (p.x + x) * u, oy + ((p.y - 0.12 * Math.cos(p.heading)) * AWAY - (p.up + up) * UP) * u];
    const foot = -0.12 * Math.sin(p.heading);
    g.strokeStyle = INK;
    g.lineWidth = 0.045 * u;
    g.beginPath();
    g.moveTo(...at(foot, 0.38));
    g.lineTo(...at(foot, 1.36));
    g.stroke();
    const sway = (x: number) => (this.calm ? 0 : Math.sin(x * 8 - now / 90) * 0.12 * x);
    g.fillStyle = white ? '#ffffff' : INK;
    g.beginPath();
    for (let x = 0; x <= 0.7; x += 0.1) g.lineTo(...at(foot + x, 1.36 + sway(x)));
    for (let x = 0.7; x >= -0.01; x -= 0.1) g.lineTo(...at(foot + x, 0.88 + sway(x)));
    g.fill();
    if (white) return;
    g.strokeStyle = PAPER;
    g.beginPath();
    for (const [a, b] of [[0.25, 0.5], [0.5, 0.25]]) {
      g.moveTo(...at(foot + a, 1.24 + sway(a)));
      g.lineTo(...at(foot + b, 1.0 + sway(b)));
    }
    g.lineWidth = 0.06 * u;
    g.stroke();
  }

  private drawTags(game: Game, poses: Pose[], now: number): void {
    const says = game.says.filter((s) => now - s.at < 1100).map((s) => ({ ...s, dark: false }));
    const own = ownWord(game, now);
    if (own) says.push({ robot: 0, ...own, dark: true });
    const { u, ox, oy } = this.place();
    for (const say of says) {
      if (now <= say.at) continue;
      let tag = this.tags.get(say.word);
      if (!tag) this.tags.set(say.word, (tag = drawBubble(say.word, say.dark)));
      const p = poses[say.robot];
      const h = Math.max(30, 0.95 * u) * (this.calm ? 1 : Math.min(1, (now - say.at) / 120));
      const w = (tag.width / tag.height) * h;
      this.g.drawImage(tag, ox + p.x * u - w / 2, oy + (p.y * AWAY - (p.up + (say.robot === 0 ? 1.5 : 1)) * UP) * u - h, w, h);
    }
  }

  /** The same idea as in the 3D view: a coarser picture when frames take long, a finer one when they do not. */
  private adapt(dt: number): void {
    this.times.push(dt);
    if (this.times.length < 40) return;
    const typical = this.times.sort((a, b) => a - b)[20];
    this.times = [];
    const before = this.ratio;
    if (typical > 21) {
      if (this.smoothFor > 0) this.topRatio = Math.max(0.55, this.ratio - 0.1);
      this.ratio = Math.max(0.55, this.ratio * 0.82);
      this.smoothFor = 0;
    } else if (++this.smoothFor >= 5 && this.ratio < this.topRatio) {
      this.ratio = Math.min(this.topRatio, this.ratio * 1.15);
      this.smoothFor = 1;
    }
    if (before !== this.ratio) this.resize();
  }
}

/** A soft round shadow to stamp. */
function blur(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d')!;
  const soft = g.createRadialGradient(48, 48, 22, 48, 48, 46);
  soft.addColorStop(0, 'rgba(14,10,24,1)');
  soft.addColorStop(1, 'rgba(14,10,24,0)');
  g.fillStyle = soft;
  g.fillRect(0, 0, 96, 96);
  return c;
}
