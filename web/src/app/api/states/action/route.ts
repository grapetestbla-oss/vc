import { currentUser } from "@/lib/session";
import { rateLimit } from "@/lib/ratelimit";
import { stateAction } from "@/lib/states";

/** Действие с государством со страницы сайта: то же, что команда в игре. */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!rateLimit(`state:${user.id}`, 30, 60)) {
    return Response.json({ ok: false, message: "Слишком часто, подождите минуту" }, { status: 429 });
  }
  const body = (await request.json().catch(() => ({}))) as { action?: string } & Record<string, unknown>;
  const { action, ...args } = body;
  const result = await stateAction(user.id, String(action ?? ""), args);
  return Response.json(result, { status: result.ok ? 200 : 400 });
}
