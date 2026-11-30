"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PassLevelView, PassRewardView, PassState } from "@/lib/pass";
import RewardIcon, { iconFor } from "./RewardIcon";
import PrivilegeBuy from "./PrivilegeBuy";

const RARITY: Record<string, string> = {
  common: "#a9b4c4",
  rare: "#6fb7ff",
  epic: "#c58bff",
  legendary: "#f5c451",
};

const TIER_NAMES = ["", "бронза", "серебро", "золото"];

function isRelic(reward: PassRewardView): boolean {
  return reward.kind === "ITEM" && reward.items.some((stack) => Boolean(stack.custom));
}

function rewardColor(reward: PassRewardView): string {
  if (isRelic(reward)) return "#ffd36e";
  if (reward.kind === "COSMETIC") return RARITY[reward.rarity ?? "common"] ?? RARITY.common;
  if (reward.kind === "ITEM") return "#9fe3ff";
  if (reward.kind === "CASE") return "#ffb36b";
  return "var(--muted)";
}

/** Какая ступень открывает платную награду этого уровня. */
function tierFor(level: number, tiers: PassState["tiers"]): string {
  const tier = tiers.find((entry) => level <= entry.cap);
  return tier ? TIER_NAMES[tier.tier] : "";
}

function Cell({
  rewards,
  claimed,
  reached,
  lockedBy,
  busy,
  onClaim,
}: {
  rewards: PassRewardView[];
  claimed: boolean;
  reached: boolean;
  /** Название ступени, которой не хватает; пусто — награда доступна. */
  lockedBy: string;
  busy: boolean;
  onClaim: () => void;
}) {
  const ready = reached && !claimed && !lockedBy;
  const main = rewards[0];
  const relic = rewards.some(isRelic);
  return (
    <button
      type="button"
      disabled={!ready || busy}
      onClick={onClaim}
      title={rewards.map((reward) => reward.title).join(" + ")}
      className="pass-cell"
      data-state={claimed ? "claimed" : ready ? "ready" : lockedBy ? "locked" : "future"}
      data-relic={relic}
      style={{ ["--accent" as string]: main ? rewardColor(main) : "var(--muted)" }}
    >
      <span className="pass-cell-icon">
        {main ? <RewardIcon name={iconFor(main)} /> : "·"}
        {rewards.length > 1 && <span className="pass-cell-more">+{rewards.length - 1}</span>}
      </span>
      <span className="pass-cell-title">{rewards.map((reward) => reward.title).join(" + ")}</span>
      <span className="pass-cell-status">
        {claimed ? "✓ забрано" : ready ? "Забрать" : lockedBy ? `🔒 ${lockedBy}` : ""}
      </span>
    </button>
  );
}

const DIFFICULTY: Record<string, string> = { EASY: "Лёгкие", MEDIUM: "Средние", HARD: "Тяжёлые" };

export default function PassBoard({ initial, signedIn }: { initial: PassState; signedIn: boolean }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [levelsToBuy, setLevelsToBuy] = useState(1);
  const track = useRef<HTMLDivElement>(null);

  const progress = state.level >= state.maxLevel ? 100 : ((state.xp % state.xpPerLevel) / state.xpPerLevel) * 100;
  const seasonOn = state.window.enabled;

  // Колесо мыши над шкалой крутит её вбок: вертикальная прокрутка в ленте
  // бесполезна, а тянуть полосу внизу неудобно. Страницу отпускаем, когда
  // лента упёрлась в край, — иначе колесо «залипало» бы на шкале.
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const max = element.scrollWidth - element.clientWidth;
      const next = element.scrollLeft + event.deltaY;
      if ((event.deltaY < 0 && element.scrollLeft <= 0) || (event.deltaY > 0 && element.scrollLeft >= max)) return;
      event.preventDefault();
      element.scrollLeft = Math.max(0, Math.min(max, next));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  function scrollBy(direction: number) {
    const element = track.current;
    if (!element) return;
    element.scrollBy({ left: direction * element.clientWidth * 0.8, behavior: "smooth" });
  }

  function scrollToLevel(level: number) {
    const element = track.current?.querySelector<HTMLElement>(`[data-level="${Math.max(1, level)}"]`);
    if (element && track.current) {
      track.current.scrollTo({
        left: element.offsetLeft - track.current.clientWidth / 2 + element.clientWidth / 2,
        behavior: "smooth",
      });
    }
  }

  // Шкала сразу прокручена к текущему уровню: месяц спустя первые сорок
  // пройденных уровней никому не интересны.
  useEffect(() => {
    const element = track.current?.querySelector<HTMLElement>(`[data-level="${Math.max(1, state.level)}"]`);
    if (element && track.current) {
      track.current.scrollLeft = element.offsetLeft - track.current.clientWidth / 2 + element.clientWidth / 2;
    }
  }, [state.level]);

  async function call(url: string, body: unknown, done: (data: Record<string, unknown>) => string) {
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        setMessage({ text: String(data.error ?? "Ошибка"), ok: false });
        return;
      }
      if (data.state) setState(data.state as PassState);
      setMessage({ text: done(data), ok: true });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  function claim(level?: number, trackName?: "FREE" | "PREMIUM") {
    void call("/api/pass/claim", { level, track: trackName }, (data) => {
      const claimed = (data.claimed as { title: string; note?: string }[]) ?? [];
      if (!claimed.length) return "Забирать пока нечего";
      const items = claimed.slice(0, 4).map((entry) => entry.title + (entry.note ? ` (${entry.note})` : ""));
      return `Получено: ${items.join(", ")}${claimed.length > 4 ? ` и ещё ${claimed.length - 4}` : ""}`;
    });
  }

  function buyTier(tier: number, price: number, title: string) {
    if (!window.confirm(`${title} пропуск за ${price.toLocaleString("ru")} VC?`)) return;
    void call("/api/pass/buy", { what: "tier", tier }, () => `${title} пропуск открыт — забирайте награды`);
  }

  function buyLevels() {
    const price = state.prices.levelVc * levelsToBuy;
    if (!window.confirm(`Списать ${price.toLocaleString("ru")} VC?`)) return;
    void call("/api/pass/buy", { what: "levels", count: levelsToBuy }, () => `Уровни куплены: +${levelsToBuy}`);
  }

  const groups = useMemo(
    () =>
      (["EASY", "MEDIUM", "HARD"] as const).map((difficulty) => ({
        difficulty,
        list: state.challenges.filter((challenge) => challenge.period === difficulty),
      })),
    [state.challenges],
  );
  const doneToday = state.challenges.filter((challenge) => challenge.done).length;

  return (
    <div className="space-y-10">
      <section className="pass-hero panel p-6 md:p-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="eyebrow">Уровень</p>
            <p className="pass-level">
              {state.level}
              <span className="muted text-2xl font-medium"> / {state.maxLevel}</span>
            </p>
            {state.premiumTier > 0 && (
              <span className="pass-badge" data-tier={state.premiumTier}>
                ❄ {state.tiers[state.premiumTier - 1]?.title} пропуск · до {state.premiumCap} уровня
              </span>
            )}
          </div>
          {signedIn && state.claimable > 0 && (
            <button className="btn" disabled={busy} onClick={() => claim()}>
              Забрать всё ({state.claimable})
            </button>
          )}
        </div>
        <div className="mt-5 space-y-2">
          <div className="pass-bar">
            <div style={{ width: `${progress}%` }} />
          </div>
          <p className="muted text-xs">
            {state.level >= state.maxLevel
              ? "Пропуск пройден до конца"
              : `${(state.xp % state.xpPerLevel).toLocaleString("ru")} из ${state.xpPerLevel.toLocaleString("ru")} опыта до ${state.level + 1} уровня`}
          </p>
        </div>
        {message && (
          <p className="mt-4 text-sm" style={{ color: message.ok ? "var(--ice)" : "var(--danger)" }}>
            {message.text}
          </p>
        )}
      </section>

      {signedIn && !state.royal.bought && Date.now() < state.window.endsAt && (
        <section className="panel pass-royal flex flex-wrap items-center gap-5 p-6">
          <RewardIcon name="hat" size={64} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="eyebrow">Один раз за сезон</p>
            <h2 className="text-2xl font-semibold">Королевский старт</h2>
            <p className="muted text-sm">
              Сразу +{state.royal.levels} уровней пропуска: бесплатные награды этих уровней — ваши, а с
              бронзой или золотом — и платные. Дальше качаетесь, как все.
            </p>
          </div>
          <div className="w-full sm:w-64">
            <PrivilegeBuy
              privilege="ROYAL"
              product="pass:royal"
              next="/pass"
              priceRub={state.royal.priceRub}
              label="+50 уровней"
              signedIn={signedIn}
            />
          </div>
        </section>
      )}

      {signedIn && seasonOn && (
        <section className="space-y-4">
          <h2 className="text-2xl font-semibold">Платная ветка</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {state.tiers.map((tier, index) => {
              const from = index === 0 ? 1 : state.tiers[index - 1].cap + 1;
              const direct = tier.tier === 3 && state.premiumTier === 0;
              return (
                <article
                  key={tier.tier}
                  className="panel pass-offer flex flex-col gap-3 p-5"
                  data-tier={tier.tier}
                  data-owned={tier.owned}
                >
                  <p className="eyebrow">
                    Уровни {from}–{tier.cap}
                  </p>
                  <h3 className="text-xl font-semibold">{tier.title} пропуск</h3>
                  <p className="muted text-sm">
                    {tier.tier === 1 &&
                      "Ледяные коньки, топор лесоруба и бур 3×3 на месяц раньше бесплатной ветки, снежный волчонок, магнит."}
                    {tier.tier === 2 &&
                      "Вечный фонарь, свитки возврата, страховки инвентаря, хрустальная аура, кейсы легенд."}
                    {tier.tier === 3 &&
                      "До самого финала: «Сердце зимы», медвежонок Умка, ледяная корона, неломающиеся крылья и тотем стужи."}
                    {direct && " Сразу всю ветку — дешевле, чем по ступеням."}
                  </p>
                  {tier.owned ? (
                    <span className="mt-auto text-sm" style={{ color: "var(--ice)" }}>
                      ✓ Куплен
                    </span>
                  ) : (
                    <button
                      className="btn mt-auto"
                      disabled={busy}
                      onClick={() => buyTier(tier.tier, tier.priceVc ?? 0, tier.title)}
                    >
                      {state.premiumTier > 0 && tier.tier > state.premiumTier ? "Доплатить " : ""}
                      {(tier.priceVc ?? 0).toLocaleString("ru")} VC
                    </button>
                  )}
                </article>
              );
            })}
          </div>
          <article className="panel flex flex-wrap items-center gap-4 p-5">
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold">Догнать друзей</h3>
              <p className="muted text-sm">
                {state.prices.levelVc} VC за уровень. Начатый уровень не сгорает: покупка добавляет ровно
                уровень опыта.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {[1, 5, 10].map((count) => (
                <button
                  key={count}
                  type="button"
                  className="btn-ghost px-3 py-2 text-sm"
                  data-active={levelsToBuy === count}
                  onClick={() => setLevelsToBuy(count)}
                >
                  +{count}
                </button>
              ))}
              <button className="btn" disabled={busy} onClick={buyLevels}>
                {(state.prices.levelVc * levelsToBuy).toLocaleString("ru")} VC
              </button>
            </div>
          </article>
        </section>
      )}

      {seasonOn && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-2xl font-semibold">Задания дня</h2>
            <p className="muted text-sm">
              Выполнено {doneToday} из {state.challenges.length}. Обновляются в полночь по Москве, одни на весь
              сервер.
            </p>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {groups.map(({ difficulty, list }) => (
              <div key={difficulty} className="space-y-3">
                <p className="eyebrow">{DIFFICULTY[difficulty]}</p>
                {list.map((challenge) => {
                  const percent = Math.min(100, Math.round((challenge.amount / challenge.target) * 100));
                  return (
                    <article
                      key={challenge.key}
                      className="panel p-4"
                      data-difficulty={difficulty}
                      style={{ opacity: challenge.done ? 0.6 : 1 }}
                    >
                      <div className="flex items-baseline justify-between gap-3">
                        <h3 className="font-semibold">
                          {challenge.done ? "✓ " : ""}
                          {challenge.title}
                        </h3>
                        <span className="whitespace-nowrap text-sm" style={{ color: "var(--ice)" }}>
                          +{challenge.xp.toLocaleString("ru")}
                        </span>
                      </div>
                      <div className="pass-bar mt-3 h-1.5">
                        <div style={{ width: `${percent}%` }} />
                      </div>
                      <p className="muted mt-1 text-xs">
                        {challenge.amount.toLocaleString("ru")} из {challenge.target.toLocaleString("ru")}
                        {challenge.goal === "DELIVER" && !challenge.done && " · сдать в игре: /pass сдать"}
                      </p>
                    </article>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold">Награды</h2>
          <p className="muted text-sm">
            Сверху бесплатная ветка, снизу платная. ❖ — реликвии, предметы, которых нет в ванилле.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => scrollToLevel(1)}>
            В начало
          </button>
          <button type="button" className="btn-ghost px-3 py-1.5 text-sm" onClick={() => scrollToLevel(state.level)}>
            К моему уровню
          </button>
          {[50, 100, 150, 200, 250].map((mark) => (
            <button
              key={mark}
              type="button"
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() => scrollToLevel(mark)}
            >
              {mark}
            </button>
          ))}
        </div>
        <div className="pass-track-wrap">
        <button type="button" className="pass-arrow" data-side="left" aria-label="Назад" onClick={() => scrollBy(-1)}>
          ‹
        </button>
        <button type="button" className="pass-arrow" data-side="right" aria-label="Вперёд" onClick={() => scrollBy(1)}>
          ›
        </button>
        <div ref={track} className="pass-track">
          {state.levels.map((row: PassLevelView) => {
            const reached = row.level <= state.level;
            return (
              <div
                key={row.level}
                data-level={row.level}
                className="pass-column"
                data-milestone={row.milestone}
                data-reached={reached}
              >
                <span className="pass-column-level">{row.level}</span>
                <Cell
                  rewards={row.free}
                  claimed={row.freeClaimed}
                  reached={reached && signedIn}
                  lockedBy=""
                  busy={busy}
                  onClaim={() => claim(row.level, "FREE")}
                />
                <Cell
                  rewards={row.premium}
                  claimed={row.premiumClaimed}
                  reached={reached && signedIn}
                  lockedBy={row.level > state.premiumCap ? tierFor(row.level, state.tiers) : ""}
                  busy={busy}
                  onClaim={() => claim(row.level, "PREMIUM")}
                />
              </div>
            );
          })}
        </div>
        </div>
      </section>
    </div>
  );
}
