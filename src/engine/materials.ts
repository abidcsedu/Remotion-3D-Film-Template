// Procedural shaders for the example scene. Every surface is computed; nothing is loaded.
// Output is linear HDR light: values above 1 are fine, the grade in post.ts tone-maps them.
// Rule of thumb: never call pow() on a value that can go negative (use sq(), max() or abs()).
import * as THREE from "three";
import { NOISE } from "./glsl";

const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending } as const;

/** A faint nebula on a sphere around the camera. */
export const skyMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { uBright: { value: 1 } },
    depthWrite: false,
    depthTest: false,
    side: THREE.BackSide,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uBright;
      varying vec3 vDir;
      ${NOISE}
      void main() {
        vec3 d = normalize(vDir);
        float n = fbm(d * 2.2);
        float m = fbm(d * 4.5 + n * 1.5 + 3.0);
        vec3 col = vec3(0.10, 0.05, 0.16) * smoothstep(-0.1, 0.7, n);
        col += vec3(0.02, 0.07, 0.12) * smoothstep(0.0, 0.8, m);
        gl_FragColor = vec4(col * 0.35 * uBright, 1.0);
      }`,
  });

/** Point stars with a slow twinkle. Attributes: aColor, aSize, aPhase. */
export const starMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { uBright: { value: 1 }, uTime: { value: 0 } },
    ...additive,
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute vec3 aColor;
      attribute float aPhase;
      uniform float uBright, uTime;
      varying vec3 vCol;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize;
        vCol = aColor * uBright * (0.85 + 0.15 * sin(uTime * (1.0 + 2.0 * aPhase) + aPhase * 30.0));
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() {
        float r2 = dot(gl_PointCoord - 0.5, gl_PointCoord - 0.5) * 4.0;
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vCol * exp(-r2 * 4.0), 1.0);
      }`,
  });

/** The orb: a noise-displaced sphere with a cool rim and hot veins that flare on every kick. */
export const orbMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uGlow: { value: 0 },
      uShimmer: { value: 0 },
      uAmp: { value: 0.12 },
      uCam: { value: new THREE.Vector3() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uPulse, uAmp;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vObj;
      varying float vDisp;
      ${NOISE}
      void main() {
        float d = fbm3(position * 1.4 + vec3(0.0, uTime * 0.25, 0.0));
        float disp = uAmp * (0.7 * d + 0.5 * uPulse * snoise(position * 3.0 + uTime));
        vec4 w = modelMatrix * vec4(position + normal * disp, 1.0);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vObj = position;
        vDisp = d;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uPulse, uGlow, uShimmer;
      uniform vec3 uCam;
      varying vec3 vW;
      varying vec3 vN;
      varying vec3 vObj;
      varying float vDisp;
      ${NOISE}
      void main() {
        vec3 V = normalize(uCam - vW);
        float fres = pow(1.0 - max(dot(normalize(vN), V), 0.0), 3.0);
        float veins = pow(1.0 - abs(snoise(vObj * 2.2 + vec3(0.0, 0.0, uTime * 0.3))), 9.0);
        float fine = pow(1.0 - abs(snoise(vObj * 6.0 - uTime * 0.2)), 14.0);
        vec3 hot = vec3(1.0, 0.42, 0.14);
        vec3 cool = vec3(0.25, 0.5, 1.0);
        vec3 col = vec3(0.012, 0.01, 0.03);
        col += cool * fres * (0.5 + 0.8 * uGlow + 1.5 * uShimmer);
        col += hot * (veins + 0.5 * fine) * (0.12 + 0.9 * uGlow + 1.1 * uPulse);
        col += hot * smoothstep(0.15, 0.6, vDisp) * uGlow * 0.25;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });

/** A soft camera-facing halo around the orb. */
export const haloMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: { uGlow: { value: 0 }, uPulse: { value: 0 } },
    ...additive,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float uGlow, uPulse;
      varying vec2 vUv;
      void main() {
        float r = length(vUv - 0.5) * 2.0;
        vec3 col = vec3(1.0, 0.5, 0.22) * exp(-r * r * 9.0) * (0.08 * uGlow + 0.12 * uPulse);
        col += vec3(0.3, 0.5, 1.0) * exp(-r * 3.5) * 0.06 * (0.3 + uGlow);
        gl_FragColor = vec4(col * smoothstep(1.0, 0.7, r), 1.0);
      }`,
  });

/**
 * A disc of particles orbiting the orb, animated entirely on the GPU: inner ones move faster
 * (Keplerian, speed ~ r^-1.5) and the impact pushes a shock wave outward through them.
 * Attributes: aOrbit (radius, angle, height, speed), aColor, aSize.
 */
export const discMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPulse: { value: 0 },
      uBright: { value: 0 },
      uShock: { value: -10 },
      uScale: { value: 900 },
    },
    ...additive,
    vertexShader: /* glsl */ `
      attribute vec4 aOrbit;
      attribute vec3 aColor;
      attribute float aSize;
      uniform float uTime, uPulse, uBright, uShock, uScale;
      varying vec3 vCol;
      void main() {
        float r = aOrbit.x;
        float a = aOrbit.y + uTime * aOrbit.w;
        float dw = (r - uShock) * 1.6;
        float wave = exp(-dw * dw);
        float rr = r + 0.35 * wave;
        vec3 p = vec3(cos(a) * rr, aOrbit.z * (1.0 + 2.0 * wave), sin(a) * rr);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
        vCol = aColor * uBright * (0.6 + 0.6 * uPulse * exp(-r * 0.35) + 2.5 * wave);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vCol;
      void main() {
        float r2 = dot(gl_PointCoord - 0.5, gl_PointCoord - 0.5) * 4.0;
        if (r2 > 1.0) discard;
        gl_FragColor = vec4(vCol * exp(-r2 * 3.0), 1.0);
      }`,
  });
