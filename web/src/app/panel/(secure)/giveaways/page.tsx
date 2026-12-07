import Link from "next/link";
import { db } from "@/lib/db";
import { requirePanel } from "@/lib/panel";
import { GIVEAWAY_STATUS_LABEL, hoursOf, parsePlaces, placeLabel } from "@/lib/giveaways";
import { GiveawayActions, GiveawayForm, HandOutButton } from "@/components/GiveawayAdmin";
import { joinLink } from "@/lib/tggiveaway";

export const dynamic = "force-dynamic";

export default async function PanelGiveawaysPage() {
  const admin = await requirePanel(5, "giveaways.manage");
  if (!admin) return null;

  const giveaways = await db.giveaway.findMany({
    orderBy: [{ status: "asc" }, { startsAt: "desc" }],
    take: 20,
    include: {
      winner: { select: { login: true } },
      winners: { orderBy: { place: "asc" }, include: { user: { select: { login: true } } } },
      _count: { select: { tgEntries: true } },
      entries: {
        orderBy: { createdAt: "asc" },
        include: { user: { select: { login: true, playtimeSec: true } } },
      },
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Только чиф-администратор</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Розыгрыши</h1>
        <p className="muted mt-2 max-w-2xl text-sm">
          Условие по наигранному времени проверяется дважды: когда игрок подаёт заявку и в момент
          розыгрыша. Победителя выбирает сервер по случайному сиду — сид сохраняется и публикуется,
          так что результат можно пересчитать.
        </p>
      </div>

      <section className="panel p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Новый розыгрыш</h2>
        <div className="mt-4">
          <GiveawayForm />
        </div>
      </section>

      {giveaways.map((giveaway) => {
        const eligible = giveaway.entries.filter(
          (entry) => hoursOf(entry.user.playtimeSec) >= giveaway.requiredHours,
        ).length;

        return (
          <section key={giveaway.id} className="panel p-5 sm:p-6">
            <div className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-lg font-semibold">{giveaway.title}</h2>
              <span
                className="text-sm"
                style={{
                  color:
                    giveaway.status === "active"
                      ? "var(--gold)"
                      : giveaway.status === "cancelled"
                        ? "var(--danger)"
                        : undefined,
                }}
              >
                {GIVEAWAY_STATUS_LABEL[giveaway.status]}
              </span>
              <span className="muted ml-auto text-xs">
                {giveaway.startsAt.toLocaleString("ru")}
              </span>
            </div>

            {giveaway.telegram ? (
              <p className="muted mt-2 text-sm">
                Telegram · каналы {giveaway.channels} · участников {giveaway._count.tgEntries}
                {giveaway.posts ? " · пост опубликован" : " · пост ещё не опубликован"}
                <span className="block break-all font-mono text-xs">{joinLink(giveaway.id)}</span>
              </p>
            ) : (
              <p className="muted mt-2 text-sm">
                Приз: {giveaway.prize} · условие {giveaway.requiredHours} ч · заявок{" "}
                {giveaway.entries.length}, подходят по условию {eligible}
              </p>
            )}

            {parsePlaces(giveaway.places) && giveaway.winners.length === 0 && (
              <ul className="mt-2 space-y-0.5 text-sm">
                {parsePlaces(giveaway.places)!.map((place) => (
                  <li key={place.from}>
                    <b>{placeLabel(place)}</b> — {place.prize}
                    {place.manual && <span className="muted"> · руками</span>}
                  </li>
                ))}
              </ul>
            )}

            {giveaway.winners.length > 0 && (
              <table className="mt-3 w-full text-sm">
                <tbody>
                  {giveaway.winners.map((row) => (
                    <tr key={row.id} className="border-t" style={{ borderColor: "var(--border)" }}>
                      <td className="py-1 pr-2 font-semibold">{row.place}</td>
                      <td className="pr-2">{row.user?.login ?? row.telegramName ?? "—"}{row.contact && <span className="muted block break-all text-xs">{row.contact}</span>}</td>
                      <td className="muted pr-2">{row.prize}</td>
                      <td className="text-right">
                        {row.handedOut ? (
                          <span style={{ color: "var(--mint)" }}>выдано</span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            {row.ticketId && (
                              <Link href="/panel/tickets" className="underline">
                                обращение
                              </Link>
                            )}
                            <HandOutButton giveawayId={giveaway.id} place={row.place} />
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {giveaway.winner && giveaway.winners.length === 0 && (
              <p className="mt-2 text-sm" style={{ color: "var(--gold)" }}>
                Победитель: {giveaway.winner.login} (из {giveaway.drawnFrom ?? 0} участников)
              </p>
            )}
            {giveaway.drawSeed && (
              <p className="muted mt-1 break-all font-mono text-xs">сид: {giveaway.drawSeed}</p>
            )}

            {giveaway.entries.length > 0 && (
              <div className="muted mt-3 grid gap-1 text-xs sm:grid-cols-2">
                {giveaway.entries.slice(0, 20).map((entry) => (
                  <span key={entry.id}>
                    {entry.user.login} — {hoursOf(entry.user.playtimeSec)} ч
                    {hoursOf(entry.user.playtimeSec) < giveaway.requiredHours && " (не проходит)"}
                  </span>
                ))}
              </div>
            )}

            {giveaway.status === "active" && <GiveawayActions giveawayId={giveaway.id} telegram={giveaway.telegram} />}
          </section>
        );
      })}

      <p className="muted text-sm">
        Публичная страница —{" "}
        <Link href="/giveaways" className="underline hover:text-white">
          /giveaways
        </Link>
        .
      </p>
    </div>
  );
}
