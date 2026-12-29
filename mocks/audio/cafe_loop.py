"""Seamless café-style lo-fi jazz loop for the Live Talk waiting room.

Everything is synthesized here (no samples), so the audio is original.
Usage: python cafe_loop.py OUT.wav [seed]
"""
import sys
import wave

import numpy as np

SR = 44100
BPM = 76
BEAT = 60 / BPM
BAR = 4 * BEAT
BARS = 16
PASSES = 2  # second pass varies melody / comping
L = int(round(BARS * PASSES * BAR * SR))
rng = np.random.default_rng(int(sys.argv[2]) if len(sys.argv) > 2 else 7)

left = np.zeros(L)
right = np.zeros(L)


def midi(n):
    return 440.0 * 2 ** ((n - 69) / 12)


def place(sig, t, pan=0.0, gain=1.0):
    """Add a mono signal at time t (s), wrapping around the loop end."""
    start = int(round(t * SR)) % L
    idx = (start + np.arange(len(sig))) % L
    gl = gain * np.cos((pan + 1) * np.pi / 4)
    gr = gain * np.sin((pan + 1) * np.pi / 4)
    np.add.at(left, idx, sig * gl)
    np.add.at(right, idx, sig * gr)


def swing(beat_pos):
    """Swing the off-beat 8ths (beat_pos in beats)."""
    whole = np.floor(beat_pos)
    frac = beat_pos - whole
    return whole + (0.62 if abs(frac - 0.5) < 1e-6 else frac)


# --- instruments -----------------------------------------------------------

def rhodes(note, dur, vel=0.5):
    n = int((dur + 1.8) * SR)
    t = np.arange(n) / SR
    f = midi(note)
    index = 1.6 * np.exp(-t * 3.0) * vel + 0.15
    mod = np.sin(2 * np.pi * f * t)
    car = np.sin(2 * np.pi * f * t + index * mod)
    bell = 0.12 * np.sin(2 * np.pi * f * 7.02 * t) * np.exp(-t * 9)
    env = np.exp(-t * 1.1) * np.minimum(1, t / 0.004)
    release = np.clip((dur + 0.25 - t) / 0.25, 0, 1)
    trem = 1 + 0.12 * np.sin(2 * np.pi * 4.6 * t)
    return (car + bell) * env * release * trem * vel


def bass(note, dur, vel=0.7):
    n = int((dur + 0.4) * SR)
    t = np.arange(n) / SR
    f = midi(note)
    s = np.sin(2 * np.pi * f * t) + 0.35 * np.sin(4 * np.pi * f * t) * np.exp(-t * 6)
    thump = 0.4 * np.sin(2 * np.pi * f * t) * np.exp(-t * 30)
    env = np.exp(-t * 2.2) * np.minimum(1, t / 0.006)
    release = np.clip((dur + 0.05 - t) / 0.08, 0, 1)
    return (s + thump) * env * release * vel


def vibes(note, vel=0.4):
    n = int(2.6 * SR)
    t = np.arange(n) / SR
    f = midi(note)
    s = np.sin(2 * np.pi * f * t) + 0.25 * np.sin(2 * np.pi * f * 4 * t) * np.exp(-t * 5)
    env = np.exp(-t * 1.6) * np.minimum(1, t / 0.003)
    motor = 1 + 0.18 * np.sin(2 * np.pi * 5.2 * t)
    return s * env * motor * vel


def filtered_noise(n, lo, hi):
    spec = np.fft.rfft(rng.standard_normal(n))
    freqs = np.fft.rfftfreq(n, 1 / SR)
    spec[(freqs < lo) | (freqs > hi)] = 0
    out = np.fft.irfft(spec, n)
    return out / (np.abs(out).max() + 1e-9)


def brush(vel=0.25):
    n = int(0.45 * SR)
    t = np.arange(n) / SR
    env = np.minimum(1, t / 0.03) * np.exp(-t * 7)
    return filtered_noise(n, 1800, 9000) * env * vel


def ride(vel=0.08):
    n = int(0.35 * SR)
    t = np.arange(n) / SR
    tone = sum(np.sin(2 * np.pi * f * t) for f in (3150, 4270, 5830)) / 3
    s = 0.6 * filtered_noise(n, 6000, 14000) + 0.4 * tone
    return s * np.exp(-t * 11) * vel


def kick(vel=0.35):
    n = int(0.3 * SR)
    t = np.arange(n) / SR
    f = 55 + 40 * np.exp(-t * 40)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 12) * vel


def clink(vel=0.05):
    n = int(0.5 * SR)
    t = np.arange(n) / SR
    s = sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) for f, d in ((2630, 9), (4410, 12), (6170, 16)))
    return s * vel


# --- harmony: a mellow 8-bar progression in F, played twice per pass --------
# (root midi, chord tones as midi for the Rhodes voicing, walking-bass tones)
CHORDS = [
    (43, [58, 62, 65, 69], [43, 46, 50, 49]),   # Gm9
    (48, [58, 62, 64, 69], [48, 52, 55, 54]),   # C13
    (41, [57, 60, 64, 67], [41, 45, 48, 50]),   # Fmaj9
    (38, [57, 60, 64, 65], [38, 41, 45, 44]),   # Dm9
    (46, [57, 62, 65, 69], [46, 50, 53, 52]),   # Bbmaj9
    (45, [55, 60, 64, 67], [45, 48, 52, 44]),   # Am7
    (43, [58, 62, 65, 69], [43, 46, 50, 47]),   # Gm9
    (48, [58, 60, 65, 70], [48, 43, 45, 47]),   # C7sus
]
SCALE = [65, 67, 69, 72, 74, 77, 79, 81]  # F major pentatonic-ish, upper register

for bar in range(BARS * PASSES):
    root, voicing, walk = CHORDS[bar % 8]
    t0 = bar * BAR
    p2 = bar >= BARS
    # Rhodes comping: beat 1 and the swung "and" of 2 (pass 2 adds a push on 4&)
    hits = [(0, 1.3, 0.55), (1.5, 1.6, 0.42)]
    if p2 and bar % 2:
        hits.append((3.5, 0.9, 0.35))
    for pos, dur, vel in hits:
        for i, note in enumerate(voicing):
            jitter = rng.uniform(0, 0.012) + i * 0.008  # slight roll
            place(rhodes(note, dur * BEAT, vel * rng.uniform(0.85, 1.05)),
                  t0 + swing(pos) * BEAT + jitter, pan=-0.25, gain=0.30)
    # walking bass
    for beat, note in enumerate(walk):
        place(bass(note, BEAT * 0.92, 0.75 if beat == 0 else 0.6),
              t0 + beat * BEAT + rng.uniform(0, 0.006), pan=0.05, gain=0.34)
    # drums: soft kick on 1 & 3, brushes on 2 & 4, swung ride 8ths
    for beat in (0, 2):
        place(kick(), t0 + beat * BEAT, gain=0.25)
    for beat in (1, 3):
        place(brush(0.3), t0 + beat * BEAT - 0.02, pan=0.15, gain=0.5)
    for e in range(8):
        pos = swing(e * 0.5)
        place(ride(0.09 if e % 2 == 0 else 0.06), t0 + pos * BEAT, pan=0.35, gain=0.6)

# sparse vibraphone melody: short phrases every other bar, varied on pass 2
mel_rng = np.random.default_rng(11)
for bar in range(0, BARS * PASSES, 2):
    if bar % 8 == 6:
        continue  # leave space before the turnaround
    t0 = bar * BAR
    n_notes = mel_rng.integers(3, 6)
    pos = mel_rng.choice([0.5, 1.0, 1.5])
    idx = mel_rng.integers(2, 6)
    for _ in range(n_notes):
        place(vibes(SCALE[idx], 0.35 * mel_rng.uniform(0.8, 1.0)), t0 + swing(pos) * BEAT,
              pan=0.3, gain=0.34)
        pos += mel_rng.choice([0.5, 1.0, 1.0, 1.5])
        idx = int(np.clip(idx + mel_rng.choice([-2, -1, -1, 1, 1, 2]), 0, len(SCALE) - 1))
        if pos >= 7:
            break

# --- room: soft circular reverb (seamless at the loop point) ---------------
def circular_reverb(x, seconds=1.9, mix=0.22):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    ir = rng.standard_normal(n) * np.exp(-t * 3.2)
    ir[: int(0.012 * SR)] = 0  # pre-delay
    ir = np.fft.irfft(np.fft.rfft(ir) * (np.fft.rfftfreq(n, 1 / SR) < 5000), n)
    ir /= np.sqrt((ir ** 2).sum())
    pad = np.zeros(L)
    pad[:n] = ir
    wet = np.fft.irfft(np.fft.rfft(x) * np.fft.rfft(pad), L)
    return x * (1 - mix) + wet * mix * 1.2


left = circular_reverb(left)
right = circular_reverb(right)

# --- café ambience: murmur, distant clinks, faint crackle -------------------
def circular_band_noise(lo, hi):
    spec = np.fft.rfft(rng.standard_normal(L))
    freqs = np.fft.rfftfreq(L, 1 / SR)
    shape = ((freqs > lo) & (freqs < hi)) / np.sqrt(np.maximum(freqs, 1))  # pinkish
    out = np.fft.irfft(spec * shape, L)
    return out / np.abs(out).max()

loop_s = L / SR
tt = np.arange(L) / SR
for ch, phase in ((0, 0.0), (1, 1.7)):
    murmur = circular_band_noise(250, 1800)
    # slow swells, periods that divide the loop length so it wraps cleanly
    swell = 0.6 + 0.25 * np.sin(2 * np.pi * 3 * tt / loop_s + phase) \
        + 0.15 * np.sin(2 * np.pi * 7 * tt / loop_s + 2 * phase)
    (left if ch == 0 else right)[:] += murmur * swell * 0.035

for _ in range(6):
    place(clink(rng.uniform(0.03, 0.06)), rng.uniform(0, loop_s), pan=rng.uniform(-0.8, 0.8))

crackle = np.zeros(L)
pops = rng.integers(0, L, size=int(loop_s * 9))
crackle[pops] = rng.uniform(-1, 1, size=len(pops))
crackle = np.fft.irfft(np.fft.rfft(crackle) * (np.fft.rfftfreq(L, 1 / SR) > 2000), L)
left += crackle * 0.05
right += np.roll(crackle, 137) * 0.05

# --- master: warm low-pass, gentle saturation, normalize to -14ish LUFS feel --
def warm(x):
    spec = np.fft.rfft(x)
    f = np.fft.rfftfreq(L, 1 / SR)
    spec *= 1 / np.sqrt(1 + (f / 7500) ** 4)  # soft top end (lo-fi)
    spec *= 1 / np.sqrt(1 + (40 / np.maximum(f, 1)) ** 4)  # clean sub rumble
    return np.fft.irfft(spec, L)

left, right = warm(left), warm(right)
peak = max(np.abs(left).max(), np.abs(right).max())
left, right = np.tanh(1.4 * left / peak) / np.tanh(1.4), np.tanh(1.4 * right / peak) / np.tanh(1.4)
rms = np.sqrt((left ** 2 + right ** 2).mean() / 2)
gain = min(0.12 / rms, 0.89)  # quiet background level, peaks under -1 dBFS
stereo = np.stack([left, right], axis=1) * gain

with wave.open(sys.argv[1], 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(stereo, -1, 1) * 32767).astype('<i2').tobytes())
print(f'{sys.argv[1]}: {L / SR:.1f}s, peak {np.abs(stereo).max():.2f}, rms {np.sqrt((stereo ** 2).mean()):.3f}')
