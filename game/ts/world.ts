// The place: a sandy floor 13–15 m down with low sand waves, deepening into the blue away from the middle, and
// rock outcrops. The same height function shapes the mesh, keeps the fish off the bottom and places the cameras.
import {fbm2, clamp} from './util.js';

export interface RockSpec { x: number; z: number; r: number; h: number; seed: number; rot: number; }

export const ROCKS: RockSpec[] = [
  {x: 4.0, z: -6.0, r: 3.6, h: 3.0, seed: 1, rot: 0.3},
  {x: -7.5, z: -13.0, r: 2.7, h: 2.1, seed: 2, rot: 1.1},
  {x: 12.0, z: 2.5, r: 2.3, h: 1.6, seed: 3, rot: 2.0},
  {x: -3.2, z: 6.8, r: 1.4, h: 1.0, seed: 4, rot: 0.7},
  {x: -17.0, z: -3.0, r: 3.3, h: 2.4, seed: 5, rot: 2.6},
  {x: 19.0, z: -16.0, r: 4.4, h: 3.4, seed: 6, rot: 0.2},
  {x: -24.0, z: -24.0, r: 5.2, h: 3.8, seed: 7, rot: 1.9},
  {x: 30.0, z: 14.0, r: 4.2, h: 2.6, seed: 8, rot: 2.9},
  {x: 1.0, z: -31.0, r: 5.8, h: 4.2, seed: 9, rot: 0.9},
  {x: -36.0, z: 10.0, r: 4.6, h: 3.1, seed: 10, rot: 1.4},
  {x: 8.6, z: -1.6, r: 1.1, h: 0.8, seed: 12, rot: 0.5},
  {x: -10.5, z: 1.5, r: 1.6, h: 1.1, seed: 13, rot: 2.2},
];

export function terrainHeight(x: number, z: number): number {
  let h = -14.0;
  h += 1.25 * fbm2(x * 0.017 + 3.1, z * 0.017 - 1.7, 4, 11);
  const u = x * 0.8 + z * 0.6 + 7 * fbm2(x * 0.03, z * 0.03, 2, 5);
  h += 0.20 * Math.sin(u * 0.52) + 0.07 * Math.sin(u * 1.31 + 1.0);
  const r = Math.hypot(x - 2, z + 4);
  h -= Math.max(0, r - 36) * 0.075;
  for (const k of ROCKS) {
    const d2 = ((x - k.x) ** 2 + (z - k.z) ** 2) / (k.r * k.r * 3.0);
    h += 0.16 * k.h * Math.exp(-d2);
  }
  return h;
}

/** Precomputed heights (1 m grid) for the fish simulation. */
const GRID_HALF = 90, GRID_N = GRID_HALF * 2 + 1;
const grid = new Float32Array(GRID_N * GRID_N);
for (let j = 0; j < GRID_N; j++) for (let i = 0; i < GRID_N; i++) grid[j * GRID_N + i] = terrainHeight(i - GRID_HALF, j - GRID_HALF);

export function floorAt(x: number, z: number): number {
  const fx = clamp(x + GRID_HALF, 0, GRID_N - 1.001), fz = clamp(z + GRID_HALF, 0, GRID_N - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz), tx = fx - i, tz = fz - j;
  const a = grid[j * GRID_N + i], b = grid[j * GRID_N + i + 1], c = grid[(j + 1) * GRID_N + i], d = grid[(j + 1) * GRID_N + i + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

/** Top of the rocks (approximate ellipsoid) at x, z, or -Infinity outside every rock. */
export function rockTopAt(x: number, z: number): number {
  let top = -Infinity;
  for (const k of ROCKS) {
    const d2 = ((x - k.x) ** 2 + (z - k.z) ** 2) / (k.r * k.r);
    if (d2 < 1) top = Math.max(top, floorAt(k.x, k.z) - 0.3 * k.h + k.h * 1.25 * Math.sqrt(1 - d2));
  }
  return top;
}
