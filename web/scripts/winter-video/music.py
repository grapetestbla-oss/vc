"""
Музыка к ролику зимнего обновления: «Jingle Bells» в своей аранжировке.

    python3 music.py out.wav [секунд] [nointro]

Мелодия Джеймса Пьерпонта (1857) давно в общественном достоянии, а запись
делаем сами, синтезом: чужие записи — даже бесплатные на вид — TikTok и
YouTube глушат по правообладателю, а свою никто не тронет.

Два такта вступления на одних бубенцах под заставку, дальше припев два раза:
колокольчиковая мелодия, бас по аккордам, арпеджио, бочка с хэтом и бубенцы на
восьмых — без них «Jingle Bells» не звучит. В конце — затухание.
"""
import sys
import wave

import numpy as np

RATE = 44100
BPM = 160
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
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 52.0
    total = int(seconds * RATE)
    left = np.zeros(total)
    right = np.zeros(total)

    # Припев «Jingle Bells» в до мажоре: нота и длительность в долях.
    line_a = [("E5", 1), ("E5", 1), ("E5", 2), ("E5", 1), ("E5", 1), ("E5", 2),
              ("E5", 1), ("G5", 1), ("C5", 1.5), ("D5", 0.5), ("E5", 4)]
    line_b = [("F5", 1), ("F5", 1), ("F5", 1.5), ("F5", 0.5), ("F5", 1), ("E5", 1), ("E5", 1),
              ("E5", 0.5), ("E5", 0.5), ("E5", 1), ("D5", 1), ("D5", 1), ("E5", 1), ("D5", 2), ("G5", 2)]
    line_d = [("F5", 1), ("F5", 1), ("F5", 1.5), ("F5", 0.5), ("F5", 1), ("E5", 1), ("E5", 1),
              ("E5", 0.5), ("E5", 0.5), ("G5", 1), ("G5", 1), ("F5", 1), ("D5", 1), ("C5", 4)]
    chorus = line_a + line_b + line_a + line_d
    # Аккорд на такт, шестнадцать тактов припева.
    harmony = ["C", "C", "C", "C", "F", "C", "D", "G", "C", "C", "C", "C", "F", "C", "G", "C"]
    chords = {
        "C": (["C4", "E4", "G4", "C5"], "C3"),
        "F": (["F3", "A3", "C4", "F4"], "F2"),
        "G": (["G3", "B3", "D4", "G4"], "G2"),
        "D": (["D4", "F#4", "A4", "D5"], "D3"),
    }

    # Для коротких роликов вступление долой: в TikTok на счету каждая секунда,
    # и припев должен звучать с первого кадра.
    intro_bars = 0 if "nointro" in sys.argv[3:] else 2
    bar = 4 * BEAT

    # Вступление: только бубенцы и тихий колокольчик на аккорде до мажор.
    for b in range(intro_bars):
        for step in range(8):
            bells = jingle(0.3, b * 50 + step)
            place(left, bells * 0.8, b * bar + step * BEAT / 2)
            place(right, bells, b * bar + step * BEAT / 2)
        place(left, bell(note("C5"), 1.2, 0.12), b * bar)
        place(right, bell(note("G5"), 1.2, 0.12), b * bar + 2 * BEAT)

    start = intro_bars * bar
    rounds = 0
    while start < seconds and rounds < 3:
        # Мелодия: квадрат плюс колокольчик — звонко и читается на телефоне.
        at = start
        for name, beats in chorus:
            length = beats * BEAT
            lead = square(note(name), length * 0.92, 0.09)
            chime = bell(note(name), min(1.2, length + 0.3), 0.12)
            for sound in (lead, chime):
                place(left, sound * 0.5, at)
                place(right, sound * 0.5, at)
            at += length
        # Аккомпанемент: бас на долю, арпеджио восьмыми, ударные и бубенцы.
        for index, chord_name in enumerate(harmony):
            bar_start = start + index * bar
            tones, bass = chords[chord_name]
            for beat in range(4):
                low = square(note(bass), BEAT * 0.85, 0.11)
                place(left, low, bar_start + beat * BEAT)
                place(right, low, bar_start + beat * BEAT)
                if beat in (0, 2):
                    place(left, kick(0.5), bar_start + beat * BEAT)
                    place(right, kick(0.5), bar_start + beat * BEAT)
                else:
                    snare = noise(0.16, 0.1, 0.05, index * 10 + beat + rounds * 1000)
                    place(left, snare, bar_start + beat * BEAT)
                    place(right, snare, bar_start + beat * BEAT)
            for step in range(8):
                tone = bell(note(tones[step % 4]), 0.4, 0.06)
                pan = 0.3 + 0.4 * (step % 2)
                place(left, tone * (1 - pan), bar_start + step * BEAT / 2)
                place(right, tone * pan, bar_start + step * BEAT / 2)
                hat = noise(0.04, 0.04, 0.01, index * 100 + step + rounds * 5000)
                place(left, hat * 0.6, bar_start + step * BEAT / 2)
                place(right, hat, bar_start + step * BEAT / 2)
                bells = jingle(0.28, index * 1000 + step + rounds * 77)
                place(left, bells * 0.85, bar_start + step * BEAT / 2)
                place(right, bells, bar_start + step * BEAT / 2)
        start += len(harmony) * bar
        rounds += 1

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
