"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import EmblemEditor from "./EmblemEditor";
import { DEFAULT_EMBLEM, type Emblem } from "@/lib/emblem";

/**
 * Кнопки государства. Каждая шлёт одно действие на /api/states/action и
 * показывает ответ сайта словами — те же тексты, что видит игрок в игре.
 */
function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function act(action: string, args: Record<string, unknown> = {}, confirm?: string) {
    if (confirm && !window.confirm(confirm)) return false;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/states/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...args }),
      });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      setMessage({ text: data.message ?? "Ошибка", ok: Boolean(data.ok) });
      if (data.ok) router.refresh();
      return Boolean(data.ok);
    } finally {
      setBusy(false);
    }
  }

  const note = message ? (
    <p className="text-sm" style={{ color: message.ok ? "var(--ice)" : "var(--danger)" }}>
      {message.text}
    </p>
  ) : null;

  return { act, busy, note };
}

export function CreateStateForm({ priceVc, minLevel }: { priceVc: number; minLevel: number }) {
  const { act, busy, note } = useAction();
  const router = useRouter();
  const [tag, setTag] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState("#9fe3ff");
  const [motto, setMotto] = useState("");
  const [emblem, setEmblem] = useState<Emblem>(DEFAULT_EMBLEM);

  return (
    <form
      className="panel grid gap-3 p-5 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const ok = await act("create", { tag, name, color, motto, emblem });
        if (ok) router.push(`/states/${tag.toUpperCase()}`);
      }}
    >
      <h2 className="text-xl font-semibold sm:col-span-2">Основать государство</h2>
      <label className="block">
        <span className="eyebrow">Тег — метка в чате</span>
        <input className="input mt-1" value={tag} maxLength={5} placeholder="СЕВ" onChange={(e) => setTag(e.target.value.toUpperCase())} />
      </label>
      <label className="block">
        <span className="eyebrow">Название</span>
        <input className="input mt-1" value={name} maxLength={24} placeholder="Северное королевство" onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="block">
        <span className="eyebrow">Девиз</span>
        <input className="input mt-1" value={motto} maxLength={80} placeholder="Зима близко" onChange={(e) => setMotto(e.target.value)} />
      </label>
      <label className="block">
        <span className="eyebrow">Цвет</span>
        <input className="input mt-1 h-11" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
      </label>
      <div className="space-y-2 sm:col-span-2">
        <span className="eyebrow">Герб</span>
        <EmblemEditor value={emblem} onChange={setEmblem} />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <button className="btn" disabled={busy}>
          Основать за {priceVc.toLocaleString("ru")} VC
        </button>
        <p className="muted text-xs">С {minLevel} уровня аккаунта. Основатель становится правителем.</p>
        {note}
      </div>
    </form>
  );
}

export function InviteRow({ tag, name }: { tag: string; name: string }) {
  const { act, busy, note } = useAction();
  return (
    <div className="panel flex flex-wrap items-center gap-3 p-4">
      <span className="flex-1">
        Вас зовут в «{name}» [{tag}]
      </span>
      <button className="btn" disabled={busy} onClick={() => act("accept", { tag })}>
        Вступить
      </button>
      <button className="btn-ghost" disabled={busy} onClick={() => act("decline", { tag })}>
        Отказаться
      </button>
      {note}
    </div>
  );
}

export function JoinButton({ tag, invited, applied }: { tag: string; invited: boolean; applied: boolean }) {
  const { act, busy, note } = useAction();
  if (applied) return <p className="muted text-sm">Заявка отправлена — ждите ответа правителя или министров.</p>;
  return (
    <div className="space-y-2">
      <button className="btn" disabled={busy} onClick={() => act(invited ? "accept" : "apply", { tag })}>
        {invited ? "Принять приглашение" : "Подать заявку"}
      </button>
      {note}
    </div>
  );
}

type Details = {
  tag: string;
  name: string;
  color: string;
  motto: string;
  members: { login: string; role: "RULER" | "MINISTER" | "CITIZEN" }[];
  relations: { kind: "ALLY" | "WAR"; tag: string }[];
  incoming: { kind: string; tag: string }[];
  outgoing: { kind: string; tag: string }[];
  applications: string[];
  invited: string[];
  others: { tag: string; name: string }[];
  viewer: { role: "RULER" | "MINISTER" | "CITIZEN" | null };
  regime: string;
  emblem: Emblem | null;
};

// Список режимов дублирует REGIMES из lib/map.ts намеренно: тянуть серверный
// модуль с Prisma в клиентский бандл ради четырёх подписей не стоит.
const REGIME_OPTIONS = [
  ["MONARCHY", "Монархия"],
  ["REPUBLIC", "Республика"],
  ["DICTATORSHIP", "Диктатура"],
  ["COMMUNE", "Коммуна"],
] as const;

export function StateManage({ state }: { state: Details }) {
  const { act, busy, note } = useAction();
  const [login, setLogin] = useState("");
  const [amount, setAmount] = useState(100);
  const [target, setTarget] = useState(state.others[0]?.tag ?? "");
  const [motto, setMotto] = useState(state.motto);
  const [emblem, setEmblem] = useState<Emblem>(state.emblem ?? DEFAULT_EMBLEM);
  const role = state.viewer.role;
  const ruler = role === "RULER";
  const officer = ruler || role === "MINISTER";
  const relationWith = (tag: string) => state.relations.find((relation) => relation.tag === tag)?.kind;

  return (
    <section className="space-y-5">
      <h2 className="text-2xl font-semibold">Управление</h2>
      {note}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="panel space-y-3 p-5">
          <p className="eyebrow">Казна</p>
          <div className="flex flex-wrap gap-2">
            <input
              className="input w-32"
              type="number"
              min={1}
              value={amount}
              onChange={(event) => setAmount(Number(event.target.value))}
            />
            <button className="btn" disabled={busy} onClick={() => act("donate", { amount })}>
              Внести
            </button>
          </div>
          {ruler && (
            <div className="flex flex-wrap gap-2">
              <input className="input w-40" placeholder="Ник" value={login} onChange={(e) => setLogin(e.target.value)} />
              <button className="btn-ghost" disabled={busy} onClick={() => act("pay", { login, amount })}>
                Выплатить {amount} VC
              </button>
            </div>
          )}
        </div>

        {officer && (
          <div className="panel space-y-3 p-5">
            <p className="eyebrow">Люди</p>
            <div className="flex flex-wrap gap-2">
              <input className="input w-40" placeholder="Ник" value={login} onChange={(e) => setLogin(e.target.value)} />
              <button className="btn" disabled={busy} onClick={() => act("invite", { login })}>
                Пригласить
              </button>
              <button className="btn-ghost" disabled={busy} onClick={() => act("kick", { login }, `Изгнать ${login}?`)}>
                Изгнать
              </button>
            </div>
            {ruler && (
              <div className="flex flex-wrap gap-2">
                <button className="btn-ghost" disabled={busy} onClick={() => act("promote", { login })}>
                  В министры
                </button>
                <button className="btn-ghost" disabled={busy} onClick={() => act("demote", { login })}>
                  Снять министра
                </button>
                <button
                  className="btn-ghost"
                  disabled={busy}
                  onClick={() => act("transfer", { login }, `Передать власть ${login}? Вы станете министром.`)}
                >
                  Передать власть
                </button>
              </div>
            )}
            {state.applications.length > 0 && (
              <div className="space-y-2">
                <p className="muted text-sm">Заявки:</p>
                {state.applications.map((applicant) => (
                  <div key={applicant} className="flex items-center gap-2">
                    <span className="flex-1">{applicant}</span>
                    <button className="btn-ghost px-3 py-1 text-sm" disabled={busy} onClick={() => act("approve", { login: applicant })}>
                      Принять
                    </button>
                    <button className="btn-ghost px-3 py-1 text-sm" disabled={busy} onClick={() => act("reject", { login: applicant })}>
                      Отклонить
                    </button>
                  </div>
                ))}
              </div>
            )}
            {state.invited.length > 0 && (
              <p className="muted text-xs">Приглашены и ещё не ответили: {state.invited.join(", ")}</p>
            )}
          </div>
        )}

        {ruler && state.others.length > 0 && (
          <div className="panel space-y-3 p-5">
            <p className="eyebrow">Дипломатия</p>
            <select className="input" value={target} onChange={(event) => setTarget(event.target.value)}>
              {state.others.map((other) => (
                <option key={other.tag} value={other.tag}>
                  [{other.tag}] {other.name}
                  {relationWith(other.tag) === "WAR" ? " — война" : relationWith(other.tag) === "ALLY" ? " — союз" : ""}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              {relationWith(target) === "WAR" ? (
                <button className="btn" disabled={busy} onClick={() => act("peace", { tag: target })}>
                  Предложить мир
                </button>
              ) : relationWith(target) === "ALLY" ? (
                <button className="btn-ghost" disabled={busy} onClick={() => act("break", { tag: target }, "Разорвать союз?")}>
                  Разорвать союз
                </button>
              ) : (
                <>
                  <button className="btn" disabled={busy} onClick={() => act("ally", { tag: target })}>
                    Предложить союз
                  </button>
                  <button
                    className="btn-ghost"
                    style={{ color: "var(--danger)" }}
                    disabled={busy}
                    onClick={() => act("war", { tag: target }, `Объявить войну [${target}]? Об этом узнает весь сервер.`)}
                  >
                    Объявить войну
                  </button>
                </>
              )}
            </div>
            {state.incoming.map((proposal) => (
              <div key={`${proposal.kind}${proposal.tag}`} className="flex items-center gap-2 text-sm">
                <span className="flex-1">
                  [{proposal.tag}] предлагает {proposal.kind === "ALLY" ? "союз" : "мир"}
                </span>
                <button
                  className="btn-ghost px-3 py-1 text-sm"
                  disabled={busy}
                  onClick={() => act(proposal.kind === "ALLY" ? "ally" : "peace", { tag: proposal.tag })}
                >
                  Согласиться
                </button>
              </div>
            ))}
            {state.outgoing.map((proposal) => (
              <p key={`o${proposal.kind}${proposal.tag}`} className="muted text-xs">
                Ждём ответа [{proposal.tag}] на {proposal.kind === "ALLY" ? "союз" : "мир"}
              </p>
            ))}
          </div>
        )}

        {ruler && (
          <div className="panel space-y-3 p-5">
            <p className="eyebrow">Государство</p>
            <div className="flex flex-wrap gap-2">
              <input className="input flex-1" value={motto} maxLength={80} onChange={(e) => setMotto(e.target.value)} />
              <button className="btn-ghost" disabled={busy} onClick={() => act("motto", { motto })}>
                Сменить девиз
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="input h-11 w-20"
                type="color"
                defaultValue={state.color}
                onChange={(event) => act("color", { color: event.target.value })}
              />
              <span className="muted text-xs">Столицу назначают в игре: /state столица</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="input flex-1"
                value={state.regime}
                disabled={busy}
                onChange={(event) =>
                  act("regime", { regime: event.target.value }, "Сменить строй? Следующая смена — через две недели.")
                }
              >
                {REGIME_OPTIONS.map(([key, title]) => (
                  <option key={key} value={key}>
                    {title}
                  </option>
                ))}
              </select>
              <span className="muted text-xs">Строй</span>
            </div>
            <button
              className="btn-ghost"
              style={{ color: "var(--danger)" }}
              disabled={busy}
              onClick={() => act("disband", {}, `Распустить «${state.name}»? Это навсегда. Казна вернётся вам.`)}
            >
              Распустить государство
            </button>
          </div>
        )}
      </div>

      {ruler && (
        <div className="panel space-y-3 p-5">
          <p className="eyebrow">Герб</p>
          <EmblemEditor value={emblem} onChange={setEmblem} />
          <button className="btn" disabled={busy} onClick={() => act("emblem", { emblem })}>
            Утвердить герб
          </button>
        </div>
      )}

      {!ruler && (
        <button className="btn-ghost" disabled={busy} onClick={() => act("leave", {}, `Покинуть «${state.name}»?`)}>
          Покинуть государство
        </button>
      )}
    </section>
  );
}
