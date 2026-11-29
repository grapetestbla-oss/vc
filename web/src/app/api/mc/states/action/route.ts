import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { stateAction } from "@/lib/states";

/**
 * Команда /state из игры. Плагин присылает игрока, действие и аргументы и
 * печатает ответ как есть: правила и тексты живут на сайте.
 */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  const body = (await request.json()) as { login?: string; action?: string; args?: Record<string, unknown> };
  if (!body.login) return Response.json({ error: "login required" }, { status: 400 });
  const user = await db.user.findUnique({ where: { login: body.login }, select: { id: true } });
  if (!user) return Response.json({ ok: false, message: "Аккаунт не найден" });
  return Response.json(await stateAction(user.id, String(body.action ?? ""), body.args ?? {}));
}
