import Link from "next/link";
import type { Metadata } from "next";
import { db } from "@/lib/db";
import { currentUser } from "@/lib/session";
import { FOUND_MIN_LEVEL, foundPriceVc, listStates, membershipOf } from "@/lib/states";
import { CreateStateForm, InviteRow } from "@/components/StateControls";
import EmblemShield from "@/components/EmblemShield";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Государства — VanillaCraft",
  description: "Государства игроков: правители, казна, союзы и войны. Без приватов — только люди и политика.",
};

export default async function StatesPage() {
  const user = await currentUser();
  const [states, member, invites] = await Promise.all([
    listStates(),
    user ? membershipOf(user.id) : null,
    user
      ? db.stateInvite.findMany({ where: { userId: user.id, kind: "INVITE" }, include: { state: true } })
      : [],
  ]);

  return (
    <div className="space-y-10">
      <header className="space-y-3">
        <p className="eyebrow fade-up">Без приватов — только люди и политика</p>
        <h1 className="fade-up text-4xl font-bold tracking-tight md:text-5xl">Государства</h1>
        <p className="fade-up muted max-w-2xl">
          Земли здесь не закрепить: приватов нет. Зато можно собрать людей, назначить министров, копить
          казну, заключать союзы и объявлять войны. Союзники и сограждане не ранят друг друга, а каждое
          убийство на войне идёт в военный счёт. Всё, что происходит, остаётся в летописи.
        </p>
        {member && (
          <p className="fade-up text-sm">
            Вы — гражданин{" "}
            <Link href={`/states/${member.state.tag}`} className="underline" style={{ color: member.state.color }}>
              «{member.state.name}» [{member.state.tag}]
            </Link>
          </p>
        )}
      </header>

      {invites.length > 0 && !member && (
        <section className="space-y-3">
          {invites.map((invite) => (
            <InviteRow key={invite.id} tag={invite.state.tag} name={invite.state.name} />
          ))}
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Рейтинг</h2>
        {states.length === 0 ? (
          <p className="muted">Государств пока нет. Основайте первое — оно войдёт в историю сервера.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {states.map((state, index) => (
              <Link
                key={state.id}
                href={`/states/${state.tag}`}
                className="panel panel-hover flex flex-col gap-2 p-5"
                style={{ borderColor: `${state.color}55` }}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="muted text-sm">#{index + 1}</span>
                  <span className="text-sm font-semibold" style={{ color: state.color }}>
                    [{state.tag}]
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {state.emblem && <EmblemShield emblem={state.emblem} size={34} title={`Герб «${state.name}»`} />}
                  <h3 className="text-xl font-semibold">{state.name}</h3>
                </div>
                {state.motto && <p className="muted text-sm italic">«{state.motto}»</p>}
                <p className="text-sm">
                  Правитель: {state.ruler ?? "—"} · граждан: {state.members}
                </p>
                <p className="muted text-xs">
                  Казна {state.treasuryVc.toLocaleString("ru")} VC
                  {state.allies > 0 && ` · союзов: ${state.allies}`}
                  {state.wars > 0 && ` · войн: ${state.wars}, убито врагов: ${state.warKills}`}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {user && !member && <CreateStateForm priceVc={foundPriceVc()} minLevel={FOUND_MIN_LEVEL} />}
      {!user && (
        <p className="muted text-sm">
          <Link href="/login?next=/states" className="underline hover:text-white">
            Войдите
          </Link>
          , чтобы основать государство или вступить в существующее.
        </p>
      )}
    </div>
  );
}
