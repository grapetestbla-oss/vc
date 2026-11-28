"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PassLevelView, PassRewardView, PassState } from "@/lib/pass";

const RARITY: Record<string, string> = {
  common: "#a9b4c4",
  rare: "#6fb7ff",
  epic: "#c58bff",
  legendary: "#f5c451",
};

/** Значок награды: по нему шкалу читают быстрее, чем по подписям. */
function glyph(reward: PassRewardView): string {
  switch (reward.kind) {
    case "VC":
      return "◆";
    case "CASE":
      return "▣";
    case "CHARGES":
      return "↻";
    case "ITEM":
      return "⚒";
    case "COSMETIC":
      switch (reward.cosmeticKind) {
        case "PET":
          return "🐾";
        case "TITLE":
          return "✦";
        case "HAT":
          return "♛";
        case "NAME_COLOR":
          return "Aa";
        default:
          return "❄";
      }
  }
}

function rewardColor(reward: PassRewardView): string {
  if (reward.kind === "COSMETIC") return RARITY[reward.rarity ?? "common"] ?? RARITY.common;
  if (reward.kind === "ITEM") return "#9fe3ff";
  if (reward.kind === "CASE") return "#ffb36b";
  return "var(--muted)";
}

function Cell({
  rewards,
  claimed,
  reached,
  locked,
  busy,
  onClaim,
}: {
  rewards: PassRewardView[];
  claimed: boolean;
  reached: boolean;
  /** Премиум не куплен: награда видна, но закрыта замком. */
  locked: boolean;
  busy: boolean;
  onClaim: () => void;
}) {
  const ready = reached && !claimed && !locked;
  const main = rewards[0];
  return (
    <button
      type="button"
      disabled={!ready || busy}
      onClick={onClaim}
      title={rewards.map((reward) => reward.title).join(" + ")}
      className="pass-cell"
      data-state={claimed ? "claimed" : ready ? "ready" : locked ? "locked" : "future"}
      style={{ ["--accent" as string]: main ? rewardColor(main) : "var(--muted)" }}
    >
      <span className="pass-cell-glyph">{main ? glyph(main) : "·"}</span>
      <span className="pass-cell-title">
        {rewards.map((reward) => reward.title).join(" + ")}
      </span>
      <span className="pass-cell-status">
        {claimed ? "✓ забрано" : ready ? "Забрать" : locked ? "🔒 премиум" : ""}
      </span>
    </button>
  );
}

export default function PassBoard({ initial, signedIn }: { initial: PassState; signedIn: boolean }) {
  const router = useRouter();
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [levelsToBuy, setLevelsToBuy] = useState(1);
  const track = useRef<HTMLDivElement>(null);

  const progress = state.level >= state.maxLevel ? 100 : ((state.xp % state.xpPerLevel) / state.xpPerLevel) * 100;
  const seasonOn = state.window.enabled;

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

  function buy(what: "premium" | "bundle" | "levels") {
    const price =
      what === "premium"
        ? state.prices.premiumVc
        : what === "bundle"
          ? state.prices.bundleVc
          : state.prices.levelVc * levelsToBuy;
    if (!window.confirm(`Списать ${price.toLocaleString("ru")} VC?`)) return;
    void call("/api/pass/buy", { what, count: levelsToBuy }, () =>
      what === "levels" ? `Уровни куплены: +${levelsToBuy}` : "Премиум-ветка открыта — забирайте награды",
    );
  }

  const challenges = useMemo(
    () => ({
      daily: state.challenges.filter((challenge) => challenge.period === "DAILY"),
      weekly: state.challenges.filter((challenge) => challenge.period === "WEEKLY"),
    }),
    [state.challenges],
  );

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
            {state.premium && <span className="pass-badge">❄ Премиум</span>}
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

      {signedIn && seasonOn && (
        <section className="grid gap-4 md:grid-cols-3">
          {!state.premium && (
            <>
              <article className="panel pass-offer flex flex-col gap-3 p-5">
                <p className="eyebrow">Премиум-ветка</p>
                <h3 className="text-xl font-semibold">Вся зимняя косметика</h3>
                <p className="muted text-sm">
                  Медвежонок Умка, северное сияние, ледяная корона, титул «Повелитель стужи» и ещё
                  три сотни наград. Уже пройденные уровни отдаются сразу.
                </p>
                <button className="btn mt-auto" disabled={busy} onClick={() => buy("premium")}>
                  {state.prices.premiumVc.toLocaleString("ru")} VC
                </button>
              </article>
              <article className="panel pass-offer pass-offer-hot flex flex-col gap-3 p-5">
                <p className="eyebrow">Премиум + {state.prices.bundleLevels} уровней</p>
                <h3 className="text-xl font-semibold">Быстрый старт</h3>
                <p className="muted text-sm">
                  То же, что премиум, и сразу {state.prices.bundleLevels} уровней сверху. Отдельно уровни
                  стоили бы {(state.prices.bundleLevels * state.prices.levelVc).toLocaleString("ru")} VC.
                </p>
                <button className="btn mt-auto" disabled={busy} onClick={() => buy("bundle")}>
                  {state.prices.bundleVc.toLocaleString("ru")} VC
                </button>
              </article>
            </>
          )}
          <article className="panel flex flex-col gap-3 p-5">
            <p className="eyebrow">Уровни</p>
            <h3 className="text-xl font-semibold">Догнать друзей</h3>
            <p className="muted text-sm">
              {state.prices.levelVc} VC за уровень. Начатый уровень не сгорает: покупка добавляет ровно
              уровень опыта.
            </p>
            <div className="mt-auto flex items-center gap-2">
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
              <button className="btn ml-auto" disabled={busy} onClick={() => buy("levels")}>
                {(state.prices.levelVc * levelsToBuy).toLocaleString("ru")} VC
              </button>
            </div>
          </article>
        </section>
      )}

      {seasonOn && (
        <section className="grid gap-6 md:grid-cols-2">
          {(["daily", "weekly"] as const).map((period) => (
            <div key={period} className="space-y-3">
              <h2 className="text-2xl font-semibold">
                {period === "daily" ? "Задания дня" : "Задания недели"}
              </h2>
              <p className="muted text-sm">
                {period === "daily"
                  ? "Обновляются в полночь по Москве. Одни на весь сервер."
                  : `Неделя ${state.window.week}. Обновляются раз в семь дней.`}
              </p>
              {challenges[period].map((challenge) => {
                const percent = Math.min(100, Math.round((challenge.amount / challenge.target) * 100));
                return (
                  <article key={challenge.key} className="panel p-4" style={{ opacity: challenge.done ? 0.6 : 1 }}>
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-semibold">{challenge.done ? "✓ " : ""}{challenge.title}</h3>
                      <span className="text-sm" style={{ color: "var(--ice)" }}>
                        +{challenge.xp.toLocaleString("ru")} опыта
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
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-2xl font-semibold">Награды</h2>
          <p className="muted text-sm">Сверху бесплатная ветка, снизу премиум. Прокрутите вбок.</p>
        </div>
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
                  locked={false}
                  busy={busy}
                  onClaim={() => claim(row.level, "FREE")}
                />
                <Cell
                  rewards={row.premium}
                  claimed={row.premiumClaimed}
                  reached={reached && signedIn}
                  locked={!state.premium}
                  busy={busy}
                  onClaim={() => claim(row.level, "PREMIUM")}
                />
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
