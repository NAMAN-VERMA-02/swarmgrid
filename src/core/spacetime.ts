import type { Grid } from './grid.ts';

/** What a single-robot search must respect: cells and moves other robots already claimed. */
export interface MoveRules {
  vertexFree(cell: number, time: number): boolean;
  /** False if moving from -> to between time-1 and time would swap places with someone. */
  edgeFree(from: number, to: number, time: number): boolean;
}

export const NO_RULES: MoveRules = { vertexFree: () => true, edgeFree: () => true };

export interface TimedPath {
  path: number[]; // path[t] = cell at time t; robot stays on the last cell afterward
  cost: number; // exact cost: arrival time, or window + remaining distance
}

/**
 * Reservation table for windowed planning: table[t * cells + cell] = robot id or -1.
 * A flat typed array beats a hash map here; we clear only the entries we set.
 */
export class Reservations implements MoveRules {
  private table: Int32Array;
  private touched: number[] = [];
  private cells: number;
  readonly window: number;

  constructor(cellCount: number, window: number) {
    this.cells = cellCount;
    this.window = window;
    this.table = new Int32Array((window + 1) * cellCount).fill(-1);
  }

  vertexFree(cell: number, time: number): boolean {
    return this.table[time * this.cells + cell] === -1;
  }

  edgeFree(from: number, to: number, time: number): boolean {
    const other = this.table[(time - 1) * this.cells + to];
    return other === -1 || this.table[time * this.cells + from] !== other;
  }

  /** Claims every (cell, t) on the path, holding the final cell until the window ends. */
  reservePath(path: number[], agent: number): void {
    for (let t = 0; t <= this.window; t++) {
      const index = t * this.cells + path[Math.min(t, path.length - 1)];
      this.table[index] = agent;
      this.touched.push(index);
    }
  }

  clear(): void {
    for (const index of this.touched) this.table[index] = -1;
    this.touched.length = 0;
  }
}

/** Binary min-heap over (key, value) pairs stored in parallel arrays. */
class MinHeap {
  private keys: number[] = [];
  private values: number[] = [];

  get size(): number {
    return this.keys.length;
  }

  clear(): void {
    this.keys.length = 0;
    this.values.length = 0;
  }

  push(key: number, value: number): void {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key);
    values.push(value);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      values[i] = values[parent];
      i = parent;
    }
    keys[i] = key;
    values[i] = value;
  }

  pop(): number {
    const { keys, values } = this;
    const top = values[0];
    const lastKey = keys.pop()!;
    const lastValue = values.pop()!;
    const n = keys.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= lastKey) break;
        keys[i] = keys[child];
        values[i] = values[child];
        i = child;
      }
      keys[i] = lastKey;
      values[i] = lastValue;
    }
    return top;
  }
}

/**
 * Windowed space-time A* (the low level of RHCR-style planners, Li et al. AAAI 2021).
 *
 * States are (cell, t) for t <= window. Every action costs 1, so g = t and a state is
 * final the first time it is reached. The search ends at either:
 *   - the goal, if the robot can then wait there until the window closes, or
 *   - any cell at t = window, scored as window + exact remaining distance.
 * Conflicts past the window are ignored; the plan is redone next step anyway.
 */
export class SpaceTimeSearch {
  private grid: Grid;
  private window: number;
  private visited: Uint8Array;
  private visitedList: number[] = [];
  private heap = new MinHeap();
  private nodeCell: number[] = [];
  private nodeTime: number[] = [];
  private nodeParent: number[] = [];
  expansionLimit: number;
  expansions = 0;

  constructor(grid: Grid, window: number, expansionLimit = 20000) {
    this.grid = grid;
    this.window = window;
    this.expansionLimit = expansionLimit;
    this.visited = new Uint8Array((window + 1) * grid.free.length);
  }

  find(start: number, goal: number, h: Uint16Array, rules: MoveRules): TimedPath | null {
    this.reset();
    const cells = this.grid.free.length;
    const neighbors = this.grid.neighbors;
    this.open(start, 0, -1, h[start]);
    this.markVisited(start);

    while (this.heap.size > 0) {
      const node = this.heap.pop();
      const cell = this.nodeCell[node];
      const t = this.nodeTime[node];
      if (t === this.window) return { path: this.trace(node), cost: t + h[cell] };
      if (cell === goal && this.canHoldUntilWindow(cell, t, rules)) return { path: this.trace(node), cost: t };
      if (++this.expansions > this.expansionLimit) return null;

      const t2 = t + 1;
      for (let k = 0; k <= 4; k++) {
        const to = k === 4 ? cell : neighbors[cell * 4 + k];
        if (to < 0) continue;
        const key = t2 * cells + to;
        if (this.visited[key]) continue;
        if (!rules.vertexFree(to, t2)) continue;
        if (to !== cell && !rules.edgeFree(cell, to, t2)) continue;
        this.markVisited(key);
        this.open(to, t2, node, t2 + h[to]);
      }
    }
    return null;
  }

  private canHoldUntilWindow(cell: number, t: number, rules: MoveRules): boolean {
    for (let tt = t + 1; tt <= this.window; tt++) if (!rules.vertexFree(cell, tt)) return false;
    return true;
  }

  private open(cell: number, t: number, parent: number, f: number): void {
    const id = this.nodeCell.length;
    this.nodeCell.push(cell);
    this.nodeTime.push(t);
    this.nodeParent.push(parent);
    // Tie-break equal f toward later t: deeper nodes are closer to finishing.
    this.heap.push(f * 1024 - t, id);
  }

  private markVisited(key: number): void {
    this.visited[key] = 1;
    this.visitedList.push(key);
  }

  private trace(node: number): number[] {
    const path: number[] = [];
    for (let n = node; n !== -1; n = this.nodeParent[n]) path.push(this.nodeCell[n]);
    return path.reverse();
  }

  private reset(): void {
    for (const key of this.visitedList) this.visited[key] = 0;
    this.visitedList.length = 0;
    this.heap.clear();
    this.nodeCell.length = 0;
    this.nodeTime.length = 0;
    this.nodeParent.length = 0;
    this.expansions = 0;
  }
}
