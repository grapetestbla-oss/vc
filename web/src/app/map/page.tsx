import Link from "next/link";
import type { Metadata } from "next";
import WorldMap from "@/components/WorldMap";
import EmblemShield from "@/components/EmblemShield";
import { BUILDINGS, HALF_LIFE_HOURS, mapState, MISSILE_COOLDOWN_MIN, MISSILE_PRICE, OWN_THRESHOLD, PROVINCE_SIZE, REGIMES } from "@/lib/map";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Карта мира — VanillaCraft",
  description: "Живая политическая карта сервера: провинции государств, границы, города, порты и ракетные шахты.",
};

export default async function MapPage() {
  const map = await mapState();
  // Публичной карте точные координаты построек не нужны — см. /api/map.
  const data = {
    ...map,
    buildings: map.buildings.map(({ id, stateId, kind, title, name, px, pz }) => ({ id, stateId, kind, title, name, px, pz })),
  };
  const ranking = [...map.states].filter((state) => state.provinces > 0).sort((a, b) => b.provinces - a.provinces || b.members - a.members);

  return (
    <div className="space-y-10">
      <header className="space-y-3">
        <p className="eyebrow fade-up">Политическое обновление</p>
        <h1 className="fade-up text-4xl font-bold tracking-tight md:text-5xl">Карта мира</h1>
        <p className="fade-up muted max-w-2xl">
          Мир поделён на провинции {PROVINCE_SIZE}×{PROVINCE_SIZE} блоков. Земля принадлежит государству, чьи граждане
          проводят в ней больше всего времени. Не играете — граница ползёт к соседу. Приватов по-прежнему нет: территория
          даёт право строить и доход, а не защиту блоков.
        </p>
      </header>

      <WorldMap initial={data} />

      <section className="grid gap-6 lg:grid-cols-[2fr_3fr]">
        <div className="space-y-3">
          <h2 className="text-2xl font-semibold">Державы</h2>
          {ranking.length === 0 ? (
            <p className="muted">
              Карта пока пуста. Основайте <Link href="/states" className="underline">государство</Link> и поставьте первый
              город — он сразу закрепит за вами провинцию.
            </p>
          ) : (
            <ol className="space-y-2">
              {ranking.map((state, index) => (
                <li key={state.id} className="panel flex items-center gap-3 px-4 py-3">
                  <span className="muted w-6 text-right">{index + 1}</span>
                  {state.emblem ? (
                    <EmblemShield emblem={state.emblem} size={22} title={`Герб «${state.name}»`} />
                  ) : (
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: state.color }} />
                  )}
                  <Link href={`/states/${state.tag}`} className="min-w-0 flex-1 truncate font-semibold hover:underline">
                    {state.name} <span className="muted font-normal">[{state.tag}]</span>
                  </Link>
                  <span className="muted hidden text-xs sm:inline">{state.regimeTitle}</span>
                  <span className="text-sm">{state.provinces} пров.</span>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="space-y-3">
          <h2 className="text-2xl font-semibold">Как растёт держава</h2>
          <ul className="muted space-y-2 text-sm">
            <li>
              Минута гражданина в провинции — очко влияния. AFK не считается. Влияние тает: половина за {HALF_LIFE_HOURS} ч.
            </li>
            <li>
              Чтобы забрать провинцию, нужно больше всех влияния и не меньше {OWN_THRESHOLD} очков. Своя держится, пока у вас
              больше всех и не меньше {OWN_THRESHOLD / 2}.
            </li>
            <li>
              Первый город ставят на ничейной земле — он сразу даёт {OWN_THRESHOLD * 2} очков. Дальше строят только на своей.
            </li>
            <li>
              Ракета — {MISSILE_PRICE} VC из казны, раз в {MISSILE_COOLDOWN_MIN} мин. Бьёт только по врагу на войне: вдвое
              срезает его влияние и рушит постройки рядом с точкой удара. Блоки мира не ломает.
            </li>
            <li>Ядро постройки можно сломать киркой — но только гражданам государства, которое воюет с владельцем.</li>
          </ul>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Постройки</h2>
        <p className="muted text-sm">
          В игре: <code>/state построить &lt;тип&gt;</code> там, где стоите. Платит казна. Над ядром висит голограмма.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(BUILDINGS).map(([kind, building]) => (
            <div key={kind} className="panel space-y-1 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-semibold">{building.title}</span>
                <span className="text-sm">{building.price} VC</span>
              </div>
              <p className="muted text-sm">{building.about}</p>
              <p className="muted text-xs">
                <code>/state построить {building.alias}</code>
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Строй</h2>
        <p className="muted text-sm">
          Правитель выбирает режим командой <code>/state режим &lt;название&gt;</code>. Сменить его можно раз в две недели.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(REGIMES).map(([key, regime]) => (
            <div key={key} className="panel space-y-1 p-4">
              <div className="font-semibold">{regime.title}</div>
              <p className="muted text-sm">{regime.about}</p>
              <p className="muted text-xs">
                <code>/state режим {regime.alias}</code>
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
