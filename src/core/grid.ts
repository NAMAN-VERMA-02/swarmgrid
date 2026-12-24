/**
 * A 4-connected grid. Cells are numbered row-major: id = y * width + x.
 * Neighbor lists are precomputed into a flat array (4 slots per cell, -1 = none)
 * so the planners never allocate while expanding a cell.
 */
export interface Grid {
  width: number;
  height: number;
  free: Uint8Array; // 1 = robots may stand here
  neighbors: Int32Array; // 4 slots per cell
  version: number; // bumped whenever an obstacle is added, so caches can notice
}

const STEPS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

export function cellAt(grid: Grid, x: number, y: number): number {
  return y * grid.width + x;
}

export function xOf(grid: Grid, cell: number): number {
  return cell % grid.width;
}

export function yOf(grid: Grid, cell: number): number {
  return Math.floor(cell / grid.width);
}

export function manhattan(grid: Grid, a: number, b: number): number {
  return Math.abs(xOf(grid, a) - xOf(grid, b)) + Math.abs(yOf(grid, a) - yOf(grid, b));
}

export function freeCells(grid: Grid): number[] {
  const cells: number[] = [];
  for (let c = 0; c < grid.free.length; c++) if (grid.free[c]) cells.push(c);
  return cells;
}

/** Fills the neighbor table from the free mask. Cheap enough (~40k cells) to redo on every edit. */
export function rebuildNeighbors(grid: Grid): void {
  const { width, height, free, neighbors } = grid;
  neighbors.fill(-1);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = y * width + x;
      if (!free[c]) continue;
      for (let k = 0; k < 4; k++) {
        const nx = x + STEPS[k][0];
        const ny = y + STEPS[k][1];
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const n = ny * width + nx;
        if (free[n]) neighbors[c * 4 + k] = n;
      }
    }
  }
}

export function makeGrid(width: number, height: number, free: Uint8Array): Grid {
  const grid: Grid = { width, height, free, neighbors: new Int32Array(width * height * 4), version: 0 };
  rebuildNeighbors(grid);
  return grid;
}

/**
 * Parses a MovingAI .map file (https://movingai.com/benchmarks/formats.html).
 * '.', 'G' and 'S' are passable; everything else ('@', 'T', 'O', 'W') is blocked.
 */
export function parseMovingAIMap(text: string): Grid {
  const lines = text.split(/\r?\n/);
  const header = (key: string) => {
    const line = lines.find((l) => l.startsWith(key + ' '));
    const value = line ? Number(line.split(/\s+/)[1]) : NaN;
    if (!Number.isInteger(value) || value <= 0) throw new Error(`map header is missing a valid "${key}"`);
    return value;
  };
  const height = header('height');
  const width = header('width');
  const start = lines.indexOf('map') + 1;
  if (start === 0) throw new Error('map file has no "map" line');

  const free = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = lines[start + y];
    if (row === undefined || row.length < width) throw new Error(`map row ${y} is shorter than width ${width}`);
    for (let x = 0; x < width; x++) {
      const ch = row[x];
      free[y * width + x] = ch === '.' || ch === 'G' || ch === 'S' ? 1 : 0;
    }
  }
  return makeGrid(width, height, free);
}

/** Small hand-written grids for tests: '.' is free, anything else is a wall. */
export function gridFromRows(rows: string[]): Grid {
  const height = rows.length;
  const width = rows[0].length;
  const free = new Uint8Array(width * height);
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) free[y * width + x] = row[x] === '.' ? 1 : 0;
  });
  return makeGrid(width, height, free);
}

/** Turns a free cell into a wall (the UI's "drop an obstacle"). */
export function blockCell(grid: Grid, cell: number): void {
  grid.free[cell] = 0;
  rebuildNeighbors(grid);
  grid.version++;
}

/** Undoes blockCell: the wall is gone and the cell can be driven on again. */
export function clearCell(grid: Grid, cell: number): void {
  grid.free[cell] = 1;
  rebuildNeighbors(grid);
  grid.version++;
}
