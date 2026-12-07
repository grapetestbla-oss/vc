"""
Музыка к ролику розыгрыша ножа: свой трэп-бит синтезом.

    python3 music.py out.wav [секунд]

Чужие треки TikTok глушит по правообладателю — пишем сами. 140 ударов,
ля минор: 808-бас, хэты дробью, хлопок на 2 и 4. Удар с первого кадра
(крючок), а на 1.2 с — «бум» под влёт ножа. Сцены ролика меняются каждые
четыре секунды, и на каждой смене — сбивка, чтобы монтаж и музыка совпадали.
"""
import sys
import wave

import numpy as np

RATE = 44100
BPM = 140
BEAT = 60 / BPM
REVEAL = 1.2
SCENES = [4.6, 9.3, 12.8]


def note(name: str) -> float:
    names = {"C": -9, "C#": -8, "D": -7, "D#": -6, "E": -5, "F": -4, "F#": -3, "G": -2, "G#": -1, "A": 0, "A#": 1, "B": 2}
    return 440.0 * 2 ** ((names[name[:-1]] + (int(name[-1]) - 4) * 12) / 12)


def bass808(freq: float, seconds: float, volume: float) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    glide = freq * (1 + 1.5 * np.exp(-t / 0.03))
    tone = np.sin(2 * np.pi * np.cumsum(glide) / RATE)
    return volume * np.tanh(2.2 * tone) * np.exp(-t / (seconds * 0.7))


def kick(volume: float) -> np.ndarray:
    n = int(0.3 * RATE)
    t = np.arange(n) / RATE
    freq = 50 + 140 * np.exp(-t / 0.035)
    return volume * np.sin(2 * np.pi * np.cumsum(freq) / RATE) * np.exp(-t / 0.12)


def noise(seconds: float, volume: float, decay: float, seed: int, high: bool = True) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    white = np.random.default_rng(seed).standard_normal(n)
    if high:
        white = np.diff(white, prepend=0)
    return volume * white * np.exp(-t / decay)


def clap(volume: float, seed: int) -> np.ndarray:
    out = np.zeros(int(0.25 * RATE))
    for k, offset in enumerate((0, 0.012, 0.024)):
        part = noise(0.2, volume, 0.05 if k == 2 else 0.008, seed + k)
        start = int(offset * RATE)
        out[start:start + len(part)] += part[: len(out) - start]
    return out


def pluck(freq: float, seconds: float, volume: float) -> np.ndarray:
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    tone = np.sin(2 * np.pi * freq * t) + 0.5 * np.sin(2 * np.pi * freq * 2 * t) + 0.25 * np.sign(np.sin(2 * np.pi * freq * t))
    return volume * tone * np.exp(-t / 0.18)


def place(track: np.ndarray, sound: np.ndarray, at: float) -> None:
    start = int(at * RATE)
    if start < 0 or start >= len(track):
        return
    end = min(len(track), start + len(sound))
    track[start:end] += sound[: end - start]


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else "music.wav"
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 16.0
    total = int(seconds * RATE)
    left, right = np.zeros(total), np.zeros(total)

    def both(sound: np.ndarray, at: float, pan: float = 0.5) -> None:
        place(left, sound * (1 - pan) * 2 * 0.5, at)
        place(right, sound * pan * 2 * 0.5, at)

    # Мелодия-«колокольчик» на восьмых, по кругу на четыре такта.
    melody = ["A5", "C6", "E6", "A5", "G5", "E5", "D5", "E5"]
    roots = ["A1", "A1", "F1", "G1"]
    bar = 4 * BEAT
    bars = int(np.ceil(seconds / bar))
    for b in range(bars):
        start = b * bar
        root = note(roots[b % 4])
        for beat in range(4):
            at = start + beat * BEAT
            if at < REVEAL - 0.05 and b == 0 and beat > 0:
                continue  # до влёта ножа — тишина после первого удара
            if beat in (0, 2) or (beat == 3 and b % 2):
                both(kick(0.9), at)
            if beat in (1, 3):
                both(clap(0.35, b * 10 + beat), at, 0.55)
            # Хэты: восьмые, а в конце такта — дробь шестнадцатыми.
            steps = 4 if beat == 3 else 2
            for s in range(steps):
                both(noise(0.05, 0.08, 0.012, b * 100 + beat * 10 + s), at + s * BEAT / steps, 0.65)
        both(bass808(root, bar * 0.95, 0.45), start)
        for step in range(8):
            both(pluck(note(melody[(b * 8 + step) % len(melody)]), BEAT * 0.5, 0.07), start + step * BEAT / 2, 0.35 + 0.3 * (step % 2))

    # Первый кадр — удар: крючку нужен звук с нулевой секунды.
    both(kick(1.0), 0.0)
    both(noise(0.6, 0.25, 0.2, 7, high=False), 0.0)
    # Подъём перед влётом ножа и «бум» в момент появления.
    n = int(REVEAL * RATE)
    t = np.arange(n) / RATE
    riser = np.diff(np.random.default_rng(3).standard_normal(n), prepend=0) * (t / t[-1]) ** 2 * 0.25
    place(left, riser, 0.0)
    place(right, riser, 0.0)
    boom_n = int(1.6 * RATE)
    bt = np.arange(boom_n) / RATE
    boom = np.sin(2 * np.pi * np.cumsum(35 + 90 * np.exp(-bt / 0.06)) / RATE) * np.exp(-bt / 0.5)
    both(boom * 1.3, REVEAL)
    # Сбивки на сменах сцен: короткий «вжух» шумом вверх.
    for at in SCENES:
        m = int(0.35 * RATE)
        tt = np.arange(m) / RATE
        whoosh = np.diff(np.random.default_rng(int(at * 10)).standard_normal(m), prepend=0) * np.sin(np.pi * tt / tt[-1]) * 0.3
        place(left, whoosh, at - 0.35)
        place(right, whoosh, at - 0.35)

    fade = int(1.2 * RATE)
    ramp = np.linspace(1, 0, fade)
    left[-fade:] *= ramp
    right[-fade:] *= ramp
    peak = max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-9)
    stereo = np.tanh(np.stack([left, right], axis=1) / peak * 1.4) * 0.9
    with wave.open(out, "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes((stereo * 32767).astype(np.int16).tobytes())


if __name__ == "__main__":
    main()
