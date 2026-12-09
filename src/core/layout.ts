import type { Grid } from './grid.ts';
import { freeCells, xOf, yOf } from './grid.ts';

/**
 * Where the warehouse work happens.
 * - pods: storage spots, i.e. free aisle cells next to a shelf block. A robot drives
 *   here to lift the pod.
 * - stations: picking stations along the left and right walls, where pods are brought.
 */
export interface Layout {
  pods: number[];
  stations: number[];
}

export function warehouseLayout(grid: Grid): Layout {
  const { width, height } = grid;
  const isShelf = (x: number, y: number) =>
    x > 0 && y > 0 && x < width - 1 && y < height - 1 && !grid.free[y * width + x];

  const free = freeCells(grid);
  const pods = free.filter((c) => {
    const x = xOf(grid, c);
    const y = yOf(grid, c);
    return isShelf(x, y - 1) || isShelf(x, y + 1) || isShelf(x - 1, y) || isShelf(x + 1, y);
  });

  // Stations sit on the outermost free columns, one every four rows.
  const minX = Math.min(...free.map((c) => xOf(grid, c)));
  const maxX = Math.max(...free.map((c) => xOf(grid, c)));
  let stations = free.filter((c) => (xOf(grid, c) === minX || xOf(grid, c) === maxX) && yOf(grid, c) % 4 === 2);
  if (stations.length === 0) stations = free.filter((c) => xOf(grid, c) === minX);

  const stationSet = new Set(stations);
  const podCells = pods.filter((c) => !stationSet.has(c));
  return { pods: podCells.length > 0 ? podCells : free.filter((c) => !stationSet.has(c)), stations };
}
