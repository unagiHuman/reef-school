// Small deterministic helpers: a seeded random generator and CPU value noise (used for the terrain, rocks and
// the initial placement of the fish). Everything is seeded so a capture at a fixed frame is repeatable.

export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed >>> 0) || 0x1234567; }
  /** xorshift32 in [0, 1). */
  next(): number {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  /** Roughly normal (sum of uniforms), mean 0, sd ~1. */
  gauss(): number { return (this.next() + this.next() + this.next() + this.next() - 2) * 1.7320508; }
}

function mix32(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca77);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae3d);
  return (h ^ (h >>> 16)) >>> 0;
}

export function hash2i(x: number, y: number, seed = 0): number {
  return mix32(Math.imul(x, 0x9e3779b1) ^ Math.imul(y + 0x632be5ab, 0x85ebca77) ^ seed) / 4294967296;
}

export function hash3i(x: number, y: number, z: number, seed = 0): number {
  return mix32(Math.imul(x, 0x9e3779b1) ^ Math.imul(y + 0x632be5ab, 0x85ebca77) ^ Math.imul(z + 0x1b873593, 0xcc9e2d51) ^ seed) / 4294967296;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 2D value noise in [0, 1]. */
export function vnoise2(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = fade(x - ix), fy = fade(y - iy);
  const a = hash2i(ix, iy, seed), b = hash2i(ix + 1, iy, seed), c = hash2i(ix, iy + 1, seed), d = hash2i(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** 3D value noise in [0, 1]. */
export function vnoise3(x: number, y: number, z: number, seed = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = fade(x - ix), fy = fade(y - iy), fz = fade(z - iz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c000 = hash3i(ix, iy, iz, seed), c100 = hash3i(ix + 1, iy, iz, seed);
  const c010 = hash3i(ix, iy + 1, iz, seed), c110 = hash3i(ix + 1, iy + 1, iz, seed);
  const c001 = hash3i(ix, iy, iz + 1, seed), c101 = hash3i(ix + 1, iy, iz + 1, seed);
  const c011 = hash3i(ix, iy + 1, iz + 1, seed), c111 = hash3i(ix + 1, iy + 1, iz + 1, seed);
  return l(l(l(c000, c100, fx), l(c010, c110, fx), fy), l(l(c001, c101, fx), l(c011, c111, fx), fy), fz);
}

/** fBm of 2D value noise, roughly in [-1, 1]. */
export function fbm2(x: number, y: number, octaves = 4, seed = 0): number {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * (vnoise2(x, y, seed + i * 101) * 2 - 1); n += a;
    x = x * 2.03 + 17.1; y = y * 2.03 - 9.7; a *= 0.5;
  }
  return s / n;
}

/** fBm of 3D value noise, roughly in [-1, 1]. */
export function fbm3(x: number, y: number, z: number, octaves = 4, seed = 0): number {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < octaves; i++) {
    s += a * (vnoise3(x, y, z, seed + i * 131) * 2 - 1); n += a;
    x = x * 2.07 + 5.3; y = y * 2.07 - 3.1; z = z * 2.07 + 11.7; a *= 0.5;
  }
  return s / n;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
