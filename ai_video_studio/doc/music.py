"""Background score synthesised on this computer: slow ambient pads, a soft bass and sparse
plucked notes over a chord progression. No samples or downloads, no licensing questions."""
from __future__ import annotations

import numpy as np

SR = 44100

# Chords as semitone offsets from A2 (110 Hz). One chord every 8 seconds.
MOODS = {
    "wonder":  [[3, 7, 10, 14], [0, 3, 7, 12], [8, 12, 15, 19], [10, 14, 17, 22]],   # C – Am – F – G (add9/7)
    "mystery": [[0, 3, 7, 10], [8, 12, 15, 20], [5, 8, 12, 15], [7, 11, 14, 19]],    # Am7 – F – Dm – E
    "epic":    [[5, 8, 12, 17], [1, 5, 8, 13], [8, 12, 15, 20], [3, 7, 10, 15]],     # Dm – Bb – F – C
    "calm":    [[3, 7, 10, 14], [8, 12, 15, 19], [3, 7, 10, 14], [10, 14, 17, 21]],  # C – F – C – G
}
MOOD_NAMES = {"wonder": "Wonder", "mystery": "Mystery", "epic": "Epic", "calm": "Calm"}


def _hz(semi: float) -> float:
    return 110.0 * 2 ** (semi / 12)


def _lowpass(x: np.ndarray, width: int = 7) -> np.ndarray:
    """Cheap smoothing (moving average twice ≈ gentle low-pass) to take the edge off the tones."""
    k = np.ones(width, np.float32) / width
    return np.convolve(np.convolve(x, k, mode="same"), k, mode="same").astype(np.float32)


def score(duration: float, mood: str = "wonder", seed: int = 7) -> np.ndarray:
    """Stereo float32 array (n, 2) of the given length in seconds."""
    rng = np.random.default_rng(seed)
    prog = MOODS.get(mood, MOODS["wonder"])
    n = int(duration * SR) + SR
    left = np.zeros(n, np.float32)
    right = np.zeros(n, np.float32)
    chord_s = 8.0
    fade = 2.5
    seg_n = int((chord_s + fade * 2) * SR)
    t = np.arange(seg_n) / SR
    env = np.minimum(1, np.minimum(t / fade, (t[-1] - t) / fade)) ** 1.5
    k = 0
    start = 0.0
    while start < duration + 1:
        chord = prog[k % len(prog)]
        pad_l = np.zeros(seg_n, np.float32)
        pad_r = np.zeros(seg_n, np.float32)
        for j, semi in enumerate(chord):
            f = _hz(semi + 12)
            for d, pan in ((-0.07, 0.8), (0.0, 0.5), (0.07, 0.2)):
                w = np.sin(2 * np.pi * f * (1 + d / 100) * t + rng.uniform(0, 6.28))
                w += 0.25 * np.sin(2 * np.pi * 2 * f * (1 + d / 100) * t)
                lfo = 0.8 + 0.2 * np.sin(2 * np.pi * (0.07 + 0.03 * j) * t + rng.uniform(0, 6.28))
                pad_l += (w * lfo * (1 - pan)).astype(np.float32)
                pad_r += (w * lfo * pan).astype(np.float32)
        bass = np.sin(2 * np.pi * _hz(chord[0] - 12) * t).astype(np.float32) * 1.4
        pad_l = (pad_l * 0.11 + bass * 0.5) * env
        pad_r = (pad_r * 0.11 + bass * 0.5) * env
        # sparse plucks (2–4 per chord)
        for _ in range(int(rng.integers(2, 5))):
            semi = chord[int(rng.integers(0, len(chord)))] + 24 + (12 if rng.random() < 0.3 else 0)
            at = rng.uniform(fade, fade + chord_s - 1)
            i0 = int(at * SR)
            ln = min(seg_n - i0, int(3 * SR))
            tt = np.arange(ln) / SR
            p = (np.sin(2 * np.pi * _hz(semi) * tt) * np.exp(-tt * 2.2)).astype(np.float32) * 0.22
            pan = rng.uniform(0.2, 0.8)
            pad_l[i0:i0 + ln] += p * (1 - pan)
            pad_r[i0:i0 + ln] += p * pan
        s0 = int((start - fade) * SR)
        a0, b0 = max(0, s0), min(n, s0 + seg_n)
        left[a0:b0] += pad_l[a0 - s0:b0 - s0]
        right[a0:b0] += pad_r[a0 - s0:b0 - s0]
        start += chord_s
        k += 1
    # soften and add a little space (multi-tap echo)
    left = _lowpass(left)
    right = _lowpass(right)
    out_l, out_r = left.copy(), right.copy()
    for delay, g in ((0.113, 0.35), (0.237, 0.28), (0.371, 0.2), (0.521, 0.14), (0.773, 0.09)):
        d = int(delay * SR)
        out_l[d:] += right[:-d] * g
        out_r[d:] += left[:-d] * g
    st = np.stack([out_l, out_r], axis=1)[: int(duration * SR)]
    peak = float(np.abs(st).max()) or 1.0
    st = st / peak * 0.8
    # fade in / out
    fi = min(len(st), int(3 * SR))
    st[:fi] *= np.linspace(0, 1, fi)[:, None]
    fo = min(len(st), int(4 * SR))
    st[-fo:] *= np.linspace(1, 0, fo)[:, None]
    return st.astype(np.float32)


def load_music_file(path: str, duration: float) -> np.ndarray:
    """Decode any audio file with FFmpeg, loop it to the film length."""
    import subprocess

    from ..core.media import ffmpeg_exe

    raw = subprocess.run([ffmpeg_exe(), "-v", "error", "-i", path, "-f", "f32le", "-ac", "2", "-ar", str(SR), "-"],
                         capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32).reshape(-1, 2)
    if len(a) == 0:
        raise RuntimeError("The music file has no audio.")
    need = int(duration * SR)
    reps = need // len(a) + 1
    a = np.tile(a, (reps, 1))[:need].copy()
    fo = min(len(a), int(4 * SR))
    a[-fo:] *= np.linspace(1, 0, fo)[:, None]
    peak = float(np.abs(a).max()) or 1.0
    return (a / peak * 0.8).astype(np.float32)
