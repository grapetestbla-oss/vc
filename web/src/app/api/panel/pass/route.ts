import { requirePanel } from "@/lib/panel";
import { getPassWindow, setPassWindow } from "@/lib/pass";

/**
 * Окно зимнего пропуска. По умолчанию сезон идёт по расписанию из кода; здесь
 * его можно начать раньше (на техническом стенде — проверить до релиза) или
 * остановить. Только чиф-администратор, как и у ивента.
 */
export async function GET() {
  const admin = await requirePanel(5, "purge.toggle");
  if (!admin) return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json(await getPassWindow());
}

export async function POST(request: Request) {
  const admin = await requirePanel(5, "purge.toggle");
  if (!admin) return Response.json({ error: "forbidden" }, { status: 403 });

  const { mode, startsAt } = (await request.json()) as { mode?: string; startsAt?: string | null };
  if (mode !== "schedule" && mode !== "start" && mode !== "stop") {
    return Response.json({ error: "mode: schedule | start | stop" }, { status: 400 });
  }

  let startsMs: number | undefined;
  if (mode === "start" && startsAt) {
    startsMs = Date.parse(startsAt);
    if (!Number.isFinite(startsMs)) {
      return Response.json({ error: "Не разобрал время начала" }, { status: 400 });
    }
  }

  return Response.json({ ok: true, ...(await setPassWindow({ mode, startsAt: startsMs, adminId: admin.id })) });
}
