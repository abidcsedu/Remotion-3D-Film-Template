"""
DSP toolkit: band-limited oscillators, filters, synthetic reverb, instruments and mastering,
all from NumPy/SciPy. No samples, no plugins: every sound is computed.

Call configure(duration) once before rendering anything: it sets the length of the film,
which place(), bass_line() and the mastering helpers rely on.
"""
import json
import math
import wave
from pathlib import Path

import numpy as np
from scipy import signal
from scipy.ndimage import maximum_filter1d, minimum_filter1d, uniform_filter1d

SR = 48000
TAU = 2 * math.pi
DUR = 10.0
N = int(SR * DUR)
rng = np.random.default_rng(1)


def configure(duration, seed=1):
    """Set the film's length in seconds and reseed the noise, so every run renders the same audio."""
    global DUR, N, rng
    DUR = float(duration)
    N = int(round(SR * DUR))
    rng = np.random.default_rng(seed)


def bus():
    """An empty stereo track as long as the film."""
    return np.zeros((N, 2))


# --------------------------------------------------------------------------- helpers
def midi(n):
    return 440.0 * 2.0 ** ((n - 69) / 12.0)


def sec(s):
    return int(round(s * SR))


def tt(n):
    return np.arange(n) / SR


def stereo(x):
    return x if x.ndim == 2 else np.stack([x, x], axis=1)


def pan_gains(pan):
    a = (pan + 1.0) * math.pi / 4.0
    return math.cos(a), math.sin(a)


def place(bus, x, t, gain=1.0, pan=0.0):
    """Mix a mono or stereo clip into a stereo bus at time t (seconds)."""
    i = sec(t)
    if i >= N or i < 0:
        return
    x = x[: N - i]
    if x.ndim == 1:
        l, r = pan_gains(pan)
        bus[i : i + len(x), 0] += x * gain * l * math.sqrt(2)
        bus[i : i + len(x), 1] += x * gain * r * math.sqrt(2)
    else:
        bus[i : i + len(x)] += x * gain


def edge(x, fin=0.002, fout=0.01):
    """Short fades so no clip starts or ends on a click."""
    n = len(x)
    a = min(sec(fin), n // 2)
    b = min(sec(fout), n // 2)
    w = np.ones(n)
    if a > 0:
        w[:a] = np.linspace(0, 1, a)
    if b > 0:
        w[-b:] *= np.linspace(1, 0, b)
    return x * (w if x.ndim == 1 else w[:, None])


def butter(x, kind, fc, order=2):
    sos = signal.butter(order, fc, kind, fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def tv_filter(x, fc, q=0.707, kind="lp", block=32):
    """Time-varying RBJ biquad: coefficients are refreshed every `block` samples."""
    x2 = x if x.ndim == 2 else x[:, None]
    n = len(x2)
    y = np.empty_like(x2)
    zi = np.zeros((2, x2.shape[1]))
    fc = np.clip(np.broadcast_to(fc, (n,)), 20.0, SR * 0.45)
    for i in range(0, n, block):
        w0 = TAU * fc[min(i + block // 2, n - 1)] / SR
        cw, sw = math.cos(w0), math.sin(w0)
        alpha = sw / (2 * q)
        if kind == "lp":
            b = np.array([(1 - cw) / 2, 1 - cw, (1 - cw) / 2])
        elif kind == "hp":
            b = np.array([(1 + cw) / 2, -(1 + cw), (1 + cw) / 2])
        else:  # band-pass, 0 dB peak
            b = np.array([alpha, 0.0, -alpha])
        a = np.array([1 + alpha, -2 * cw, 1 - alpha])
        y[i : i + block], zi = signal.lfilter(b / a[0], a / a[0], x2[i : i + block], axis=0, zi=zi)
    return y if x.ndim == 2 else y[:, 0]


def saw(freq, n, phase=0.0):
    """Band-limited (polyBLEP) sawtooth. `freq` may be a scalar or a per-sample array."""
    dt = np.broadcast_to(np.asarray(freq, dtype=np.float64), (n,)) / SR
    ph = (phase + np.cumsum(dt)) % 1.0
    y = 2.0 * ph - 1.0
    lo = ph < dt
    u = ph[lo] / dt[lo]
    y[lo] -= u + u - u * u - 1.0
    hi = ph > 1.0 - dt
    u = (ph[hi] - 1.0) / dt[hi]
    y[hi] -= u * u + u + u + 1.0
    return y


def supersaw(freq, n, voices=7, detune=0.011, spread=0.9):
    """Detuned saw stack, spread across the stereo field."""
    out = np.zeros((n, 2))
    for k in range(voices):
        d = (k / (voices - 1) - 0.5) * 2.0
        y = saw(np.asarray(freq) * (1.0 + detune * d + rng.normal(0, detune * 0.08)), n, rng.random())
        l, r = pan_gains(d * spread)
        out[:, 0] += y * l
        out[:, 1] += y * r
    return out / math.sqrt(voices)


def noise(n, ch=1):
    return rng.standard_normal(n) if ch == 1 else rng.standard_normal((n, 2))


def make_ir(decay, predelay=0.012, lo=250.0, hi=7500.0, seed=1):
    """Synthetic reverb impulse response: decaying noise whose highs die faster than its lows."""
    r = np.random.default_rng(seed)
    n = sec(decay * 1.5)
    t = tt(n)
    body = r.standard_normal((n, 2)) * np.exp(-6.91 * t / decay)[:, None]
    air = butter(r.standard_normal((n, 2)), "high", 3500.0) * np.exp(-6.91 * t / (decay * 0.35))[:, None]
    ir = butter(butter(body + 0.8 * air, "high", lo), "low", hi)
    ir *= np.minimum(1.0, t / 0.004)[:, None]  # soften the onset
    ir = np.concatenate([np.zeros((sec(predelay), 2)), ir])
    return ir / np.sqrt((ir**2).sum(axis=0).mean())


def convolve(x, ir):
    return np.stack([signal.fftconvolve(x[:, c], ir[:, c])[: len(x)] for c in (0, 1)], axis=1)


def pingpong(x, time, fb=0.5, taps=6):
    """Feedback delay that bounces left/right and darkens on every repeat."""
    out = np.zeros_like(x)
    mono = x.mean(axis=1)
    d = sec(time)
    for k in range(1, taps + 1):
        if k * d >= len(x):
            break
        rep = butter(mono, "low", max(1200.0, 7000.0 * 0.78**k))
        out[k * d :, k % 2] += (fb**k) * rep[: len(x) - k * d]
    return out


def loud_rms(x, win=1.0):
    """RMS of the loudest `win`-second stretch."""
    p = (stereo(x) ** 2).mean(axis=1)
    return math.sqrt(uniform_filter1d(p, size=sec(win), mode="constant").max())


def to_rms(x, target, win=1.0):
    return x * (target / max(loud_rms(x, win), 1e-9))


def to_peak(x, target):
    return x * (target / max(np.abs(x).max(), 1e-9))


# --------------------------------------------------------------------------- instruments
def kick(f0=170.0, f1=47.0, tau_p=0.042, tau_a=0.17, click=0.45, drive=1.7, dur=0.5):
    n = sec(dur)
    t = tt(n)
    f = f1 + (f0 - f1) * np.exp(-t / tau_p)
    body = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / tau_a) * np.minimum(1.0, t / 0.0015)
    clk = butter(noise(n), "high", 3000.0) * np.exp(-t / 0.004) * click
    return edge(np.tanh((body + clk) * drive) / math.tanh(drive), 0.0005, 0.03)


def heartbeat(vel):
    """A soft, round thump."""
    y = kick(f0=95.0, f1=41.0, tau_p=0.05, tau_a=0.2 + 0.05 * vel, click=0.05, drive=1.2, dur=0.6)
    return butter(y, "low", 380.0) * vel


def clap(dur=0.4):
    n = sec(dur)
    t = tt(n)
    env = np.zeros(n)
    for t0 in (0.0, 0.011, 0.022):
        m = t >= t0
        env[m] += np.exp(-(t[m] - t0) / 0.005)
    m = t >= 0.03
    env[m] += 1.3 * np.exp(-(t[m] - 0.03) / 0.075)
    return edge(butter(butter(noise(n, 2), "high", 900.0), "low", 4200.0) * env[:, None], 0.0005, 0.02)


def snare(vel, tone=190.0):
    n = sec(0.16)
    t = tt(n)
    nz = butter(noise(n), "high", 1800.0) * np.exp(-t / (0.035 + 0.03 * vel))
    body = np.sin(TAU * (tone + 60 * np.exp(-t / 0.02)) * t) * np.exp(-t / 0.045)
    return edge((nz * 0.8 + body * 0.6) * vel, 0.0005, 0.01)


def hat(vel, is_open):
    n = sec(0.3 if is_open else 0.07)
    t = tt(n)
    y = butter(noise(n), "high", 7800.0, 4) * np.exp(-t / (0.075 if is_open else 0.016))
    return edge(y * vel, 0.0005, 0.01)


def crash(dur=2.6):
    n = sec(dur)
    t = tt(n)
    hi = butter(noise(n, 2), "high", 4200.0) * np.exp(-t / 0.75)[:, None]
    mid = butter(butter(noise(n, 2), "high", 400.0), "low", 3500.0) * np.exp(-t / 0.22)[:, None]
    return edge(hi + 0.6 * mid, 0.001, 0.2)


def impact(dur=3.2):
    """Sub drop plus a thud: the big hit on a downbeat."""
    n = sec(dur)
    t = tt(n)
    f = 34.0 + 70.0 * np.exp(-t / 0.11)
    sub = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-t / 0.85) * np.minimum(1.0, t / 0.002)
    thud = butter(noise(n), "low", 220.0) * np.exp(-t / 0.09) * 1.5
    return edge(np.tanh((sub + thud) * 1.4), 0.0005, 0.3)


def fm_pluck(f, vel=1.0, bright=1.0, dur=0.42):
    """Two-operator FM pluck. The modulation index decays, so it sounds like a closing filter."""
    n = sec(dur)
    t = tt(n)
    index = (2.8 * bright * np.exp(-t / 0.04) + 0.3 * bright) * min(1.0, 1400.0 / f)
    y = np.sin(TAU * f * t + index * np.sin(TAU * 2.0 * f * t))
    y += 0.35 * np.sin(TAU * 0.5 * f * t)
    env = np.exp(-t / (0.09 + 0.05 * bright)) * np.minimum(1.0, t / 0.0012)
    return edge(y * env * vel, 0.0, 0.02)


def bell(f, vel=1.0, dur=4.0):
    """Inharmonic FM bell with a long, glassy tail."""
    n = sec(dur)
    t = tt(n)
    k = min(1.0, 1100.0 / f)  # keep sidebands under Nyquist on high notes
    y = np.sin(TAU * f * t + 1.9 * k * vel * np.exp(-t / 0.55) * np.sin(TAU * 3.5 * f * t)) * np.exp(-t / 1.15)
    y += 0.4 * np.sin(TAU * 2.0 * f * t + 0.6 * k * np.exp(-t / 0.2) * np.sin(TAU * 5.4 * f * t)) * np.exp(-t / 0.7)
    y += 0.18 * k * np.sin(TAU * 4.02 * f * t) * np.exp(-t / 0.3)
    return edge(y * np.minimum(1.0, t / 0.002) * vel, 0.0, 0.4)


def lead_note(f, dur):
    n = sec(dur + 0.09)
    t = tt(n)
    vib = 1.0 + 0.004 * np.sin(TAU * 5.6 * t) * np.clip((t - 0.16) / 0.2, 0, 1)
    y = supersaw(f * vib, n, voices=5, detune=0.007, spread=0.6)
    y += 0.3 * np.sin(TAU * 0.5 * f * t)[:, None]
    env = np.minimum(1.0, t / 0.008) * np.where(t < dur, 0.75 + 0.25 * np.exp(-t / 0.12), np.exp(-(t - dur) / 0.03))
    cut = np.minimum(8500.0, f * 4.0 + 5200.0 * np.exp(-t / 0.25))
    return edge(tv_filter(y, cut, q=0.9) * env[:, None], 0.0, 0.01)


def pad_chord(notes, dur, cut, q=0.8, detune=0.011):
    n = sec(dur)
    y = np.zeros((n, 2))
    for m in notes:
        y += supersaw(midi(m), n, detune=detune)
    return tv_filter(y, cut, q=q)


def bass_line(notes):
    """Rolling bass, rendered as one stream so a single filter sweep can pluck every note."""
    osc = np.zeros(N)
    sub = np.zeros(N)
    cut = np.full(N, 140.0)
    for t0, m, vel, dur in notes:
        i = sec(t0)
        n = min(sec(dur), N - i)
        t = tt(n)
        f = midi(m)
        env = np.minimum(1.0, t / 0.004) * np.exp(-t / (dur * 0.8))
        osc[i : i + n] += (0.75 * saw(f, n) + 0.35 * saw(f * 2.006, n, 0.37)) * env * vel
        sub[i : i + n] += np.sin(TAU * f * t) * np.minimum(1.0, t / 0.006) * np.exp(-t / (dur * 1.1)) * vel
        cut[i : i + n] = 170.0 + 2600.0 * vel * np.exp(-t / 0.045)
    osc = tv_filter(osc, cut, q=1.3)
    return np.tanh((0.8 * osc + 0.95 * sub) * 1.5)


def riser(dur, f_lo, f_hi, m0, m1):
    """Noise sweep + gliding supersaw with a tremolo that accelerates into the downbeat."""
    n = sec(dur)
    u = np.linspace(0.0, 1.0, n)
    nz = tv_filter(noise(n, 2), f_lo * (f_hi / f_lo) ** (u**1.25), q=2.4, kind="bp") * (u**2.0)[:, None]
    f = midi(m0) * 2.0 ** ((m1 - m0) / 12.0 * u**1.6)
    tone = tv_filter(supersaw(f, n, voices=5, detune=0.012), 500.0 + 7500.0 * u**2.2, q=1.1) * (u**1.8)[:, None]
    trem = 0.62 + 0.38 * np.sin(TAU * np.cumsum(4.0 * 2.0 ** (3.0 * u)) / SR)
    return edge((1.1 * nz + 0.55 * tone) * trem[:, None], 0.01, 0.008)


def reverse_swell(dur, ir):
    """A reversed reverb tail: the inhale before a downbeat."""
    n = sec(dur)
    src = np.zeros((n, 2))
    src[: sec(0.3)] = butter(noise(sec(0.3), 2), "high", 2500.0) * np.exp(-tt(sec(0.3)) / 0.05)[:, None]
    wet = convolve(src, ir)[::-1].copy()
    return edge(wet * (np.linspace(0, 1, n) ** 1.5)[:, None], 0.05, 0.004)


def wind(n):
    """Slowly wandering band-passed noise, like air moving."""
    t = tt(n)
    fc = 520.0 + 260.0 * np.sin(TAU * 0.11 * t) + 180.0 * np.sin(TAU * 0.07 * t + 1.3)
    y = tv_filter(noise(n, 2), fc, q=1.6, kind="bp", block=128)
    return y * (0.7 + 0.3 * np.sin(TAU * 0.19 * t + 0.5))[:, None]


def string_pad(notes, dur, cut, attack=1.6, release=2.5):
    """Slow strings: a supersaw per note with a gentle chorus, through a moving low-pass."""
    n = sec(dur + release)
    t = tt(n)
    y = np.zeros((n, 2))
    for m in notes:
        y += supersaw(midi(m) * (1 + 0.003 * np.sin(TAU * 0.21 * t + m)), n, voices=7, detune=0.009)
    y = tv_filter(y, cut, q=0.75)
    env = np.minimum(1.0, t / attack) ** 1.5 * np.where(t < dur, 1.0, np.exp(-(t - dur) / (release / 3)))
    return edge(y * env[:, None], 0.01, 0.2)


def choir(notes, dur, attack=2.5, release=3.0):
    """Saw voices through 'ah' formants: a wordless choir."""
    n = sec(dur + release)
    t = tt(n)
    y = np.zeros((n, 2))
    for j, m in enumerate(notes):
        src = saw(midi(m) * (1 + 0.006 * np.sin(TAU * (4.8 + 0.3 * j) * t)), n, rng.random())
        voice = sum(g * tv_filter(src, f, q=q, kind="bp") for f, q, g in ((730, 6, 1.0), (1090, 8, 0.5), (2440, 10, 0.25)))
        l, r = pan_gains((j / max(len(notes) - 1, 1) - 0.5) * 1.2)
        y[:, 0] += voice * l
        y[:, 1] += voice * r
    env = np.minimum(1.0, t / attack) ** 2 * np.where(t < dur, 1.0, np.exp(-(t - dur) / (release / 3)))
    return edge(y * env[:, None], 0.01, 0.2)


def shaker(vel):
    n = sec(0.09)
    t = tt(n)
    y = butter(noise(n), "high", 6500.0, 4) * np.exp(-t / 0.022) * np.minimum(1.0, t / 0.006)
    return edge(y * vel, 0.0005, 0.01)


def soft_kick(vel):
    y = kick(f0=120.0, f1=44.0, tau_p=0.05, tau_a=0.24, click=0.08, drive=1.3, dur=0.7)
    return butter(y, "low", 900.0) * vel


def whoosh(dur):
    """Band-passed noise sweeping upward and swelling in the middle: a fly-by."""
    n = sec(dur)
    u = np.linspace(0, 1, n)
    env = np.sin(math.pi * u) ** 1.5
    y = tv_filter(noise(n, 2), 250.0 * (40.0**u), q=1.4, kind="bp")
    return edge(y * env[:, None], 0.05, 0.05)


# --------------------------------------------------------------------------- mixing and mastering
def duck(hits, depth=0.45, release=0.16):
    """Sidechain gain curve: dips under each (time, velocity) hit and recovers. Multiply a stem by it."""
    g = np.ones(N)
    for t, vel in hits:
        i = sec(t)
        n = min(sec(release * 3), N - i)
        if n <= 0:
            continue
        g[i : i + n] = np.minimum(g[i : i + n], 1.0 - depth * vel * np.exp(-tt(n) / release))
    return uniform_filter1d(g, size=sec(0.005))[:, None]


def master(stems, ceiling_db=-1.0, fade_out=2.0):
    """Sum the stems, saturate gently, limit with look-ahead, fade, and normalise to the ceiling."""
    mix = butter(sum(stems.values()), "high", 22.0)
    mix = np.tanh(mix * 1.1) / math.tanh(1.1)
    peak = maximum_filter1d(np.abs(mix).max(axis=1), size=2 * sec(0.004) + 1)
    need = np.minimum(1.0, 0.92 / np.maximum(peak, 1e-9))
    gain = uniform_filter1d(minimum_filter1d(need, size=sec(0.06)), size=sec(0.004))
    mix = mix * gain[:, None]
    env = np.ones(N)
    env[: sec(0.05)] = np.linspace(0, 1, sec(0.05))
    if fade_out > 0:
        env[-sec(fade_out) :] = np.linspace(1, 0, sec(fade_out)) ** 2
    mix *= env[:, None]
    print(f"limiter: deepest {20 * math.log10(max(gain.min(), 1e-9)):.1f} dB")
    return to_peak(mix, 10 ** (ceiling_db / 20.0))


def envelope(x, rate=120):
    """Loudness of a stem, `rate` values per second, normalised to 0..1. The picture reads these."""
    hop = SR // rate
    p = uniform_filter1d((stereo(x) ** 2).mean(axis=1), size=2 * hop, mode="constant")
    e = np.sqrt(np.maximum(p[::hop][: int(DUR * rate)], 0.0))
    return np.round(np.clip(e / max(np.percentile(e, 99.7), 1e-9), 0.0, 1.0), 3).tolist()


def write_wav(path, x):
    """48 kHz, 16-bit stereo with TPDF dither."""
    dither = (rng.random(x.shape) - rng.random(x.shape)) / 32768.0
    pcm = np.clip((x + dither) * 32767.0, -32768, 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


def write_sync(path, sections, events, envs, env_rate=120, **extra):
    """The contract with the picture: src/sync.json. Every event is a list that starts [time, velocity, ...]."""
    sync = {
        "duration": DUR,
        "envRate": env_rate,
        "sections": [{"name": n, "start": a, "end": b} for n, a, b in sections],
        "events": {k: [[round(float(v), 5) for v in (e if isinstance(e, (list, tuple)) else [e, 1.0])] for e in evs] for k, evs in events.items()},
        "env": {k: envelope(v, env_rate) for k, v in envs.items()},
        **extra,
    }
    Path(path).write_text(json.dumps(sync, separators=(",", ":")))


def report(mix, sections):
    db = lambda v: 20 * math.log10(max(v, 1e-9))
    print(f"{len(mix) / SR:.3f} s  peak {db(np.abs(mix).max()):.2f} dBFS")
    for name, a, b in sections:
        seg = mix[sec(a) : sec(b)]
        print(f"  {name:10s} {a:5.1f}-{b:5.1f}s  rms {db(math.sqrt((seg**2).mean())):6.1f} dBFS")
