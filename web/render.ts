import type { Simulation } from '../src/core/sim.ts';

const TRAIL = 8; // remembered positions per robot

// The same warm daylight palette as style.css and the 3D view.
const COLORS = {
  floor: '#e6dccb', // sand
  shelf: '#a6c4a9', // sage racks
  shelfEdge: '#c4dbc6',
  wall: '#8c867c',
  aisleDot: 'rgba(90, 85, 77, 0.16)',
  station: '#1f9c7c',
  bay: '#5dd39a',
  robot: '#fff4e6', // cream shell; status shows in the outline
  outline: '#2e2a35',
  driving: '#e8664f', // coral
  carrying: '#1f9c7c',
  detour: '#6a4cc9',
  charging: '#5dd39a',
  pod: '#6ea4ea',
  path: '#e8664f',
  dropped: '#ff6b5e',
};

/**
 * Draws the warehouse floor on a 2D canvas.
 * The static map (shelves, stations) is drawn once into an offscreen layer; each
 * frame copies it and draws trails and robots, interpolating every robot between
 * its previous and current cell so motion stays smooth at any step rate.
 */
export class FloorRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private staticLayer = document.createElement('canvas');
  private sim!: Simulation;
  private cell = 1; // CSS pixels per grid cell
  private offsetX = 0;
  private offsetY = 0;
  private dpr = 1;
  private history: Int32Array[] = []; // history[k][robot] = cell k steps ago

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }

  setSimulation(sim: Simulation): void {
    this.sim = sim;
    this.history = [sim.positions.slice()];
    this.resize();
  }

  recordStep(): void {
    this.history.unshift(this.sim.positions.slice());
    if (this.history.length > TRAIL) this.history.pop();
  }

  resize(): void {
    if (!this.sim) return;
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const { width, height } = this.sim.grid;
    const pad = 24;
    this.cell = Math.min((box.width - pad * 2) / width, (box.height - pad * 2 - 30) / height);
    const cssW = Math.floor(this.cell * width);
    const cssH = Math.floor(this.cell * height);
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    this.canvas.width = Math.round(cssW * this.dpr);
    this.canvas.height = Math.round(cssH * this.dpr);
    this.redrawStatic();
  }

  redrawStatic(): void {
    const { grid, layout } = this.sim;
    const layer = this.staticLayer;
    layer.width = this.canvas.width;
    layer.height = this.canvas.height;
    const g = layer.getContext('2d')!;
    const s = this.cell * this.dpr;
    g.fillStyle = COLORS.floor;
    g.fillRect(0, 0, layer.width, layer.height);

    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const c = y * grid.width + x;
        if (grid.free[c]) {
          g.fillStyle = COLORS.aisleDot;
          g.fillRect((x + 0.5) * s - 0.6 * this.dpr, (y + 0.5) * s - 0.6 * this.dpr, 1.2 * this.dpr, 1.2 * this.dpr);
          continue;
        }
        const border = x === 0 || y === 0 || x === grid.width - 1 || y === grid.height - 1;
        g.fillStyle = border ? COLORS.wall : COLORS.shelf;
        g.fillRect(x * s, y * s, Math.ceil(s), Math.ceil(s));
        if (!border) {
          // Light top edge gives the shelf blocks a little height.
          g.fillStyle = COLORS.shelfEdge;
          g.fillRect(x * s, y * s, Math.ceil(s), Math.max(1, s * 0.12));
        }
      }
    }

    g.fillStyle = COLORS.dropped;
    for (const c of this.sim.droppedObstacles) {
      g.fillRect((c % grid.width) * s + s * 0.08, Math.floor(c / grid.width) * s + s * 0.08, s * 0.84, s * 0.84);
    }

    if (this.sim.power) {
      g.strokeStyle = COLORS.bay;
      g.lineWidth = Math.max(1, s * 0.1);
      for (const b of this.sim.bays) g.strokeRect((b % grid.width) * s + s * 0.15, Math.floor(b / grid.width) * s + s * 0.15, s * 0.7, s * 0.7);
    }

    g.strokeStyle = COLORS.station;
    g.lineWidth = Math.max(1, s * 0.12);
    for (const st of layout.stations) {
      const x = st % grid.width;
      const y = Math.floor(st / grid.width);
      g.strokeRect(x * s + s * 0.12, y * s + s * 0.12, s * 0.76, s * 0.76);
    }
  }

  /** progress: 0..1 through the current step's motion. */
  draw(progress: number, selected: number, path: number[] | null, now: number): void {
    const { ctx, sim } = this;
    const s = this.cell * this.dpr;
    const w = sim.grid.width;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.staticLayer, 0, 0);

    const ease = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
    const prev = sim.previous;
    const cur = sim.positions;
    const px = (c: number) => ((c % w) + 0.5) * s;
    const py = (c: number) => (Math.floor(c / w) + 0.5) * s;
    const robotX = (i: number) => px(prev[i]) + (px(cur[i]) - px(prev[i])) * ease;
    const robotY = (i: number) => py(prev[i]) + (py(cur[i]) - py(prev[i])) * ease;

    // Trails: one fading polyline per robot through its last few cells.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(1, s * 0.22);
    for (let i = 0; i < cur.length; i++) {
      ctx.strokeStyle = this.colorOf(i);
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      ctx.moveTo(robotX(i), robotY(i));
      for (let k = 1; k < this.history.length; k++) ctx.lineTo(px(this.history[k][i]), py(this.history[k][i]));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    if (path && selected >= 0) this.drawPath(path, selected, robotX(selected), robotY(selected), now);

    const radius = Math.max(1.5, s * 0.38);
    ctx.lineWidth = Math.max(1, s * 0.12);
    for (let i = 0; i < cur.length; i++) {
      const x = robotX(i);
      const y = robotY(i);
      // Cream body, status-coloured rim (a thin dark one when cells are too small to read colour).
      ctx.fillStyle = s > 4 ? COLORS.robot : this.colorOf(i);
      ctx.strokeStyle = this.colorOf(i);
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
      if (s > 4) ctx.stroke();
      if (sim.tasks.active[i]?.carrying && s > 6) {
        // The pod riding on top of the robot.
        ctx.fillStyle = COLORS.pod;
        ctx.fillRect(x - radius * 0.45, y - radius * 0.45, radius * 0.9, radius * 0.9);
      }
    }

    if (selected >= 0) {
      ctx.strokeStyle = COLORS.outline;
      ctx.lineWidth = Math.max(1.5, s * 0.12);
      ctx.beginPath();
      ctx.arc(robotX(selected), robotY(selected), radius + s * 0.3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawPath(path: number[], robot: number, fromX: number, fromY: number, now: number): void {
    const { ctx } = this;
    const s = this.cell * this.dpr;
    const w = this.sim.grid.width;
    const px = (c: number) => ((c % w) + 0.5) * s;
    const py = (c: number) => (Math.floor(c / w) + 0.5) * s;

    ctx.strokeStyle = COLORS.path;
    ctx.lineWidth = Math.max(1.5, s * 0.16);
    ctx.setLineDash([s * 0.5, s * 0.4]);
    ctx.lineDashOffset = -now / 40; // marching ants show direction of travel
    ctx.beginPath();
    ctx.moveTo(fromX, fromY);
    for (const c of path.slice(1)) ctx.lineTo(px(c), py(c));
    ctx.stroke();
    ctx.setLineDash([]);

    const goal = this.sim.goals[robot];
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    ctx.lineWidth = Math.max(1.5, s * 0.14);
    ctx.globalAlpha = 0.5 + 0.5 * pulse;
    ctx.beginPath();
    ctx.arc(px(goal), py(goal), s * (0.55 + 0.2 * pulse), 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private colorOf(robot: number): string {
    if (this.sim.power?.isCharging(robot, this.sim.positions)) return COLORS.charging;
    if (this.sim.monitor.isOnDetour(robot)) return COLORS.detour;
    return this.sim.tasks.active[robot]?.carrying ? COLORS.carrying : COLORS.driving;
  }

  cellAtPixel(x: number, y: number): number {
    const gx = Math.floor(x / this.cell);
    const gy = Math.floor(y / this.cell);
    const { width, height } = this.sim.grid;
    if (gx < 0 || gy < 0 || gx >= width || gy >= height) return -1;
    return gy * width + gx;
  }

  /** Nearest robot within ~1.5 cells of the click, or -1. */
  robotAtPixel(x: number, y: number): number {
    const w = this.sim.grid.width;
    let best = -1;
    let bestD = (1.5 * this.cell) ** 2;
    this.sim.positions.forEach((c, i) => {
      const dx = ((c % w) + 0.5) * this.cell - x;
      const dy = (Math.floor(c / w) + 0.5) * this.cell - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }
}
