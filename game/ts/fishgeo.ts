// Procedural fish meshes. Local space: x forward (snout at +0.5, caudal fork at -0.5: fork length 1), y up, z the
// fish's right side. Body = lofted cross-sections along dorsal/ventral/width profiles; fins are thin sheets with their
// own coordinates for rays and edges. Attributes:
//   aBody  = (s, hv|t, part, r): s from snout (0) to fork (1); hv normalized height on the body (-1 belly .. 1 back) or
//            t across a fin; part 0 body, 1 caudal, 2 dorsal/anal, 3 paired fins; r from fin base (0) to edge (1)
//   aExtra = (c, h): centre and half height of the body section at s (for markings placed in body proportions)
import * as THREE from 'three';
import {fbm2} from './util.js';

type Pts = [number, number][];
function curve(pts: Pts): (s: number) => number {
  return (s: number) => {
    if (s <= pts[0][0]) return pts[0][1];
    const n = pts.length;
    if (s >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (s > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, n - 1)];
    const t = (s - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]) * (p2[0] - p1[0]);
    const m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]) * (p2[0] - p1[0]);
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2;
  };
}

export interface FishShape {
  top: Pts; bottom: Pts; width: Pts;
  sEnd: number;                         // end of the peduncle, where the caudal fin starts
  tail: {upper: [number, number]; lower: [number, number]; notch: number; base: number};
  dorsal1: {s0: number; s1: number; h: number};
  dorsal2: {s0: number; s1: number; hFront: number; hBack: number};
  anal: {s0: number; s1: number; hFront: number; hBack: number};
  pectoral: {s: number; hv: number; len: number; wid: number};
  pelvic: {s: number; len: number};
  eye: {s: number; hv: number; r: number};
  mouth: {len: number; drop: number};   // jaw line from the snout tip, down-back to the end of the upper jaw bone
  opercle: number;                      // the gill cover's rear margin at mid height (s)
  scute: {s0: number; band: number; step: number};   // scutes along the straight lateral line: start, half height, spacing
}

/** Bigeye trevally / jack: deep, compressed body, blunt head, very thin peduncle, deeply forked tail. */
export const TREVALLY: FishShape = {
  // J19b: the jack's blunt head: the forehead rises steeply from the snout and rounds over into the nape
  top: [[0, 0.008], [0.01, 0.024], [0.02, 0.038], [0.05, 0.074], [0.09, 0.113], [0.14, 0.148], [0.2, 0.177], [0.27, 0.197], [0.34, 0.204],
    [0.42, 0.194], [0.5, 0.173], [0.58, 0.142], [0.66, 0.104], [0.74, 0.063], [0.8, 0.038], [0.86, 0.029]],
  bottom: [[0, -0.016], [0.02, -0.04], [0.05, -0.07], [0.09, -0.1], [0.14, -0.127], [0.2, -0.149], [0.27, -0.161],
    [0.34, -0.164], [0.42, -0.157], [0.5, -0.143], [0.58, -0.119], [0.66, -0.088], [0.74, -0.054], [0.8, -0.033], [0.86, -0.026]],
  width: [[0, 0.003], [0.02, 0.016], [0.05, 0.03], [0.1, 0.045], [0.18, 0.058], [0.28, 0.063], [0.4, 0.059], [0.52, 0.05],
    [0.64, 0.037], [0.74, 0.026], [0.8, 0.021], [0.86, 0.02]],
  sEnd: 0.86,
  tail: {upper: [-0.675, 0.215], lower: [-0.655, -0.2], notch: -0.505, base: 0.03},
  dorsal1: {s0: 0.30, s1: 0.42, h: 0.055},
  dorsal2: {s0: 0.445, s1: 0.835, hFront: 0.115, hBack: 0.02},
  anal: {s0: 0.53, s1: 0.835, hFront: 0.092, hBack: 0.018},
  pectoral: {s: 0.255, hv: -0.28, len: 0.31, wid: 0.045},
  pelvic: {s: 0.29, len: 0.085},
  eye: {s: 0.09, hv: 0.31, r: 0.035},   // J19b/c: big (about a quarter of the head) and high, close under the forehead
  mouth: {len: 0.104, drop: 0.058}, opercle: 0.258, scute: {s0: 0.55, band: 0.0135, step: 0.0145},
};

/** Bigeye scad: slender spindle body, big eye, forked tail. */
export const SCAD: FishShape = {
  top: [[0, 0], [0.03, 0.036], [0.08, 0.068], [0.15, 0.094], [0.25, 0.11], [0.35, 0.114], [0.45, 0.108], [0.55, 0.093],
    [0.65, 0.07], [0.75, 0.046], [0.83, 0.027], [0.88, 0.022]],
  bottom: [[0, -0.01], [0.03, -0.033], [0.08, -0.059], [0.15, -0.08], [0.25, -0.095], [0.35, -0.1], [0.45, -0.096],
    [0.55, -0.084], [0.65, -0.064], [0.75, -0.041], [0.83, -0.024], [0.88, -0.02]],
  width: [[0, 0.004], [0.03, 0.026], [0.1, 0.05], [0.25, 0.061], [0.45, 0.057], [0.65, 0.04], [0.8, 0.023], [0.88, 0.016]],
  sEnd: 0.88,
  tail: {upper: [-0.645, 0.185], lower: [-0.635, -0.175], notch: -0.51, base: 0.022},
  dorsal1: {s0: 0.3, s1: 0.43, h: 0.07},
  dorsal2: {s0: 0.47, s1: 0.8, hFront: 0.06, hBack: 0.022},
  anal: {s0: 0.56, s1: 0.8, hFront: 0.05, hBack: 0.018},
  pectoral: {s: 0.24, hv: -0.25, len: 0.17, wid: 0.03},
  pelvic: {s: 0.3, len: 0.06},
  eye: {s: 0.068, hv: 0.3, r: 0.046},
  mouth: {len: 0.06, drop: 0.028}, opercle: 0.232, scute: {s0: 0.6, band: 0.0075, step: 0.0085},
};

/** head: J19c: the head (eye socket and eyeball, jaws and lips, gill cover plate) and the scutes are built as shape;
 *  the rings crowd onto the head and the scutes. eye: segments of the eyeball (0: no eyeball, the shader paints it). */
export interface FishDetail { rings: number; around: number; fin: number; fins: boolean; head?: boolean; eye?: number; }

/** The jaw line (x0, y0, x1, y1) in local coordinates: the gape runs from the snout tip down-back. */
export function mouthLine(shape: FishShape): [number, number, number, number] {
  const x0 = 0.497, y0 = (shape.top[0][1] + shape.bottom[0][1]) / 2 - 0.004;
  return [x0, y0, x0 - shape.mouth.len, y0 - shape.mouth.drop];
}
const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1); return t * t * (3 - 2 * t); };

class Builder {
  pos: number[] = []; body: number[] = []; extra: number[] = []; geo: number[] = []; idx: number[] = [];
  v(x: number, y: number, z: number, s: number, hv: number, part: number, r: number, c: number, h: number, ao = 0, mouth = 0): number {
    this.pos.push(x, y, z); this.body.push(s, hv, part, r); this.extra.push(c, h); this.geo.push(ao, mouth);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  /** A sheet from a grid of points P(i, j), i across (0..nu), j base->edge (0..nv). */
  sheet(nu: number, nv: number, P: (u: number, v: number) => [number, number, number], s: (u: number, v: number) => number,
    part: number, tAt: (u: number) => number, ch: (s: number) => [number, number]): void {
    const base = this.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, p = P(u, v), ss = s(u, v), [c, h] = ch(ss);
      this.v(p[0], p[1], p[2], ss, tAt(u), part, v, c, h);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      this.tri(a, b, c); this.tri(b, d, c);
    }
  }
}

export function buildFish(shape: FishShape, det: FishDetail): THREE.BufferGeometry {
  const top = curve(shape.top), bot = curve(shape.bottom), wid = curve(shape.width);
  const cen = (s: number) => (top(s) + bot(s)) / 2, half = (s: number) => (top(s) - bot(s)) / 2;
  const ch = (s: number): [number, number] => [cen(Math.min(s, shape.sEnd)), Math.max(half(Math.min(s, shape.sEnd)), 0.01)];
  const B = new Builder();
  const R = det.rings, A = det.around;
  const eyeX = 0.5 - shape.eye.s, eyeY = cen(shape.eye.s) + half(shape.eye.s) * shape.eye.hv, eyeR = shape.eye.r;

  // ---- body ----
  const head = det.head ?? false;
  // ring positions: evenly spread in s^1.25, or (head) crowded onto the head and along the scutes
  const ringS: number[] = [];
  if (!head) {
    for (let i = 0; i <= R; i++) ringS.push(0.004 + (shape.sEnd - 0.004) * Math.pow(i / R, 1.25));
  } else {
    const rho = (s: number) => 1 + 3.2 * (1 - smooth(0.29, 0.35, s)) + 2.0 * Math.exp(-Math.pow(s / 0.025, 2)) + 1.8 * smooth(0.52, 0.57, s);
    const N = 6000, cum: number[] = [0];
    for (let i = 1; i <= N; i++) { const s = 0.004 + (shape.sEnd - 0.004) * (i - 0.5) / N; cum.push(cum[i - 1] + rho(s)); }
    for (let i = 0, j = 0; i <= R; i++) {
      const target = cum[N] * i / R;
      while (j < N - 1 && cum[j + 1] < target) j++;
      const f = (target - cum[j]) / Math.max(cum[j + 1] - cum[j], 1e-9);
      ringS.push(0.004 + (shape.sEnd - 0.004) * Math.min((j + f) / N, 1));
    }
  }
  const [mx0, my0, mx1, my1] = mouthLine(shape);
  const mab = [mx1 - mx0, my1 - my0], mlen2 = mab[0] * mab[0] + mab[1] * mab[1], mnl = Math.sqrt(mlen2);
  const mn = [mab[1] / mnl, -mab[0] / mnl];   // perpendicular to the jaw line, toward the upper jaw
  // scute index along the lateral line: plates grow from the front toward the peduncle (spacing and height)
  const sc0 = shape.scute.s0, scSize = (s: number) => 0.12 + 0.88 * smooth(0.58, 0.82, s) - 0.2 * smooth(0.85, 0.89, s);
  const scU: number[] = [0];
  for (let i = 1; i <= 400; i++) { const s = sc0 + (shape.sEnd - sc0) * (i - 0.5) / 400; scU.push(scU[i - 1] + (shape.sEnd - sc0) / 400 / (shape.scute.step * (0.7 + 0.5 * scSize(s)))); }
  const scuteU = (s: number) => { const f = (s - sc0) / (shape.sEnd - sc0) * 400; const i = Math.min(Math.max(Math.floor(f), 0), 399); return scU[i] + (scU[i + 1] - scU[i]) * (f - i); };
  /** Shape of the head and scutes at a point of the skin: offset along the outward normal, forward shift, crevice
   *  darkness (ao) and the inside of the mouth. Local units (fork length 1). */
  const eyeS = shape.eye.s;
  const headShape = (x: number, y: number, s: number, hv: number, c: number, h: number): [number, number, number, number] => {
    let dn = 0, dx = 0, ao = 0, mouth = 0;
    // eye socket: the skin dips under the eyeball, with a raised bony rim around it
    const de = Math.hypot(x - eyeX, y - eyeY) / eyeR;
    dn += -0.011 * smooth(1.02, 0.8, de) + 0.0022 * Math.exp(-Math.pow((de - 1.15) / 0.14, 2));
    ao = Math.max(ao, 0.3 * smooth(1.16, 0.95, de));
    // jaws: the gape is a groove between two thick lips; the upper jaw bone (maxilla) is a plate above it that widens
    // back to below the eye, standing a step above the cheek; the lower jaw juts a little ahead of the upper
    const tx = x - mx0, ty = y - my0;
    const ta = (tx * mab[0] + ty * mab[1]) / mlen2, dm = tx * mn[0] + ty * mn[1];
    const along = smooth(-0.25, 0.0, ta) * smooth(1.07, 0.98, ta);
    dn += along * (-0.0035 * Math.exp(-Math.pow(dm / 0.0026, 2))
      + 0.0006 * Math.exp(-Math.pow((dm - 0.0045) / 0.0025, 2)) * (1 - 0.5 * Math.max(ta, 0))
      + 0.0008 * Math.exp(-Math.pow((dm + 0.0048) / 0.003, 2)));
    mouth = along * Math.exp(-Math.pow(dm / 0.0024, 2));
    const wM = 0.006 + 0.014 * Math.max(ta, 0) * Math.max(ta, 0);
    const onM = smooth(0.12, 0.3, ta) * smooth(1.08, 1.0, ta);
    dn += 0.0028 * smooth(0.002, 0.006, dm) * smooth(wM + 0.0012, wM - 0.0012, dm) * onM;
    ao = Math.max(ao, 0.45 * Math.exp(-Math.pow((dm - wM - 0.0012) / 0.0016, 2)) * onM, 0.6 * mouth);
    dx += 0.005 * (1 - smooth(0.0, 0.05, s)) * smooth(0.0, -0.01, dm);
    // the gape's rear corner shades the lower jaw just below it (the jaws part there)
    ao = Math.max(ao, 0.35 * Math.exp(-Math.pow((dm + 0.006) / 0.004, 2)) * smooth(0.35, 0.75, ta) * along);
    // gill cover: a convex bony plate standing off the body; its rear margin overhangs the flank (a step with a
    // shadow under it); the preopercle is a shallow groove in front of it
    // the margin is ragged, not a clean arc
    const sop = shape.opercle - 0.055 * hv * hv + 0.006 * (fbm2(hv * 4.0, 1.3, 3, 7) - 0.5) + 0.002 * (fbm2(hv * 19.0, 4.1, 2, 9) - 0.5);
    const vert = smooth(0.92, 0.62, Math.abs(hv));
    const plate = smooth(sop - 0.16, sop - 0.08, s) * smooth(sop + 0.0015, sop - 0.0035, s) * vert;
    dn += plate * (0.0042 + 0.0018 * Math.sin(Math.PI * Math.min(Math.max((s - sop + 0.16) / 0.16, 0), 1)));
    ao = Math.max(ao, 0.55 * Math.exp(-Math.pow((s - sop - 0.0035) / 0.0035, 2)) * vert);
    // the head is bone under thin skin: low lumps and crumpled folds (strongest on the gill cover), so it does not
    // reflect like a smooth cone
    // (the forehead and snout stay smooth; the cheek behind and below the eye and the gill cover are crumpled)
    const headK = smooth(sop + 0.004, sop - 0.006, s) * smooth(eyeS - 0.01, eyeS + 0.04, s) * smooth(0.75, 0.4, hv);
    // the gill cover's bone is finely ridged, the ridges fanning out from its upper front corner (as in the photos),
    // broken into short lengths; low lumps under it
    const px = s - (sop - 0.12), py = hv - 0.45;
    const fan = Math.atan2(py, px), rr = Math.hypot(px, py * 0.35);
    const ridge = Math.sin(fan * 46 + 3.0 * fbm2(rr * 30, fan * 3, 2, 13)) * smooth(0.25, 0.6, fbm2(rr * 60, fan * 9, 2, 17));
    dn += headK * (0.0011 * (fbm2(x * 55, y * 55, 3, 3) - 0.5) + plate * (0.0005 * ridge + 0.0007 * (fbm2(x * 140 + 5, y * 110, 3, 5) - 0.5)));
    const spre = sop - 0.07 + 0.03 * hv * hv;
    dn -= 0.0009 * Math.exp(-Math.pow((s - spre) / 0.003, 2)) * smooth(-0.8, -0.7, hv) * smooth(0.6, 0.5, hv) * smooth(0.3, 0.6, fbm2(hv * 6, 2.2, 2, 11));
    // scutes: keeled bony plates along the straight rear lateral line, each overlapping the next, rising to a spine
    // at its rear edge; they grow toward the peduncle
    if (s > sc0 - 0.01) {
      const hll = 0.03 + 0.45 * smooth(0.62, 0.32, s) * smooth(0.19, 0.31, s);
      const yb = (y - (c + h * hll)) / shape.scute.band;
      if (Math.abs(yb) < 1.2) {
        const zone = smooth(sc0 - 0.01, sc0 + 0.02, s), sz = scSize(s) * zone;
        const u = scuteU(Math.max(s, sc0)), fu = u + 0.4 * Math.abs(yb) - Math.floor(u + 0.4 * Math.abs(yb));
        const shield = smooth(1.05, 0.72, Math.abs(yb));
        // (each plate a little different, so the row is not a zipper)
        const pj = 0.8 + 0.4 * (Math.sin(Math.floor(u + 0.4 * Math.abs(yb)) * 12.9898) * 43758.5453 % 1 + 1) % 1;
        dn += sz * pj * (shield * 0.0022 * (0.35 + 0.65 * fu) + 0.0024 * Math.exp(-yb * yb * 16) * (0.25 + 0.75 * fu * fu));
        ao = Math.max(ao, 0.2 * sz * smooth(0.14, 0.0, fu) * shield * zone);
      }
    }
    return [dn, dx, ao, mouth];
  };

  const tip = B.v(0.5 + 0.004 + (head ? 0.002 : 0), cen(0), 0, -0.004, 0, 0, 0, cen(0), 0.01, 0, head ? 1 : 0);
  const ringStart: number[] = [];
  const sec = (th: number, c: number, h: number, w: number): [number, number] => {
    const ct = Math.cos(th), st = Math.sin(th);
    return [c + h * st, w * Math.sign(ct) * Math.pow(Math.abs(ct), 0.8) * (1 - 0.2 * st)];
  };
  for (let i = 0; i <= R; i++) {
    const s = ringS[i];
    const c = cen(s), h = half(s), w = wid(s);
    ringStart.push(B.pos.length / 3);
    for (let k = 0; k < A; k++) {
      const th = k / A * Math.PI * 2;
      const st = Math.sin(th);
      let [y, z] = sec(th, c, h, w);
      let x = 0.5 - s, ao = 0, mouth = 0;
      if (head) {
        const [ya, za] = sec(th - 1e-3, c, h, w), [yb2, zb] = sec(th + 1e-3, c, h, w);
        let ny = zb - za, nz = -(yb2 - ya);
        const nl = Math.hypot(ny, nz) || 1; ny /= nl; nz /= nl;
        if (ny * (y - c) + nz * z < 0) { ny = -ny; nz = -nz; }
        const hs = headShape(x, y, s, st, c, h);
        y += ny * hs[0]; z += nz * hs[0]; x += hs[1]; ao = hs[2]; mouth = hs[3];
      }
      B.v(x, y, z, s, st, 0, 0, c, h, ao, mouth);
    }
  }
  for (let k = 0; k < A; k++) B.tri(tip, ringStart[0] + (k + 1) % A, ringStart[0] + k);
  for (let i = 0; i < R; i++) for (let k = 0; k < A; k++) {
    const a = ringStart[i] + k, b = ringStart[i] + (k + 1) % A, c = ringStart[i + 1] + k, d = ringStart[i + 1] + (k + 1) % A;
    B.tri(a, b, c); B.tri(b, d, c);
  }
  const endC = B.v(0.5 - shape.sEnd - 0.003, cen(shape.sEnd), 0, shape.sEnd, 0, 0, 0, cen(shape.sEnd), half(shape.sEnd));
  for (let k = 0; k < A; k++) B.tri(endC, ringStart[R] + k, ringStart[R] + (k + 1) % A);

  // ---- eyeballs: a flattened sphere set into each socket, its front a little proud of the rim ----
  if (det.eye) {
    const ne = det.eye, nb = ne * 2, s0 = shape.eye.s, c = cen(s0), h = half(s0), w = wid(s0);
    const st = (eyeY - c) / h, ct = Math.sqrt(Math.max(1 - st * st, 0));
    const zSurf = w * Math.pow(ct, 0.8) * (1 - 0.2 * st), rx = eyeR * 0.98, rz = eyeR * 0.42;
    const zc = zSurf - rz + 0.0042;
    for (const side of [1, -1]) {
      const base = B.pos.length / 3;
      const cap = 1.75;   // polar extent (rad): the back of the ball is hidden in the head
      for (let i = 0; i <= ne; i++) for (let j = 0; j < nb; j++) {
        const a = cap * i / ne, b = j / nb * Math.PI * 2;
        const ex = eyeX + rx * Math.sin(a) * Math.cos(b), ey = eyeY + rx * Math.sin(a) * Math.sin(b), ez = side * (zc + rz * Math.cos(a));
        B.v(ex, ey, ez, s0, st, 4, 0, c, h);
      }
      for (let i = 0; i < ne; i++) for (let j = 0; j < nb; j++) {
        const a = base + i * nb + j, b2 = base + i * nb + (j + 1) % nb, c2 = a + nb, d = b2 + nb;
        if (side > 0) { B.tri(a, c2, b2); B.tri(b2, c2, d); } else { B.tri(a, b2, c2); B.tri(b2, d, c2); }
      }
    }
  }

  const F = det.fin;
  // ---- caudal fin: rays fan from the peduncle to a forked trailing edge ----
  {
    const t = shape.tail, xb = 0.5 - shape.sEnd + 0.012, cb = cen(shape.sEnd);
    const nu = F * 4, nv = Math.max(2, F + 1);
    const edge = (u: number): [number, number] => {
      // u 0 = lower lobe tip, 0.5 = fork, 1 = upper lobe tip; trailing edge bows toward the base
      const up = u >= 0.5, k = Math.abs(u - 0.5) * 2;
      const tipP = up ? t.upper : t.lower;
      const nx = t.notch, ny = cb + (up ? 0.004 : -0.004);
      const kk = Math.pow(k, 0.85);
      const x = nx + (tipP[0] - nx) * kk + 0.035 * Math.sin(Math.PI * kk) ;
      const y = ny + (cb + tipP[1] - ny) * kk;
      return [x, y];
    };
    B.sheet(nu, nv, (u, v) => {
      const yb = cb + (u - 0.5) * 2 * t.base;
      const [ex, ey] = edge(u);
      const bow = 0.014 * Math.sin(Math.PI * v) * (u - 0.5) * 2;
      return [xb + (ex - xb) * v, yb + (ey - yb) * v + bow, 0];
    }, (u, v) => shape.sEnd + (0.5 - edge(u)[0] - shape.sEnd) * v, 1, u => u * 2 - 1, ch);
  }
  if (det.fins) {
    // ---- second dorsal and anal fins: falcate front lobe, low rear ----
    const median = (f: {s0: number; s1: number; hFront: number; hBack: number}, up: boolean) => {
      const prof = up ? top : bot, sign = up ? 1 : -1;
      const h = (u: number) => {
        const lobe = Math.exp(-u * 9.0);
        return (f.hBack + (f.hFront - f.hBack) * lobe) * Math.min(1, (u + 0.012) * 40) * (u > 0.97 ? (1 - u) / 0.03 : 1);
      };
      B.sheet(F * 6, Math.max(2, F), (u, v) => {
        const s = f.s0 + (f.s1 - f.s0) * u, hh = h(u) * v;
        return [0.5 - s - hh * 0.55, prof(s) + sign * (hh - 0.004), 0];
      }, (u, v) => f.s0 + (f.s1 - f.s0) * u + h(u) * v * 0.55, 2, u => u, ch);
    };
    median(shape.dorsal2, true);
    median(shape.anal, false);
    // first dorsal: small spiny triangle
    const d1 = shape.dorsal1;
    B.sheet(F * 2, Math.max(1, F - 1), (u, v) => {
      const s = d1.s0 + (d1.s1 - d1.s0) * u;
      const hh = d1.h * Math.sin(Math.PI * Math.pow(u, 0.6)) * v;
      return [0.5 - s - hh * 0.5, top(s) + hh - 0.003, 0];
    }, (u, v) => d1.s0 + (d1.s1 - d1.s0) * u, 2, u => u, ch);
    // pectoral fins: long sickles lying back along the flank
    for (const side of [1, -1]) {
      const p = shape.pectoral, s0 = p.s, y0 = cen(s0) + half(s0) * p.hv, z0 = wid(s0) * 0.93 * side;
      B.sheet(F * 3, Math.max(2, F), (u, v) => {
        // v along the fin, u across (0 leading/upper edge, 1 trailing)
        const L = p.len * v;
        const w = p.wid * Math.pow(1 - v, 0.75) * (1 - 0.35 * v);
        const cx = 0.5 - s0 - L * 0.97, cy = y0 + L * 0.2 - 0.06 * L * v + (0.5 - u) * w * 1.1 - 0.012 * Math.sin(Math.PI * v);
        const cz = z0 + side * (0.004 + L * 0.2 * (1 - 0.6 * v));
        return [cx + (u - 0.5) * w * 0.35, cy, cz];
      }, (u, v) => s0 + p.len * v, 3, u => u, ch);
    }
    // pelvic fins
    for (const side of [1, -1]) {
      const p = shape.pelvic, s0 = p.s, y0 = bot(s0) + 0.006;
      B.sheet(F * 2, Math.max(1, F - 1), (u, v) => {
        const L = p.len * v, w = p.len * 0.32 * (1 - v);
        return [0.5 - s0 - L * 0.9 + (u - 0.5) * w * 0.3, y0 - L * 0.35 + (u - 0.5) * w * 0.4, side * (0.012 + L * 0.3)];
      }, (u, v) => s0 + p.len * v, 3, u => u, ch);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('aBody', new THREE.Float32BufferAttribute(B.body, 4));
  g.setAttribute('aExtra', new THREE.Float32BufferAttribute(B.extra, 2));
  g.setAttribute('aGeo', new THREE.Float32BufferAttribute(B.geo, 2));
  g.setIndex(B.idx);
  g.computeVertexNormals();
  return g;
}

/** J19c: the corneas: clear domes just over the eyeballs (part 5), drawn additively: they only add their reflection. */
export function buildCornea(shape: FishShape, ne: number): THREE.BufferGeometry {
  const top = curve(shape.top), bot = curve(shape.bottom), wid = curve(shape.width);
  const s0 = shape.eye.s, c = (top(s0) + bot(s0)) / 2, h = (top(s0) - bot(s0)) / 2, w = wid(s0);
  const eyeX = 0.5 - s0, eyeY = c + h * shape.eye.hv, eyeR = shape.eye.r;
  const st = shape.eye.hv, ct = Math.sqrt(Math.max(1 - st * st, 0));
  const zSurf = w * Math.pow(ct, 0.8) * (1 - 0.2 * st), rx = eyeR * 0.97, rz = eyeR * 0.42 + 0.0018;
  const zc = zSurf - eyeR * 0.42 + 0.0042;
  const B = new Builder(), nb = ne * 2, cap = 1.3;
  for (const side of [1, -1]) {
    const base = B.pos.length / 3;
    for (let i = 0; i <= ne; i++) for (let j = 0; j < nb; j++) {
      const a = cap * i / ne, b = j / nb * Math.PI * 2;
      B.v(eyeX + rx * Math.sin(a) * Math.cos(b), eyeY + rx * Math.sin(a) * Math.sin(b), side * (zc + rz * Math.cos(a)), s0, st, 5, 0, c, h);
    }
    for (let i = 0; i < ne; i++) for (let j = 0; j < nb; j++) {
      const a = base + i * nb + j, b2 = base + i * nb + (j + 1) % nb, c2 = a + nb, d = b2 + nb;
      if (side > 0) { B.tri(a, c2, b2); B.tri(b2, c2, d); } else { B.tri(a, b2, c2); B.tri(b2, d, c2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
  g.setAttribute('aBody', new THREE.Float32BufferAttribute(B.body, 4));
  g.setAttribute('aExtra', new THREE.Float32BufferAttribute(B.extra, 2));
  g.setAttribute('aGeo', new THREE.Float32BufferAttribute(B.geo, 2));
  g.setIndex(B.idx);
  g.computeVertexNormals();
  return g;
}

/** Local eye position and radius (x, y, r) and the operculum / lateral-line placement for the shader. */
export function fishMarks(shape: FishShape): {eye: THREE.Vector3} {
  const top = curve(shape.top), bot = curve(shape.bottom);
  const c = (top(shape.eye.s) + bot(shape.eye.s)) / 2, h = (top(shape.eye.s) - bot(shape.eye.s)) / 2;
  return {eye: new THREE.Vector3(0.5 - shape.eye.s, c + h * shape.eye.hv, shape.eye.r)};
}
