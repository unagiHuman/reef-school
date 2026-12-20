// Drifting marine snow (tiny specks lit by the light from above; close ones are out of focus and spread into soft
// discs) and air bubbles that rise, swell and wobble more as they go up (streams from the rocks and a few loose ones).
import * as THREE from 'three';
import { GLSL_COMMON, withShared } from './env.js';
import { Rng } from './util.js';
import { ROCKS, floorAt } from './world.js';
const quad = (() => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    return g;
})();
const SNOW_VS = /* glsl */ `
${GLSL_COMMON}
attribute vec4 iSeed;
uniform float uBox;
uniform float uViewH;
varying vec2 vQ;
varying vec3 vCol;
void main() {
  vec3 drift = vec3(uTime * 0.035 + sin(uTime * 0.11 + iSeed.w * 40.0) * 0.22, -uTime * 0.02 + sin(uTime * 0.07 + iSeed.x * 30.0) * 0.15, uTime * 0.012 + cos(uTime * 0.09 + iSeed.y * 50.0) * 0.22);
  vec3 base = iSeed.xyz * uBox + drift;
  vec3 wp = uCamPos + mod(base - uCamPos + uBox * 0.5, uBox) - uBox * 0.5;
  float d = length(wp - uCamPos);
  float sz = 0.0022 + 0.007 * pow(iSeed.w, 4.0);
  float r = sz + 0.012 * max(0.0, 1.0 - d / 2.2);
  vec4 cp = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  float pxPerM = projectionMatrix[1][1] * uViewH * 0.5 / max(cp.w, 0.01);
  float energy = (sz * sz) / (r * r);
  float rpx = r * pxPerM;
  if (rpx < 0.9) { energy *= rpx * rpx / 0.81; r = 0.9 / pxPerM; }
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = wp + (right * position.x + up * position.y) * r * 2.4;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vQ = position.xy * 2.4;
  float inside = step(wp.y, -0.3) * smoothstep(0.08, 0.3, d) * smoothstep(uBox * 0.5, uBox * 0.38, d);
  vec3 E = sunIrr(wp.y) * (0.25 + 0.75 * pow(max(dot(normalize(uCamPos - wp), -uSunDir) * 0.5 + 0.5, 0.0), 2.0)) + skyIrr(wp.y) * 0.4;
  vCol = E * 0.16 * energy * inside * exp(-C_EXT * d) * (0.5 + iSeed.w);
}`;
const SNOW_FS = /* glsl */ `
varying vec2 vQ;
varying vec3 vCol;
void main() {
  float r = length(vQ);
  float a = smoothstep(1.2, 0.55, r);
  gl_FragColor = vec4(vCol * a, 1.0);
}`;
const BUB_VS = /* glsl */ `
${GLSL_COMMON}
attribute vec4 iSrc;    // source x, y, z, height of the column
attribute vec4 iPar;    // phase, rise speed, radius, random
uniform float uBox;
uniform float uViewH;
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
void main() {
  float H = iSrc.w;
  float h = mod(uTime * iPar.y + iPar.x * H, H);
  float k = h / H;
  vec3 wp = vec3(iSrc.x, iSrc.y + h, iSrc.z);
  float amp = 0.006 + 0.05 * k;
  wp.x += sin(uTime * (7.0 + iPar.w * 5.0) + iPar.x * 40.0) * amp + sin(uTime * 2.1 + iPar.w * 9.0) * amp * 1.5;
  wp.z += cos(uTime * (6.0 + iPar.w * 4.0) + iPar.x * 33.0) * amp;
  if (iSrc.w < 0.0) {
    // loose bubbles around the camera
    H = -iSrc.w;
    h = mod(uTime * iPar.y + iPar.x * H, H);
    vec3 b = vec3(iSrc.x, iSrc.y + h, iSrc.z) + vec3(sin(uTime * 3.0 + iPar.x * 50.0), 0.0, cos(uTime * 2.6 + iPar.w * 40.0)) * 0.03;
    wp = uCamPos + mod(b - uCamPos + uBox * 0.5, uBox) - uBox * 0.5;
    k = 0.5;
  }
  float r = iPar.z * (1.0 + 0.35 * k);
  float d = length(wp - uCamPos);
  vec4 cp = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  float pxPerM = projectionMatrix[1][1] * uViewH * 0.5 / max(cp.w, 0.01);
  float rr = max(r, 1.1 / pxPerM);
  vA = (r * r) / (rr * rr);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = wp + (right * position.x + up * position.y * 0.92) * rr * 2.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vQ = position.xy * 2.0;
  float vis = step(wp.y, -0.15) * smoothstep(0.1, 0.4, d);
  vCol = (sunIrr(wp.y) * 0.35 + skyIrr(wp.y) * 0.7) * exp(-C_EXT * d) * vis;
}`;
const BUB_FS = /* glsl */ `
varying vec2 vQ;
varying vec3 vCol;
varying float vA;
void main() {
  float r = length(vQ);
  if (r > 1.0) discard;
  float rim = smoothstep(0.62, 0.93, r) * smoothstep(1.0, 0.93, r);
  float hi = smoothstep(0.34, 0.0, length(vQ - vec2(-0.28, 0.38)));
  float lo = smoothstep(0.3, 0.0, length(vQ - vec2(0.2, -0.45))) * 0.35;
  float body = 0.06;
  gl_FragColor = vec4(vCol * (rim * 0.55 + hi * 1.6 + lo + body) * vA, 1.0);
}`;
export class Particles {
    group = new THREE.Group();
    snowMat;
    bubMat;
    constructor() {
        const rng = new Rng(99);
        const additive = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, transparent: true };
        // snow
        const n = 6000;
        const seeds = new Float32Array(n * 4);
        for (let i = 0; i < n * 4; i++)
            seeds[i] = rng.next();
        const sg = quad.clone();
        sg.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 4));
        sg.instanceCount = n;
        this.snowMat = new THREE.ShaderMaterial({ uniforms: withShared({ uBox: { value: 18 }, uViewH: { value: 1080 } }), vertexShader: SNOW_VS, fragmentShader: SNOW_FS, ...additive });
        const snow = new THREE.Mesh(sg, this.snowMat);
        snow.frustumCulled = false;
        snow.renderOrder = 10;
        this.group.add(snow);
        // bubbles: streams from crevices in a few rocks, plus loose ones near the camera
        const src = [], par = [];
        const streams = [[0, 0.35, 0.2], [0, -0.3, 0.5], [2, 0.2, -0.3], [10, 0.1, 0.4], [11, -0.2, 0.1], [3, 0.3, 0.0]];
        for (const [ri, ox, oz] of streams) {
            const rk = ROCKS[ri];
            const x = rk.x + ox * rk.r, z = rk.z + oz * rk.r, y = floorAt(x, z) + rk.h * 0.5;
            const count = 70;
            for (let i = 0; i < count; i++) {
                src.push(x + rng.gauss() * 0.02, y, z + rng.gauss() * 0.02, -y - 0.2);
                par.push(rng.next(), rng.range(0.22, 0.34), rng.range(0.0012, 0.0045) * (rng.next() < 0.1 ? 2.0 : 1.0), rng.next());
            }
        }
        // a gas seep in the open sand, in front of the rocks
        for (const [x, z] of [[3.3, 0.9]]) {
            const y = floorAt(x, z) + 0.01;
            for (let i = 0; i < 420; i++) {
                src.push(x + rng.gauss() * 0.012, y, z + rng.gauss() * 0.012, -y - 0.2);
                par.push(rng.next(), rng.range(0.24, 0.36), rng.range(0.003, 0.0065) * (rng.next() < 0.15 ? 1.6 : 1.0), rng.next());
            }
        }
        for (let i = 0; i < 260; i++) {
            src.push(rng.next() * 12, rng.next() * 12, rng.next() * 12, -12);
            par.push(rng.next(), rng.range(0.2, 0.3), rng.range(0.001, 0.0035), rng.next());
        }
        const bg = quad.clone();
        bg.setAttribute('iSrc', new THREE.InstancedBufferAttribute(new Float32Array(src), 4));
        bg.setAttribute('iPar', new THREE.InstancedBufferAttribute(new Float32Array(par), 4));
        bg.instanceCount = src.length / 4;
        this.bubMat = new THREE.ShaderMaterial({ uniforms: withShared({ uBox: { value: 12 }, uViewH: { value: 1080 } }), vertexShader: BUB_VS, fragmentShader: BUB_FS, ...additive });
        const bubbles = new THREE.Mesh(bg, this.bubMat);
        bubbles.frustumCulled = false;
        bubbles.renderOrder = 11;
        this.group.add(bubbles);
    }
    update(_t, viewH = window.innerHeight * (window.devicePixelRatio || 1)) {
        this.snowMat.uniforms.uViewH.value = viewH;
        this.bubMat.uniforms.uViewH.value = viewH;
    }
}
