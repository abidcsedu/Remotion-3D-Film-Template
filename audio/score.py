#!/usr/bin/env python3
"""
The score, and the clock of the film. Edit this file first when you make a new film.

Time belongs to the music. This script decides when everything happens (sections, hits,
notes), renders the soundtrack, and writes the same timings to src/sync.json, which the
picture reads. Picture and sound come from one list of events, so they cannot drift.

Writes:
  public/score.wav   48 kHz / 16-bit stereo, exactly DUR seconds
  src/sync.json      duration, sections, events ([time, velocity, ...]) and stem loudness

Run:  npm run audio        (or .venv/bin/python audio/score.py)

The example is "PULSE", 12 s at 120 BPM in A minor:
  0-4 s   breath     pads swell, a riser climbs into the downbeat
  4 s     impact     the orb ignites (the picture flashes on this hit)
  4-10 s  pulse      a kick on every beat, a bell on every bar, the pads duck under the kick
  10-12   release    the last chord rings out
"""
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import dsp  # noqa: E402
from dsp import (  # noqa: E402
    TAU, bell, butter, convolve, edge, impact, make_ir, midi, place, riser, sec, shaker,
    soft_kick, string_pad, to_peak, to_rms, tt,
)

ROOT = Path(__file__).resolve().parent.parent
DUR = 12.0
BPM = 120
BEAT = 60 / BPM
dsp.configure(DUR, seed=12)
N = dsp.N

SECTIONS = [("breath", 0.0, 4.0), ("pulse", 4.0, 10.0), ("release", 10.0, DUR)]

# (start, bass, voicing) in MIDI note numbers: Am - F - C - G - Am
CHORDS = [
    (0.0, 45, [57, 60, 64, 69]),
    (4.0, 41, [57, 60, 65, 69]),
    (6.0, 48, [55, 60, 64, 67]),
    (8.0, 43, [55, 59, 62, 67]),
    (10.0, 45, [57, 60, 64, 69, 72]),
]
BELL_NOTES = [76, 72, 79, 74, 81, 76]  # one per bar from the downbeat


def build_events():
    """Every moment the picture can react to. Each event is [time, velocity, ...anything else]."""
    beats = np.arange(4.0, 10.0 - 1e-6, BEAT)
    kick = [[t, 1.0 if i % 4 == 0 else 0.8] for i, t in enumerate(beats)]
    shake = [[t + BEAT / 2, 0.7 if i % 2 else 0.5] for i, t in enumerate(beats)]
    bells = [[4.0 + 4 * BEAT * k, 0.9, m] for k, m in enumerate(BELL_NOTES) if 4.0 + 4 * BEAT * k < 10.5]
    return {"impact": [[4.0, 1.0]], "kick": kick, "shaker": shake, "bell": bells}


def render(ev):
    hall = make_ir(3.5, predelay=0.025, seed=7)
    s = {k: dsp.bus() for k in ("pad", "sub", "bell", "kick", "shaker", "fx", "impact")}

    for k, (t0, bass, voicing) in enumerate(CHORDS):
        t1 = CHORDS[k + 1][0] if k + 1 < len(CHORDS) else DUR
        dur = t1 - t0
        n = sec(dur + 2.5)
        cut = (700.0 if t0 < 4 else 2400.0) * (1.0 + 0.3 * np.sin(TAU * 0.2 * tt(n) + k))
        place(s["pad"], string_pad(voicing, dur, cut, attack=2.5 if t0 == 0 else 0.6), max(t0 - 0.3, 0.0))
        n = sec(dur + 1.5)
        sub = np.sin(TAU * midi(bass - 12) * tt(n)) + 0.25 * np.sin(TAU * midi(bass) * tt(n))
        env = np.minimum(1.0, tt(n) / 0.8) * np.where(tt(n) < dur, 1.0, np.exp(-(tt(n) - dur) / 0.5))
        place(s["sub"], edge(sub * env, 0.01, 0.1), t0)

    place(s["fx"], riser(3.2, 250.0, 8000.0, 45, 69), 0.8)
    for t, vel in ev["impact"]:
        place(s["impact"], impact(3.5) * vel, t)
    for t, vel in ev["kick"]:
        place(s["kick"], soft_kick(vel), t)
    for i, (t, vel) in enumerate(ev["shaker"]):
        place(s["shaker"], shaker(vel), t, pan=0.35 * math.sin(i * 2.1))
    for i, (t, vel, m) in enumerate(ev["bell"]):
        place(s["bell"], bell(midi(m), vel, dur=3.5), t, pan=0.5 * math.sin(i * 1.7))

    s["pad"] = to_rms(s["pad"], 0.11)
    s["sub"] = to_rms(s["sub"], 0.12)
    s["bell"] = to_peak(s["bell"], 0.3)
    s["kick"] = to_peak(s["kick"], 0.7)
    s["shaker"] = to_peak(s["shaker"], 0.1)
    s["fx"] = to_peak(s["fx"], 0.4)
    s["impact"] = to_peak(s["impact"], 0.8)

    sidechain = dsp.duck(ev["kick"])
    s["pad"] *= sidechain
    s["sub"] *= sidechain

    wet = 0.3 * s["pad"] + 0.8 * s["bell"] + 0.4 * s["fx"] + 0.4 * s["impact"] + 0.15 * s["shaker"]
    s["space"] = 0.22 * butter(convolve(wet, hall), "high", 150.0)
    return s


def main():
    ev = build_events()
    stems = render(ev)
    mix = dsp.master(stems, fade_out=1.5)
    (ROOT / "public").mkdir(exist_ok=True)
    dsp.write_wav(ROOT / "public" / "score.wav", mix)
    dsp.write_sync(
        ROOT / "src" / "sync.json",
        SECTIONS,
        ev,
        # Loudness envelopes the picture can follow. Group stems however suits the film.
        {"pad": stems["pad"] + stems["sub"], "kick": stems["kick"], "bell": stems["bell"], "fx": stems["fx"] + stems["impact"], "master": mix},
        bpm=BPM,
    )
    dsp.report(mix, SECTIONS)
    print("  events:", {k: len(v) for k, v in ev.items()})


if __name__ == "__main__":
    main()
