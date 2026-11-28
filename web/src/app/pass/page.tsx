import Link from "next/link";
import type { Metadata } from "next";
import { currentUser } from "@/lib/session";
import { passState, XP_PER_ACTIVE_MINUTE, XP_PER_VOTE } from "@/lib/pass";
import PassBoard from "@/components/PassBoard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Зимний пропуск — VanillaCraft",
  description: "Двести пятьдесят уровней зимы: реликвии, косметика и кейсы за игру. Бесплатная и платная ветка.",
};

function date(ms: number): string {
  return new Date(ms).toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "Europe/Moscow" });
}

export default async function PassPage() {
  const user = await currentUser();
  const state = await passState(user?.id ?? null);
  const { window } = state;
  const before = Date.now() < window.startsAt;
  const totalDays = Math.round((window.endsAt - window.startsAt) / 86_400_000);

  return (
    <div className="space-y-10">
      <header className="space-y-3">
        <p className="eyebrow fade-up">
          {window.enabled
            ? `Сезон II · день ${window.day} из ${totalDays}`
            : before
              ? `Старт ${date(window.startsAt)}`
              : "Сезон завершён"}
        </p>
        <h1 className="fade-up pass-title text-4xl font-bold tracking-tight md:text-6xl">Зимний пропуск</h1>
        <p className="fade-up muted max-w-2xl">
          {state.maxLevel} уровней на всю зиму — с {date(window.startsAt)} по {date(window.endsAt - 1)}.
          Каждый день девять заданий: три лёгких на пять минут, четыре средних и два тяжёлых, за которые
          дают почти уровень. Ещё опыт идёт за игру ({XP_PER_ACTIVE_MINUTE} в минуту, афк не в счёт) и за
          голос в мониторинге (+{XP_PER_VOTE.toLocaleString("ru")}).
        </p>
        <p className="fade-up muted max-w-2xl text-sm">
          В пропуске — реликвии, которых нет в ванилле: бур 3×3, топор лесоруба, магнит, ледяные коньки,
          вечный фонарь. Каждая есть в обеих ветках, в платной — раньше. Финал на {state.maxLevel} уровне:
          «Сердце зимы» в бесплатной ветке, неломающиеся крылья и тотем стужи — в платной.
        </p>
        {!user && (
          <p className="fade-up muted text-sm">
            <Link href="/login" className="underline hover:text-white">
              Войдите
            </Link>
            , чтобы видеть свой прогресс и забирать награды.
          </p>
        )}
      </header>

      <PassBoard initial={state} signedIn={Boolean(user)} />

      <p className="muted text-sm">
        Предметы приходят в игре — если вас нет в сети, посылка дождётся входа. Кейсы ждут в{" "}
        <Link href="/cases" className="underline hover:text-white">
          кейсах
        </Link>
        , косметика — в{" "}
        <Link href="/collection" className="underline hover:text-white">
          коллекции
        </Link>
        . В игре всё то же самое по команде <code>/pass</code>.
      </p>
    </div>
  );
}
