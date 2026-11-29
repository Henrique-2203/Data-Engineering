"""Original sound effects, synthesised from scratch with numpy (no samples, no licensing issues).

Every sound is generated procedurally and deterministically (fixed seeds):
  click   - plastic brick snapping (resonant noise burst + two short partials)
  thump   - brick hitting the baseplate (low body + click transient)
  whoosh  - a piece falling through air (band-limited noise sweep)
  wave    - the energy wave across the studs (soft shimmering partials)
  blip    - monitor powering on (sine glide + soft hum tail)
  rustle  - headset being picked up (filtered noise)
  key     - keyboard key press
  pop     - figure part popping into place

mix(events, duration, out_wav) renders a list of (time_s, kind, gain_db, params) to a 48 kHz stereo WAV.
"""
import numpy as np, wave, random

SR = 48000


def _env(n, a=0.002, d=0.08):
    t = np.arange(n) / SR
    att = np.clip(t / max(a, 1e-4), 0, 1)
    return att * np.exp(-t / max(d, 1e-4))


def _bp_noise(n, f, q, rng):
    """Cheap resonant band-pass: noise through a 2-pole resonator."""
    x = rng.standard_normal(n)
    w = 2 * np.pi * f / SR
    r = np.exp(-w / (2 * q))
    a1, a2 = -2 * r * np.cos(w), r * r
    y = np.zeros(n)
    y1 = y2 = 0.0
    for i in range(n):
        v = x[i] - a1 * y1 - a2 * y2
        y[i] = v; y2 = y1; y1 = v
    return y / (np.abs(y).max() + 1e-9)


def click(rng, pitch=1.0):
    n = int(0.06 * SR)
    t = np.arange(n) / SR
    body = _bp_noise(n, 2600 * pitch, 6, rng) * _env(n, 0.0005, 0.012)
    part = (np.sin(2 * np.pi * 1450 * pitch * t) * 0.5 + np.sin(2 * np.pi * 3900 * pitch * t) * 0.3) * _env(n, 0.0003, 0.02)
    tick = np.zeros(n); tick[:24] = np.linspace(1, 0, 24)
    return 0.6 * body + 0.45 * part + 0.5 * tick


def thump(rng, pitch=1.0):
    n = int(0.45 * SR)
    t = np.arange(n) / SR
    f = 95 * pitch * (1 + 0.6 * np.exp(-t / 0.03))
    body = np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.001, 0.12)
    return 0.9 * body + 0.7 * np.pad(click(rng, 0.8 * pitch), (0, n - int(0.06 * SR)))


def whoosh(rng, dur=0.8):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    # sweep a one-pole low-pass upward
    out = np.zeros(n); y = 0.0
    for i in range(n):
        fc = 300 + 3200 * (t[i] / dur) ** 2
        a = np.exp(-2 * np.pi * fc / SR)
        y = (1 - a) * x[i] + a * y
        out[i] = y
    env = np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 1.5 * (t / dur)
    return out / (np.abs(out).max() + 1e-9) * env


def wave_fx(rng, dur=1.2):
    n = int(dur * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for k, f in enumerate([660, 990, 1320, 1760, 2200]):
        s += np.sin(2 * np.pi * f * t + rng.uniform(0, 6)) * (0.5 ** k) * (1 + 0.3 * np.sin(2 * np.pi * (6 + k) * t))
    return s * _env(n, 0.02, 0.45) * 0.6


def blip(rng):
    n = int(0.5 * SR)
    t = np.arange(n) / SR
    f = 420 + 520 * np.clip(t / 0.12, 0, 1)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.003, 0.09)
    hum = np.sin(2 * np.pi * 120 * t) * 0.15 * _env(n, 0.05, 0.3)
    return tone + hum


def rustle(rng, dur=0.35):
    n = int(dur * SR)
    return _bp_noise(n, 1800, 1.2, rng) * np.sin(np.pi * np.arange(n) / n) * 0.5


def key(rng):
    n = int(0.035 * SR)
    return _bp_noise(n, 3800 * rng.uniform(0.85, 1.15), 4, rng) * _env(n, 0.0003, 0.006) * 0.8


def pop(rng):
    n = int(0.12 * SR)
    t = np.arange(n) / SR
    f = 700 * (1 - 0.5 * t / 0.12)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * _env(n, 0.001, 0.03) + 0.3 * np.pad(click(rng, 1.2), (0, n - int(0.06 * SR)))


GEN = dict(click=click, thump=thump, whoosh=whoosh, wave=wave_fx, blip=blip, rustle=rustle, key=key, pop=pop)


def mix(events, duration, out_wav, seed=7):
    rng = np.random.default_rng(seed)
    pyr = random.Random(seed)
    L = np.zeros(int(duration * SR) + SR); R = np.zeros_like(L)
    for (t, kind, gain_db, params) in sorted(events, key=lambda e: e[0]):
        params = dict(params or {})
        pan = params.pop('pan', pyr.uniform(-0.25, 0.25))
        if kind == 'click':
            params.setdefault('pitch', pyr.uniform(0.85, 1.25))
        sig = GEN[kind](rng, **params)
        g = 10 ** (gain_db / 20)
        i = int(t * SR)
        j = min(len(L), i + len(sig))
        L[i:j] += sig[:j - i] * g * (1 - max(0, pan))
        R[i:j] += sig[:j - i] * g * (1 + min(0, pan))
    st = np.stack([L, R], 1)[:int(duration * SR)]
    peak = np.abs(st).max()
    if peak > 0.95:
        st *= 0.95 / peak
    pcm = (st * 32767).astype('<i2')
    with wave.open(out_wav, 'wb') as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())
    return out_wav
