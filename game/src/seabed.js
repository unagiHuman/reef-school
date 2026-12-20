// The sea floor (sand with rubble around the rocks) and the rock outcrops, textured with the Poly Haven sets and lit
// by the shared water model: caustics, soft shadows of the fish and rocks, ambient light from above, distance fog.
import * as THREE from 'three';
import { GLSL_COMMON, GLSL_SHADOW, withShared } from './env.js';
import { ROCKS, terrainHeight } from './world.js';
import { Rng, fbm3 } from './util.js';
const loader = new THREE.TextureLoader();
function loadTex(name) {
    const t = loader.load('./assets/ground/' + name);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    t.colorSpace = THREE.NoColorSpace;
    return t;
}
export function loadSeabedTextures() {
    return {
        sandD: loadTex('sand_03_diff_2k.jpg'), sandN: loadTex('sand_03_nor_gl_2k.jpg'), sandA: loadTex('sand_03_arm_2k.jpg'),
        rubD: loadTex('rocks_ground_02_col_2k.jpg'), rubN: loadTex('rocks_ground_02_nor_gl_2k.jpg'),
        rockD: loadTex('coast_sand_rocks_02_diff_2k.jpg'), rockN: loadTex('coast_sand_rocks_02_nor_gl_2k.jpg'),
    };
}
const ROCK_UNIFORM = ROCKS.map(r => new THREE.Vector4(r.x, r.z, r.r, r.h));
const FLOOR_VS = /* glsl */ `
varying vec3 vWP;
varying vec3 vN;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWP = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const SAND_FUNCS = /* glsl */ `
uniform sampler2D tSandD, tSandN, tSandA, tRubD, tRubN;
uniform vec4 uRocks[${ROCKS.length}];
vec3 dec(vec3 c) { return pow(c, vec3(2.2)); }
// Sand: two scales of the sand set, brightened toward the pale coral sand of shallow tropical water; pebbly rubble
// (rocks_ground_02) collects around the rocks.
void sandSurface(vec3 P, vec3 Ng, out vec3 albedo, out vec3 N, out float ao) {
  vec2 uv = P.xz / 2.3;
  vec2 uv2 = P.xz / 7.9 + vec2(0.37, 0.71);
  vec3 d1 = dec(texture(tSandD, uv).rgb), d2 = dec(texture(tSandD, uv2).rgb);
  vec3 n1 = texture(tSandN, uv).xyz * 2.0 - 1.0, n2 = texture(tSandN, uv2).xyz * 2.0 - 1.0;
  float a1 = texture(tSandA, uv).r;
  float lum = dot(d1 * 0.6 + d2 * 0.4, vec3(0.3, 0.55, 0.15));
  float macro = fbm(P.xz * 0.11);
  vec3 sand = vec3(0.83, 0.75, 0.57) * (0.62 + 2.6 * (lum - 0.1)) * (0.88 + 0.24 * macro);
  vec2 nxy = n1.xy * 0.9 + n2.xy * 0.6;
  // rubble near rocks
  float rub = 0.0;
  for (int i = 0; i < ${ROCKS.length}; i++) {
    vec4 r = uRocks[i];
    float d = length(P.xz - r.xy) / r.z;
    rub = max(rub, smoothstep(1.9, 1.05, d + (fbm(P.xz * 0.7) - 0.5) * 0.7));
  }
  ao = mix(1.0, a1, 0.6);
  if (rub > 0.001) {
    vec2 uvr = P.xz / 2.6;
    vec3 rd = dec(texture(tRubD, uvr).rgb) * vec3(0.95, 1.0, 0.95) * 1.25;
    vec3 rn = texture(tRubN, uvr).xyz * 2.0 - 1.0;
    albedo = mix(sand, rd, rub);
    nxy = mix(nxy, rn.xy * 1.3, rub);
    ao *= mix(1.0, 0.8, rub);
  } else {
    albedo = sand;
  }
  vec3 T = normalize(vec3(1.0, 0.0, 0.0) - Ng * Ng.x);
  vec3 B = normalize(cross(T, Ng)) * -1.0;
  N = normalize(Ng + (T * nxy.x + B * nxy.y) * 0.9);
}
`;
const FLOOR_FS = /* glsl */ `
${GLSL_COMMON}
${GLSL_SHADOW}
${SAND_FUNCS}
varying vec3 vWP;
varying vec3 vN;
void main() {
  vec3 P = vWP;
  vec3 Ng = normalize(vN);
  vec3 albedo, N; float ao;
  sandSurface(P, Ng, albedo, N, ao);
  float dist = length(P - uCamPos);
  float lod = clamp(log2(dist * 0.18 + 1.0), 0.0, 4.0) + 0.6;
  vec3 caus = causticRGB(P, lod);
  float sh = softShadow(P, 0.08);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 direct = sunIrr(P.y) * ndl * caus * sh;
  vec3 amb = ambientIrr(N, P.y) * mix(0.5, 1.0, sh);
  vec3 col = albedo / PI * (direct + amb) * ao;
  gl_FragColor = vec4(applyWater(col, P), 1.0);
}`;
const ROCK_VS = /* glsl */ `
attribute float aAo;
varying vec3 vWP;
varying vec3 vN;
varying float vAo;
void main() {
  mat4 m = modelMatrix;
#ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
#endif
  vec4 wp = m * vec4(position, 1.0);
  vWP = wp.xyz;
  vN = normalize(mat3(m) * normal);
  vAo = aAo;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const ROCK_FS = /* glsl */ `
${GLSL_COMMON}
${GLSL_SHADOW}
${SAND_FUNCS}
uniform sampler2D tRockD, tRockN;
varying vec3 vWP;
varying vec3 vN;
varying float vAo;
void main() {
  vec3 P = vWP;
  vec3 Ng = normalize(vN);
  // triplanar algae-covered rock
  vec3 w = pow(abs(Ng), vec3(4.0)); w /= w.x + w.y + w.z;
  float s = 1.0 / 2.1;
  vec3 cx = dec(texture(tRockD, P.zy * s).rgb), cy = dec(texture(tRockD, P.xz * s).rgb), cz = dec(texture(tRockD, P.xy * s).rgb);
  vec3 rock = cx * w.x + cy * w.y + cz * w.z;
  vec3 nx = texture(tRockN, P.zy * s).xyz * 2.0 - 1.0, ny = texture(tRockN, P.xz * s).xyz * 2.0 - 1.0, nz = texture(tRockN, P.xy * s).xyz * 2.0 - 1.0;
  vec3 N = normalize(Ng + (vec3(0.0, nx.y, nx.x) * w.x + vec3(ny.x, 0.0, ny.y) * w.y + vec3(nz.x, nz.y, 0.0) * w.z) * 0.8);
  // under water the green of the algae is muted toward brown-olive
  rock = mix(rock, vec3(dot(rock, vec3(0.3, 0.5, 0.2))) * vec3(1.05, 1.0, 0.85), 0.35) * 1.15;
  // sand settles on the flatter tops
  vec3 sandA, sandN; float sandAo;
  sandSurface(P, Ng, sandA, sandN, sandAo);
  float top = smoothstep(0.62, 0.9, Ng.y + (fbm(P.xz * 1.7) - 0.5) * 0.45);
  vec3 albedo = mix(rock, sandA, top);
  N = normalize(mix(N, sandN, top));
  float ao = vAo;
  float dist = length(P - uCamPos);
  float lod = clamp(log2(dist * 0.18 + 1.0), 0.0, 4.0) + 0.6;
  vec3 caus = causticRGB(P, lod);
  float sh = softShadow(P, 0.25);
  float ndl = max(dot(N, uSunDir), 0.0);
  vec3 direct = sunIrr(P.y) * ndl * caus * sh;
  vec3 amb = ambientIrr(N, P.y) * mix(0.6, 1.0, sh);
  vec3 col = albedo / PI * (direct + amb * ao) * mix(0.55, 1.0, ao);
  gl_FragColor = vec4(applyWater(col, P), 1.0);
}`;
export const SHADOW_DEPTH_FS = /* glsl */ `
uniform vec3 uShadowOrigin;
uniform vec3 uSunDir;
varying vec3 vWP;
void main() { gl_FragColor = vec4(dot(vWP - uShadowOrigin, -uSunDir), 0.0, 0.0, 1.0); }`;
function buildFloorGeometry() {
    const N = 340, half = 230;
    const pos = new Float32Array((N + 1) * (N + 1) * 3);
    const map = (a) => Math.sign(a) * Math.pow(Math.abs(a), 1.9) * half;
    const cx = 2, cz = -4;
    for (let j = 0, k = 0; j <= N; j++)
        for (let i = 0; i <= N; i++, k += 3) {
            const x = cx + map(i / N * 2 - 1), z = cz + map(j / N * 2 - 1);
            pos[k] = x;
            pos[k + 1] = terrainHeight(x, z);
            pos[k + 2] = z;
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
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();
    return g;
}
/** Joins vertices at the same position (non-indexed geometry -> indexed) so normals come out smooth. */
function weld(src) {
    const p = src.getAttribute('position');
    const map = new Map(), out = [], idx = new Uint32Array(p.count);
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const key = Math.round(x * 1e5) + ',' + Math.round(y * 1e5) + ',' + Math.round(z * 1e5);
        let k = map.get(key);
        if (k === undefined) {
            k = out.length / 3;
            map.set(key, k);
            out.push(x, y, z);
        }
        idx[i] = k;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    return g;
}
/** A lumpy, partly buried boulder: an icosphere pushed out by layered noise, flattened underneath. */
export function buildRockGeometry(spec, detail, place = true) {
    let g = new THREE.IcosahedronGeometry(1, detail);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = weld(g);
    const p = g.getAttribute('position');
    const ao = new Float32Array(p.count);
    const sd = spec.seed * 7.31;
    const c = Math.cos(spec.rot), s = Math.sin(spec.rot);
    const baseY = place ? terrainHeight(spec.x, spec.z) - 0.32 * spec.h : 0;
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const n1 = fbm3(x * 1.05 + sd, y * 1.05, z * 1.05 - sd, 4, spec.seed);
        const n2 = 1 - Math.abs(fbm3(x * 2.9 - sd, y * 3.6, z * 2.9 + sd, 3, spec.seed + 9));
        const n3 = fbm3(x * 8.0, y * 8.0, z * 8.0, 2, spec.seed + 3);
        let r = 1 + 0.30 * n1 + 0.16 * (n2 - 0.6) + 0.035 * n3;
        // horizontal ledges
        r += 0.04 * Math.sin(y * 9.0 + n1 * 4.0);
        let px = x * r, py = y * r, pz = z * r;
        if (py < -0.15)
            py = -0.15 + (py + 0.15) * 0.35;
        ao[i] = Math.min(1, Math.max(0.15, 0.62 + 1.4 * (n1 * 0.5 + (n2 - 0.6) * 0.5) + 0.25 * py));
        px *= spec.r;
        py *= spec.h * 1.25;
        pz *= spec.r * 0.82;
        const rx = px * c - pz * s, rz = px * s + pz * c;
        p.setXYZ(i, rx + (place ? spec.x : 0), py + baseY, rz + (place ? spec.z : 0));
    }
    g.setAttribute('aAo', new THREE.BufferAttribute(ao, 1));
    g.computeVertexNormals();
    return g;
}
export class Seabed {
    group = new THREE.Group();
    /** Meshes drawn into the sun shadow map. */
    shadowCasters = [];
    shadowMaterial;
    constructor(tex) {
        const texUniforms = {
            tSandD: { value: tex.sandD }, tSandN: { value: tex.sandN }, tSandA: { value: tex.sandA },
            tRubD: { value: tex.rubD }, tRubN: { value: tex.rubN }, uRocks: { value: ROCK_UNIFORM },
        };
        const floorMat = new THREE.ShaderMaterial({ uniforms: withShared(texUniforms), vertexShader: FLOOR_VS, fragmentShader: FLOOR_FS });
        const floor = new THREE.Mesh(buildFloorGeometry(), floorMat);
        floor.frustumCulled = false;
        this.group.add(floor);
        const rockMat = new THREE.ShaderMaterial({
            uniforms: withShared({ ...texUniforms, tRockD: { value: tex.rockD }, tRockN: { value: tex.rockN } }),
            vertexShader: ROCK_VS, fragmentShader: ROCK_FS,
        });
        this.shadowMaterial = new THREE.ShaderMaterial({ uniforms: withShared({}), vertexShader: ROCK_VS, fragmentShader: SHADOW_DEPTH_FS });
        for (const spec of ROCKS) {
            const detail = spec.r > 3 ? 30 : spec.r > 1.8 ? 22 : 14;
            const m = new THREE.Mesh(buildRockGeometry(spec, detail), rockMat);
            this.group.add(m);
            this.shadowCasters.push(m);
        }
        // scattered stones
        const stoneGeo = buildRockGeometry({ x: 0, z: 0, r: 1, h: 0.8, seed: 21, rot: 0 }, 5, false);
        const rng = new Rng(5);
        const count = 420;
        const stones = new THREE.InstancedMesh(stoneGeo, rockMat, count);
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
        for (let i = 0; i < count; i++) {
            const k = ROCKS[i % ROCKS.length];
            const a = rng.next() * Math.PI * 2, d = k.r * (1.0 + Math.pow(rng.next(), 1.5) * 1.3);
            const x = k.x + Math.cos(a) * d, z = k.z + Math.sin(a) * d * 0.9;
            const size = (0.06 + Math.pow(rng.next(), 3) * 0.45) * (0.6 + k.r * 0.15);
            e.set(rng.next() * 0.6, rng.next() * 6.28, rng.next() * 0.6);
            q.setFromEuler(e);
            sc.set(size * (0.8 + rng.next() * 0.6), size * (0.5 + rng.next() * 0.4), size * (0.8 + rng.next() * 0.5));
            ps.set(x, terrainHeight(x, z) - sc.y * 0.25, z);
            m4.compose(ps, q, sc);
            stones.setMatrixAt(i, m4);
        }
        stones.frustumCulled = false;
        this.group.add(stones);
    }
}
