import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { currentUser } from "@/lib/session";
import { membershipOf, ROLE_TITLE, stateDetails } from "@/lib/states";
import { JoinButton, StateManage } from "@/components/StateControls";
import EmblemShield from "@/components/EmblemShield";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ tag: string }> }): Promise<Metadata> {
  const { tag } = await params;
  const state = await stateDetails(decodeURIComponent(tag), null);
  return { title: state ? `${state.name} [${state.tag}] — VanillaCraft` : "Государство — VanillaCraft" };
}

function when(date: Date): string {
  return date.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Moscow" });
}

export default async function StatePage({ params }: { params: Promise<{ tag: string }> }) {
  const { tag } = await params;
  const user = await currentUser();
  const state = await stateDetails(decodeURIComponent(tag), user?.id ?? null);
  if (!state) notFound();
  const own = user ? await membershipOf(user.id) : null;

  return (
    <div className="space-y-10">
      <header className="space-y-3">
        <p className="eyebrow fade-up">
          <Link href="/states" className="hover:text-white">
            Государства
          </Link>{" "}
          · основано {when(state.createdAt)}
        </p>
        <div className="fade-up flex items-center gap-4">
          {state.emblem && <EmblemShield emblem={state.emblem} size={64} title={`Герб «${state.name}»`} />}
          <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
            <span style={{ color: state.color }}>[{state.tag}]</span> {state.name}
          </h1>
        </div>
        {state.motto && <p className="fade-up muted italic">«{state.motto}»</p>}
        <p className="fade-up text-sm">
          Граждан: {state.members.length} · казна {state.treasuryVc.toLocaleString("ru")} VC
          {state.hasCapital ? " · столица назначена" : ""} · провинций{" "}
          <Link href="/map" className="underline">
            {state.provinces}
          </Link>
        </p>
        <p className="fade-up text-sm" title={state.regimeAbout}>
          Строй: <b>{state.regimeTitle}</b> <span className="muted">— {state.regimeAbout}</span>
        </p>
        {user && !own && <JoinButton tag={state.tag} invited={state.viewer.invited} applied={state.viewer.applied} />}
      </header>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="panel space-y-3 p-5">
          <h2 className="text-xl font-semibold">Граждане</h2>
          <ul className="space-y-1 text-sm">
            {state.members.map((member) => (
              <li key={member.login} className="flex justify-between gap-3">
                <span>{member.login}</span>
                <span className="muted">{ROLE_TITLE[member.role]}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel space-y-3 p-5">
          <h2 className="text-xl font-semibold">Отношения</h2>
          {state.relations.length === 0 ? (
            <p className="muted text-sm">Ни союзов, ни войн.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {state.relations.map((relation) => (
                <li key={relation.tag} className="flex justify-between gap-3">
                  <Link href={`/states/${relation.tag}`} className="hover:underline">
                    <span style={{ color: relation.color }}>[{relation.tag}]</span> {relation.name}
                  </Link>
                  <span style={{ color: relation.kind === "WAR" ? "var(--danger)" : "var(--ice)" }}>
                    {relation.kind === "WAR" ? `⚔ война ${relation.ourKills}:${relation.theirKills}` : "🤝 союз"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {state.buildings.length > 0 && (
        <section className="panel space-y-3 p-5">
          <h2 className="text-xl font-semibold">Постройки</h2>
          <ul className="space-y-1 text-sm">
            {state.buildings.map((building) => (
              <li key={building.id} className="flex justify-between gap-3">
                <span>
                  {building.title}
                  {building.name ? ` «${building.name}»` : ""}
                </span>
                <span className="muted">
                  провинция {building.province}
                  {building.at ? ` · ${building.at}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.viewer.role && <StateManage state={state} />}

      <section className="space-y-3">
        <h2 className="text-2xl font-semibold">Летопись</h2>
        <ol className="space-y-2">
          {state.events.map((event, index) => (
            <li key={index} className="flex gap-4 text-sm">
              <span className="muted w-36 shrink-0">{when(event.at)}</span>
              <span>{event.text}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
