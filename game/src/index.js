// Entry: builds the underwater scene and runs the frame loop (schools, caustics, sun shadow map, HDR scene with MSAA,
// light shafts, bloom, tone mapping). The view comes from the query (?view=default|hero|sand|up|school); without one
// the page starts on the default view and keys 1-5 / 0 switch views (0: free camera).
import * as THREE from 'three';
import { shared, SUN_WATER } from './env.js';
import { Caustics } from './caustics.js';
import { Seabed, loadSeabedTextures } from './seabed.js';
import { Surface, Background } from './surface.js';
import { Post } from './post.js';
import { School, ShadeGrid } from './school.js';
import { TREVALLY, SCAD, buildFish, buildCornea } from './fishgeo.js';
import { fishMaterial, fishShadowMaterial, corneaMaterial } from './fishmat.js';
import { instanceBuffer, instancedFish } from './fishmesh.js';
import { Particles } from './particles.js';
import { floorAt } from './world.js';
const query = new URLSearchParams(location.search.replace(/^\?/, ''));
const VIEWS = ['default', 'hero', 'sand', 'up', 'school', 'herolow', 'herohead', 'headfront', 'headlow', 'headhigh']; // J19b: two more angles on the hero
const requested = (query.get('view') || 'default').toLowerCase();
let view = VIEWS.includes(requested) ? requested : 'default';
const liveMode = !query.has('view');
/** Each view is a moment of the same day: the simulated clock starts at a different time. */
const VIEW_T0 = { default: 14, hero: 41, sand: 35, up: 66, school: 88, herolow: 41, herohead: 41, headfront: 41, headlow: 41, headhigh: 41, free: 14 };
const heroView = (v) => v.startsWith('hero') || v.startsWith('head');
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.autoClear = false;
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
document.body.appendChild(renderer.domElement);
const drawSize = () => renderer.getDrawingBufferSize(new THREE.Vector2());
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.04, 700);
const scene = new THREE.Scene();
const background = new Background();
scene.add(background.mesh);
const seabed = new Seabed(loadSeabedTextures());
scene.add(seabed.group);
const surface = new Surface();
scene.add(surface.mesh);
const particles = new Particles();
scene.add(particles.group);
const caustics = new Caustics(1024);
shared.uCaustics.value = caustics.target.texture;
// ---------------- schools ----------------
const TWO_PI = Math.PI * 2;
const big = new School({
    count: 1600, seed: 11, lenMin: 0.52, lenMax: 0.82,
    cruise: 0.62, minSpeed: 0.3, maxSpeed: 1.6,
    rNear: 1.6, rSep: 0.9, maxNb: 9,
    wSep: 1.6, wAli: 1.1, wCoh: 0.35, wHome: 0.9, wHead: 0.35,
    radii: [8.0, 3.6, 6.0], stride: 0.62, amp: 0.075, camRadius: 2.6,
    path: (t, o) => { const a = TWO_PI * t / 105 + 0.6; o.set(4 + 12.5 * Math.cos(a), -7.0 + 0.9 * Math.sin(2 * a + 1), -4 + 8.5 * Math.sin(a)); },
}, VIEW_T0[view] - 6);
const small = new School({
    count: 8400, seed: 23, lenMin: 0.15, lenMax: 0.22,
    cruise: 0.42, minSpeed: 0.18, maxSpeed: 1.3,
    rNear: 0.5, rSep: 0.24, maxNb: 8,
    wSep: 1.5, wAli: 1.4, wCoh: 0.4, wHome: 1.1, wHead: 0.4,
    radii: [3.5, 2.7, 3.3], stride: 0.55, amp: 0.09, camRadius: 1.0, floorClear: 1.3,
    path: (t, o) => { const a = -TWO_PI * t / 95 + 2.4; o.set(-1.5 + 7.5 * Math.cos(a), -9.8 + 0.7 * Math.sin(1.7 * a), 1.0 + 6.0 * Math.sin(a)); },
}, VIEW_T0[view] - 6);
const shadeGrid = new ShadeGrid();
const bigGeo = buildFish(TREVALLY, { rings: 26, around: 14, fin: 2, fins: true });
const bigShadowGeo = buildFish(TREVALLY, { rings: 10, around: 8, fin: 1, fins: false });
const smallGeo = buildFish(SCAD, { rings: 14, around: 8, fin: 1, fins: true });
const smallShadowGeo = buildFish(SCAD, { rings: 6, around: 5, fin: 1, fins: false });
const heroGeo = buildFish(TREVALLY, { rings: 420, around: 200, fin: 6, fins: true, head: true, eye: 24 }); // J19c: the head as shape
const heroCornea = buildCornea(TREVALLY, 16);
const bigMat = fishMaterial(TREVALLY, 0), smallMat = fishMaterial(SCAD, 1), heroMat = fishMaterial(TREVALLY, 0, true);
const shadowMat = fishShadowMaterial();
const bigBuf = instanceBuffer(big.inst), smallBuf = instanceBuffer(small.inst);
const heroData = new Float32Array(12), heroBuf = instanceBuffer(heroData);
scene.add(instancedFish(bigGeo, bigBuf, big.n, bigMat));
scene.add(instancedFish(smallGeo, smallBuf, small.n, smallMat));
/** J19c: level of detail. The fish nearest the camera are drawn with the shaped head (socket and eyeball, jaws, gill
 *  cover plate, raised scutes) instead of the light mesh; their slot in the light mesh is collapsed to a point. A fish
 *  joins within dIn and leaves beyond dOut (hysteresis), so fish at the boundary do not switch back and forth. */
class NearLod {
    school;
    max;
    dIn;
    dOut;
    data;
    buf;
    mesh;
    cornea;
    shadow;
    nearFlag;
    pickI;
    pickD;
    constructor(school, max, dIn, dOut, geo, cornea, shadowGeo, mat, corneaMat) {
        this.school = school;
        this.max = max;
        this.dIn = dIn;
        this.dOut = dOut;
        this.data = new Float32Array(max * 12);
        this.buf = instanceBuffer(this.data);
        this.mesh = instancedFish(geo, this.buf, 0, mat);
        this.cornea = instancedFish(cornea, this.buf, 0, corneaMat);
        this.cornea.renderOrder = 2;
        this.shadow = instancedFish(shadowGeo, this.buf, 0, shadowMat);
        this.nearFlag = new Uint8Array(school.n);
        this.pickI = new Int32Array(school.n);
        this.pickD = new Float32Array(school.n);
    }
    /** Fish in front of the camera (within a cone around its view direction 'dir') and near it take the detailed shape;
     *  fish behind the camera are never seen, so they keep the light mesh. */
    update(cam, dir) {
        // (no allocation per frame: candidates in typed arrays, the nearest kept by partial selection)
        const inst = this.school.inst, n = this.school.n, flag = this.nearFlag, pI = this.pickI, pD = this.pickD;
        let m = 0;
        for (let i = 0; i < n; i++) {
            const o = i * 12, dx = inst[o] - cam.x, dy = inst[o + 1] - cam.y, dz = inst[o + 2] - cam.z;
            const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
            const ahead = dx * dir.x + dy * dir.y + dz * dir.z;
            if (d < (flag[i] ? this.dOut : this.dIn) && ahead > (flag[i] ? 0.45 : 0.5) * d - 0.3) {
                pI[m] = i;
                pD[m] = d;
                m++;
            }
            flag[i] = 0;
        }
        const k = Math.min(m, this.max);
        if (m > this.max)
            for (let a = 0; a < k; a++) {
                let b = a;
                for (let c = a + 1; c < m; c++)
                    if (pD[c] < pD[b])
                        b = c;
                const ti = pI[a], td = pD[a];
                pI[a] = pI[b];
                pD[a] = pD[b];
                pI[b] = ti;
                pD[b] = td;
            }
        for (let a = 0; a < k; a++) {
            const o = pI[a] * 12;
            flag[pI[a]] = 1;
            for (let q = 0; q < 12; q++)
                this.data[a * 12 + q] = inst[o + q];
            inst[o + 3] = 0;
        }
        this.mesh.geometry.instanceCount = k;
        this.cornea.geometry.instanceCount = k;
        this.shadow.geometry.instanceCount = k;
        this.buf.needsUpdate = true;
    }
}
const bigNear = new NearLod(big, 40, 6.0, 6.6, buildFish(TREVALLY, { rings: 120, around: 48, fin: 2, fins: true, head: true, eye: 8 }), buildCornea(TREVALLY, 6), buildFish(TREVALLY, { rings: 10, around: 8, fin: 1, fins: false }), fishMaterial(TREVALLY, 0, true), corneaMaterial(TREVALLY, 0));
const smallNear = new NearLod(small, 24, 1.6, 1.9, buildFish(SCAD, { rings: 70, around: 28, fin: 1, fins: true, head: true, eye: 6 }), buildCornea(SCAD, 5), buildFish(SCAD, { rings: 6, around: 5, fin: 1, fins: false }), fishMaterial(SCAD, 1, true), corneaMaterial(SCAD, 1));
for (const l of [bigNear, smallNear]) {
    scene.add(l.mesh);
    scene.add(l.cornea);
}
const lodDir = new THREE.Vector3();
scene.add(instancedFish(heroGeo, heroBuf, 1, heroMat));
const heroCorneaMesh = instancedFish(heroCornea, heroBuf, 1, corneaMaterial(TREVALLY, 0));
heroCorneaMesh.renderOrder = 2;
scene.add(heroCorneaMesh);
/** The hero: one big trevally at the near edge of the big school, close enough to fill the frame. */
class Hero {
    pos = new THREE.Vector3();
    vel = new THREE.Vector3();
    fwd = new THREE.Vector3(1, 0, 0);
    phase = 0;
    bank = 0;
    len = 0.86;
    target = new THREE.Vector3();
    side = new THREE.Vector3();
    goal(t, s, out) {
        s.updateGuide(t);
        const H = s.heading;
        this.side.set(-H.z, 0, H.x);
        return out.copy(s.guide).addScaledVector(this.side, s.cfg.radii[2] * 1.02).add(new THREE.Vector3(0, 0.6 + 0.35 * Math.sin(t * 0.31), 0)).addScaledVector(H, 2.0 * Math.sin(t * 0.11));
    }
    reset(t, s) { this.goal(t, s, this.pos); this.vel.copy(s.guideVel); this.fwd.copy(s.heading); }
    update(dt, t, s) {
        this.goal(t, s, this.target);
        const want = s.guideVel.clone().addScaledVector(this.target.sub(this.pos), 0.5);
        this.vel.lerp(want, 1 - Math.exp(-dt * 1.2));
        this.pos.addScaledVector(this.vel, dt);
        const sp = this.vel.length();
        const nf = this.vel.clone().normalize();
        nf.y = Math.max(-0.07, Math.min(0.07, nf.y));
        nf.normalize();
        const yaw = (this.fwd.z * nf.x - this.fwd.x * nf.z) / Math.max(dt, 1e-3);
        this.fwd.lerp(nf, 1 - Math.exp(-dt * 3)).normalize();
        this.bank += (Math.max(-0.12, Math.min(0.12, yaw * 0.3)) - this.bank) * Math.min(1, dt * 2);
        this.phase = (this.phase + dt * TWO_PI * sp / (0.62 * this.len)) % (Math.PI * 40);
        const d = heroData;
        d[0] = this.pos.x;
        d[1] = this.pos.y;
        d[2] = this.pos.z;
        d[3] = this.len;
        d[4] = this.fwd.x;
        d[5] = this.fwd.y;
        d[6] = this.fwd.z;
        d[7] = this.bank;
        d[8] = this.phase;
        d[9] = 0.075;
        d[10] = 1.0;
        d[11] = 0.37;
    }
}
const hero = new Hero();
hero.reset(VIEW_T0[view] - 6, big);
// ---------------- sun shadow map ----------------
const SHADOW_SIZE = 2048, SHADOW_SPAN = 64;
const shadowRT = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
shared.uShadowMap.value = shadowRT.texture;
shared.uShadowSpan.value = SHADOW_SPAN;
const shadowCam = new THREE.OrthographicCamera(-SHADOW_SPAN / 2, SHADOW_SPAN / 2, SHADOW_SPAN / 2, -SHADOW_SPAN / 2, 1, 150);
const shadowScene = new THREE.Scene();
for (const m of seabed.shadowCasters)
    shadowScene.add(new THREE.Mesh(m.geometry, seabed.shadowMaterial));
shadowScene.add(instancedFish(bigShadowGeo, bigBuf, big.n, shadowMat));
shadowScene.add(instancedFish(smallShadowGeo, smallBuf, small.n, shadowMat));
// J19c: the hero's shadow from a light mesh (the shaped head is too fine to matter in a 3 cm shadow texel)
shadowScene.add(instancedFish(buildFish(TREVALLY, { rings: 60, around: 28, fin: 2, fins: true }), heroBuf, 1, shadowMat));
shadowScene.add(bigNear.shadow);
shadowScene.add(smallNear.shadow);
const shadowClear = new THREE.Color().setRGB(1000, 0, 0, THREE.LinearSRGBColorSpace);
const shadowFocus = new THREE.Vector3();
function renderShadow() {
    shadowCam.position.copy(shadowFocus).addScaledVector(SUN_WATER, 80);
    shadowCam.lookAt(shadowFocus);
    shadowCam.updateMatrixWorld();
    shared.uShadowMatrix.value.multiplyMatrices(shadowCam.projectionMatrix, shadowCam.matrixWorldInverse);
    shared.uShadowOrigin.value.copy(shadowCam.position);
    renderer.setRenderTarget(shadowRT);
    renderer.setClearColor(shadowClear, 1);
    renderer.clear(true, true, false);
    renderer.render(shadowScene, shadowCam);
}
const size = drawSize();
const post = new Post(size.x, size.y);
post.exposure = 1.25;
// ---------------- views ----------------
const camTarget = new THREE.Vector3();
const free = { pos: new THREE.Vector3(-13, -8.5, 13), yaw: -0.75, pitch: -0.12 };
function viewCamera(t) {
    let fov = 55;
    const H = big.heading, S = new THREE.Vector3(-H.z, 0, H.x);
    switch (view) {
        case 'hero': {
            const hs = new THREE.Vector3(-hero.fwd.z, 0, hero.fwd.x).normalize();
            if (hs.dot(S) < 0)
                hs.negate();
            camTarget.copy(hero.pos).addScaledVector(hero.fwd, 0.02);
            camera.position.copy(hero.pos).addScaledVector(hs, 0.92).addScaledVector(hero.fwd, 0.03).add(new THREE.Vector3(0, -0.04, 0));
            fov = 40;
            break;
        }
        case 'herolow': {
            // J19b: the hero from the side and a little below, three-quarters from the front
            const hs = new THREE.Vector3(-hero.fwd.z, 0, hero.fwd.x).normalize();
            if (hs.dot(S) < 0)
                hs.negate();
            camTarget.copy(hero.pos).addScaledVector(hero.fwd, 0.08);
            camera.position.copy(hero.pos).addScaledVector(hs, 0.78).addScaledVector(hero.fwd, 0.42).add(new THREE.Vector3(0, -0.36, 0));
            fov = 40;
            break;
        }
        case 'herohead': {
            // J19b: the head close up (eye, mouth, gill cover) at native resolution
            const hs = new THREE.Vector3(-hero.fwd.z, 0, hero.fwd.x).normalize();
            if (hs.dot(S) < 0)
                hs.negate();
            camTarget.copy(hero.pos).addScaledVector(hero.fwd, 0.29);
            camera.position.copy(camTarget).addScaledVector(hs, 0.42).addScaledVector(hero.fwd, 0.02).add(new THREE.Vector3(0, -0.02, 0));
            fov = 40;
            break;
        }
        case 'headfront':
        case 'headlow':
        case 'headhigh': {
            // J19c: the head close up from three more angles: ahead and to the side, from a little below, from a little above
            const hs = new THREE.Vector3(-hero.fwd.z, 0, hero.fwd.x).normalize();
            if (hs.dot(S) < 0)
                hs.negate();
            camTarget.copy(hero.pos).addScaledVector(hero.fwd, 0.3);
            if (view === 'headfront')
                camera.position.copy(camTarget).addScaledVector(hs, 0.32).addScaledVector(hero.fwd, 0.3).add(new THREE.Vector3(0, 0.02, 0));
            else if (view === 'headlow')
                camera.position.copy(camTarget).addScaledVector(hs, 0.38).addScaledVector(hero.fwd, 0.08).add(new THREE.Vector3(0, -0.22, 0));
            else
                camera.position.copy(camTarget).addScaledVector(hs, 0.38).addScaledVector(hero.fwd, 0.06).add(new THREE.Vector3(0, 0.2, 0));
            fov = 40;
            break;
        }
        case 'sand': {
            camera.position.set(1.0, floorAt(1.0, 1.5) + 1.6, 1.5);
            camTarget.set(6.5, floorAt(6.5, -3.0) + 0.3, -3.0);
            fov = 55;
            break;
        }
        case 'up': {
            const C = big.guide;
            camera.position.set(C.x - 2.2 * H.x - 2.8 * S.x, 0, C.z - 2.2 * H.z - 2.8 * S.z);
            camera.position.y = Math.max(floorAt(camera.position.x, camera.position.z) + 1.3, -10.6);
            camTarget.copy(C).add(new THREE.Vector3(0, 3.0, 0));
            fov = 74;
            break;
        }
        case 'school': {
            camera.position.copy(big.guide).add(new THREE.Vector3(0, 0.25, 0));
            camTarget.copy(camera.position).addScaledVector(S, -5).addScaledVector(H, 1.6).add(new THREE.Vector3(0, 0.5, 0));
            fov = 62;
            break;
        }
        case 'free': {
            camera.position.copy(free.pos);
            camTarget.set(Math.sin(free.yaw) * Math.cos(free.pitch), Math.sin(free.pitch), -Math.cos(free.yaw) * Math.cos(free.pitch)).add(free.pos);
            fov = 55;
            break;
        }
        default: {
            // a wide view that keeps both schools in frame, over the sand and rocks
            const F = new THREE.Vector3().copy(big.centroid).multiplyScalar(0.55).addScaledVector(small.centroid, 0.45);
            camera.position.set(F.x - 8.0 + Math.sin(t * 0.05) * 0.8, -8.4 + Math.sin(t * 0.07) * 0.25, F.z + 7.5);
            camTarget.set(F.x + 1.0, -10.2, F.z);
            fov = 55;
        }
    }
    camera.position.y = Math.min(camera.position.y, -0.6);
    // depth of field, as a camera underwater would have it: shallow for the close-up, slight for the wide views
    const DOF = { default: 1.5, hero: 16, sand: 1.2, up: 2.0, school: 4.0, herolow: 16, herohead: 16, headfront: 16, headlow: 16, headhigh: 16, free: 1.5 };
    post.dofK = DOF[view];
    post.dofFocus = view === 'hero' ? camera.position.distanceTo(hero.pos) : view === 'herolow' || view === 'herohead' || view.startsWith('head') ? camera.position.distanceTo(camTarget) : view === 'school' ? 4.0 : camera.position.distanceTo(camTarget);
    camera.fov = fov;
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    camera.lookAt(camTarget);
    camera.updateMatrixWorld();
}
// ---------------- simulation ----------------
const heroRep = { x: 0, y: 0, z: 0, r: 1.1, w: 4 };
const bigRep = { x: 0, y: 0, z: 0, r: 6.0, w: 1.5 };
function simulate(dt, t) {
    hero.update(dt, t, big);
    viewCamera(t);
    heroRep.x = hero.pos.x;
    heroRep.y = hero.pos.y;
    heroRep.z = hero.pos.z;
    bigRep.x = big.centroid.x;
    bigRep.y = big.centroid.y;
    bigRep.z = big.centroid.z;
    big.step(dt, t, camera.position, heroView(view) ? [heroRep] : []);
    small.step(dt, t, camera.position, [bigRep]);
    shadeGrid.clear();
    big.deposit(shadeGrid);
    small.deposit(shadeGrid);
    big.write(shadeGrid, dt);
    small.write(shadeGrid, dt);
    camera.getWorldDirection(lodDir);
    bigNear.update(camera.position, lodDir);
    smallNear.update(camera.position, lodDir);
}
let tBase = VIEW_T0[view];
{
    // warm up: the schools have been swimming for a while when the first picture is taken
    const steps = 180, dt = 1 / 30;
    for (let i = 0; i < steps; i++)
        simulate(dt, tBase - (steps - i) * dt);
}
// ---------------- live controls ----------------
const help = document.getElementById('help');
if (liveMode && help)
    help.style.display = 'block';
const keys = new Set();
window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    keys.add(k);
    const i = '12345'.indexOf(k);
    if (i >= 0)
        view = VIEWS[i];
    if (k === '0') {
        free.pos.copy(camera.position);
        const d = camTarget.clone().sub(camera.position).normalize();
        free.yaw = Math.atan2(d.x, -d.z);
        free.pitch = Math.asin(d.y);
        view = 'free';
    }
    if (k === 'h' && help)
        help.style.display = help.style.display === 'none' ? 'block' : 'none';
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
let drag = null;
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointerup', () => { drag = null; });
window.addEventListener('pointermove', (e) => {
    if (!drag || view !== 'free')
        return;
    free.yaw += (e.clientX - drag.x) * 0.004;
    free.pitch = Math.max(-1.4, Math.min(1.4, free.pitch - (e.clientY - drag.y) * 0.004));
    drag = { x: e.clientX, y: e.clientY };
});
function moveFree(dt) {
    if (view !== 'free')
        return;
    const f = new THREE.Vector3(Math.sin(free.yaw) * Math.cos(free.pitch), Math.sin(free.pitch), -Math.cos(free.yaw) * Math.cos(free.pitch));
    const r = new THREE.Vector3(-f.z, 0, f.x).normalize();
    const sp = 3 * dt;
    if (keys.has('w'))
        free.pos.addScaledVector(f, sp);
    if (keys.has('s'))
        free.pos.addScaledVector(f, -sp);
    if (keys.has('d'))
        free.pos.addScaledVector(r, sp);
    if (keys.has('a'))
        free.pos.addScaledVector(r, -sp);
    if (keys.has('e'))
        free.pos.y += sp;
    if (keys.has('q'))
        free.pos.y -= sp;
    free.pos.y = Math.max(Math.min(free.pos.y, -0.6), floorAt(free.pos.x, free.pos.z) + 0.3);
}
window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    const s = drawSize();
    post.setSize(s.x, s.y);
});
let last = -1;
renderer.setAnimationLoop((ms) => {
    const now = ms / 1000;
    const dt = last < 0 ? 1 / 60 : Math.min(Math.max(now - last, 0), 1 / 20);
    last = now;
    tBase += dt;
    const t = tBase;
    moveFree(dt);
    simulate(dt, t);
    bigBuf.needsUpdate = true;
    smallBuf.needsUpdate = true;
    heroBuf.needsUpdate = true;
    shared.uTime.value = t;
    shared.uCamPos.value.copy(camera.position);
    shadowFocus.copy(camTarget);
    shadowFocus.y = -12;
    if (view === 'up' || view === 'school')
        shadowFocus.copy(big.guide).setY(-12);
    surface.update(camera.position);
    background.update(camera);
    particles.update(t);
    caustics.render(renderer, t);
    renderShadow();
    renderer.setRenderTarget(post.sceneRT);
    renderer.setClearColor(0x000000, 1);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    post.finish(renderer, camera, t);
});
