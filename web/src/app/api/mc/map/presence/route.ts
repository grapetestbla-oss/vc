import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { tickInfluence } from "@/lib/map";

/**
 * Минутный тик влияния: плагин присылает активных граждан в верхнем мире и
 * их координаты. AFK плагин отсекает сам — стоящий у фермы аккаунт землю
 * держать не должен.
 */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  const body = (await request.json().catch(() => ({}))) as { entries?: { login?: unknown; x?: unknown; z?: unknown }[] };
  const entries = (Array.isArray(body.entries) ? body.entries : [])
    .map((entry) => ({ login: String(entry.login ?? ""), x: Number(entry.x), z: Number(entry.z) }))
    .filter((entry) => entry.login && Number.isFinite(entry.x) && Number.isFinite(entry.z));
  const changes = await tickInfluence(entries);
  return Response.json({ changes });
}
