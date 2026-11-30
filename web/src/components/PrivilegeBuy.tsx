"use client";

import { useState } from "react";

/**
 * Покупка привилегии — это пополнение: счёт кассы на сумму привилегии (или
 * доплаты), VC по курсу и привилегия тем же зачислением. Поэтому кнопка ведёт
 * не в магазин за VC, а на страницу кассы.
 */
export default function PrivilegeBuy({
  privilege,
  priceRub,
  label,
  signedIn,
  product,
  next = "/donate",
}: {
  /** Товар целиком, если это не привилегия: «pass:royal». */
  product?: string;
  /** Куда вернуть после входа. */
  next?: string;
  privilege: string;
  priceRub: number;
  label: string;
  signedIn: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function buy() {
    if (!signedIn) {
      window.location.href = `/login?next=${encodeURIComponent(next)}`;
      return;
    }
    setBusy(true);
    setError(null);
    const response = await fetch("/api/payments/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product: product ?? `privilege:${privilege}` }),
    });
    const data = (await response.json().catch(() => ({}))) as { payUrl?: string; error?: string };
    setBusy(false);
    if (response.ok && data.payUrl) {
      window.location.href = data.payUrl;
      return;
    }
    setError(
      data.error === "Укажите способ оплаты"
        ? "Автоматическая касса сейчас выключена — напишите в поддержку, оформим вручную."
        : (data.error ?? "Не удалось создать счёт"),
    );
  }

  return (
    <div className="mt-auto space-y-2">
      <button className="btn w-full" onClick={buy} disabled={busy}>
        {busy ? "Создаём счёт…" : `${label} за ${priceRub} ₽`}
      </button>
      {error && (
        <p className="text-sm" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
