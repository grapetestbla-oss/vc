/**
 * Сколько снега на сайте сегодня.
 *
 * С первого декабря сайт понемногу засыпает: сугробы на карточках растут
 * каждый день и к концу февраля закрывают всё. Первого марта снег перестаёт
 * идти и за месяц тает. Считаем по календарю Москвы, а не по пропуску: зима
 * на сайте — это погода, а не событие, и не должна пропадать, если пропуск
 * остановили из панели.
 *
 * Глубина — число от 0 до 1. Вёрстка берёт его в CSS-переменную --snow и сама
 * решает, во что его превратить: высота сугроба, иней по краям, частота
 * снежинок.
 */

export type SnowPhase = "none" | "falling" | "melting";

export type Snow = { depth: number; phase: SnowPhase };

const DAY = 86_400_000;
/** Первый день зимы — уже немного снега, иначе в первый день его не видно вовсе. */
const START_DEPTH = 0.08;

/** Полночь по Москве нужного дня: UTC+3 круглый год, без перехода на летнее. */
function moscow(year: number, month: number, day: number): number {
  return Date.UTC(year, month, day) - 3 * 3_600_000;
}

export function snowAt(now = Date.now()): Snow {
  // Для проверки вёрстки и роликов глубину можно задать руками: SITE_SNOW=0.7.
  const forced = Number.parseFloat(process.env.SITE_SNOW ?? "");
  if (Number.isFinite(forced)) {
    const depth = Math.min(1, Math.max(0, forced));
    return { depth, phase: depth > 0 ? (process.env.SITE_SNOW_PHASE === "melting" ? "melting" : "falling") : "none" };
  }

  const msk = new Date(now + 3 * 3_600_000);
  const year = msk.getUTCFullYear();
  const month = msk.getUTCMonth();

  // Зима переходит через Новый год: декабрь — начало, январь и февраль —
  // продолжение той же зимы, что началась в декабре прошлого года.
  const winterYear = month === 11 ? year : year - 1;
  const start = moscow(winterYear, 11, 1);
  const thaw = moscow(winterYear + 1, 2, 1);
  const spring = moscow(winterYear + 1, 3, 1);

  if (now >= start && now < thaw) {
    const progress = (now - start) / (thaw - start - DAY);
    return { depth: Math.min(1, START_DEPTH + (1 - START_DEPTH) * progress), phase: "falling" };
  }
  if (now >= thaw && now < spring) {
    return { depth: Math.max(0, 1 - (now - thaw) / (spring - thaw)), phase: "melting" };
  }
  return { depth: 0, phase: "none" };
}
