"""
Музыка к ролику зимнего обновления: своя, синтезированная кодом, поэтому без
вопросов об авторских правах.

    python3 music.py out.wav [секунд]

Зимний чиптюн на 112 ударов в минуту: колокольчиковое арпеджио по кругу
Am–F–C–G, мягкий бас, бочка с хэтом и бубенцы на восьмых. Первые четыре такта —
тихое вступление без ударных, под заставку; потом вступает ритм. В конце —
затухание, чтобы ролик не обрывался на полуслове.
"""
import sys
import wave

import numpy as np

RATE = 44100
BPM = 112
BEAT = 60 / BPM


def note(name: str) -> float:
    names = {"C": -9, "C#": -8, "D": -7, "D#": -6, "E": -5, "F": -4, "F#": -3, "G": -2, "G#": -1, "A": 0, "A#": 1, "B": 2}
    pitch, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((names[pitch] + (octave - 4) * 12) / 12)


def env(length: int, attack: float, decay: float) -> np.ndarray:
    t = np.arange(length) / RATE
    a = np.clip(t / attack, 0, 1) if attack > 0 else np.ones(length)
    return a * np.exp(-t / decay)


def bell(freq: float, seconds: float, volume: float) -> np.ndarray:
    """Колокольчик: основной тон и негармоничные обертоны с быстрым спадом."""
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    tone = (
        np.sin(2 * np.pi * freq * t)
        + 0.45 * np.sin(2 * np.pi * freq * 2.76 * t) * np.exp(-t / 0.18)
        + 0.25 * np.sin(2 * np.pi * freq * 5.4 * t) * np.exp(-t / 0.08)
    )
    return volume * tone * env(n, 0.004, 0.45)


def square(freq: float, seconds: float, volume: float) -> np.ndarray:
    """Чиптюн-квадрат, сглаженный: без этого он режет ухо на телефонных динамиках."""
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    wave_ = np.tanh(4 * np.sin(2 * np.pi * freq * t)) * 0.6
    return volume * wave_ * env(n, 0.01, seconds * 0.9)


def kick(volume: float) -> np.ndarray:
    n = int(0.25 * RATE)
    t = np.arange(n) / RATE
    freq = 110 * np.exp(-t / 0.05) + 45
    phase = 2 * np.pi * np.cumsum(freq) / RATE
    return volume * np.sin(phase) * np.exp(-t / 0.09)


def noise(seconds: float, volume: float, decay: float, seed: int) -> np.ndarray:
    n = int(seconds * RATE)
    rng = np.random.default_rng(seed)
    white = rng.standard_normal(n)
    # Простой фильтр верхних частот: хэт и бубенцы звенят, а не шипят.
    high = np.diff(white, prepend=0)
    return volume * high * env(n, 0.001, decay)


def jingle(volume: float, seed: int) -> np.ndarray:
    """Бубенцы: пачка коротких металлических щелчков."""
    out = np.zeros(int(0.2 * RATE))
    rng = np.random.default_rng(seed)
    for _ in range(4):
        start = int(rng.uniform(0, 0.03) * RATE)
        freq = rng.uniform(5200, 7400)
        n = int(0.12 * RATE)
        t = np.arange(n) / RATE
        part = np.sin(2 * np.pi * freq * t) * np.exp(-t / 0.03)
        end = min(len(out), start + n)
        out[start:end] += part[: end - start]
    return volume * out * 0.5


def place(track: np.ndarray, sound: np.ndarray, at: float) -> None:
    start = int(at * RATE)
    if start >= len(track):
        return
    end = min(len(track), start + len(sound))
    track[start:end] += sound[: end - start]


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else "music.wav"
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 50.0
    total = int(seconds * RATE)
    left = np.zeros(total)
    right = np.zeros(total)

    # Круг аккордов на такт: Am – F – C – G.
    chords = [
        ["A3", "C4", "E4", "A4"],
        ["F3", "A3", "C4", "F4"],
        ["C4", "E4", "G4", "C5"],
        ["G3", "B3", "D4", "G4"],
    ]
    basses = ["A2", "F2", "C3", "G2"]
    # Мелодия сверху: по ноте на долю, со своим рисунком на каждый аккорд.
    melody = [
        ["E5", "C5", "A4", "C5"],
        ["F5", "C5", "A4", "C5"],
        ["G5", "E5", "C5", "E5"],
        ["D5", "B4", "G4", "B4"],
    ]

    bar = 4 * BEAT
    bars = int(seconds / bar) + 1
    for b in range(bars):
        start = b * bar
        idx = b % 4
        intro = b < 4
        # Арпеджио восьмыми — колокольчики, разведённые по каналам.
        for step in range(8):
            freq = note(chords[idx][step % 4]) * (2 if step >= 4 else 1)
            sound = bell(freq, 0.6, 0.16)
            pan = 0.35 + 0.3 * (step % 2)
            place(left, sound * (1 - pan), start + step * BEAT / 2)
            place(right, sound * pan, start + step * BEAT / 2)
        # Бас на каждую долю.
        for beat in range(4):
            sound = square(note(basses[idx]), BEAT * 0.9, 0.12 if not intro else 0.07)
            place(left, sound, start + beat * BEAT)
            place(right, sound, start + beat * BEAT)
        if intro:
            continue
        # Мелодия — с пятого такта.
        for beat in range(4):
            lead = square(note(melody[idx][beat]), BEAT * 0.8, 0.07)
            chime = bell(note(melody[idx][beat]), 0.5, 0.08)
            for sound in (lead, chime):
                place(left, sound * 0.55, start + beat * BEAT)
                place(right, sound * 0.45, start + beat * BEAT)
        # Ударные: бочка на 1 и 3, хэт на восьмых, бубенцы на слабые восьмые.
        for beat in range(4):
            if beat in (0, 2):
                place(left, kick(0.55), start + beat * BEAT)
                place(right, kick(0.55), start + beat * BEAT)
            if beat in (1, 3):
                snare = noise(0.18, 0.12, 0.06, b * 10 + beat)
                place(left, snare, start + beat * BEAT)
                place(right, snare, start + beat * BEAT)
        for step in range(8):
            hat = noise(0.05, 0.05, 0.012, b * 100 + step)
            place(left, hat * 0.6, start + step * BEAT / 2)
            place(right, hat, start + step * BEAT / 2)
            if step % 2 == 1:
                bells = jingle(0.25, b * 1000 + step)
                place(left, bells * 0.8, start + step * BEAT / 2)
                place(right, bells, start + step * BEAT / 2)

    # Затухание последних трёх секунд и нормализация громкости.
    fade = int(3 * RATE)
    ramp = np.linspace(1, 0, fade)
    left[-fade:] *= ramp
    right[-fade:] *= ramp
    peak = max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-9)
    stereo = np.stack([left, right], axis=1) / peak * 0.85
    data = (stereo * 32767).astype(np.int16)

    with wave.open(out, "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes(data.tobytes())


if __name__ == "__main__":
    main()
