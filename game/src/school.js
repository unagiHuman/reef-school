// Schooling. Each fish looks at up to a few neighbours found through a hashed grid: it keeps its distance
// (separation), matches their velocity (alignment) and drifts toward them (cohesion). A guide that travels a slow loop
// gives the school its route and its soft outer shape (an ellipsoid aligned with the heading). The fish keep off the
// sand, the rocks and the surface, and swerve away from the camera (as real fish open a hole around a diver) and from
// other obstacles. Steering is recomputed for half of the fish each frame; every fish moves every frame.
import * as THREE from 'three';
import { Rng } from './util.js';
import { floorAt, ROCKS } from './world.js';
const TABLE = 1 << 15, MASK = TABLE - 1;
const cellHash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & MASK;
/** Light left after the fish above: a coarse column count shared by both schools. */
export class ShadeGrid {
    static SIZE = 1.6;
    acc = new Float32Array(TABLE);
    clear() { this.acc.fill(0); }
    key(x, y, z) { const s = 1 / ShadeGrid.SIZE; return cellHash(Math.floor(x * s), Math.floor(y * s), Math.floor(z * s)); }
}
const ROCK_TOPS = ROCKS.map(r => floorAt(r.x, r.z) - 0.32 * r.h + r.h * 1.25 * 1.15);
export class School {
    cfg;
    n;
    px;
    py;
    pz;
    vx;
    vy;
    vz;
    ax;
    ay;
    az;
    fx;
    fy;
    fz;
    bank;
    phase;
    amp;
    len;
    rnd;
    shade;
    inst;
    cnt = new Int32Array(TABLE);
    start = new Int32Array(TABLE + 1);
    cur = new Int32Array(TABLE);
    cellOf;
    sid;
    sx;
    sy;
    sz;
    svx;
    svy;
    svz;
    guide = new THREE.Vector3();
    guideVel = new THREE.Vector3();
    heading = new THREE.Vector3(1, 0, 0);
    centroid = new THREE.Vector3();
    parity = 0;
    tmp = new THREE.Vector3();
    constructor(cfg, t0) {
        this.cfg = cfg;
        const n = this.n = cfg.count;
        const f = () => new Float32Array(n);
        this.px = f();
        this.py = f();
        this.pz = f();
        this.vx = f();
        this.vy = f();
        this.vz = f();
        this.ax = f();
        this.ay = f();
        this.az = f();
        this.fx = f();
        this.fy = f();
        this.fz = f();
        this.bank = f();
        this.phase = f();
        this.amp = f();
        this.len = f();
        this.rnd = f();
        this.shade = f();
        this.sx = f();
        this.sy = f();
        this.sz = f();
        this.svx = f();
        this.svy = f();
        this.svz = f();
        this.cellOf = new Int32Array(n);
        this.sid = new Int32Array(n);
        this.inst = new Float32Array(n * 12);
        this.updateGuide(t0);
        const rng = new Rng(cfg.seed);
        const [rx, ry, rz] = cfg.radii;
        const H = this.heading, Sx = -H.z, Sz = H.x;
        for (let i = 0; i < n; i++) {
            let a, b, c;
            do {
                a = rng.range(-1, 1);
                b = rng.range(-1, 1);
                c = rng.range(-1, 1);
            } while (a * a + b * b + c * c > 1);
            a *= rx * 0.9;
            b *= ry * 0.9;
            c *= rz * 0.9;
            this.px[i] = this.guide.x + H.x * a + Sx * c;
            this.py[i] = this.guide.y + b;
            this.pz[i] = this.guide.z + H.z * a + Sz * c;
            const sp = cfg.cruise * rng.range(0.85, 1.15);
            this.vx[i] = H.x * sp + rng.gauss() * 0.05;
            this.vy[i] = rng.gauss() * 0.02;
            this.vz[i] = H.z * sp + rng.gauss() * 0.05;
            this.fx[i] = H.x;
            this.fy[i] = 0;
            this.fz[i] = H.z;
            this.len[i] = cfg.lenMin + (cfg.lenMax - cfg.lenMin) * Math.pow(rng.next(), 1.4);
            this.rnd[i] = rng.next();
            this.phase[i] = rng.next() * 100;
            this.amp[i] = cfg.amp;
            this.shade[i] = 1;
        }
    }
    updateGuide(t) {
        this.cfg.path(t, this.guide);
        this.cfg.path(t + 0.5, this.tmp);
        this.guideVel.subVectors(this.tmp, this.guide).multiplyScalar(2);
        this.heading.set(this.guideVel.x, 0, this.guideVel.z).normalize();
    }
    buildGrid() {
        const { n, cnt, start, cur, cellOf, sid } = this;
        const inv = 1 / this.cfg.rNear;
        cnt.fill(0);
        for (let i = 0; i < n; i++) {
            const c = cellHash(Math.floor(this.px[i] * inv), Math.floor(this.py[i] * inv), Math.floor(this.pz[i] * inv));
            cellOf[i] = c;
            cnt[c]++;
        }
        start[0] = 0;
        for (let c = 0; c < TABLE; c++) {
            start[c + 1] = start[c] + cnt[c];
            cur[c] = start[c];
        }
        for (let i = 0; i < n; i++) {
            const k = cur[cellOf[i]]++;
            sid[k] = i;
            this.sx[k] = this.px[i];
            this.sy[k] = this.py[i];
            this.sz[k] = this.pz[i];
            this.svx[k] = this.vx[i];
            this.svy[k] = this.vy[i];
            this.svz[k] = this.vz[i];
        }
    }
    step(dt, t, cam, reps) {
        const cfg = this.cfg;
        this.updateGuide(t);
        this.buildGrid();
        const { n, sid, sx, sy, sz, svx, svy, svz, start } = this;
        const inv = 1 / cfg.rNear, rNear2 = cfg.rNear * cfg.rNear, rSep = cfg.rSep, maxNb = cfg.maxNb;
        const G = this.guide, GV = this.guideVel, H = this.heading;
        const Sx = -H.z, Sz = H.x;
        const irx = 1 / cfg.radii[0], iry = 1 / cfg.radii[1], irz = 1 / cfg.radii[2];
        const rnd = this.rnd, ph = cfg.seed * 1.7, bendS = cfg.radii[2] * 0.5, bendY = cfg.radii[1] * 0.35, fc = cfg.floorClear ?? 2.4;
        const camR = cfg.camRadius, cx0 = cam.x, cy0 = cam.y, cz0 = cam.z;
        const parity = this.parity ^= 1;
        for (let k = 0; k < n; k++) {
            const i = sid[k];
            if (((i + parity) & 1) !== 0)
                continue;
            const x = sx[k], y = sy[k], z = sz[k], vxi = svx[k], vyi = svy[k], vzi = svz[k];
            const gx = Math.floor(x * inv), gy = Math.floor(y * inv), gz = Math.floor(z * inv);
            let sepX = 0, sepY = 0, sepZ = 0, alX = 0, alY = 0, alZ = 0, coX = 0, coY = 0, coZ = 0, wS = 0, nb = 0;
            search: for (let dz = -1; dz <= 1; dz++)
                for (let dy = -1; dy <= 1; dy++)
                    for (let dx = -1; dx <= 1; dx++) {
                        const c = cellHash(gx + dx, gy + dy, gz + dz);
                        const e = start[c + 1];
                        for (let m = start[c]; m < e; m++) {
                            if (m === k)
                                continue;
                            const ex = sx[m] - x, ey = sy[m] - y, ez = sz[m] - z;
                            const d2 = ex * ex + ey * ey + ez * ez;
                            if (d2 > rNear2)
                                continue;
                            const d = Math.sqrt(d2) + 1e-5;
                            if (d < rSep) {
                                const w = (rSep - d) / (rSep * d);
                                sepX -= ex * w;
                                sepY -= ey * w;
                                sepZ -= ez * w;
                            }
                            const wa = 1 - d * d / rNear2;
                            alX += svx[m] * wa;
                            alY += svy[m] * wa;
                            alZ += svz[m] * wa;
                            wS += wa;
                            coX += ex;
                            coY += ey;
                            coZ += ez;
                            nb++;
                            if (nb >= maxNb)
                                break search;
                        }
                    }
            let ax = sepX * cfg.wSep, ay = sepY * cfg.wSep * 0.6, az = sepZ * cfg.wSep;
            if (nb > 0) {
                const iw = 1 / wS, inb = 1 / nb;
                ax += (alX * iw - vxi) * cfg.wAli + coX * inb * cfg.wCoh;
                ay += (alY * iw - vyi) * cfg.wAli + coY * inb * cfg.wCoh * 0.5;
                az += (alZ * iw - vzi) * cfg.wAli + coZ * inb * cfg.wCoh;
            }
            // the school: follow the guide's velocity, stay within its soft ellipsoid
            ax += (GV.x - vxi) * cfg.wHead;
            ay += (GV.y - vyi) * cfg.wHead;
            az += (GV.z - vzi) * cfg.wHead;
            // the ellipsoid's spine bends and drifts slowly, and each fish has its own outer limit, so the outline is
            // never a clean shape and the edge thins out instead of ending
            const ox = x - G.x, oy = y - G.y, oz = z - G.z;
            const oa = ox * H.x + oz * H.z, oc = ox * Sx + oz * Sz, ea = oa * irx;
            const db = oy - bendY * Math.sin(ea * 1.6 - t * 0.17 + ph + 1.1), dc = oc - bendS * Math.sin(ea * 2.2 + t * 0.21 + ph);
            const eb = db * iry, ec = dc * irz;
            const e2 = ea * ea + eb * eb + ec * ec;
            // J19: the outline is lumpy and changes slowly (lobes that swell and shrink in different directions), and the
            // outer limit of each fish is spread wider, so the edge is ragged and the shape never reads as a box
            const e = Math.sqrt(e2) + 1e-5, ua = ea / e, ub = eb / e, uc = ec / e;
            const lobe = 0.34 * Math.sin(2.1 * ua + 1.7 * ub + t * 0.13 + ph) * Math.cos(1.9 * uc - 1.3 * ua + t * 0.09 + ph * 0.7)
                + 0.18 * Math.sin(4.3 * ub + 3.1 * uc - t * 0.21 + ph * 1.3) + 0.1 * Math.sin(7.0 * ua - 5.0 * uc + t * 0.3);
            const r2 = rnd[i] * rnd[i];
            const lim = (0.36 + 0.5 * r2 + 0.35 * r2 * r2 * r2) * (1 + lobe);
            if (e > lim) {
                const od = Math.sqrt(oa * oa + db * db + dc * dc) + 1e-5;
                const pull = cfg.wHome * (e - lim) / od;
                ax -= (oa * H.x + dc * Sx) * pull;
                ay -= db * pull;
                az -= (oa * H.z + dc * Sz) * pull;
            }
            // sand, surface, rocks
            const clr = y - floorAt(x, z);
            if (clr < fc)
                ay += 1.6 * (fc - clr) * (fc - clr) * 5.76 / (fc * fc);
            if (y > -2.2)
                ay -= 2.5 * (y + 2.2);
            for (let r = 0; r < ROCKS.length; r++) {
                const rk = ROCKS[r];
                const qx = x - rk.x, qz = z - rk.z, R = rk.r * 1.15 + 1.4;
                const d2 = qx * qx + qz * qz;
                if (d2 < R * R && y < ROCK_TOPS[r] + 1.2) {
                    const d = Math.sqrt(d2) + 1e-4, push = 3.0 * (R - d) / R;
                    ax += qx / d * push;
                    az += qz / d * push;
                    ay += push * 0.8;
                }
            }
            // camera and other obstacles
            {
                const qx = x - cx0, qy = y - cy0, qz = z - cz0, d2 = qx * qx + qy * qy + qz * qz;
                // J19: a gentler, wider swerve: fish near the lens turn smoothly instead of jerking (which bent and rolled them)
                if (d2 < camR * camR) {
                    const d = Math.sqrt(d2) + 1e-4, w = 3.0 * (1 - d / camR) * (1 - d / camR) / d;
                    ax += qx * w;
                    ay += qy * w * 0.4;
                    az += qz * w;
                }
            }
            for (let r = 0; r < reps.length; r++) {
                const rp = reps[r];
                const qx = x - rp.x, qy = y - rp.y, qz = z - rp.z, d2 = qx * qx + qy * qy + qz * qz;
                if (d2 < rp.r * rp.r) {
                    const d = Math.sqrt(d2) + 1e-4, w = rp.w * (1 - d / rp.r) / d;
                    ax += qx * w;
                    ay += qy * w * 0.5;
                    az += qz * w;
                }
            }
            this.ax[i] = ax;
            this.ay[i] = ay;
            this.az[i] = az;
        }
        this.integrate(dt, t);
    }
    integrate(dt, t) {
        const cfg = this.cfg, n = this.n;
        const { px, py, pz, vx, vy, vz, ax, ay, az, fx, fy, fz, bank, phase, amp, len, rnd } = this;
        const kTurn = 1 - Math.exp(-dt * 4.5), kBank = 1 - Math.exp(-dt * 2.5), TWO_PI = Math.PI * 2, WRAP = Math.PI * 40;
        let cx = 0, cy = 0, cz = 0;
        for (let i = 0; i < n; i++) {
            let ux = vx[i] + ax[i] * dt, uy = vy[i] + ay[i] * dt, uz = vz[i] + az[i] * dt;
            let sp = Math.sqrt(ux * ux + uy * uy + uz * uz) + 1e-6;
            const target = cfg.cruise * (0.9 + 0.2 * rnd[i]) * (1 + 0.08 * Math.sin(t * 0.37 + rnd[i] * 20));
            const ns = Math.min(Math.max(sp + (target - sp) * Math.min(1, dt * 0.8), cfg.minSpeed), cfg.maxSpeed);
            ux *= ns / sp;
            uy *= ns / sp;
            uz *= ns / sp;
            sp = ns;
            const lim = 0.32 * sp;
            if (uy > lim)
                uy = lim;
            else if (uy < -lim)
                uy = -lim;
            vx[i] = ux;
            vy[i] = uy;
            vz[i] = uz;
            px[i] += ux * dt;
            py[i] += uy * dt;
            pz[i] += uz * dt;
            cx += px[i];
            cy += py[i];
            cz += pz[i];
            // drawn heading follows the velocity smoothly; bank into turns
            const isp = 1 / sp;
            let nfx = fx[i] + (ux * isp - fx[i]) * kTurn, nfy = fy[i] + (uy * isp - fy[i]) * kTurn, nfz = fz[i] + (uz * isp - fz[i]) * kTurn;
            const fl = 1 / (Math.sqrt(nfx * nfx + nfy * nfy + nfz * nfz) + 1e-6);
            nfx *= fl;
            nfy *= fl;
            nfz *= fl;
            const yaw = (fz[i] * nfx - fx[i] * nfz) / Math.max(dt, 1e-3);
            fx[i] = nfx;
            fy[i] = nfy;
            fz[i] = nfz;
            // now and then a fish rolls briefly onto its side (a flash): its flank turns up to the bright surface and glints
            const r7 = (rnd[i] * 7.31) % 1;
            const pulse = Math.max(0, Math.sin(t * TWO_PI / (9 + 6 * r7) + rnd[i] * 61));
            const flash = 0.32 * (r7 < 0.5 ? 1 : -1) * pulse ** 8;
            // J19: real jacks bank only a little in a turn; a fish that rolls far looks broken from close by
            const tb = Math.max(-0.6, Math.min(0.6, Math.max(-0.3, Math.min(0.3, yaw * 0.3)) + flash));
            bank[i] += (tb - bank[i]) * kBank;
            const acc = Math.sqrt(ax[i] * ax[i] + ay[i] * ay[i] + az[i] * az[i]);
            const freq = sp / (cfg.stride * len[i]) * (1 + Math.min(acc * 0.12, 0.3));
            phase[i] = (phase[i] + dt * TWO_PI * freq) % WRAP;
            const ta = cfg.amp * (0.85 + Math.min(acc * 0.06, 0.2)); // J19: a hard swerve no longer bends the body far
            amp[i] += (ta - amp[i]) * Math.min(1, dt * 2);
        }
        this.centroid.set(cx / n, cy / n, cz / n);
    }
    deposit(g) {
        const area = 0.12 / (ShadeGrid.SIZE * ShadeGrid.SIZE);
        for (let i = 0; i < this.n; i++)
            g.acc[g.key(this.px[i], this.py[i], this.pz[i])] += this.len[i] * this.len[i] * area;
    }
    /** Reads the shade grid and fills the instance buffer. */
    write(g, dt) {
        const { inst, px, py, pz, fx, fy, fz, bank, phase, amp, len, rnd, shade } = this;
        const S = ShadeGrid.SIZE, k = Math.min(1, dt * 3);
        for (let i = 0, o = 0; i < this.n; i++, o += 12) {
            let tau = g.acc[g.key(px[i], py[i], pz[i])] * 0.45;
            for (let j = 1; j <= 4; j++)
                tau += g.acc[g.key(px[i], py[i] + S * j, pz[i])];
            const target = Math.exp(-tau * 0.85);
            shade[i] += (target - shade[i]) * k;
            inst[o] = px[i];
            inst[o + 1] = py[i];
            inst[o + 2] = pz[i];
            inst[o + 3] = len[i];
            inst[o + 4] = fx[i];
            inst[o + 5] = fy[i];
            inst[o + 6] = fz[i];
            inst[o + 7] = bank[i];
            inst[o + 8] = phase[i];
            inst[o + 9] = amp[i];
            inst[o + 10] = shade[i];
            inst[o + 11] = rnd[i];
        }
    }
}
