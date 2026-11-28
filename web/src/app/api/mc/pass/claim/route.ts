import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { claimRewards, PassError } from "@/lib/pass";

/** Забрать награду из меню в игре: одну ячейку или всё накопленное. */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const body = (await request.json()) as { login?: string; level?: number; track?: string };
  if (!body.login) return Response.json({ error: "login required" }, { status: 400 });
  const user = await db.user.findUnique({ where: { login: body.login }, select: { id: true } });
  if (!user) return Response.json({ status: "not_found" });

  try {
    const result = await claimRewards({
      userId: user.id,
      level: body.level === undefined ? undefined : Number(body.level),
      track: body.track === "PREMIUM" ? "PREMIUM" : body.track === undefined ? undefined : "FREE",
    });
    return Response.json({
      status: "ok",
      claimed: result.claimed,
      level: result.state.level,
      claimable: result.state.claimable,
    });
  } catch (error) {
    if (error instanceof PassError) return Response.json({ status: "error", message: error.message });
    throw error;
  }
}
