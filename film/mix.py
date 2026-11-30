"""Score + voice + sound design, then mux with the rendered picture.

    python -P film/mix.py

Reads film/build/{timeline.json, vo_*.wav, clicks.json, video.mp4} and writes
film/out/Parametric_Planner.mp4 and film/out/Parametric_Planner.srt. The
music is synthesised here (no samples, no licences).
"""
import json
import os
import subprocess
import wave

import imageio_ffmpeg
import numpy as np
from scipy import signal

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
OUT = os.path.join(HERE, "out")
SR = 48000
rng = np.random.default_rng(7)


def db(x):
    return 10 ** (x / 20)


def read_wav(path):
    with wave.open(path) as w:
        a = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float64) / 32768
        if w.getnchannels() == 2:
            a = a.reshape(-1, 2).mean(1)
    return a


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def lowpass(x, hz, order=4):
    sos = signal.butter(order, hz, "low", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


def highpass(x, hz, order=2):
    sos = signal.butter(order, hz, "high", fs=SR, output="sos")
    return signal.sosfilt(sos, x, axis=0)


# ------------------------------------------------------------------ music
def pad_voice(f, n, detune=(-6, 0, 7)):
    """soft analog-style pad: three detuned band-limited saws + a sine"""
    t = np.arange(n) / SR
    out = np.zeros(n)
    for c in detune:
        ff = f * 2 ** (c / 1200)
        ph = rng.uniform(0, 2 * np.pi)
        for k in range(1, 9):  # 1/k^1.6 harmonic roll-off: warm, not buzzy
            if ff * k > 6000:
                break
            out += np.sin(2 * np.pi * ff * k * t + ph * k) / (k ** 1.6)
    out += 0.8 * np.sin(2 * np.pi * f * t)
    return out / 6


def bell(f, n):
    t = np.arange(n) / SR
    env = np.exp(-t / 1.9) * (1 - np.exp(-t / 0.004))
    return env * (np.sin(2 * np.pi * f * t) + 0.32 * np.sin(2 * np.pi * 2 * f * t) + 0.08 * np.sin(2 * np.pi * 3.01 * f * t))


def score(dur):
    N = int(dur * SR)
    L = np.zeros(N)
    R = np.zeros(N)
    chords = [  # Dmaj9, Bm11, Gmaj9, A6/9 — slow and open
        [50, 57, 66, 73, 76], [47, 54, 62, 69, 76], [43, 50, 59, 66, 69], [45, 52, 59, 64, 73],
    ]
    seg = 7.2
    k = 0
    t0 = -1.0
    while t0 < dur:
        ch = chords[k % 4]
        start, length = max(0.0, t0), seg + 4.0
        n = int(length * SR)
        s = int(start * SR)
        if s >= N:
            break
        n = min(n, N - s)
        tt = np.arange(n) / SR
        env = np.minimum(1, tt / 2.6) * np.minimum(1, np.maximum(0, (length - tt) / 3.6))
        for j, m in enumerate(ch):
            v = pad_voice(midi(m), n) * env * (0.55 if m < 50 else 0.42)
            pan = 0.5 + 0.35 * np.sin(j * 1.7 + k)
            L[s:s + n] += v * (1 - pan) * 1.2
            R[s:s + n] += v * pan * 1.2
        # sub
        sub = np.sin(2 * np.pi * midi(ch[0] - 12) * tt) * env * 0.35
        L[s:s + n] += sub
        R[s:s + n] += sub
        # sparse bells on chord tones, two octaves up
        for b in range(3):
            bt = start + 1.2 + b * 2.4 + rng.uniform(-0.3, 0.3)
            if bt > dur - 2:
                continue
            note = ch[rng.integers(1, len(ch))] + 24
            bn = int(4 * SR)
            bs = int(bt * SR)
            bn = min(bn, N - bs)
            x = bell(midi(note), bn) * 0.09
            p = rng.uniform(0.25, 0.75)
            L[bs:bs + bn] += x * (1 - p)
            R[bs:bs + bn] += x * p
        t0 += seg
        k += 1
    L = lowpass(L, 1900)
    R = lowpass(R, 1900)
    # slow breathing movement
    tt = np.arange(N) / SR
    lfo = 1 + 0.08 * np.sin(2 * np.pi * tt / 9.0)
    L *= lfo
    R *= lfo
    return np.stack([L, R], 1)


def reverb(x, seconds=3.6, wet=0.32):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    ir = np.stack([rng.standard_normal(n), rng.standard_normal(n)], 1) * np.exp(-t / (seconds / 6.5))[:, None]
    ir = lowpass(ir, 5000)
    ir /= np.sqrt((ir ** 2).sum(0))
    y = np.stack([signal.fftconvolve(x[:, 0], ir[:, 0])[: len(x)], signal.fftconvolve(x[:, 1], ir[:, 1])[: len(x)]], 1)
    return x * (1 - wet) + y * wet * 1.6


# ----------------------------------------------------------------- voice
def voice_track(tl, N):
    v = np.zeros(N)
    for s in tl["scenes"]:
        a = read_wav(os.path.join(BUILD, "vo_%s.wav" % s["id"]))
        a = highpass(a, 85)
        # gentle presence lift around 3 kHz and a little air
        b, aa = signal.iirpeak(3200, 1.2, fs=SR)
        a = a + 0.12 * signal.lfilter(b, aa, a)
        i = int(s["vo"] * SR)
        m = min(len(a), N - i)
        v[i:i + m] += a[:m]
    # soft compression (rms follower)
    env = np.sqrt(signal.lfilter([0.002], [1, -0.998], v ** 2)) + 1e-6
    gain = np.minimum(1, (db(-20) / env) ** 0.35)
    v *= gain
    v /= np.max(np.abs(v)) + 1e-9
    return v * db(-3.5)


def tick(n=int(0.06 * SR)):
    t = np.arange(n) / SR
    return (np.sin(2 * np.pi * 1900 * t) * 0.6 + np.sin(2 * np.pi * 3700 * t) * 0.25) * np.exp(-t / 0.012)


def whoosh(n=int(1.1 * SR)):
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    x = lowpass(x, 2200)
    env = np.sin(np.pi * np.clip(t / (n / SR), 0, 1)) ** 2
    return x * env


def srt(tl, path):
    def ts(t):
        ms = int(round(t * 1000))
        return "%02d:%02d:%02d,%03d" % (ms // 3600000, ms // 60000 % 60, ms // 1000 % 60, ms % 1000)
    chunks = []
    for s in tl["scenes"]:
        toks = s["text"].split()
        words = [{**w, "w": toks[i]} for i, w in enumerate(s["words"])] if len(toks) == len(s["words"]) else s["words"]
        cur = []
        for i, w in enumerate(words):
            cur.append(w)
            punct = w["w"].endswith((".", ",", "?", "!"))
            if len(cur) >= 8 or (punct and len(cur) >= 3) or i == len(words) - 1:
                chunks.append(cur)
                cur = []
    with open(path, "w", encoding="utf-8") as f:
        for i, c in enumerate(chunks):
            a = c[0]["t"] - 0.12
            b = c[-1]["t"] + c[-1]["d"] + 0.6
            if i + 1 < len(chunks):
                b = min(b, chunks[i + 1][0]["t"] - 0.14)
            f.write("%d\n%s --> %s\n%s\n\n" % (i + 1, ts(a), ts(b), " ".join(w["w"] for w in c)))


def main():
    tl = json.load(open(os.path.join(BUILD, "timeline.json")))
    dur = tl["duration"]
    N = int(dur * SR)
    os.makedirs(OUT, exist_ok=True)
    music = reverb(score(dur))
    music /= np.max(np.abs(music)) + 1e-9
    vo = voice_track(tl, N)
    # duck the music under the voice (smooth attack / release)
    act = np.abs(vo) > db(-38)
    act = signal.lfilter([1 / 2400], [1, -1 + 1 / 2400], act.astype(float))  # ~50 ms smoothing
    duck = np.zeros(N)
    g = 0.0
    a_up, a_dn = np.exp(-1 / (0.12 * SR)), np.exp(-1 / (0.7 * SR))
    tgt = (act > 0.02).astype(float)
    for i in range(0, N, 64):  # control rate
        target = tgt[i]
        g = target + (g - target) * (a_up if target > g else a_dn) ** 64
        duck[i:i + 64] = g
    music_gain = db(-14) * (1 - duck * (1 - db(-7.5)))
    # intro swell + ending ring-out
    tt = np.arange(N) / SR
    music_gain *= np.minimum(1, 0.35 + 0.65 * np.minimum(1, tt / 3.0)) * np.clip((dur - tt) / 2.6, 0, 1)
    mix = music * music_gain[:, None]
    mix += np.stack([vo, vo], 1) * 0.98
    sfx = np.zeros(N)
    for c in json.load(open(os.path.join(BUILD, "clicks.json"))):
        i = int(c * SR)
        x = tick()
        m = min(len(x), N - i)
        if m > 0:
            sfx[i:i + m] += x[:m] * db(-27)
    for s in tl["scenes"][1:]:
        i = int((s["start"] - 0.55) * SR)
        x = whoosh()
        m = min(len(x), N - i)
        if i > 0 and m > 0:
            sfx[i:i + m] += x[:m] * db(-34)
    mix += np.stack([sfx, sfx], 1)
    peak = np.max(np.abs(mix))
    mix *= db(-1.0) / peak
    pcm = (np.clip(mix, -1, 1) * 32767).astype(np.int16)
    wav = os.path.join(BUILD, "mix.wav")
    with wave.open(wav, "w") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    srt(tl, os.path.join(OUT, "Parametric_Planner.srt"))
    out = os.path.join(OUT, "Parametric_Planner.mp4")
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-i", os.path.join(BUILD, "video.mp4"), "-i", wav,
                    "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "16",
                    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv", "-c:a", "aac", "-b:a", "256k", "-shortest", "-movflags", "+faststart",
                    "-metadata", "title=Parametric Planner", out], check=True)
    print("wrote", out, "%.1f MB" % (os.path.getsize(out) / 1e6))


if __name__ == "__main__":
    main()
