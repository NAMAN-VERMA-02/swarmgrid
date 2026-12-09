import type { Grid } from './grid.ts';

/**
 * Checks one timestep of joint motion. Throws on:
 *  - a robot jumping to a non-adjacent or blocked cell,
 *  - a vertex conflict (two robots in one cell),
 *  - an edge conflict (two robots swapping cells).
 * The simulation runs this on every step, so "no collisions" is enforced, not hoped for.
 */
export function assertValidStep(grid: Grid, before: Int32Array, after: Int32Array): void {
  if (before.length !== after.length) throw new Error('planner returned the wrong number of positions');
  // Typed arrays indexed by cell: this runs every step, so avoid hash maps.
  const cells = grid.free.length;
  const robotBefore = new Int32Array(cells).fill(-1);
  for (let i = 0; i < before.length; i++) robotBefore[before[i]] = i;

  const taken = new Int32Array(cells).fill(-1);
  for (let i = 0; i < after.length; i++) {
    const from = before[i];
    const to = after[i];
    if (!grid.free[to] && to !== from) throw new Error(`robot ${i} moved into blocked cell ${to}`);
    if (to !== from && !isNeighbor(grid, from, to)) throw new Error(`robot ${i} jumped from ${from} to ${to}`);

    const other = taken[to];
    if (other !== -1) throw new Error(`vertex conflict: robots ${other} and ${i} both at cell ${to}`);
    taken[to] = i;

    const occupant = robotBefore[to];
    if (to !== from && occupant !== -1 && after[occupant] === from) {
      throw new Error(`edge conflict: robots ${i} and ${occupant} swapped cells ${from} and ${to}`);
    }
  }
}

function isNeighbor(grid: Grid, a: number, b: number): boolean {
  for (let k = 0; k < 4; k++) if (grid.neighbors[a * 4 + k] === b) return true;
  return false;
}
