"""
Музыка к ролику карты: свой эпический марш, синтезом.

    python3 music.py out.wav [секунд]

Чужие треки TikTok глушит по правообладателю, поэтому пишем сами. Ре минор,
120 ударов: большие барабаны на каждую долю с первого кадра (в ленте нет
времени на вступление), бас остинато, «медные» аккорды на сильную долю.
Под полёт ракеты (13.4–14.8 с) — нарастающий шум и дробь, на 14.8 — удар и
пауза в полсекунды: взрыв на экране должен совпасть с тишиной после грома.
"""
import sys
import wave

import numpy as np

RATE = 44100
BPM = 120
BEAT = 60 / BPM
LAUNCH, IMPACT = 13.4, 14.8


def note(name: str) -> float:
    names = {"C": -9, "C#": -8, "D": -7, "D#": -6, "E": -5, "F": -4, "F#": -3, "G": -2, "G#": -1, "A": 0, "A#": 1, "B": 2}
    pitch, octave = name[:-1], int(name[-1])
    return 440.0 * 2 ** ((names[pitch] + (octave - 4) * 12) / 12)


def env(n: int, attack: float, decay: float) -> np.ndarray:
    t = np.arange(n) / RATE
    a = np.clip(t / attack, 0, 1) if attack > 0 else np.ones(n)
    return a * np.exp(-t / decay)


def drum(volume: float, low: float = 60, length: float = 0.6) -> np.ndarray:
    """Большой барабан: падающий тон и щелчок по коже."""
    n = int(length * RATE)
    t = np.arange(n) / RATE
    freq = low + 90 * np.exp(-t / 0.04)
    body = np.sin(2 * np.pi * np.cumsum(freq) / RATE) * np.exp(-t / (length / 3))
    rng = np.random.default_rng(int(low * 10))
    click = rng.standard_normal(n) * np.exp(-t / 0.01) * 0.3
    return volume * (body + click)


def snare(volume: float, seed: int) -> np.ndarray:
    n = int(0.25 * RATE)
    t = np.arange(n) / RATE
    rng = np.random.default_rng(seed)
    noise = np.diff(rng.standard_normal(n), prepend=0) * np.exp(-t / 0.07)
    tone = np.sin(2 * np.pi * 190 * t) * np.exp(-t / 0.05)
    return volume * (0.6 * noise + 0.5 * tone)


def saw(freq: float, seconds: float, volume: float, attack: float = 0.02) -> np.ndarray:
    """«Медь»: пилообразная волна, сглаженная несколькими гармониками."""
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    wave_ = sum(np.sin(2 * np.pi * freq * k * t) / k for k in range(1, 9))
    shape = np.clip(t / attack, 0, 1) * np.clip((seconds - t) / 0.08, 0, 1)
    return volume * wave_ * shape * 0.5


def place(track: np.ndarray, sound: np.ndarray, at: float) -> None:
    start = int(at * RATE)
    if start >= len(track) or start < 0:
        return
    end = min(len(track), start + len(sound))
    track[start:end] += sound[: end - start]


def silent(at: float) -> bool:
    """Полсекунды тишины после удара ракеты — только гул взрыва."""
    return IMPACT + 0.02 <= at < IMPACT + 0.5


def main() -> None:
    out = sys.argv[1] if len(sys.argv) > 1 else "music.wav"
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 24.0
    total = int(seconds * RATE)
    left = np.zeros(total)
    right = np.zeros(total)

    def both(sound: np.ndarray, at: float, pan: float = 0.5) -> None:
        if silent(at):
            return
        place(left, sound * (1 - pan) * 2 * 0.5, at)
        place(right, sound * pan * 2 * 0.5, at)

    # Гармония по тактам: Dm Dm Bb C | Dm Dm Bb A — и по кругу.
    progression = ["Dm", "Dm", "Bb", "C", "Dm", "Dm", "Bb", "A"]
    chords = {
        "Dm": (["D4", "F4", "A4"], "D2"),
        "Bb": (["A#3", "D4", "F4"], "A#1"),
        "C": (["C4", "E4", "G4"], "C2"),
        "A": (["C#4", "E4", "A4"], "A1"),
    }
    bar = 4 * BEAT
    bars = int(np.ceil(seconds / bar))
    for b in range(bars):
        start = b * bar
        tones, bass = chords[progression[b % len(progression)]]
        # Перед ракетой музыка сжимается до барабанов — место для нарастания.
        calm = LAUNCH - 0.1 <= start < IMPACT
        for beat in range(4):
            at = start + beat * BEAT
            both(drum(0.9 if beat in (0, 2) else 0.6), at)
            if beat in (1, 3):
                both(snare(0.35, b * 10 + beat), at, 0.6)
            # Бас остинато восьмыми: «та-та» маршем.
            if not calm:
                for half in range(2):
                    both(saw(note(bass), BEAT * 0.42, 0.16), at + half * BEAT / 2, 0.45)
        if not calm:
            for k, tone in enumerate(tones):
                both(saw(note(tone), bar * 0.48, 0.07, 0.04), start, 0.3 + 0.2 * k)
                both(saw(note(tone), BEAT * 0.9, 0.05, 0.02), start + 3 * BEAT, 0.3 + 0.2 * k)
            # Мелодия «труб» во второй половине — от экрана построек и дальше.
            if start >= 8.8 and b % 2 == 0:
                for k, (name, beats) in enumerate([("A4", 1.5), ("D5", 0.5), ("F5", 1), ("E5", 1)]):
                    offset = sum(x[1] for x in [("A4", 1.5), ("D5", 0.5), ("F5", 1), ("E5", 1)][:k]) * BEAT
                    both(saw(note(name), beats * BEAT * 0.9, 0.06, 0.03), start + offset, 0.55)

    # Нарастание под полёт ракеты: шум вверх по фильтру и учащающаяся дробь.
    n = int((IMPACT - LAUNCH) * RATE)
    t = np.arange(n) / RATE
    rng = np.random.default_rng(42)
    riser = np.diff(rng.standard_normal(n), prepend=0) * (t / t[-1]) ** 2 * 0.15
    riser += np.sin(2 * np.pi * (200 + 900 * (t / t[-1]) ** 2) * t) * (t / t[-1]) ** 2 * 0.06
    place(left, riser, LAUNCH)
    place(right, riser, LAUNCH)
    at = LAUNCH
    step = 0.25
    while at < IMPACT - 0.05:
        place(left, snare(0.3, int(at * 100)), at)
        place(right, snare(0.3, int(at * 100) + 1), at)
        at += step
        step = max(0.06, step * 0.85)

    # Удар: низкий взрыв с длинным хвостом.
    boom_n = int(2.5 * RATE)
    bt = np.arange(boom_n) / RATE
    boom = np.sin(2 * np.pi * np.cumsum(30 + 80 * np.exp(-bt / 0.08)) / RATE) * np.exp(-bt / 0.7)
    boom += np.convolve(rng.standard_normal(boom_n), np.ones(40) / 40, mode="same") * np.exp(-bt / 0.4) * 1.2
    place(left, boom * 1.4, IMPACT)
    place(right, boom * 1.4, IMPACT)

    fade = int(1.5 * RATE)
    ramp = np.linspace(1, 0, fade)
    left[-fade:] *= ramp
    right[-fade:] *= ramp
    peak = max(np.max(np.abs(left)), np.max(np.abs(right)), 1e-9)
    stereo = np.tanh(np.stack([left, right], axis=1) / peak * 1.3) * 0.9
    data = (stereo * 32767).astype(np.int16)
    with wave.open(out, "wb") as handle:
        handle.setnchannels(2)
        handle.setsampwidth(2)
        handle.setframerate(RATE)
        handle.writeframes(data.tobytes())


if __name__ == "__main__":
    main()
