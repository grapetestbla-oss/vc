import { currentUser } from "@/lib/session";
import { claimRewards, PassError } from "@/lib/pass";
import { rateLimit } from "@/lib/ratelimit";

/** Забрать награду уровня или всё накопленное разом. */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!rateLimit(`pass-claim:${user.id}`, 20, 60)) {
    return Response.json({ error: "Слишком часто, подождите минуту" }, { status: 429 });
  }

  const body = (await request.json().catch(() => ({}))) as { level?: number; track?: string };
  try {
    const result = await claimRewards({
      userId: user.id,
      level: body.level === undefined ? undefined : Number(body.level),
      track: body.track === "PREMIUM" ? "PREMIUM" : body.track === undefined ? undefined : "FREE",
    });
    return Response.json({ ok: true, claimed: result.claimed, state: result.state });
  } catch (error) {
    if (error instanceof PassError) return Response.json({ error: error.message }, { status: 400 });
    throw error;
  }
}
