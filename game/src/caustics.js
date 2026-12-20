// Caustics from a moving wave surface, made on the GPU each frame. A fine grid of surface points is refracted toward
// the sun's light and moved to where each ray meets a plane a few metres below; every triangle then adds the ratio of
// its area before and after (light focused into a smaller area is brighter). The waves are periodic over one tile, so
// the result tiles. The floor, rocks and fish read it along the sun direction; the light shafts read a blurred level.
import * as THREE from 'three';
import { CAUSTIC_TILE, SUN_AIR } from './env.js';
import { Rng } from './util.js';
const WAVES = 24;
export class Caustics {
    target;
    scene = new THREE.Scene();
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
    material;
    constructor(size = 1024) {
        this.target = new THREE.WebGLRenderTarget(size, size, {
            type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true,
            minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
            wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
        });
        const L = CAUSTIC_TILE, margin = 2.2, N = 400;
        const pos = new Float32Array((N + 1) * (N + 1) * 3);
        for (let j = 0, k = 0; j <= N; j++)
            for (let i = 0; i <= N; i++, k += 3) {
                pos[k] = -margin + (L + 2 * margin) * i / N;
                pos[k + 1] = 0;
                pos[k + 2] = -margin + (L + 2 * margin) * j / N;
            }
        const idx = new Uint32Array(N * N * 6);
        for (let j = 0, k = 0; j < N; j++)
            for (let i = 0; i < N; i++) {
                const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
                idx[k++] = a;
                idx[k++] = c;
                idx[k++] = b;
                idx[k++] = b;
                idx[k++] = c;
                idx[k++] = d;
            }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setIndex(new THREE.BufferAttribute(idx, 1));
        // Waves whose wave vectors fit the tile a whole number of times (so the pattern repeats exactly).
        const rng = new Rng(77);
        const waves = [], phases = [];
        const wind = 0.55;
        for (let i = 0; i < WAVES; i++) {
            const lambda = 2.3 * Math.pow(0.23 / 2.3, i / (WAVES - 1));
            const th = wind + rng.gauss() * 0.95;
            let m = Math.round(L / lambda * Math.cos(th)), n = Math.round(L / lambda * Math.sin(th));
            if (m === 0 && n === 0)
                m = 1;
            const kx = 2 * Math.PI / L * m, kz = 2 * Math.PI / L * n, k = Math.hypot(kx, kz);
            const lam = 2 * Math.PI / k;
            const amp = 0.0078 * Math.pow(lam, 1.1) * (0.7 + 0.6 * rng.next());
            waves.push(new THREE.Vector4(kx, kz, amp, Math.sqrt(9.81 * k) * 0.55));
            phases.push(rng.next() * Math.PI * 2);
        }
        this.material = new THREE.ShaderMaterial({
            uniforms: {
                uTime: { value: 0 }, uDepth: { value: 3.3 }, uTile: { value: L }, uGain: { value: 1 },
                uLightIn: { value: SUN_AIR.clone().negate() }, uWaves: { value: waves }, uPhases: { value: phases },
            },
            vertexShader: /* glsl */ `
        uniform float uTime, uDepth, uTile;
        uniform vec3 uLightIn;
        uniform vec4 uWaves[${WAVES}];
        uniform float uPhases[${WAVES}];
        varying vec2 vOld;
        varying vec2 vNew;
        void main() {
          vec2 p = position.xz;
          vec2 g = vec2(0.0);
          for (int i = 0; i < ${WAVES}; i++) {
            vec4 w = uWaves[i];
            g += w.z * w.xy * cos(dot(w.xy, p) - w.w * uTime + uPhases[i]);
          }
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
          vec3 r = refract(uLightIn, n, 1.0 / 1.333);
          vec3 r0 = refract(uLightIn, vec3(0.0, 1.0, 0.0), 1.0 / 1.333);
          vec2 q = p + uDepth * (r.xz / -r.y - r0.xz / -r0.y);
          vOld = p; vNew = q;
          gl_Position = vec4(q / uTile * 2.0 - 1.0, 0.0, 1.0);
        }`,
            fragmentShader: /* glsl */ `
        uniform float uGain;
        varying vec2 vOld;
        varying vec2 vNew;
        void main() {
          vec2 ox = dFdx(vOld), oy = dFdy(vOld), nx = dFdx(vNew), ny = dFdy(vNew);
          float aOld = abs(ox.x * oy.y - ox.y * oy.x);
          float aNew = abs(nx.x * ny.y - nx.y * ny.x);
          float I = aOld / max(aNew, 1e-14);
          gl_FragColor = vec4(min(I, 30.0) * uGain, 0.0, 0.0, 1.0);
        }`,
            blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, this.material);
        mesh.frustumCulled = false;
        this.scene.add(mesh);
    }
    render(renderer, time) {
        this.material.uniforms.uTime.value = time;
        renderer.setRenderTarget(this.target);
        renderer.setClearColor(0x000000, 0);
        renderer.clear(true, false, false);
        renderer.render(this.scene, this.camera);
        renderer.setRenderTarget(null);
    }
}
