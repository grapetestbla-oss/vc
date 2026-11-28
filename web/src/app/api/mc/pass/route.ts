import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { passState } from "@/lib/pass";

/**
 * Пропуск для меню в игре. Меню показывает девять уровней на странице, поэтому
 * отдаём срез, а не все триста: полный ответ весит десятки килобайт, а плагин
 * спрашивает его на каждое перелистывание.
 */
export async function GET(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const params = new URL(request.url).searchParams;
  const login = params.get("login") ?? "";
  const user = login
    ? await db.user.findUnique({ where: { login }, select: { id: true } })
    : null;
  if (!user) return Response.json({ status: "not_found" });

  const state = await passState(user.id);
  const fromParam = Number.parseInt(params.get("from") ?? "", 10);
  // По умолчанию — страница с текущим уровнем: открыл меню и сразу видишь, что
  // впереди, а не первые девять уровней, пройденные месяц назад.
  const page = Math.floor(Math.max(0, Math.min(state.level, state.maxLevel - 1)) / 9);
  const from = Number.isFinite(fromParam) ? Math.max(1, Math.min(state.maxLevel, fromParam)) : page * 9 + 1;
  const count = Math.max(1, Math.min(27, Number.parseInt(params.get("count") ?? "9", 10) || 9));

  return Response.json({
    status: "ok",
    name: state.name,
    window: state.window,
    prices: state.prices,
    xp: state.xp,
    xpPerLevel: state.xpPerLevel,
    level: state.level,
    maxLevel: state.maxLevel,
    premium: state.premium,
    premiumTier: state.premiumTier,
    premiumCap: state.premiumCap,
    tiers: state.tiers,
    claimable: state.claimable,
    challenges: state.challenges,
    from,
    levels: state.levels.slice(from - 1, from - 1 + count),
  });
}
