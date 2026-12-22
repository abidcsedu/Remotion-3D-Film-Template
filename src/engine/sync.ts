// Reads src/sync.json, written by audio/score.py. Picture and sound share this one file,
// so every flash, pulse and cut lands on the sample the score put it on.
import raw from "../sync.json";

type Sync = {
  duration: number;
  envRate: number;
  bpm?: number;
  sections: { name: string; start: number; end: number }[];
  events: Record<string, number[][]>;
  env: Record<string, number[]>;
};
const S = raw as unknown as Sync;

export const DURATION = S.duration;
export const BPM = S.bpm ?? 120;
export const SECTIONS = S.sections;

/** One event from the score: when it happens, how hard, and any extra values the score attached. */
export type Hit = { t: number; v: number; data: number[] };

/** All events of one kind, in time order. Each row in sync.json is [time, velocity, ...data]. */
export function hits(name: string): Hit[] {
  const rows = S.events[name];
  if (!rows) throw new Error(`sync.json has no events named "${name}". Known: ${Object.keys(S.events).join(", ")}`);
  return rows.map(([t, v = 1, ...data]) => ({ t, v, data })).sort((a, b) => a.t - b.t);
}

/** Sum of exponentially decaying hits up to time t: 1 on the hit, fading with time constant `decay`. */
export function pulse(list: Hit[], t: number, decay: number, only?: (h: Hit) => boolean): number {
  let s = 0;
  for (const h of list) {
    const age = t - h.t;
    if (age < 0) break;
    if (age < decay * 12 && (!only || only(h))) s += h.v * Math.exp(-age / decay);
  }
  return s;
}

/** The most recent hit at or before t, or undefined before the first one. */
export function lastHit(list: Hit[], t: number): Hit | undefined {
  let found: Hit | undefined;
  for (const h of list) {
    if (h.t > t) break;
    found = h;
  }
  return found;
}

/** Which section t is in, and how far through it (0..1). */
export function sectionAt(t: number) {
  const s = SECTIONS.find((x) => t >= x.start && t < x.end) ?? SECTIONS[SECTIONS.length - 1];
  return { name: s.name, u: Math.min(1, Math.max(0, (t - s.start) / (s.end - s.start))) };
}

const sample = (a: ArrayLike<number>, t: number) => {
  const x = Math.min(Math.max(t * S.envRate, 0), a.length - 1);
  const i = Math.floor(x);
  const j = Math.min(i + 1, a.length - 1);
  return a[i] + (a[j] - a[i]) * (x - i);
};

/** Smooth an envelope with separate attack and release times, so lights rise fast and fall slowly. */
function follow(arr: number[], attack: number, release: number): Float32Array {
  const out = new Float32Array(arr.length);
  const dt = 1 / S.envRate;
  const ka = 1 - Math.exp(-dt / attack);
  const kr = 1 - Math.exp(-dt / release);
  let y = 0;
  for (let i = 0; i < arr.length; i++) {
    y += (arr[i] > y ? ka : kr) * (arr[i] - y);
    out[i] = y;
  }
  return out;
}

const cache = new Map<string, Float32Array>();

/** Loudness (0..1) of a stem group at time t, as score.py measured it. */
export function env(name: string, t: number, attack = 0.03, release = 0.3): number {
  const key = `${name}:${attack}:${release}`;
  let a = cache.get(key);
  if (!a) {
    const src = S.env[name];
    if (!src) throw new Error(`sync.json has no envelope named "${name}". Known: ${Object.keys(S.env).join(", ")}`);
    a = follow(src, attack, release);
    cache.set(key, a);
  }
  return sample(a, t);
}
