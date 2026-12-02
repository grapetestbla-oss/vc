"use client";

import EmblemShield from "./EmblemShield";
import { CHARGES, PATTERNS, TINCTURES, type Emblem } from "@/lib/emblem";

/** Палитра красителей кнопками: двенадцать кликов быстрее любого color-picker. */
function Swatches({ value, onChange, label }: { value: string; onChange: (color: string) => void; label: string }) {
  return (
    <div>
      <p className="eyebrow mb-1">{label}</p>
      <div className="flex flex-wrap gap-1.5">
        {TINCTURES.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            onClick={() => onChange(color)}
            className="h-7 w-7 rounded-md border-2"
            style={{ background: color, borderColor: value === color ? "#fff" : "rgba(255,255,255,0.15)" }}
          />
        ))}
      </div>
    </div>
  );
}

export default function EmblemEditor({ value, onChange }: { value: Emblem; onChange: (emblem: Emblem) => void }) {
  const set = (patch: Partial<Emblem>) => onChange({ ...value, ...patch });
  return (
    <div className="flex flex-col gap-4 sm:flex-row">
      <div className="flex shrink-0 justify-center sm:block">
        <EmblemShield emblem={value} size={96} />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        <Swatches label="Поле" value={value.field} onChange={(field) => set({ field })} />
        <div>
          <p className="eyebrow mb-1">Деление</p>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(PATTERNS).map(([key, title]) => (
              <button
                key={key}
                type="button"
                title={title}
                onClick={() => set({ pattern: key })}
                className="rounded-md border-2 p-0.5"
                style={{ borderColor: value.pattern === key ? "#fff" : "rgba(255,255,255,0.12)" }}
              >
                <EmblemShield emblem={{ ...value, pattern: key, charge: "" }} size={26} title={title} />
              </button>
            ))}
          </div>
        </div>
        {value.pattern !== "plain" && <Swatches label="Второй цвет" value={value.tincture} onChange={(tincture) => set({ tincture })} />}
        <div>
          <p className="eyebrow mb-1">Фигура</p>
          <div className="flex flex-wrap gap-1">
            {CHARGES.map((charge) => (
              <button
                key={charge || "none"}
                type="button"
                onClick={() => set({ charge })}
                className="h-9 w-9 rounded-md border-2 text-lg"
                style={{ borderColor: value.charge === charge ? "#fff" : "rgba(255,255,255,0.12)" }}
              >
                {charge || "∅"}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
