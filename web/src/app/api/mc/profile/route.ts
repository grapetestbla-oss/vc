import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { levelFromPlaytime } from "@/lib/levels";
import { rankOf } from "@/lib/ranks";
import { privilegeOf } from "@/lib/privileges";

/** Профиль игрока для плагина: баланс, уровень, админка, активные наказания. */
export async function GET(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const login = new URL(request.url).searchParams.get("login");
  if (!login) return Response.json({ error: "login required" }, { status: 400 });

  const user = await db.user.findUnique({
    where: { login },
    include: {
      punishments: { where: { active: true }, orderBy: { issuedAt: "desc" } },
      cosmetics: { where: { equipped: true }, include: { cosmetic: true } },
    },
  });
  if (!user) return Response.json({ error: "not found" }, { status: 404 });

  const jail = user.punishments.find((p) => p.type === "JAIL");
  // Бан отдаём отдельно: плагин пускает игрока обратно по недавней сессии без
  // пароля, и без этой проверки бан, выданный после выхода, не сработал бы.
  const ban = user.punishments.find(
    (p) => p.type === "BAN" && (!p.expiresAt || p.expiresAt.getTime() > Date.now()),
  );
  // Ранг отдаём готовым: название и метку правят в панели, плагин их только рисует.
  const rank = await rankOf(user.adminLevel);
  // Метка привилегии рисуется тем же полем, что и ранг персонала: плагину
  // незачем знать, за что человеку метка. Ранг персонала важнее — админ с
  // King в чате остаётся админом.
  const privilege = privilegeOf(user.privilege);
  const badge =
    user.adminLevel === 0 && privilege
      ? { title: privilege.title, prefix: privilege.prefix, color: privilege.color }
      : { title: rank.title, prefix: rank.prefix, color: rank.color };

  return Response.json({
    login: user.login,
    balanceVc: user.balanceVc,
    level: levelFromPlaytime(user.playtimeSec),
    playtimeSec: user.playtimeSec,
    adminLevel: user.adminLevel,
    rank: badge,
    privilege: privilege?.key ?? null,
    cosmetics: user.cosmetics.map((owned) => ({
      key: owned.key,
      kind: owned.cosmetic.kind,
      payload: owned.cosmetic.payload,
      serial: owned.serial,
    })),
    warns: user.punishments.filter((p) => p.type === "WARN").length,
    ban: ban ? { reason: ban.reason, expiresAt: ban.expiresAt } : null,
    jail: jail
      ? {
          id: jail.id,
          reason: jail.reason,
          totalSeconds: jail.totalSeconds,
          remainingSeconds: jail.remainingSeconds,
          blocksMined: jail.blocksMined,
          inventoryData: jail.inventoryData,
          returnLocation: jail.returnLocation,
        }
      : null,
  });
}
