"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Первый экран пиксельной версии сайта: поле травы, «VANILLA» в четыре слоя
 * (белый, золото, зазор травой, алмаз), бюст игрока и глаголы выживания по
 * бокам. Секция выше экрана, а сцена в ней липкая: пока её прокручивают,
 * заголовок уходит вверх, бюст опускается за край, слова разлетаются в стороны.
 *
 * Прокрутку читаем сами, без библиотек: одна величина progress от 0 до 1 и
 * transform по ней — это дёшево даже на слабом телефоне.
 */

const LEFT = ["КОПАЙ", "СТРОЙ", "КРАФТИ", "ВЫЖИВАЙ"];
const RIGHT = ["ИЩИ", "ТОРГУЙ", "ЧАРУЙ", "ВЛАСТВУЙ"];
const BAND = ["КОПАЙ", "СТРОЙ", "КРАФТИ", "ВЫЖИВАЙ", "ИЩИ", "ТОРГУЙ", "ЧАРУЙ", "ВЛАСТВУЙ", "VANILLACRAFT"];

export default function CraftHero({ skin, ip }: { skin: string; ip: string }) {
  const section = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const box = section.current;
      if (!box) return;
      const travel = box.offsetHeight - window.innerHeight;
      setProgress(Math.min(1, Math.max(0, -box.getBoundingClientRect().top / Math.max(1, travel))));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, []);

  const p = progress;
  return (
    <div>
      <section ref={section} className="craft-hero">
        <div className="craft-stage">
          <div className="craft-grid" />
          <h1 className="craft-title" style={{ transform: `translateY(${-p * 18}vh) scale(${1 - p * 0.08})` }} aria-label="VanillaCraft">
            {/* Слои снизу вверх: каждый ниже предыдущего на ступень пикселя. */}
            <span className="layer diamond" aria-hidden>VANILLA</span>
            <span className="layer grass" aria-hidden>VANILLA</span>
            <span className="layer gold" aria-hidden>VANILLA</span>
            <span className="layer white" aria-hidden>VANILLA</span>
          </h1>

          <div className="craft-words left" aria-hidden>
            {LEFT.map((word, i) => (
              <span key={word} style={{ transform: `translateX(${-p * (30 + i * 22)}vw)`, opacity: 1 - p * 0.6 }}>
                {word}
              </span>
            ))}
          </div>
          <div className="craft-words right" aria-hidden>
            {RIGHT.map((word, i) => (
              <span key={word} style={{ transform: `translateX(${p * (30 + i * 22)}vw)`, opacity: 1 - p * 0.6 }}>
                {word}
              </span>
            ))}
          </div>

          {/* Рендер скина с mc-heads — показываем только бюст: в полный рост
              фигура закрывала бы заголовок целиком. */}
          <div className="craft-bust" style={{ transform: `translate(-50%, ${p * 14}vh)` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`https://mc-heads.net/body/${encodeURIComponent(skin)}/600`} alt="" draggable={false} />
          </div>

          <div className="craft-cta" style={{ opacity: Math.max(0, 1 - p * 2.5) }}>
            <span className="craft-ip">{ip}</span>
          </div>

          <div className="craft-ground" />
        </div>
      </section>

      <div className="craft-band" aria-hidden>
        <div className="craft-band-track">
          {[0, 1].map((copy) => (
            <span key={copy}>
              {BAND.map((word) => (
                <span key={word + copy}>
                  {word}
                  <i>·</i>
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
