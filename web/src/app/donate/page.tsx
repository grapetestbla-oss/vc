import type { Metadata } from "next";
import { currentUser } from "@/lib/session";
import { CONFIG } from "@/lib/config";
import { PRIVILEGES, privilegeOf } from "@/lib/privileges";
import PrivilegeBuy from "@/components/PrivilegeBuy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Привилегии — VanillaCraft",
  description: "Hero, Paladin, King: телепорты без зарядов, дома, недельные наборы и VC в подарок.",
};

export default async function DonatePage() {
  const user = await currentUser();
  const current = privilegeOf(user?.privilege);
  const vcPerRub = CONFIG.vcPerRub;

  return (
    <div className="space-y-10">
      <header className="space-y-3">
        <p className="eyebrow fade-up">Навсегда, без подписки</p>
        <h1 className="fade-up text-4xl font-bold tracking-tight md:text-5xl">Привилегии</h1>
        <p className="fade-up muted max-w-2xl">
          Покупка привилегии — это пополнение: вся сумма приходит на баланс в VC по обычному курсу, а
          привилегия идёт сверху. Брали Hero и хотите King — доплачиваете разницу, и она тоже приходит
          в VC.
        </p>
        {current && (
          <p className="fade-up text-sm" style={{ color: current.color }}>
            У вас {current.title}.
          </p>
        )}
      </header>

      <div className="grid gap-5 md:grid-cols-3">
        {PRIVILEGES.map((privilege, index) => {
          const owned = current ? PRIVILEGES.indexOf(current) >= index : false;
          const price = privilege.priceRub - (current && !owned ? current.priceRub : 0);
          return (
            <article
              key={privilege.key}
              className="panel rank-card flex flex-col gap-4 p-6"
              data-rank={privilege.key}
            >
              <div>
                <p className="eyebrow">{privilege.priceRub} ₽ навсегда</p>
                <h2 className="mt-1 text-3xl font-bold" style={{ color: privilege.color }}>
                  {privilege.title}
                </h2>
                <p className="mt-1 text-sm" style={{ color: "var(--gold)" }}>
                  + {(privilege.priceRub * vcPerRub).toLocaleString("ru")} VC на баланс
                </p>
              </div>
              <ul className="space-y-2 text-sm">
                {privilege.perks.map((perk) => (
                  <li key={perk} className="flex gap-2">
                    <span style={{ color: privilege.color }}>✦</span>
                    <span>{perk}</span>
                  </li>
                ))}
              </ul>
              {owned ? (
                <p className="mt-auto text-sm" style={{ color: "var(--ice)" }}>
                  ✓ Уже ваша
                </p>
              ) : (
                <PrivilegeBuy
                  privilege={privilege.key}
                  priceRub={price}
                  label={current ? `Улучшить до ${privilege.title}` : `Купить ${privilege.title}`}
                  signedIn={Boolean(user)}
                />
              )}
            </article>
          );
        })}
      </div>

      <p className="muted max-w-3xl text-sm">
        Привилегии дают удобства, а не силу: телепорты, дома, верстак и эндер-сундук с собой — то же, что
        продаётся в магазине поштучно, только без счёта зарядов. Наборы — железо и стройматериалы, а не
        незерит. Команды в игре: <code>/kit</code> — недельный набор, <code>/tpa</code>, <code>/back</code>,{" "}
        <code>/ec</code>, <code>/craft</code>, <code>/sethome</code>.
      </p>
    </div>
  );
}
