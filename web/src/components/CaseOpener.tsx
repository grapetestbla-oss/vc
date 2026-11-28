"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useT } from "./LangProvider";
import { rarityColor, rarityLabel, KIND_LABEL } from "@/lib/rarity";
import CaseCinematic from "./CaseCinematic";

/**
 * Как часто перед барабаном играется сценка с курьером. Чаще на редком призе:
 * сценка сама становится знаком «сейчас будет что-то хорошее», но и на обычном
 * выпадает — иначе она выдавала бы приз заранее и наверняка.
 */
const CINEMATIC_CHANCE: Record<string, number> = { legendary: 0.4, epic: 0.15 };
const CINEMATIC_BASE = 0.06;

type Slot = {
  id: string;
  label: string;
  rarity: string;
  kind: string | null;
};

type OpenResponse = {
  kind: "VC" | "SHARDS" | "COSMETIC";
  amount: number;
  cosmetic: { key: string; name: string; rarity: string; kind: string } | null;
  duplicate: boolean;
  serial: number | null;
  fromPity: boolean;
  balanceVc: number;
  refundVc: number;
  pity: { current: number; threshold: number };
  collectionRewards: string[];
  error?: string;
};

type BulkResponse = OpenResponse & {
  results: OpenResponse[];
  opened: number;
  requested: number;
  stopped: string | null;
};

/** Сколько кейсов можно открыть за раз — столько же принимает сервер. */
const COUNTS = [1, 2, 3, 4, 5];

const CARD_WIDTH = 120;
const CARD_GAP = 12;
const STEP = CARD_WIDTH + CARD_GAP;
const WINNER_INDEX = 38;

/** Лента прокрутки: длинная строка предметов, финиш — выпавший. */
function buildStrip(slots: Slot[], winner: Slot): Slot[] {
  const strip: Slot[] = [];
  for (let i = 0; i < 44; i++) {
    strip.push(slots[Math.floor(Math.random() * slots.length)]);
  }
  strip[WINNER_INDEX] = winner; // позиция под указателем после прокрутки
  return strip;
}

export default function CaseOpener({
  caseKey,
  price,
  free,
  freeUsed,
  slots,
  pity,
}: {
  caseKey: string;
  price: number;
  free: boolean;
  freeUsed: boolean;
  slots: Slot[];
  pity: { current: number; threshold: number } | null;
}) {
  const t = useT();
  const router = useRouter();
  const [strip, setStrip] = useState<Slot[] | null>(null);
  const [offset, setOffset] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [result, setResult] = useState<OpenResponse | null>(null);
  const [batch, setBatch] = useState<OpenResponse[] | null>(null);
  const [count, setCount] = useState(1);
  // Быстрый режим запоминается: тому, кто открывает пачками, барабан мешает.
  const [fast, setFast] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cinematic, setCinematic] = useState<{ color: string; single: OpenResponse } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const track = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setFast(localStorage.getItem("caseFast") === "1");
    } catch {
      // Приватный режим браузера: настройка просто не запомнится.
    }
  }, []);

  function rememberFast(next: boolean) {
    setFast(next);
    try {
      localStorage.setItem("caseFast", next ? "1" : "0");
    } catch {
      // см. выше
    }
  }

  async function open() {
    setError(null);
    setResult(null);
    setBatch(null);
    setSpinning(true);

    const times = free ? 1 : count;
    const response = await fetch("/api/cases/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ caseKey, count: times }),
    });
    const data: BulkResponse = await response.json();

    if (!response.ok) {
      setSpinning(false);
      setError(data.error ?? t("Ошибка"));
      return;
    }

    const opened = data.results ?? [data];
    // Кончились VC посреди пачки — сервер отдал то, что успел открыть.
    if (data.stopped) setError(data.stopped);

    // Быстрый режим и пачка барабан не крутят: 4 секунды на каждый кейс —
    // это не праздник, а ожидание.
    if (fast || opened.length > 1) {
      setSpinning(false);
      setStrip(null);
      setBatch(opened);
      setResult(opened.length === 1 ? opened[0] : null);
      router.refresh();
      return;
    }

    const single = opened[0];
    const rarity = single.cosmetic?.rarity ?? "common";
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    // ?cinematic в адресе показывает сценку всегда — чтобы её можно было
    // посмотреть и снять для роликов, не открывая кейсы до везения.
    const forced = new URLSearchParams(window.location.search).has("cinematic");
    if (forced || (!reducedMotion && Math.random() < (CINEMATIC_CHANCE[rarity] ?? CINEMATIC_BASE))) {
      setCinematic({ color: rarityColor(rarity), single });
      return;
    }
    spin(single);
  }

  /** Барабан для одного открытия — сразу или после сценки. */
  function spin(single: OpenResponse) {
    const winner: Slot = single.cosmetic
      ? {
          id: single.cosmetic.key,
          label: single.cosmetic.name,
          rarity: single.cosmetic.rarity,
          kind: single.cosmetic.kind,
        }
      : {
          id: "reward",
          label:
            single.kind === "VC"
              ? `${single.amount} VC`
              : t("{n} VC", { n: single.amount }),
          rarity: "common",
          kind: null,
        };

    const built = buildStrip(slots.length ? slots : [winner], winner);
    setStrip(built);
    setOffset(0);

    // Считаем от реальной ширины контейнера, чтобы карточка встала точно под
    // указателем на любом экране. Небольшой сдвиг внутри карточки — чтобы
    // остановка не выглядела механически ровной.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const width = track.current?.clientWidth ?? 600;
        const jitter = (Math.random() - 0.5) * (CARD_WIDTH * 0.5);
        setOffset(WINNER_INDEX * STEP + CARD_WIDTH / 2 - width / 2 + jitter);
      });
    });

    timer.current = setTimeout(() => {
      setSpinning(false);
      setResult(single);
      router.refresh();
    }, 4200);
  }

  return (
    <div className="space-y-4">
      {cinematic && (
        <CaseCinematic
          color={cinematic.color}
          onDone={() => {
            const single = cinematic.single;
            setCinematic(null);
            spin(single);
          }}
        />
      )}
      {strip && (
        <div
          ref={track}
          className="relative overflow-hidden rounded-xl border"
          style={{ borderColor: "var(--border)", background: "rgba(0,0,0,0.35)" }}
        >
          <div
            className="absolute inset-y-0 left-1/2 z-10 w-0.5 -translate-x-1/2"
            style={{ background: "var(--gold)", boxShadow: "0 0 12px var(--gold)" }}
          />
          <div
            className="flex gap-3 p-3"
            style={{
              transform: `translateX(${-offset}px)`,
              transition: offset ? "transform 4s cubic-bezier(0.15, 0.85, 0.2, 1)" : "none",
            }}
          >
            {strip.map((slot, index) => (
              <div
                key={`${slot.id}-${index}`}
                className="flex h-24 shrink-0 flex-col justify-end rounded-lg p-2 text-xs"
                style={{
                  width: CARD_WIDTH,
                  background: "rgba(255,255,255,0.03)",
                  border: `1px solid ${rarityColor(slot.rarity)}44`,
                  boxShadow: `inset 0 -24px 30px -24px ${rarityColor(slot.rarity)}`,
                }}
              >
                <span style={{ color: rarityColor(slot.rarity) }}>{slot.label}</span>
                {slot.kind && <span className="muted">{t(KIND_LABEL[slot.kind])}</span>}
              </div>
            ))}
          </div>
        </div>
      )}

      {batch && batch.length > 1 && !spinning && (
        <div className="fade-up grid gap-2 sm:grid-cols-2">
          {batch.map((item, index) => {
            const rarity = item.cosmetic?.rarity ?? "common";
            return (
              <div
                key={index}
                className="rounded-xl p-3 text-sm"
                style={{
                  border: `1px solid ${rarityColor(rarity)}55`,
                  background: `${rarityColor(rarity)}10`,
                }}
              >
                {item.cosmetic ? (
                  <>
                    <div style={{ color: rarityColor(rarity) }}>{item.cosmetic.name}</div>
                    <div className="muted text-xs">
                      {t(rarityLabel(rarity))} · {t(KIND_LABEL[item.cosmetic.kind])}
                      {item.serial && ` · #${item.serial}`}
                      {item.duplicate && ` · ${t("дубль")} +${item.amount}`}
                      {item.fromPity && ` · ${t("гарант")}`}
                    </div>
                  </>
                ) : (
                  <div style={{ color: "var(--gold)" }}>
                    {item.kind === "VC"
                      ? `+${item.amount} VC`
                      : `+${t("{n} VC", { n: item.amount })}`}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {result && !spinning && (
        <div
          className="fade-up rounded-xl p-4"
          style={{
            border: `1px solid ${rarityColor(result.cosmetic?.rarity ?? "common")}66`,
            background: `${rarityColor(result.cosmetic?.rarity ?? "common")}12`,
          }}
        >
          {result.cosmetic ? (
            <>
              <div className="flex flex-wrap items-baseline gap-2">
                <span
                  className="text-lg font-semibold"
                  style={{ color: rarityColor(result.cosmetic.rarity) }}
                >
                  {result.cosmetic.name}
                </span>
                <span className="muted text-xs">
                  {t(rarityLabel(result.cosmetic.rarity))} ·{" "}
                  {t(KIND_LABEL[result.cosmetic.kind])}
                </span>
                {result.serial && (
                  <span className="text-xs" style={{ color: "var(--gold)" }}>
                    {t("экземпляр")} #{result.serial}
                  </span>
                )}
              </div>
              {result.duplicate && (
                <p className="muted mt-1 text-sm">
                  {t("Дубль — начислено {n} VC.", { n: result.amount })}
                </p>
              )}
              {result.fromPity && (
                <p className="mt-1 text-sm" style={{ color: "var(--gold)" }}>
                  {t("Сработал гарант.")}
                </p>
              )}
            </>
          ) : (
            <span className="text-lg font-semibold">
              {result.kind === "VC"
                ? `+${result.amount} VC`
                : `+${t("{n} VC", { n: result.amount })}`}
            </span>
          )}

          {result.collectionRewards.length > 0 && (
            <p className="mt-2 text-sm" style={{ color: "var(--mint)" }}>
              {t("Коллекция собрана — награда добавлена в инвентарь.")}
            </p>
          )}
        </div>
      )}

      {pity && pity.threshold > 0 && (
        <div>
          <div className="flex justify-between text-xs">
            <span className="muted">{t("Гарант легендарки")}</span>
            <span className="muted tabular-nums">
              {pity.current} / {pity.threshold}
            </span>
          </div>
          <div
            className="mt-1 h-1 overflow-hidden rounded-full"
            style={{ background: "rgba(255,255,255,0.07)" }}
          >
            <div
              className="h-full rounded-full transition-[width] duration-700"
              style={{
                width: `${Math.min(100, (pity.current / pity.threshold) * 100)}%`,
                background: "linear-gradient(90deg, var(--gold), #fff2c4)",
              }}
            />
          </div>
        </div>
      )}

      {!free && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="eyebrow">{t("Открыть сразу")}</span>
          {COUNTS.map((value) => (
            <button
              key={value}
              type="button"
              className="rounded-lg px-3 py-1 text-sm transition-colors"
              style={{
                background: value === count ? "rgba(245,196,81,0.14)" : "rgba(255,255,255,0.05)",
                color: value === count ? "var(--gold)" : "var(--muted)",
              }}
              onClick={() => setCount(value)}
              disabled={spinning}
            >
              ×{value}
            </button>
          ))}
          <label className="muted ml-auto flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={fast}
              onChange={(event) => rememberFast(event.target.checked)}
            />
            {t("Быстрое открытие")}
          </label>
        </div>
      )}

      <button
        className="btn w-full"
        onClick={open}
        disabled={spinning || (free && (freeUsed || Boolean(result)))}
      >
        {spinning
          ? t("Открываем…")
          : free
            ? freeUsed || result
              ? t("Следующий ящик — завтра")
              : t("Открыть бесплатно")
            : count > 1
              ? t("Открыть {count} за {n} VC", { count, n: price * count })
              : t("Открыть за {n} VC", { n: price })}
      </button>

      {error && <p className="text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
    </div>
  );
}
