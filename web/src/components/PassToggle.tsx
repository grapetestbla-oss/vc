"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

function localInput(ms: number): string {
  const date = new Date(ms - new Date().getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

export default function PassToggle({
  enabled,
  startsAt,
  endsAt,
  day,
  overridden,
}: {
  enabled: boolean;
  startsAt: number;
  endsAt: number;
  day: number;
  overridden: boolean;
}) {
  const router = useRouter();
  const [start, setStart] = useState(localInput(Date.now()));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  async function apply(mode: "schedule" | "start" | "stop") {
    // Остановка закрывает опыт и покупки всем игрокам сразу — спрашиваем дважды.
    if (mode === "stop" && !confirm) {
      setConfirm(true);
      setMessage("Нажмите ещё раз: опыт перестанет начисляться, премиум — продаваться");
      return;
    }
    setConfirm(false);
    setBusy(true);
    setMessage(null);
    const response = await fetch("/api/panel/pass", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, startsAt: mode === "start" ? start : null }),
    });
    const data = await response.json();
    setBusy(false);
    setMessage(response.ok ? "Сохранено" : (data.error ?? "Ошибка"));
    if (response.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      <div
        className="rounded-xl px-4 py-3 text-sm"
        style={{ background: enabled ? "rgba(159,227,255,0.12)" : "rgba(255,255,255,0.04)" }}
      >
        {enabled ? `Идёт день ${day}. ` : "Сезон сейчас не идёт. "}
        С {new Date(startsAt).toLocaleString("ru")} по {new Date(endsAt).toLocaleString("ru")}
        {overridden ? " — задано вручную." : " — по расписанию."}
      </div>

      <label className="block">
        <span className="eyebrow">Начать с момента — сезон продлится девяносто дней</span>
        <input
          className="input mt-1 w-full"
          type="datetime-local"
          value={start}
          onChange={(event) => setStart(event.target.value)}
        />
      </label>

      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={() => apply("start")}>
          Начать с этого момента
        </button>
        <button className="btn-ghost" disabled={busy} onClick={() => apply("schedule")}>
          Вернуть расписание
        </button>
        <button className="btn-ghost" disabled={busy} onClick={() => apply("stop")}>
          Остановить
        </button>
      </div>
      {message && <p className="muted text-sm">{message}</p>}
    </div>
  );
}
