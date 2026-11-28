import { requirePanel } from "@/lib/panel";
import { db } from "@/lib/db";
import { getPassWindow, PASS_SEASON, passPrices, XP_PER_LEVEL } from "@/lib/pass";
import { PASS_LEVELS } from "@/lib/passRewards";
import PassToggle from "@/components/PassToggle";

export const dynamic = "force-dynamic";

export default async function PanelPassPage() {
  const admin = await requirePanel(5, "purge.toggle");
  if (!admin) return null;

  const [window, players, premium, top] = await Promise.all([
    getPassWindow(),
    db.passProgress.count({ where: { seasonKey: PASS_SEASON } }),
    db.passProgress.count({ where: { seasonKey: PASS_SEASON, premiumTier: { gt: 0 } } }),
    db.passProgress.findMany({
      where: { seasonKey: PASS_SEASON },
      orderBy: { xp: "desc" },
      take: 10,
      select: { xp: true, premiumTier: true, user: { select: { login: true } } },
    }),
  ]);
  const prices = passPrices();

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Только чиф-администратор</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Зимний пропуск</h1>
        <p className="muted mt-2 max-w-2xl text-sm">
          {PASS_LEVELS} уровней по {XP_PER_LEVEL.toLocaleString("ru")} опыта. Без правки здесь сезон идёт
          по расписанию из кода. Цены задаются переменными окружения: бронза {prices.steps[0]} VC, серебро
          +{prices.steps[1]}, золото +{prices.steps[2]}, золото сразу {prices.goldDirectVc} VC, уровень{" "}
          {prices.levelVc} VC.
        </p>
      </div>

      <section className="panel p-5 sm:p-6">
        <PassToggle
          enabled={window.enabled}
          startsAt={window.startsAt}
          endsAt={window.endsAt}
          day={window.day}
          overridden={window.overridden}
        />
      </section>

      <section className="panel p-5 sm:p-6">
        <h2 className="text-lg font-semibold">Участники</h2>
        <p className="muted mt-1 text-sm">
          В пропуске {players}, платная ветка у {premium}.
        </p>
        <table className="mt-4 w-full text-sm">
          <tbody>
            {top.map((row, index) => (
              <tr key={row.user.login} className="border-t border-white/5">
                <td className="py-2 pr-4">{index + 1}</td>
                <td className="py-2 pr-4">{row.user.login}</td>
                <td className="py-2 pr-4">{Math.floor(row.xp / XP_PER_LEVEL)} ур.</td>
                <td className="py-2">{["", "бронза", "серебро", "золото"][row.premiumTier] ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
