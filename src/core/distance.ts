import type { Grid } from './grid.ts';

/** Marker for cells that cannot reach the goal at all. */
export const UNREACHABLE = 0xffff;

/** Breadth-first search outward from `goal`: exact shortest-path distance for every cell. */
export function bfsFrom(grid: Grid, goal: number, queue: Int32Array): Uint16Array {
  const dist = new Uint16Array(grid.free.length).fill(UNREACHABLE);
  if (!grid.free[goal]) return dist;
  dist[goal] = 0;
  queue[0] = goal;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const c = queue[head++];
    const next = dist[c] + 1;
    for (let k = 0; k < 4; k++) {
      const n = grid.neighbors[c * 4 + k];
      if (n >= 0 && dist[n] === UNREACHABLE) {
        dist[n] = next;
        queue[tail++] = n;
      }
    }
  }
  return dist;
}

/**
 * One distance map per goal cell, kept in an LRU cache.
 * PIBT and the A* heuristic both read `dist[goal][cell]`, so a cached map turns the
 * heuristic into a single array read. The cache is capped by bytes, not count,
 * because a map on the 321x123 warehouse is 79 KB.
 */
export class DistanceCache {
  private grid: Grid;
  private maps = new Map<number, { dist: Uint16Array; lastUsed: number }>();
  private clock = 0;
  private queue: Int32Array;
  private capacity: number;
  private gridVersion: number;
  misses = 0;

  constructor(grid: Grid, budgetBytes = 64 * 1024 * 1024) {
    this.grid = grid;
    this.queue = new Int32Array(grid.free.length);
    this.capacity = Math.max(64, Math.floor(budgetBytes / (grid.free.length * 2)));
    this.gridVersion = grid.version;
  }

  get(goal: number): Uint16Array {
    if (this.gridVersion !== this.grid.version) this.clear();
    const hit = this.maps.get(goal);
    if (hit) {
      hit.lastUsed = ++this.clock; // a stamp, not a re-insert: hits happen ~1500 times per step
      return hit.dist;
    }
    this.misses++;
    if (this.maps.size >= this.capacity) this.evictLeastRecent();
    const dist = bfsFrom(this.grid, goal, this.queue);
    this.maps.set(goal, { dist, lastUsed: ++this.clock });
    return dist;
  }

  private evictLeastRecent(): void {
    let oldest = -1;
    let oldestStamp = Infinity;
    for (const [goal, entry] of this.maps) {
      if (entry.lastUsed < oldestStamp) {
        oldestStamp = entry.lastUsed;
        oldest = goal;
      }
    }
    this.maps.delete(oldest);
  }

  clear(): void {
    this.maps.clear();
    this.gridVersion = this.grid.version;
  }
}

/** Follows the distance gradient from `from` toward `goal`. Used to draw a robot's intended route. */
export function greedyRoute(grid: Grid, dist: Uint16Array, from: number, maxLength: number): number[] {
  const route = [from];
  let at = from;
  while (dist[at] > 0 && dist[at] !== UNREACHABLE && route.length <= maxLength) {
    let best = at;
    for (let k = 0; k < 4; k++) {
      const n = grid.neighbors[at * 4 + k];
      if (n >= 0 && dist[n] < dist[best]) best = n;
    }
    if (best === at) break;
    route.push(best);
    at = best;
  }
  return route;
}
