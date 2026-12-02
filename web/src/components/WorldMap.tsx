"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Политическая карта: провинции цветами государств, как в Territorial.io.
 *
 * Рисуем на canvas, а не сеткой div'ов: провинций за сезон набегают тысячи, и
 * DOM на каждую клетку тормозил бы на телефоне при перетаскивании. Карта сама
 * подтягивает свежие данные раз в минуту — ровно с той частотой, с какой
 * плагин присылает тик влияния, — так что её можно держать открытой и
 * смотреть, как граница ползёт.
 */

export type MapData = {
  provinceSize: number;
  states: { id: string; tag: string; name: string; color: string; regimeTitle: string; members: number; provinces: number }[];
  provinces: { px: number; pz: number; ownerId: string | null; influence: { stateId: string; points: number }[] }[];
  buildings: { id: string; stateId: string; kind: string; title: string; name: string; px: number; pz: number }[];
};

const ICON: Record<string, string> = { CITY: "🏰", OUTPOST: "🚩", MINE: "⛏", FARM: "🌾", PORT: "⚓", SILO: "🚀" };

type View = { cx: number; cz: number; scale: number };

export default function WorldMap({ initial }: { initial: MapData }) {
  const [data, setData] = useState(initial);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // Центр — середина занятых земель, чтобы карта не открывалась пустым морем.
  const [view, setView] = useState<View>(() => {
    const owned = initial.provinces.length ? initial.provinces : [{ px: 0, pz: 0 }];
    const cx = owned.reduce((sum, p) => sum + p.px + 0.5, 0) / owned.length;
    const cz = owned.reduce((sum, p) => sum + p.pz + 0.5, 0) / owned.length;
    return { cx, cz, scale: 42 };
  });
  const [hover, setHover] = useState<{ px: number; pz: number; x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cz: number; moved: boolean } | null>(null);
  const pinch = useRef<number | null>(null);

  // Первый показ — вся занятая земля в кадре: на телефоне иначе видно одно
  // государство целиком, а соседей — обрезками по краям.
  useEffect(() => {
    const box = wrap.current;
    if (!box || !initial.provinces.length) return;
    const xs = initial.provinces.map((p) => p.px);
    const zs = initial.provinces.map((p) => p.pz);
    const width = Math.max(...xs) - Math.min(...xs) + 3;
    const height = Math.max(...zs) - Math.min(...zs) + 3;
    const scale = Math.min(42, Math.max(6, Math.min(box.clientWidth / width, box.clientHeight / height)));
    setView({ cx: (Math.max(...xs) + Math.min(...xs) + 1) / 2, cz: (Math.max(...zs) + Math.min(...zs) + 1) / 2, scale });
  }, [initial]);

  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const response = await fetch("/api/map", { cache: "no-store" });
        if (response.ok) setData(await response.json());
      } catch {
        // Сеть моргнула — карта подождёт следующей минуты.
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const states = useMemo(() => new Map(data.states.map((state) => [state.id, state])), [data]);
  const cells = useMemo(() => new Map(data.provinces.map((province) => [`${province.px}:${province.pz}`, province])), [data]);

  const draw = useCallback(() => {
    const element = canvas.current;
    const box = wrap.current;
    if (!element || !box) return;
    const ratio = window.devicePixelRatio || 1;
    const width = box.clientWidth;
    const height = box.clientHeight;
    if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
    }
    const ctx = element.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const s = view.scale;
    const toX = (px: number) => width / 2 + (px - view.cx) * s;
    const toY = (pz: number) => height / 2 + (pz - view.cz) * s;

    // Море ничейной земли с сеткой провинций.
    ctx.fillStyle = "#0b1018";
    ctx.fillRect(0, 0, width, height);
    const minPx = Math.floor(view.cx - width / 2 / s) - 1;
    const maxPx = Math.ceil(view.cx + width / 2 / s) + 1;
    const minPz = Math.floor(view.cz - height / 2 / s) - 1;
    const maxPz = Math.ceil(view.cz + height / 2 / s) + 1;
    ctx.strokeStyle = "rgba(255,255,255,0.045)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let px = minPx; px <= maxPx; px++) {
      ctx.moveTo(Math.round(toX(px)) + 0.5, 0);
      ctx.lineTo(Math.round(toX(px)) + 0.5, height);
    }
    for (let pz = minPz; pz <= maxPz; pz++) {
      ctx.moveTo(0, Math.round(toY(pz)) + 0.5);
      ctx.lineTo(width, Math.round(toY(pz)) + 0.5);
    }
    ctx.stroke();

    // Спавн — точка отсчёта, чтобы было понятно, где «0 0».
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.beginPath();
    ctx.arc(toX(0), toY(0), Math.max(2, s * 0.06), 0, Math.PI * 2);
    ctx.fill();

    for (const province of data.provinces) {
      const x = toX(province.px);
      const y = toY(province.pz);
      if (x > width || y > height || x + s < 0 || y + s < 0) continue;
      const owner = province.ownerId ? states.get(province.ownerId) : null;
      if (owner) {
        ctx.fillStyle = owner.color + "b0";
        ctx.fillRect(x, y, s + 0.5, s + 0.5);
      }
      // Спорная земля: у кого-то другого влияния уже больше половины от
      // владельца — штрихуем цветом претендента, чтобы было видно, где горит.
      const owners = province.influence.find((row) => row.stateId === province.ownerId)?.points ?? 0;
      const rival = province.influence.find((row) => row.stateId !== province.ownerId);
      const rivalState = rival ? states.get(rival.stateId) : null;
      if (rival && rivalState && rival.points >= Math.max(10, owners * 0.5)) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, s, s);
        ctx.clip();
        ctx.strokeStyle = rivalState.color + (owner ? "cc" : "80");
        ctx.lineWidth = Math.max(1.5, s / 14);
        ctx.beginPath();
        for (let k = -s; k < s * 2; k += s / 4) {
          ctx.moveTo(x + k, y);
          ctx.lineTo(x + k + s, y + s);
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Границы — толстая линия там, где соседняя клетка чужая.
    ctx.lineWidth = Math.max(1.5, s / 16);
    for (const province of data.provinces) {
      if (!province.ownerId) continue;
      const owner = states.get(province.ownerId);
      if (!owner) continue;
      const x = toX(province.px);
      const y = toY(province.pz);
      if (x > width || y > height || x + s < 0 || y + s < 0) continue;
      ctx.strokeStyle = owner.color;
      const other = (dx: number, dz: number) => cells.get(`${province.px + dx}:${province.pz + dz}`)?.ownerId !== province.ownerId;
      ctx.beginPath();
      if (other(0, -1)) { ctx.moveTo(x, y); ctx.lineTo(x + s, y); }
      if (other(0, 1)) { ctx.moveTo(x, y + s); ctx.lineTo(x + s, y + s); }
      if (other(-1, 0)) { ctx.moveTo(x, y); ctx.lineTo(x, y + s); }
      if (other(1, 0)) { ctx.moveTo(x + s, y); ctx.lineTo(x + s, y + s); }
      ctx.stroke();
    }

    // Постройки значками, по несколько в провинции — рядком.
    if (s >= 18) {
      const byCell = new Map<string, MapData["buildings"]>();
      for (const building of data.buildings) {
        const key = `${building.px}:${building.pz}`;
        byCell.set(key, [...(byCell.get(key) ?? []), building]);
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const size = Math.min(22, s / 2.6);
      ctx.font = `${size}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
      for (const [key, list] of byCell) {
        const [px, pz] = key.split(":").map(Number);
        list.slice(0, 4).forEach((building, index) => {
          const col = index % 2;
          const row = Math.floor(index / 2);
          const many = list.length > 1;
          ctx.fillText(
            ICON[building.kind] ?? "■",
            toX(px) + (many ? s * (0.3 + 0.4 * col) : s / 2),
            toY(pz) + (many ? s * (0.3 + 0.4 * row) : s / 2),
          );
        });
      }
    }

    // Названия государств по центру их земель, крупнее у больших.
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const state of data.states) {
      const land = data.provinces.filter((province) => province.ownerId === state.id);
      if (!land.length) continue;
      const mx = land.reduce((sum, p) => sum + p.px + 0.5, 0) / land.length;
      const mz = land.reduce((sum, p) => sum + p.pz + 0.5, 0) / land.length;
      // Подпись не шире своей земли: иначе соседние названия налезают друг на друга.
      const span = (Math.max(...land.map((p) => p.px)) - Math.min(...land.map((p) => p.px)) + 1) * s;
      const label = state.name.toUpperCase();
      let size = Math.min(30, Math.max(11, s * 0.28 * Math.sqrt(land.length)));
      ctx.font = `800 ${size}px system-ui, sans-serif`;
      const fit = (span * 0.9) / Math.max(1, ctx.measureText(label).width);
      if (fit < 1) size = Math.max(10, size * fit);
      ctx.font = `800 ${size}px system-ui, sans-serif`;
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(3, size / 5);
      ctx.strokeStyle = "rgba(5,7,10,0.85)";
      const ly = toY(mz) - (s >= 18 ? s * 0.55 : 0);
      ctx.strokeText(label, toX(mx), ly);
      ctx.fillStyle = "#fff";
      ctx.fillText(label, toX(mx), ly);
    }
    // Из-за .filter() в цикле — квадратично, но государств десятки, а не тысячи.
  }, [data, view, states, cells]);

  useEffect(() => {
    draw();
    const onResize = () => draw();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [draw]);

  // Колесо: зум к точке под курсором. Слушаем вручную — React вешает wheel
  // пассивным, и preventDefault не удержал бы страницу от прокрутки.
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      setView((current) => {
        const scale = Math.min(140, Math.max(6, current.scale * Math.exp(-event.deltaY * 0.0015)));
        const ox = event.clientX - rect.left - rect.width / 2;
        const oz = event.clientY - rect.top - rect.height / 2;
        return {
          scale,
          cx: current.cx + ox / current.scale - ox / scale,
          cz: current.cz + oz / current.scale - oz / scale,
        };
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  const cellAt = (clientX: number, clientY: number) => {
    const rect = canvas.current!.getBoundingClientRect();
    const px = Math.floor(view.cx + (clientX - rect.left - rect.width / 2) / view.scale);
    const pz = Math.floor(view.cz + (clientY - rect.top - rect.height / 2) / view.scale);
    return { px, pz, x: clientX - rect.left, y: clientY - rect.top };
  };

  const hovered = hover ? cells.get(`${hover.px}:${hover.pz}`) : undefined;
  const hoveredOwner = hovered?.ownerId ? states.get(hovered.ownerId) : undefined;
  const hoveredBuildings = hover ? data.buildings.filter((b) => b.px === hover.px && b.pz === hover.pz) : [];
  const size = data.provinceSize;

  return (
    <div className="space-y-3">
      <div
        ref={wrap}
        className="panel relative h-[62vh] min-h-[380px] w-full touch-none select-none overflow-hidden"
        style={{ cursor: drag.current ? "grabbing" : "grab" }}
      >
        <canvas
          ref={canvas}
          className="absolute inset-0 h-full w-full"
          onPointerDown={(event) => {
            (event.target as HTMLElement).setPointerCapture(event.pointerId);
            drag.current = { x: event.clientX, y: event.clientY, cx: view.cx, cz: view.cz, moved: false };
          }}
          onPointerMove={(event) => {
            if (drag.current) {
              const dx = event.clientX - drag.current.x;
              const dy = event.clientY - drag.current.y;
              if (Math.abs(dx) + Math.abs(dy) > 4) drag.current.moved = true;
              setView((current) => ({ ...current, cx: drag.current!.cx - dx / current.scale, cz: drag.current!.cz - dy / current.scale }));
            }
            setHover(cellAt(event.clientX, event.clientY));
          }}
          onPointerUp={(event) => {
            // Тап без перетаскивания — показать провинцию (на телефоне нет наведения).
            if (drag.current && !drag.current.moved) setHover(cellAt(event.clientX, event.clientY));
            drag.current = null;
          }}
          onPointerLeave={() => {
            if (!drag.current) setHover(null);
          }}
          onTouchMove={(event) => {
            if (event.touches.length !== 2) return;
            const [a, b] = [event.touches[0], event.touches[1]];
            const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
            if (pinch.current) {
              const factor = distance / pinch.current;
              setView((current) => ({ ...current, scale: Math.min(140, Math.max(6, current.scale * factor)) }));
            }
            pinch.current = distance;
          }}
          onTouchEnd={() => {
            pinch.current = null;
          }}
        />
        <div className="absolute right-3 top-3 flex flex-col gap-1">
          {[
            ["+", 1.4],
            ["−", 1 / 1.4],
          ].map(([label, factor]) => (
            <button
              key={label as string}
              type="button"
              className="h-9 w-9 rounded-lg border border-white/15 bg-black/60 text-lg"
              onClick={() => setView((current) => ({ ...current, scale: Math.min(140, Math.max(6, current.scale * (factor as number))) }))}
            >
              {label}
            </button>
          ))}
        </div>
        {hover && (
          <div
            className="pointer-events-none absolute max-w-[260px] rounded-lg border border-white/15 bg-black/85 px-3 py-2 text-xs leading-relaxed"
            style={{
              left: Math.min(hover.x + 14, (wrap.current?.clientWidth ?? 300) - 270),
              top: Math.min(hover.y + 14, (wrap.current?.clientHeight ?? 300) - 140),
            }}
          >
            <div className="font-semibold">
              Провинция {hover.px}:{hover.pz}
            </div>
            <div className="muted">
              x {hover.px * size}…{hover.px * size + size - 1}, z {hover.pz * size}…{hover.pz * size + size - 1}
            </div>
            <div style={{ color: hoveredOwner?.color }}>{hoveredOwner ? `«${hoveredOwner.name}» [${hoveredOwner.tag}]` : "Ничья земля"}</div>
            {hovered?.influence.map((row) => {
              const state = states.get(row.stateId);
              return state ? (
                <div key={row.stateId}>
                  <span style={{ color: state.color }}>[{state.tag}]</span> влияние {row.points}
                </div>
              ) : null;
            })}
            {hoveredBuildings.map((building) => (
              <div key={building.id}>
                {ICON[building.kind]} {building.title}
                {building.name ? ` «${building.name}»` : ""}
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="muted text-xs">
        Тяните карту, крутите колесо или щипайте пальцами. Клетка — 256×256 блоков. Штриховка — землю перетягивает
        соседнее государство. Точка — спавн.
      </p>
    </div>
  );
}
