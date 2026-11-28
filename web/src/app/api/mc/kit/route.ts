import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { claimKit } from "@/lib/privileges";

/** Недельный набор привилегии: плагин спрашивает, сайт решает и отдаёт предметы. */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const { login } = (await request.json()) as { login?: string };
  if (!login) return Response.json({ error: "login required" }, { status: 400 });
  const user = await db.user.findUnique({ where: { login }, select: { id: true } });
  if (!user) return Response.json({ status: "not_found" });

  return Response.json(await claimKit(user.id));
}
