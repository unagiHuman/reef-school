// The water surface seen from below: inside Snell's window the bright sky (and the sun) comes through, bent and
// broken up by the waves; outside it the surface is a dim mirror of the water below (total internal reflection).
import * as THREE from 'three';
import {GLSL_COMMON, withShared} from './env.js';

const VS = /* glsl */ `
varying vec3 vWP;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWP = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FS = /* glsl */ `
${GLSL_COMMON}
varying vec3 vWP;
vec2 wv(vec2 p, float t, vec2 dir, float k, float a, float ph0) {
  float ph = dot(dir, p) * k - sqrt(9.81 * k) * t + ph0;
  return dir * (a * k * cos(ph));
}
vec2 waveGrad(vec2 p, float t) {
  vec2 g = vec2(0.0);
  g += wv(p, t, normalize(vec2(0.83, 0.55)), 0.42, 0.060, 0.0);
  g += wv(p, t, normalize(vec2(0.55, 0.83)), 0.71, 0.034, 1.3);
  g += wv(p, t, normalize(vec2(0.97, -0.2)), 1.13, 0.020, 2.1);
  g += wv(p, t, normalize(vec2(0.3, 0.95)), 1.9, 0.012, 4.0);
  g += wv(p, t, normalize(vec2(-0.45, 0.89)), 2.7, 0.008, 0.6);
  g += wv(p, t, normalize(vec2(0.9, 0.42)), 3.9, 0.0055, 5.2);
  float e = 0.12;
  vec2 q = p * 0.75 + vec2(t * 0.31, t * 0.17);
  float n0 = fbm(q), nx = fbm(q + vec2(e, 0.0)), nz = fbm(q + vec2(0.0, e));
  g += vec2(nx - n0, nz - n0) / e * 0.075;
  vec2 q2 = p * 2.3 - vec2(t * 0.5, t * 0.37);
  float m0 = vnoise(q2), mx = vnoise(q2 + vec2(e, 0.0)), mz = vnoise(q2 + vec2(0.0, e));
  g += vec2(mx - m0, mz - m0) / e * 0.025;
  return g;
}
void main() {
  vec3 P = vWP;
  vec3 V = normalize(P - uCamPos);
  vec2 g = waveGrad(P.xz, uTime);
  vec3 nUp = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 nDown = -nUp;
  vec3 T = refract(V, nDown, 1.333);
  vec3 Rf = reflect(V, nDown);
  Rf.y = min(Rf.y, -0.03);
  vec3 refl = inscatter(normalize(Rf), -0.2, 1e4) * 0.95;
  vec3 col = refl;
  if (dot(T, T) > 1e-6) {
    float ct = abs(dot(normalize(T), nUp));
    float F = 0.02 + 0.98 * pow(1.0 - ct, 5.0);
    // J19: the window seen from below is cyan, not white: the sky's light crosses the bright top metres of water,
    // which take its red first, before it reaches the camera
    col = skyRadiance(normalize(T)) * vec3(0.22, 0.52, 0.72) * (1.0 - F) + refl * F;
  }
  gl_FragColor = vec4(applyWater(col, P), 1.0);
}`;

export class Surface {
  readonly mesh: THREE.Mesh;
  constructor() {
    const g = new THREE.PlaneGeometry(1400, 1400, 1, 1);
    g.rotateX(Math.PI / 2);
    const m = new THREE.ShaderMaterial({uniforms: withShared({}), vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide});
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
  }
  update(cam: THREE.Vector3): void { this.mesh.position.set(cam.x, 0, cam.z); }
}

const BG_VS = /* glsl */ `
uniform mat4 uInvViewProj;
varying vec3 vDir;
void main() {
  vec4 w = uInvViewProj * vec4(position.xy, 1.0, 1.0);
  vDir = w.xyz / w.w - cameraPosition;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}`;
const BG_FS = /* glsl */ `
${GLSL_COMMON}
varying vec3 vDir;
void main() { gl_FragColor = vec4(inscatter(normalize(vDir), uCamPos.y, 1e4), 1.0); }`;

/** The open water behind everything: a full-screen triangle drawn first. */
export class Background {
  readonly mesh: THREE.Mesh;
  private readonly invViewProj = new THREE.Matrix4();
  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const m = new THREE.ShaderMaterial({uniforms: withShared({uInvViewProj: {value: this.invViewProj}}), vertexShader: BG_VS, fragmentShader: BG_FS, depthWrite: false, depthTest: false});
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
  }
  update(camera: THREE.PerspectiveCamera): void {
    this.invViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();
  }
}
