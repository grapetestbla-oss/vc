import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { buyLevels, buyPremium, PassError } from "@/lib/pass";

/**
 * Покупка из меню в игре. Подтверждение — забота плагина (второй клик), сайт
 * лишь списывает VC: деньги и уровни считает он, а не плагин.
 */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const body = (await request.json()) as { login?: string; what?: string; count?: number };
  if (!body.login) return Response.json({ error: "login required" }, { status: 400 });
  const user = await db.user.findUnique({ where: { login: body.login }, select: { id: true, balanceVc: true } });
  if (!user) return Response.json({ status: "not_found" });

  try {
    const state =
      body.what === "levels"
        ? await buyLevels(user.id, Number(body.count ?? 1))
        : await buyPremium(user.id, body.what === "bundle");
    const fresh = await db.user.findUnique({ where: { id: user.id }, select: { balanceVc: true } });
    return Response.json({
      status: "ok",
      level: state.level,
      premium: state.premium,
      balanceVc: fresh?.balanceVc ?? user.balanceVc,
    });
  } catch (error) {
    if (error instanceof PassError) return Response.json({ status: "error", message: error.message });
    throw error;
  }
}
