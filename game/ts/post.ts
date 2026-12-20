// Frame pipeline after the scene: volumetric light shafts (ray-marched through the caustic pattern along the sun,
// shadowed by the fish), bloom, exposure, a filmic curve, vignette and fine grain.
import * as THREE from 'three';
import {GLSL_COMMON, GLSL_SHADOW, withShared} from './env.js';

const FS_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const triangle = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  return g;
})();

export class FullscreenPass {
  readonly material: THREE.ShaderMaterial;
  private readonly scene = new THREE.Scene();
  private static readonly cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  constructor(fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending) {
    this.material = new THREE.ShaderMaterial({uniforms, vertexShader: FS_VS, fragmentShader, depthTest: false, depthWrite: false, blending});
    const m = new THREE.Mesh(triangle, this.material);
    m.frustumCulled = false;
    this.scene.add(m);
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    renderer.setRenderTarget(target);
    renderer.render(this.scene, FullscreenPass.cam);
  }
}

const SHAFT_FS = /* glsl */ `
${GLSL_COMMON}
${GLSL_SHADOW}
uniform sampler2D tDepth;
uniform mat4 uInvProj;
uniform mat4 uCamWorld;
uniform float uGain;
varying vec2 vUv;
void main() {
  float z = texture(tDepth, vUv).r;
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
  v.xyz /= v.w;
  float dist = length(v.xyz);
  vec3 rd = normalize(mat3(uCamWorld) * (v.xyz / dist));
  float maxT = min(dist, 60.0);
  if (rd.y > 0.0) maxT = min(maxT, max(-uCamPos.y, 0.0) / rd.y);
  const int STEPS = 40;
  float dt = maxT / float(STEPS);
  float j = hash21(gl_FragCoord.xy);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + j) * dt;
    vec3 P = uCamPos + rd * t;
    float depth = max(-P.y, 0.0);
    vec2 uv = causticUV(P);
    float c = textureLod(uCaustics, uv * 0.62 + vec2(0.31, 0.17), 1.2 + depth * 0.09).r;
    float beam = max(c - 0.9, 0.0) * smoothstep(0.0, 1.5, depth);
    vec4 sp = uShadowMatrix * vec4(P, 1.0);
    vec2 suv = sp.xy * 0.5 + 0.5;
    float lit = 1.0;
    if (all(greaterThan(suv, vec2(0.001))) && all(lessThan(suv, vec2(0.999))))
      lit = texture(uShadowMap, suv).r < lightDist(P) - 0.3 ? 0.2 : 1.0;
    acc += beam * lit * exp(-K_BEAM * depth / uSunDir.y - C_EXT * t);
  }
  acc *= dt;
  float mu = dot(rd, uSunDir);
  vec3 col = acc * SUN_E * B_SCAT * (0.75 * hgPhase(mu, 0.72) + 0.04) * uGain;
  gl_FragColor = vec4(col, 1.0);
}`;

const BLUR_FS = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  vec3 s = texture(tSrc, vUv).rgb * 0.227;
  s += (texture(tSrc, vUv + uDir * 1.385).rgb + texture(tSrc, vUv - uDir * 1.385).rgb) * 0.316;
  s += (texture(tSrc, vUv + uDir * 3.231).rgb + texture(tSrc, vUv - uDir * 3.231).rgb) * 0.070;
  gl_FragColor = vec4(s, 1.0);
}`;

const DOWN_FS = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
void main() {
  vec3 a = texture(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  vec3 b = texture(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  vec3 c = texture(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  vec3 d = texture(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  vec3 s = (a + b + c + d) * 0.25;
  if (uThreshold > 0.0) {
    float l = max(s.r, max(s.g, s.b));
    s *= smoothstep(uThreshold, uThreshold * 3.0, l);
    s = min(s, vec3(60.0));
  }
  gl_FragColor = vec4(s, 1.0);
}`;

const UP_FS = /* glsl */ `
uniform sampler2D tSrc;
uniform sampler2D tBase;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture(tSrc, vUv).rgb * 4.0;
  s += (texture(tSrc, vUv + vec2(uTexel.x, 0.0)).rgb + texture(tSrc, vUv - vec2(uTexel.x, 0.0)).rgb +
        texture(tSrc, vUv + vec2(0.0, uTexel.y)).rgb + texture(tSrc, vUv - vec2(0.0, uTexel.y)).rgb) * 2.0;
  s += texture(tSrc, vUv + uTexel).rgb + texture(tSrc, vUv - uTexel).rgb +
       texture(tSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb + texture(tSrc, vUv - vec2(uTexel.x, -uTexel.y)).rgb;
  gl_FragColor = vec4(s / 16.0 + texture(tBase, vUv).rgb, 1.0);
}`;

// Depth of field (half resolution). Each pixel gathers the scene over a disc; a sample counts where its own blur disc
// reaches this pixel. Samples behind this pixel may blur it at most as much as this pixel is blurred itself, so a sharp
// subject never takes on the blurred background, while a blurred foreground still spreads over what lies behind it.
// Alpha: how blurred the result is here (px), for the blend with the sharp picture.
const DOF_FS = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tDepth;
uniform vec2 uClip;
uniform float uFocus;
uniform float uK;
uniform float uMaxCoC;
uniform vec2 uPx;
varying vec2 vUv;
float viewZ(vec2 uv) { float d = texture(tDepth, uv).r; return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)); }
float coc(float z) { return min(uK * abs(z - uFocus) / max(z, 1e-3), uMaxCoC); }
void main() {
  float z0 = viewZ(vUv), c0 = coc(z0);
  vec3 sum = texture(tScene, vUv).rgb;
  float wsum = 1.0, nearC = 0.0;
  // J19b: half the samples cover this pixel's own blur disc, the other half the largest one (for a blurred foreground
  // spreading over it). With all 48 spread to the largest disc, a slightly blurred pixel met only one or two samples:
  // its glints stayed sharp and the half-resolution result showed as blocks.
  for (int i = 0; i < 48; i++) {
    float own = float(i - (i / 2) * 2);
    float r = sqrt((float(i / 2) + 0.5) / 24.0);
    float a = float(i) * 2.39996323;
    float d = r * mix(uMaxCoC, min(max(c0 + 1.0, 1.0), uMaxCoC), own);
    vec2 uv = vUv + vec2(cos(a), sin(a)) * d * uPx;
    float z = viewZ(uv), c = coc(z);
    float cEff = z > z0 ? min(c, c0) : c;
    float w = clamp(cEff - d + 1.0, 0.0, 1.0);
    if (z < z0 && w > 0.0) nearC = max(nearC, c);
    sum += texture(tScene, uv).rgb * w; wsum += w;
  }
  gl_FragColor = vec4(sum / wsum, max(c0, nearC));
}`;

const COMPOSITE_FS = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tDof;
uniform sampler2D tShafts;
uniform sampler2D tBloom;
uniform float uExposure;
uniform float uBloom;
uniform float uTime;
uniform float uDofOn;
varying vec2 vUv;
vec3 filmic(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float h(vec2 p) { uvec2 q = uvec2(ivec2(p) + 4096); uint x = q.x * 0x2C9277B5u ^ (q.y + 0x51ED270Bu) * 0xAC564B05u; x ^= x >> 15; x *= 0x31848BABu; x ^= x >> 14; return float(x) * (1.0 / 4294967296.0); }
void main() {
  vec3 c = texture(tScene, vUv).rgb;
  if (uDofOn > 0.5) { vec4 dof = texture(tDof, vUv); c = mix(c, dof.rgb, smoothstep(0.7, 2.2, dof.a)); }
  c += texture(tShafts, vUv).rgb;
  c += texture(tBloom, vUv).rgb * uBloom;
  c *= uExposure;
  // J19: the white balance a diver sets for this depth: it takes back part of the blue cast of the light
  // (weighted by brightness: lit sand and fish turn warm, the dim open water keeps its blue)
  float lw = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float wb = smoothstep(0.04, 0.35, lw);
  c *= mix(vec3(1.1, 1.0, 0.96), vec3(1.45, 1.0, 0.78), wb);
  // a camera's colour channels overlap: no pixel is a pure primary, bright cyan sand keeps a little red
  c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), mix(0.05, 0.15, wb));
  vec2 q = (vUv - 0.5) * vec2(1.0, 0.8);
  c *= mix(0.62, 1.0, smoothstep(0.78, 0.18, length(q)));
  c = filmic(c);
  c = toSrgb(c);
  c += (h(gl_FragCoord.xy + fract(uTime) * 91.7) - 0.5) * (2.2 / 255.0);
  gl_FragColor = vec4(c, 1.0);
}`;

export class Post {
  sceneRT: THREE.WebGLRenderTarget;
  private shaftA: THREE.WebGLRenderTarget;
  private shaftB: THREE.WebGLRenderTarget;
  private bloomDown: THREE.WebGLRenderTarget[] = [];
  private bloomUp: THREE.WebGLRenderTarget[] = [];
  private shafts: FullscreenPass;
  private blur: FullscreenPass;
  private down: FullscreenPass;
  private up: FullscreenPass;
  private composite: FullscreenPass;
  private dofRT: THREE.WebGLRenderTarget;
  private dof: FullscreenPass;
  /** Depth of field: focus distance (m) and the blur (px at 1080 lines) of a point at infinity; 0 = off. */
  dofFocus = 10;
  dofK = 0;
  exposure = 1.0;
  shaftGain = 1.0;
  bloom = 0.05;
  private w = 1; private h = 1;

  constructor(w: number, h: number) {
    const hf = {type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false};
    this.sceneRT = new THREE.WebGLRenderTarget(w, h, {...hf, depthBuffer: true, samples: 4});
    this.sceneRT.depthTexture = new THREE.DepthTexture(w, h);
    this.sceneRT.depthTexture.type = THREE.UnsignedIntType;
    this.shaftA = new THREE.WebGLRenderTarget(1, 1, hf);
    this.shaftB = new THREE.WebGLRenderTarget(1, 1, hf);
    for (let i = 0; i < 6; i++) { this.bloomDown.push(new THREE.WebGLRenderTarget(1, 1, hf)); this.bloomUp.push(new THREE.WebGLRenderTarget(1, 1, hf)); }
    this.shafts = new FullscreenPass(SHAFT_FS, withShared({
      tDepth: {value: this.sceneRT.depthTexture}, uInvProj: {value: new THREE.Matrix4()}, uCamWorld: {value: new THREE.Matrix4()}, uGain: {value: 1},
    }));
    this.blur = new FullscreenPass(BLUR_FS, {tSrc: {value: null}, uDir: {value: new THREE.Vector2()}});
    this.down = new FullscreenPass(DOWN_FS, {tSrc: {value: null}, uTexel: {value: new THREE.Vector2()}, uThreshold: {value: 0}});
    this.up = new FullscreenPass(UP_FS, {tSrc: {value: null}, tBase: {value: null}, uTexel: {value: new THREE.Vector2()}});
    this.dofRT = new THREE.WebGLRenderTarget(1, 1, hf);
    this.dof = new FullscreenPass(DOF_FS, {
      tScene: {value: this.sceneRT.texture}, tDepth: {value: this.sceneRT.depthTexture}, uClip: {value: new THREE.Vector2(0.1, 100)},
      uFocus: {value: 10}, uK: {value: 0}, uMaxCoC: {value: 1}, uPx: {value: new THREE.Vector2()},
    });
    this.composite = new FullscreenPass(COMPOSITE_FS, {
      tScene: {value: this.sceneRT.texture}, tDof: {value: this.dofRT.texture}, tShafts: {value: this.shaftA.texture}, tBloom: {value: null},
      uExposure: {value: 1}, uBloom: {value: 0.05}, uTime: {value: 0}, uDofOn: {value: 0},
    });
    this.setSize(w, h);
  }

  setSize(w: number, h: number): void {
    this.w = w; this.h = h;
    this.sceneRT.setSize(w, h);
    const hw = Math.max(1, Math.floor(w / 2)), hh = Math.max(1, Math.floor(h / 2));
    this.shaftA.setSize(hw, hh); this.shaftB.setSize(hw, hh);
    this.dofRT.setSize(hw, hh);
    for (let i = 0; i < 6; i++) {
      const s = 2 << i;
      this.bloomDown[i].setSize(Math.max(1, Math.floor(w / s)), Math.max(1, Math.floor(h / s)));
      this.bloomUp[i].setSize(Math.max(1, Math.floor(w / s)), Math.max(1, Math.floor(h / s)));
    }
  }

  /** After the scene was drawn into sceneRT: shafts, bloom and the final picture on the canvas. */
  finish(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, time: number): void {
    const su = this.shafts.material.uniforms;
    su.uInvProj.value.copy(camera.projectionMatrixInverse);
    su.uCamWorld.value.copy(camera.matrixWorld);
    su.uGain.value = this.shaftGain;
    this.shafts.render(renderer, this.shaftA);
    const bu = this.blur.material.uniforms;
    bu.tSrc.value = this.shaftA.texture; bu.uDir.value.set(1 / this.shaftA.width, 0);
    this.blur.render(renderer, this.shaftB);
    bu.tSrc.value = this.shaftB.texture; bu.uDir.value.set(0, 1 / this.shaftA.height);
    this.blur.render(renderer, this.shaftA);

    // bloom: threshold + downsample chain, then tent upsampling back up
    const du = this.down.material.uniforms;
    let src: THREE.Texture = this.sceneRT.texture, sw = this.w, sh = this.h;
    for (let i = 0; i < 6; i++) {
      du.tSrc.value = src; du.uTexel.value.set(0.5 / sw, 0.5 / sh); du.uThreshold.value = i === 0 ? 0.55 : 0;
      this.down.render(renderer, this.bloomDown[i]);
      src = this.bloomDown[i].texture; sw = this.bloomDown[i].width; sh = this.bloomDown[i].height;
    }
    const uu = this.up.material.uniforms;
    let low: THREE.WebGLRenderTarget = this.bloomDown[5];
    for (let i = 4; i >= 0; i--) {
      uu.tSrc.value = low.texture; uu.tBase.value = this.bloomDown[i].texture; uu.uTexel.value.set(1 / low.width, 1 / low.height);
      this.up.render(renderer, this.bloomUp[i]);
      low = this.bloomUp[i];
    }
    const dofOn = this.dofK > 0.05;
    if (dofOn) {
      const fu = this.dof.material.uniforms;
      const k = this.dofK * this.h / 1080;
      fu.uClip.value.set(camera.near, camera.far);
      fu.uFocus.value = this.dofFocus; fu.uK.value = k; fu.uMaxCoC.value = Math.max(1, k * 1.1);
      fu.uPx.value.set(1 / this.w, 1 / this.h);
      this.dof.render(renderer, this.dofRT);
    }
    const cu = this.composite.material.uniforms;
    cu.uDofOn.value = dofOn ? 1 : 0;
    cu.tBloom.value = this.bloomUp[0].texture;
    cu.uExposure.value = this.exposure; cu.uBloom.value = this.bloom; cu.uTime.value = time;
    this.composite.render(renderer, null);
  }
}
