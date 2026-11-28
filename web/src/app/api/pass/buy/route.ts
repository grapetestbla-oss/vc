import { currentUser } from "@/lib/session";
import { buyLevels, buyPremium, PassError } from "@/lib/pass";
import { rateLimit } from "@/lib/ratelimit";

/** Покупка премиум-ветки, набора с уровнями или отдельных уровней за VC. */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!rateLimit(`pass-buy:${user.id}`, 10, 60)) {
    return Response.json({ error: "Слишком часто, подождите минуту" }, { status: 429 });
  }

  const body = (await request.json().catch(() => ({}))) as { what?: string; count?: number };
  try {
    if (body.what === "premium" || body.what === "bundle") {
      return Response.json({ ok: true, state: await buyPremium(user.id, body.what === "bundle") });
    }
    if (body.what === "levels") {
      return Response.json({ ok: true, state: await buyLevels(user.id, Number(body.count)) });
    }
    return Response.json({ error: "Неизвестная покупка" }, { status: 400 });
  } catch (error) {
    if (error instanceof PassError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
