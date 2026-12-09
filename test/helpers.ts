import { readFileSync } from 'node:fs';
import type { Grid } from '../src/core/grid.ts';
import { parseMovingAIMap } from '../src/core/grid.ts';

export function loadMap(name: string): Grid {
  return parseMovingAIMap(readFileSync(new URL(`../maps/${name}.map`, import.meta.url), 'utf8'));
}

/** A small warehouse-like grid: shelf blocks with aisles, open columns at both sides. */
export const MINI_WAREHOUSE = [
  '@@@@@@@@@@@@@@@@',
  '@..............@',
  '@...@@@.@@@....@',
  '@..............@',
  '@...@@@.@@@....@',
  '@..............@',
  '@...@@@.@@@....@',
  '@..............@',
  '@@@@@@@@@@@@@@@@',
];
