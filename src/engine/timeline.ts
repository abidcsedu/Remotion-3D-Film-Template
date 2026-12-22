// Keyframe tracks and easing. Every animated value in the film is a pure function of time.

export type Ease = (u: number) => number;

export const linear: Ease = (u) => u;
export const smooth: Ease = (u) => u * u * (3 - 2 * u);
export const inQuad: Ease = (u) => u * u;
export const outQuad: Ease = (u) => 1 - (1 - u) * (1 - u);
export const inCubic: Ease = (u) => u * u * u;
export const outCubic: Ease = (u) => 1 - (1 - u) ** 3;

/** [time, value, easing used to arrive at this key] */
export type Key = [number, number, Ease?];

export function track(keys: Key[], t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1, ease = smooth] = keys[i];
    if (t < t1) {
      const [t0, v0] = keys[i - 1];
      return v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

export const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
export const mix = (a: number, b: number, u: number) => a + (b - a) * u;
export const ramp = (t: number, t0: number, t1: number, ease: Ease = linear) => ease(clamp((t - t0) / (t1 - t0)));

/** Deterministic PRNG, so every render of a frame is identical. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
