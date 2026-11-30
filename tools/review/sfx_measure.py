"""
sfx_measure.py — measure a recording and cut it down to one hit.

    python3 tools/review/sfx_measure.py measure <file>...        a table
    python3 tools/review/sfx_measure.py cut <in> <out.wav> [cap seconds]

Nobody on this side can listen, so "one hit = one sound" is checked by
measurement:
  onsets  peaks in the loudness envelope within 20 dB of the loudest, each
          after a dip of 6 dB or more (a second hit, an echo, a bounce)
  length  first sample above -40 dB of the peak to the last one
  tail    the loudest peak to where the envelope stays under -40 dB
  bright  spectral centroid in Hz (a low thud ~500, a glassy clack ~4000+)
`cut` keeps the loudest hit alone: from 2 ms before it rises to where it has
died to -40 dB, or just before the next hit, or the cap, with a short fade.
"""
import json, subprocess, sys
import numpy as np

SR = 44100

def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)

def envelope(x, hop=64):
    """Peak per 1.45 ms block, then a 10 ms release so single cycles do not read as dips."""
    n = len(x) // hop
    e = np.abs(x[: n * hop]).reshape(n, hop).max(axis=1) if n else np.zeros(1)
    out = np.empty_like(e)
    rel = np.exp(-hop / (SR * 0.010))
    v = 0.0
    for i, s in enumerate(e):
        v = s if s > v else v * rel
        out[i] = v
    return out, hop / SR

def db(v, ref):
    return 20 * np.log10(np.maximum(v, 1e-9) / max(ref, 1e-9))

def onsets(env, dt, floor=-20.0, dip=6.0, gap=0.025):
    env = np.concatenate([[0.0], env, [0.0]])  # so a hit at either edge still has two sides
    d = db(env, env.max())
    peaks = []
    low = 0.0  # the lowest level since the last accepted peak
    last = -1
    for i in range(1, len(d) - 1):
        low = min(low, d[i]) if last >= 0 else -120.0
        if d[i] >= floor and d[i] >= d[i - 1] and d[i] > d[i + 1]:
            if last < 0 or ((i - last) * dt >= gap and d[i] - low >= dip):
                peaks.append(i)
                last = i
                low = d[i]
            elif d[i] > d[last] and low > d[last] - dip:
                peaks[-1] = i  # the same hit, still rising
                last = i
                low = d[i]
    return [p - 1 for p in peaks]

def measure(x):
    env, dt = envelope(x)
    if env.max() <= 0:
        return None
    d = db(env, env.max())
    on = np.nonzero(d > -40)[0]
    pk = int(np.argmax(env))
    after = np.nonzero(d[pk:] > -40)[0]
    tail = (after[-1] if len(after) else 0) * dt
    spec = np.abs(np.fft.rfft(x * np.hanning(len(x))))
    freq = np.fft.rfftfreq(len(x), 1 / SR)
    return {
        'onsets': len(onsets(env, dt)),
        'length': round(float((on[-1] - on[0] + 1) * dt), 3),
        'tail': round(float(tail), 3),
        'bright': int((spec * freq).sum() / max(spec.sum(), 1e-9)),
        'peak': round(float(np.abs(x).max()), 3),
    }

def cut(x, cap=0.25):
    env, dt = envelope(x)
    d = db(env, env.max())
    peaks = onsets(env, dt)
    pk = max(peaks, key=lambda i: env[i]) if peaks else int(np.argmax(env))
    # back from the peak to where it rose out of -40 dB (at most 30 ms)
    a = pk
    while a > 0 and d[a - 1] > -40 and (pk - a) * dt < 0.03:
        a -= 1
    # forward to -40 dB, the next hit, or the cap
    nxt = min([p for p in peaks if p > pk], default=len(env))
    b = pk
    while b < len(env) - 1 and d[b] > -40 and (b - a) * dt < cap:
        if b >= nxt - int(0.012 / dt):
            break
        b += 1
    s0 = max(0, int(a * dt * SR) - int(0.002 * SR))
    s1 = min(len(x), int((b + 1) * dt * SR))
    y = x[s0:s1].copy()
    fin = min(len(y) // 2, int(0.001 * SR))
    fout = min(len(y) // 2, int((0.03 if d[b] > -38 else 0.006) * SR))
    y[:fin] *= np.linspace(0, 1, fin)
    y[-fout:] *= np.linspace(1, 0, fout) ** 2
    return y * (0.89 / max(np.abs(y).max(), 1e-9))

def save(y, path):
    pcm = (np.clip(y, -1, 1) * 32767).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(SR), '-ac', '1', '-i', '-', path], input=pcm, check=True)

if __name__ == '__main__':
    mode, args = sys.argv[1], sys.argv[2:]
    if mode == 'measure':
        for f in args:
            m = measure(load(f))
            print(json.dumps({'file': f, **(m or {})}))
    elif mode == 'whole':
        # a jingle: all of it, with the silence taken off both ends
        x = load(args[0]); env, dt = envelope(x); on = np.nonzero(db(env, env.max()) > -45)[0]
        y = x[max(0, int(on[0] * dt * SR) - 88): int((on[-1] + 1) * dt * SR)].copy()
        y[-441:] *= np.linspace(1, 0, 441)
        y *= 0.89 / np.abs(y).max()
        save(y, args[1])
        print(json.dumps({'file': args[1], **measure(y)}))
    elif mode == 'cut':
        y = cut(load(args[0]), float(args[2]) if len(args) > 2 else 0.25)
        save(y, args[1])
        print(json.dumps({'file': args[1], **measure(y)}))
