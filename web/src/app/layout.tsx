import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";
import { CONFIG } from "@/lib/config";
import "./globals.css";
import { headers } from "next/headers";
import { currentUser } from "@/lib/session";
import { getMaintenance } from "@/lib/maintenance";
import { getGameFlags } from "@/lib/gameflags";
import MaintenanceScreen from "@/components/MaintenanceScreen";
import SiteHeader from "@/components/SiteHeader";
import { getEvent } from "@/lib/quests";
import { getPassWindow } from "@/lib/pass";
import Snowfall from "@/components/Snowfall";
import { snowAt } from "@/lib/snow";
import BackdropLines from "@/components/BackdropLines";
import LangProvider from "@/components/LangProvider";
import { translate } from "@/lib/i18n";
import Image from "next/image";
import { getLang } from "@/lib/i18n.server";

const inter = Inter({ subsets: ["latin", "cyrillic"], display: "swap" });

export const metadata: Metadata = {
  // Абсолютный адрес нужен ссылкам: без него картинка в превью Telegram и
  // соцсетей уходит относительным путём и не открывается.
  metadataBase: new URL(CONFIG.siteUrl),
  title: "VanillaCraft — ванилла без приватов",
  description:
    "Чистое выживание без китов за донат и приватов. Деморган вместо бана, честные кейсы и мини-игры.",
  openGraph: {
    type: "website",
    siteName: "VanillaCraft",
    title: "VanillaCraft — ванилла без приватов",
    description:
      "Чистое выживание без китов за донат и приватов. Деморган вместо бана, честные кейсы и мини-игры.",
  },
  twitter: { card: "summary_large_image" },
};

/** Пути, которые работают и во время техработ: без них чиф не сможет войти и всё выключить. */
const ALWAYS_OPEN = ["/login", "/panel", "/maintenance", "/api"];

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [user, maintenance, gameFlags, event, pass, requestHeaders, lang] = await Promise.all([
    currentUser(),
    getMaintenance(),
    getGameFlags(),
    getEvent(),
    getPassWindow(),
    headers(),
    getLang(),
  ]);
  const t = translate(lang);

  // Когда обе игры выключены, раздела на сайте нет вовсе — ни ссылки, ни страниц.
  const showGames = gameFlags.ROULETTE || gameFlags.CRASH;

  // Зима на сайте — с первого дня пропуска и до его конца. Ссылку на пропуск
  // показываем и раньше, с анонсом даты: к старту о нём должны уже знать.
  // Снег на сайте идёт по календарю (lib/snow.ts): копится всю зиму и тает
  // в марте. Пропуск, запущенный раньше декабря, тоже включает зиму.
  const snow = snowAt();
  const winter = snow.depth > 0 || pass.enabled;
  const showPass = Date.now() < pass.endsAt;

  // Пиксельная версия — только там, где её включили переменной (стенд tech).
  const craft = process.env.SITE_THEME === "craft";

  const pathname = requestHeaders.get("x-pathname") ?? "/";
  const blocked =
    maintenance.enabled &&
    (user?.adminLevel ?? 0) < 5 &&
    !ALWAYS_OPEN.some((path) => pathname === path || pathname.startsWith(`${path}/`));

  return (
    <html
      lang={lang}
      className={`${inter.className}${winter ? " winter" : ""}${craft ? " craft" : ""}`}
      data-snow={snow.phase}
      style={{ ["--snow" as string]: String(Math.max(snow.depth, pass.enabled ? 0.08 : 0).toFixed(3)) }}
    >
      <head>
        {/* Ставим метку до первой отрисовки: без JS анимации появления
            выключаются целиком, и контент виден сразу. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "document.documentElement.classList.add('js')",
          }}
        />
      </head>
      <body>
        <LangProvider lang={lang}>
        <BackdropLines />
        {winter && snow.phase !== "melting" && <Snowfall depth={Math.max(snow.depth, 0.08)} />}
        {winter && <div className="frost" aria-hidden="true" />}
        <SiteHeader
          showGames={showGames}
          showEvent={event.enabled}
          showPass={showPass}
          user={
            user
              ? { login: user.login, balanceVc: user.balanceVc, adminLevel: user.adminLevel }
              : null
          }
        />
        <main className="mx-auto max-w-6xl px-4 py-10">
          {blocked ? <MaintenanceScreen reason={maintenance.reason} /> : children}
        </main>

        <footer className="mt-20 border-t" style={{ borderColor: "var(--border)" }}>
          <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-8 text-sm">
            <span className="flex items-center gap-2.5">
              <Image
                src="/logo.png"
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 rounded-md"
                style={{ border: "1px solid var(--border)" }}
              />
              <span className="muted">VanillaCraft · vanillacraft.click</span>
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-4">
              <a
                href={CONFIG.telegramChannel}
                target="_blank"
                rel="noreferrer"
                className="hover:text-white"
                style={{ color: "var(--gold)" }}
              >
                Telegram
              </a>
              <Link href="/rules" className="muted hover:text-white">{t("Правила")}</Link>
              <Link href="/news" className="muted hover:text-white">{t("Новости")}</Link>
              <Link href="/partners" className="muted hover:text-white">{t("Партнёрам")}</Link>
              <Link href="/topup" className="muted hover:text-white">{t("Пополнение")}</Link>
              <Link href="/appeal" className="muted hover:text-white">{t("Разбан")}</Link>
              <Link href="/tickets" className="muted hover:text-white">{t("Поддержка")}</Link>
              <Link href="/terms" className="muted hover:text-white">{t("Соглашение")}</Link>
              <Link href="/privacy" className="muted hover:text-white">{t("Конфиденциальность")}</Link>
            </div>
          </div>
        </footer>
        </LangProvider>
      </body>
    </html>
  );
}
