// The director: what the film looks like at time t. A pure function, so the same t always
// gives the same frame, in Studio, in a still and in the final render, in any order.
// Camera moves are keyframed with track(); everything rhythmic comes from the score via sync.ts.
import * as THREE from "three";
import { DEFAULT_POST, type PostParams } from "./post";
import { DURATION, env, hits, pulse } from "./sync";
import { clamp, inQuad, linear, outCubic, smooth, track } from "./timeline";

export const ORB_R = 1.6;

const IMPACTS = hits("impact");
const KICKS = hits("kick");
const BELLS = hits("bell");
const T_IGNITE = IMPACTS[0]?.t ?? 4;

export type Pose = { pos: THREE.Vector3; target: THREE.Vector3; fov: number; roll: number };

export type Shot = {
  cam: Pose;
  orb: { pulse: number; glow: number; shimmer: number; amp: number };
  disc: { bright: number; shock: number; tilt: number };
  sky: number;
  post: PostParams;
};

/** Camera on a slow orbit: angle, distance and height are each keyframed. */
export function cameraAt(t: number): Pose {
  const angle = track([[0, -0.5], [T_IGNITE, -0.05, smooth], [10, 1.35, smooth], [DURATION, 1.6, outCubic]], t);
  const dist = track([[0, 17], [T_IGNITE, 11.5, smooth], [10, 7.6, smooth], [DURATION, 10, smooth]], t);
  const height = track([[0, 1.2], [T_IGNITE, 1.6], [10, 2.8], [DURATION, 3.4]], t);
  // a small shake on the impact, decaying fast; deterministic, no Math.random
  const k = t >= T_IGNITE ? Math.exp(-(t - T_IGNITE) / 0.25) * 0.06 : 0;
  const shake = new THREE.Vector3(Math.sin(t * 71) * k, Math.sin(t * 53 + 1) * k, 0);
  return {
    pos: new THREE.Vector3(Math.sin(angle) * dist, height, Math.cos(angle) * dist).add(shake),
    target: new THREE.Vector3(0, 0.1, 0),
    fov: track([[0, 32], [T_IGNITE, 35], [DURATION, 38]], t),
    roll: track([[0, 0.05], [T_IGNITE, 0], [DURATION, -0.04]], t),
  };
}

export function direct(t: number): Shot {
  const after = t - T_IGNITE;
  const kick = pulse(KICKS, t, 0.12);
  const ignite = after >= 0 ? Math.exp(-after / 0.6) : 0;
  // before the hit the orb breathes with the pads; after it, it holds a hot glow
  const breath = 0.05 + 0.25 * env("pad", t, 0.2, 0.8) * track([[0, 0], [T_IGNITE, 1, inQuad]], t);
  const glow = after < 0 ? breath : 0.5 + 0.5 * ignite - 0.25 * clamp((t - 10) / 2);
  const flash = after >= 0 ? 0.45 * Math.exp(-after / 0.08) : 0;
  const fade = clamp(t / 0.8) * clamp((DURATION - t) / 1.0);
  return {
    cam: cameraAt(t),
    orb: {
      pulse: 0.7 * kick + 1.2 * ignite,
      glow,
      shimmer: pulse(BELLS, t, 0.5),
      amp: 0.1 + 0.08 * ignite + 0.03 * kick,
    },
    disc: {
      bright: track([[0, 0.25], [T_IGNITE, 0.4], [T_IGNITE + 0.3, 1, outCubic], [DURATION, 0.8]], t),
      shock: after >= 0 ? ORB_R + after * 3.2 : -10, // radius of the shock front
      tilt: track([[0, 0.32], [DURATION, 0.2, linear]], t),
    },
    sky: track([[0, 0.6], [T_IGNITE, 1]], t),
    post: {
      ...DEFAULT_POST,
      bloom: 0.4 + 0.25 * glow + 0.15 * kick,
      exposure: 1,
      ca: 0.0012 + 0.004 * ignite,
      flash,
      fade,
      flare: 0.4 * glow + 0.6 * ignite,
      flarePos: new THREE.Vector3(0, 0, 0),
    },
  };
}

export function applyPose(cam: THREE.PerspectiveCamera, p: Pose) {
  cam.position.copy(p.pos);
  cam.up.set(Math.sin(p.roll), Math.cos(p.roll), 0);
  cam.lookAt(p.target);
  cam.fov = p.fov;
  cam.updateProjectionMatrix();
}
