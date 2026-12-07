"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type PlaceRow = { from: number; to: number; prize: string; vc: number; privilege: string; passTier: number; manual: boolean };

const EMPTY_ROW: PlaceRow = { from: 1, to: 1, prize: "", vc: 0, privilege: "", passTier: 0, manual: false };

/**
 * Готовая раскладка большого розыгрыша — чтобы не набирать пятнадцать мест
 * руками. Её можно поправить в таблице перед созданием.
 */
const BIG_PRESET: PlaceRow[] = [
  { from: 1, to: 1, prize: "Нож в CS2", vc: 0, privilege: "", passTier: 0, manual: true },
  { from: 2, to: 3, prize: "Отряд в Fortnite (Fortnite Crew)", vc: 0, privilege: "", passTier: 0, manual: true },
  { from: 4, to: 6, prize: "5000 VC + King", vc: 5000, privilege: "KING", passTier: 0, manual: false },
  { from: 7, to: 10, prize: "2500 VC + Hero", vc: 2500, privilege: "HERO", passTier: 0, manual: false },
  { from: 11, to: 15, prize: "Золотой пропуск + 1000 VC", vc: 1000, privilege: "", passTier: 3, manual: false },
];

/** Таблица призовых мест: диапазон, название и что из этого сайт выдаёт сам. */
function PlacesEditor({ rows, onChange }: { rows: PlaceRow[]; onChange: (rows: PlaceRow[]) => void }) {
  const set = (index: number, patch: Partial<PlaceRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div key={index} className="grid grid-cols-2 gap-2 rounded-lg border p-2 sm:grid-cols-[4rem_4rem_1fr_6rem_7rem_8rem_auto_auto]" style={{ borderColor: "var(--border)" }}>
          <input className="input" type="number" min={1} value={row.from} title="С места" onChange={(e) => set(index, { from: Number(e.target.value) })} />
          <input className="input" type="number" min={1} value={row.to} title="По место" onChange={(e) => set(index, { to: Number(e.target.value) })} />
          <input className="input col-span-2 sm:col-span-1" value={row.prize} placeholder="Приз" onChange={(e) => set(index, { prize: e.target.value })} />
          <input className="input" type="number" min={0} value={row.vc} title="VC — выдаст сайт" onChange={(e) => set(index, { vc: Number(e.target.value) })} />
          <select className="input" value={row.privilege} onChange={(e) => set(index, { privilege: e.target.value })}>
            <option value="">без привилегии</option>
            <option value="HERO">Hero</option>
            <option value="PALADIN">Paladin</option>
            <option value="KING">King</option>
          </select>
          <select className="input" value={row.passTier} onChange={(e) => set(index, { passTier: Number(e.target.value) })}>
            <option value={0}>без пропуска</option>
            <option value={1}>бронзовый</option>
            <option value={2}>серебряный</option>
            <option value={3}>золотой</option>
          </select>
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={row.manual} onChange={(e) => set(index, { manual: e.target.checked })} />
            руками
          </label>
          <button type="button" className="btn-ghost px-2" onClick={() => onChange(rows.filter((_, i) => i !== index))}>
            ✕
          </button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-ghost text-sm"
          onClick={() => {
            const last = rows[rows.length - 1];
            const from = last ? last.to + 1 : 1;
            onChange([...rows, { ...EMPTY_ROW, from, to: from }]);
          }}
        >
          + Место
        </button>
        <button type="button" className="btn-ghost text-sm" onClick={() => onChange(BIG_PRESET)}>
          Раскладка: нож · Fortnite · King · Hero · пропуск
        </button>
      </div>
      <p className="muted text-xs">
        VC, привилегию и пропуск сайт выдаёт сам при розыгрыше. «Руками» — приз вне игры: победителю откроется обращение
        в поддержке, где он оставит, куда передать приз.
      </p>
    </div>
  );
}

/** Создание розыгрыша: название, приз, условие по часам и срок приёма заявок. */
export function GiveawayForm() {
  const router = useRouter();
  const [rows, setRows] = useState<PlaceRow[]>([]);
  const [telegram, setTelegram] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  return (
    <form
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        setBusy(true);
        setMessage(null);
        const response = await fetch("/api/panel/giveaway", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "create",
            title: data.get("title"),
            prize: data.get("prize"),
            description: data.get("description"),
            requiredHours: Number(data.get("hours") || 0),
            endsAt: data.get("endsAt") || null,
            passTier: Number(data.get("passTier") || 0) || null,
            places: rows.length ? rows : undefined,
            telegram,
            channels: data.get("channels") || "",
            imageUrl: data.get("imageUrl") || "",
          }),
        });
        const result = await response.json();
        setBusy(false);
        setOk(response.ok);
        setMessage(response.ok ? "Розыгрыш создан" : (result.error ?? "Ошибка"));
        if (response.ok) {
          form.reset();
          setRows([]);
          router.refresh();
        }
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="eyebrow">Название</span>
          <input name="title" className="input mt-1 w-full" placeholder="Розыгрыш на открытие" required />
        </label>
        <label className="block">
          <span className="eyebrow">Приз</span>
          <input name="prize" className="input mt-1 w-full" placeholder="5000 VC и легендарный кейс" required={rows.length === 0} />
        </label>
        <label className="block">
          <span className="eyebrow">Нужно часов на сервере</span>
          <input name="hours" type="number" className="input mt-1 w-full" defaultValue={15} min={0} />
        </label>
        <label className="block">
          <span className="eyebrow">Выдать сам при розыгрыше</span>
          <select name="passTier" className="input mt-1 w-full" defaultValue="">
            <option value="">Ничего — приз выдаю руками</option>
            <option value="1">Бронзовый пропуск</option>
            <option value="2">Серебряный пропуск</option>
            <option value="3">Золотой пропуск</option>
          </select>
        </label>
        <label className="block">
          <span className="eyebrow">Приём заявок до — необязательно</span>
          <input name="endsAt" type="datetime-local" className="input mt-1 w-full" />
        </label>
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={telegram} onChange={(e) => setTelegram(e.target.checked)} />
        Розыгрыш в Telegram — участвуют через бота, условие — подписка на каналы
      </label>
      {telegram && (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="eyebrow">Каналы — @имя через запятую</span>
            <input name="channels" className="input mt-1 w-full" placeholder="@vanillacraftx, @mychannel" required />
          </label>
          <label className="block">
            <span className="eyebrow">Картинка к посту — ссылка https://</span>
            <input name="imageUrl" className="input mt-1 w-full" placeholder="https://vanillacraft.click/giveaways/kukri.png" />
          </label>
          <p className="muted text-xs sm:col-span-2">
            Бот должен быть администратором каждого канала — иначе Telegram не даёт проверить подписку и публиковать пост.
            Описание ниже станет подписью к посту (до 1000 символов); пусто — бот соберёт подпись из мест.
          </p>
        </div>
      )}

      <div>
        <span className="eyebrow">Призовые места — если победителей несколько</span>
        <div className="mt-2">
          <PlacesEditor rows={rows} onChange={setRows} />
        </div>
      </div>

      <label className="block">
        <span className="eyebrow">Описание</span>
        <textarea
          name="description"
          className="input mt-1 h-24 w-full"
          placeholder="Условия, дата розыгрыша, как заберём приз"
        />
      </label>

      <div className="space-y-2 sm:flex sm:items-center sm:gap-3 sm:space-y-0">
        <button className="btn w-full sm:w-auto" disabled={busy}>
          {busy ? "Создаём…" : "Создать розыгрыш"}
        </button>
        {message && (
          <span className="block text-sm" style={{ color: ok ? "var(--gold)" : "var(--danger)" }}>
            {message}
          </span>
        )}
      </div>
    </form>
  );
}

/** Кнопки розыгрыша и отмены. Победитель выбирается сервером по сохранённому сиду. */
export function GiveawayActions({ giveawayId, telegram = false }: { giveawayId: string; telegram?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);

  async function run(action: "draw" | "cancel" | "publish") {
    // Действия необратимы, поэтому спрашиваем второй раз.
    if (confirm !== action) {
      setConfirm(action);
      setMessage(
        action === "draw"
          ? "Нажмите ещё раз: результат не отменить"
          : action === "publish"
            ? "Нажмите ещё раз: пост уйдёт во все каналы"
            : "Нажмите ещё раз для отмены розыгрыша",
      );
      return;
    }
    setConfirm(null);
    setBusy(true);
    setMessage(null);
    const response = await fetch("/api/panel/giveaway", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, giveawayId }),
    });
    const data = await response.json();
    setBusy(false);
    setMessage(
      response.ok
        ? action === "publish"
          ? `Опубликовано: ${(data.posted ?? []).join(", ") || "никуда"}${data.failed?.length ? ` · не вышло: ${data.failed.join(", ")} — бот админ канала?` : ""}`
          : action === "draw"
          ? data.places > 1
            ? `Разыграно мест: ${data.places} (из ${data.participants})`
            : `Победитель: ${data.winner} (из ${data.participants})`
          : "Розыгрыш отменён"
        : (data.error ?? "Ошибка"),
    );
    if (response.ok) router.refresh();
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      {telegram && (
        <button className="btn-ghost" disabled={busy} onClick={() => run("publish")}>
          {confirm === "publish" ? "Точно опубликовать?" : "Опубликовать пост в каналы"}
        </button>
      )}
      <button className="btn" disabled={busy} onClick={() => run("draw")}>
        {confirm === "draw" ? "Точно разыграть?" : "Разыграть"}
      </button>
      <button className="btn-ghost" disabled={busy} onClick={() => run("cancel")}>
        {confirm === "cancel" ? "Точно отменить?" : "Отменить"}
      </button>
      {message && <span className="muted text-sm">{message}</span>}
    </div>
  );
}

/** Отметка «приз выдан» для призов вне игры. */
export function HandOutButton({ giveawayId, place }: { giveawayId: string; place: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      className="btn-ghost px-2 py-0.5 text-xs"
      disabled={busy}
      onClick={async () => {
        if (!window.confirm(`Приз за ${place} место выдан?`)) return;
        setBusy(true);
        await fetch("/api/panel/giveaway", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "handout", giveawayId, place }),
        });
        setBusy(false);
        router.refresh();
      }}
    >
      Выдано
    </button>
  );
}
