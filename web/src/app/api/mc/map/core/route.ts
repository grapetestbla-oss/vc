import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { destroyByCore } from "@/lib/map";

/** Ядро постройки сломали в игре — сайт решает, засчитать ли диверсию. */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  const body = (await request.json().catch(() => ({}))) as { login?: string; location?: string };
  if (!body.login || !body.location) return Response.json({ error: "login and location required" }, { status: 400 });
  return Response.json(await destroyByCore(String(body.login), String(body.location)));
}
