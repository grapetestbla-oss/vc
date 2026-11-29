import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { recordKill } from "@/lib/states";

/** Убийство игрока игроком: сайт сам решает, идёт ли оно в военный счёт. */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  const { killer, victim } = (await request.json()) as { killer?: string; victim?: string };
  if (!killer || !victim) return Response.json({ error: "killer and victim required" }, { status: 400 });
  return Response.json(await recordKill(killer, victim));
}
