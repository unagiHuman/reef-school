// The water and light model shared by every material: one set of uniforms and the GLSL that turns a lit surface
// into what a camera under water sees (wavelength-dependent extinction, in-scattering that brightens toward the
// surface, the refracted sun, caustics, fish shadows).
import * as THREE from 'three';

const deg = Math.PI / 180;
/** Direction toward the sun in air. */
export const SUN_AIR = new THREE.Vector3(Math.cos(57 * deg) * Math.sin(38 * deg), Math.sin(57 * deg), Math.cos(57 * deg) * Math.cos(38 * deg)).normalize();
/** Direction toward the sun under water (refracted by the flat surface, so steeper). */
export const SUN_WATER = (() => {
  // refract the downward ray I = -SUN_AIR at a surface with normal (0, 1, 0), eta = 1 / 1.333
  const eta = 1 / 1.333, I = SUN_AIR.clone().negate(), cosi = -I.y;
  const k = 1 - eta * eta * (1 - cosi * cosi);
  const t = I.multiplyScalar(eta).add(new THREE.Vector3(0, 1, 0).multiplyScalar(eta * cosi - Math.sqrt(k)));
  return t.negate().normalize();
})();

export const CAUSTIC_TILE = 14; // metres covered by one tile of the caustic texture

export const shared = {
  uTime: {value: 0},
  uCamPos: {value: new THREE.Vector3()},
  uSunDir: {value: SUN_WATER.clone()},
  uSunAir: {value: SUN_AIR.clone()},
  uCaustics: {value: null as THREE.Texture | null},
  uCausticTile: {value: CAUSTIC_TILE},
  uFloorY: {value: -14.5},
  uShadowMap: {value: null as THREE.Texture | null},
  uShadowMatrix: {value: new THREE.Matrix4()},
  uShadowOrigin: {value: new THREE.Vector3()},
  uShadowSpan: {value: 60},
};

/** Uniforms of `shared` plus the material's own (the shared ones stay the same objects, so one update reaches all). */
export function withShared(own: Record<string, THREE.IUniform>): Record<string, THREE.IUniform> {
  return {...shared, ...own};
}

export const GLSL_COMMON = /* glsl */ `
#define PI 3.14159265
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunAir;
uniform sampler2D uCaustics;
uniform float uCausticTile;
uniform float uFloorY;

// Optical properties of clear tropical water, per channel (1/m): red goes first.
const vec3 C_EXT  = vec3(0.27, 0.14, 0.066);    // beam attenuation (J19: green lost sooner: far water goes blue, not teal)
// J19: the downwelling light keeps more of its red than a horizontal view does (it comes from the whole bright sky,
// partly scattered forward, and the camera's red channel reaches into the orange): near sand stays warm, far water blue.
const vec3 K_D    = vec3(0.10, 0.05, 0.05);     // attenuation of downwelling light
const vec3 B_SCAT = vec3(0.030, 0.032, 0.036);  // scattering (particles scatter all colours alike, water adds blue)
const vec3 SUN_E  = vec3(1.00, 0.96, 0.90) * 5.2;
const vec3 SKY_E  = vec3(0.62, 0.82, 1.00) * 2.4;

uint hashU(uint x) { x ^= x >> 15; x *= 0x2C9277B5u; x ^= x >> 13; x *= 0xAC564B05u; x ^= x >> 16; return x; }
float hash21(vec2 p) { uvec2 q = uvec2(ivec2(floor(p)) + 65536); return float(hashU(q.x * 1597334677u ^ hashU(q.y + 0x9E3779B9u))) * (1.0 / 4294967296.0); }
float hash11(float p) { return float(hashU(uint(int(floor(p)) + 65536) * 747796405u)) * (1.0 / 4294967296.0); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i), b = hash21(i + vec2(1, 0)), c = hash21(i + vec2(0, 1)), d = hash21(i + vec2(1, 1));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s / 0.9375; }

float hgPhase(float mu, float g) { float g2 = g * g; return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * mu, 1e-4), 1.5)); }
vec3 sunIrr(float y) { return SUN_E * exp(-K_D * max(-y, 0.0) / uSunDir.y); }
// J19: the sun's direct beam (what the narrow forward glow and the shafts carry) loses its red at nearly the beam rate;
// the broad downwelling light above also holds the diffuse light, which keeps more of it
const vec3 K_BEAM = vec3(0.24, 0.113, 0.061);
vec3 sunBeam(float y) { return SUN_E * exp(-K_BEAM * max(-y, 0.0) / uSunDir.y); }
vec3 skyIrr(float y) { return SKY_E * exp(-K_D * max(-y, 0.0)); }
vec3 ambientIrr(vec3 n, float y) {
  float up = 0.5 + 0.5 * n.y;
  return skyIrr(y) * (0.08 + 0.92 * up * up) + sunIrr(y) * 0.10 * up;
}

// Light scattered toward the eye along a ray of length D that starts at height y0 (D may be "infinite").
vec3 inscatter(vec3 dir, float y0, float D) {
  float mu = dot(dir, uSunDir);
  vec3 src = B_SCAT * (sunBeam(y0) * 0.55 * hgPhase(mu, 0.80) + sunIrr(y0) * 0.45 / (4.0 * PI) + skyIrr(y0) * (1.0 / (4.0 * PI)));
  vec3 k = max(C_EXT - K_D * 1.15 * dir.y, vec3(0.004));
  float Dm = D;
  if (dir.y > 1e-4) Dm = min(D, max(-y0, 0.0) / dir.y);
  return src * (1.0 - exp(-k * Dm)) / k;
}
vec3 applyWater(vec3 c, vec3 P) {
  vec3 v = P - uCamPos; float D = length(v); vec3 dir = v / max(D, 1e-4);
  // J19: looking up, light scattered forward along the path refills it, so what comes down from above is dimmed less
  // than a horizontal view (toward the downwelling rate): the window and the school against it keep their cyan
  vec3 kv = mix(C_EXT, K_D * 1.15, 0.65 * smoothstep(0.1, 0.9, dir.y));
  return c * exp(-kv * D) + inscatter(dir, uCamPos.y, D);
}

// The sky seen through the surface from below (direction in air).
vec3 skyRadiance(vec3 d) {
  float h = clamp(d.y, 0.0, 1.0);
  vec3 sky = mix(vec3(1.05, 1.08, 1.1) * 1.9, vec3(0.38, 0.62, 1.0) * 1.5, sqrt(h));
  float mu = max(dot(d, uSunAir), 0.0);
  sky += vec3(1.0, 0.95, 0.85) * (pow(mu, 1800.0) * 900.0 + pow(mu, 60.0) * 2.5 + pow(mu, 6.0) * 0.6);
  return sky;
}

// Radiance arriving at a point at height y from direction R (what a mirror there reflects). 'rough' blurs it the way
// an uneven mirror does: the window edge widens and the sun lobe spreads (keeping its energy).
vec3 envRadianceR(vec3 R, float y, float rough) {
  vec3 L = inscatter(R, y, 1e4);
  if (R.y > 0.0) {
    float D = max(-y, 0.0) / max(R.y, 0.03);
    float win = smoothstep(0.60 - rough, 0.72 + rough, R.y);          // Snell's window
    float sp = 70.0 / (1.0 + rough * 40.0);
    float sunL = pow(max(dot(R, uSunDir), 0.0), sp) * (sp + 1.0) / 71.0;
    vec3 top = skyRadiance(normalize(vec3(R.x, R.y * 0.55 + 0.45, R.z))) * 0.55 * win + SUN_E * sunL * 7.0;
    top += (1.0 - win) * inscatter(vec3(R.x, -R.y, R.z), 0.0, 1e4) * 0.85;
    L += top * exp(-C_EXT * D);
  } else {
    float D = max(y - uFloorY, 0.5) / max(-R.y, 0.03);
    vec3 fl = vec3(0.48, 0.45, 0.38) / PI * (sunIrr(uFloorY) * uSunDir.y + skyIrr(uFloorY) * 0.5);
    L += fl * exp(-C_EXT * D);
  }
  return L;
}
vec3 envRadiance(vec3 R, float y) { return envRadianceR(R, y, 0.0); }

// Caustics: the pattern the surface focuses at the point where the sun ray through P left the surface.
vec2 causticUV(vec3 P) { return (P.xz + uSunDir.xz * (max(-P.y, 0.0) / uSunDir.y)) / uCausticTile; }
vec3 causticRGB(vec3 P, float lod) {
  vec2 uv = causticUV(P);
  vec2 o = vec2(0.00045, 0.0003) * (1.0 + lod);
  vec3 c = vec3(textureLod(uCaustics, uv + o, lod).r, textureLod(uCaustics, uv, lod).r, textureLod(uCaustics, uv - o, lod).r);
  return mix(vec3(1.0), c, clamp(1.25 - max(-P.y, 0.0) * 0.035, 0.45, 1.0));
}
`;

/** Fish / rock shadows on the sand: an orthographic map along the sun of the distance to the nearest occluder. */
export const GLSL_SHADOW = /* glsl */ `
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform vec3 uShadowOrigin;
uniform float uShadowSpan;
float lightDist(vec3 P) { return dot(P - uShadowOrigin, -uSunDir); }
// 1 = lit, 0 = fully shadowed. Soft: the penumbra grows with the distance between occluder and receiver.
float softShadow(vec3 P, float bias) {
  vec4 sp = uShadowMatrix * vec4(P, 1.0);
  vec2 uv = sp.xy * 0.5 + 0.5;
  if (any(lessThan(uv, vec2(0.002))) || any(greaterThan(uv, vec2(0.998)))) return 1.0;
  float dR = lightDist(P) - bias;
  float rot = hash21(gl_FragCoord.xy) * 6.2831;
  mat2 m = mat2(cos(rot), sin(rot), -sin(rot), cos(rot));
  // blocker search
  float search = 1.2 / uShadowSpan, sumB = 0.0, nB = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 2.39996; float r = sqrt((float(i) + 0.5) / 8.0);
    vec2 o = m * vec2(cos(a), sin(a)) * r * search;
    float d = texture(uShadowMap, uv + o).r;
    if (d < dR) { sumB += d; nB += 1.0; }
  }
  if (nB < 0.5) return 1.0;
  float dB = sumB / nB;
  float gap = max(dR - dB, 0.0);
  float pen = clamp(gap * 0.07 + 0.03, 0.03, 2.0) / uShadowSpan;
  float occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996 + 0.7; float r = sqrt((float(i) + 0.5) / 12.0);
    vec2 o = m * vec2(cos(a), sin(a)) * r * pen;
    occ += texture(uShadowMap, uv + o).r < dR ? 1.0 : 0.0;
  }
  occ /= 12.0;
  float strength = exp(-gap * 0.06) * 0.92;
  return 1.0 - occ * strength;
}
`;
