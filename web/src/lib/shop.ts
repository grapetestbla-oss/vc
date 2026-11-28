import { db } from "./db";
import { applyTransaction, InsufficientFunds } from "./economy";
import { levelFromPlaytime } from "./levels";
import type { ShopItem } from "@prisma/client";

export class ShopError extends Error {}

export const CATEGORY_LABEL: Record<string, string> = {
  teleport: "Перемещение",
  utility: "Удобства",
  insurance: "Страховка",
};

/** Витрина: только активные товары, в порядке сортировки каталога. */
export function listShopItems() {
  return db.shopItem.findMany({ where: { active: true }, orderBy: [{ sort: "asc" }, { priceVc: "asc" }] });
}

/**
 * Покупка. Заряды складываются: купил «телепорт ×5» дважды — стало 10.
 * Постоянные товары повторно не продаём, чтобы не списать VC впустую.
 */
export async function buyShopItem(userId: string, key: string) {
  const item = await db.shopItem.findUnique({ where: { key } });
  if (!item || !item.active) throw new ShopError("Товар недоступен");

  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { playtimeSec: true, login: true },
  });
  const level = levelFromPlaytime(user.playtimeSec);
  if (level < item.requiredLevel) {
    throw new ShopError(`Нужен уровень аккаунта ${item.requiredLevel}, у вас ${level}`);
  }

  const existing = await db.shopPurchase.findUnique({
    where: { userId_itemKey: { userId, itemKey: key } },
  });
  // Навсегда открытый привилегией телепорт не мешает докупить заряды: они
  // тратятся, пока идёт кулдаун бесплатного использования.
  if (existing?.permanent && item.kind === "PERMANENT") {
    throw new ShopError("Этот товар уже куплен навсегда");
  }

  try {
    const balance = await db.$transaction(async (tx) => {
      const left = await applyTransaction({
        userId,
        type: "SHOP_BUY",
        amount: -item.priceVc,
        meta: { itemKey: item.key, title: item.title },
        tx,
      });

      const permanent = item.kind === "PERMANENT";
      await tx.shopPurchase.upsert({
        where: { userId_itemKey: { userId, itemKey: key } },
        create: {
          userId,
          itemKey: key,
          chargesLeft: permanent ? 0 : item.charges,
          permanent,
        },
        update: {
          chargesLeft: { increment: item.charges },
          boughtTimes: { increment: 1 },
        },
      });

      return left;
    });

    await notifyServer(userId, user.login);
    return { balance, item };
  } catch (error) {
    if (error instanceof InsufficientFunds) throw new ShopError("Недостаточно VC");
    throw error;
  }
}

/**
 * Плагин держит покупки в кэше и набирает его при входе, поэтому о покупке ему
 * надо сказать: иначе купленное включалось бы только после перезахода. Кладём
 * поручение, плагин заберёт его на ближайшем опросе.
 */
export async function notifyServer(userId: string, login: string) {
  const waiting = await db.serverAction.findFirst({
    where: { userId, kind: "REFRESH_SHOP", deliveredAt: null },
    select: { id: true },
  });
  if (waiting) return;
  await db.serverAction.create({ data: { kind: "REFRESH_SHOP", login, userId } });
}

/** Что у игрока куплено — этим списком плагин решает, доступна ли команда. */
export async function purchasesFor(userId: string) {
  return db.shopPurchase.findMany({
    where: { userId, OR: [{ permanent: true }, { chargesLeft: { gt: 0 } }] },
    include: { item: true },
  });
}

/**
 * Списание заряда. Считает база, а не плагин: перезаход на сервер или две
 * команды подряд не должны давать лишнее использование.
 */
export async function consumeCharge(userId: string, key: string): Promise<{ item: ShopItem; left: number }> {
  const purchase = await db.shopPurchase.findUnique({
    where: { userId_itemKey: { userId, itemKey: key } },
    include: { item: true },
  });
  if (!purchase) throw new ShopError("Товар не куплен");

  if (purchase.permanent) {
    const cooldown = purchase.cooldownSec ?? 0;
    const readyAt = (purchase.freeUsedAt?.getTime() ?? 0) + cooldown * 1000;
    if (cooldown <= 0 || readyAt <= Date.now()) {
      // Условие по старой отметке: два телепорта в одну секунду не пройдут
      // оба бесплатно.
      const free = await db.shopPurchase.updateMany({
        where: { id: purchase.id, freeUsedAt: purchase.freeUsedAt },
        data: { lastUsedAt: new Date(), freeUsedAt: cooldown > 0 ? new Date() : purchase.freeUsedAt },
      });
      if (free.count > 0) return { item: purchase.item, left: -1 };
    }
    // Бесплатное использование ещё на кулдауне — тратим купленный заряд, если
    // он есть. Иначе говорим, сколько ждать.
    if (purchase.chargesLeft <= 0) {
      const minutes = Math.max(1, Math.ceil((readyAt - Date.now()) / 60_000));
      throw new ShopError(`Бесплатно — через ${minutes} мин. Заряды можно докупить в магазине`);
    }
  }

  const updated = await db.shopPurchase.updateMany({
    where: { id: purchase.id, chargesLeft: { gt: 0 } },
    data: { chargesLeft: { decrement: 1 }, lastUsedAt: new Date() },
  });
  if (updated.count === 0) throw new ShopError("Использования закончились");

  const fresh = await db.shopPurchase.findUniqueOrThrow({ where: { id: purchase.id } });
  return { item: purchase.item, left: fresh.chargesLeft };
}

/** Плагин сохраняет состояние товара — например, координаты дома. */
export async function saveState(userId: string, key: string, data: unknown) {
  const purchase = await db.shopPurchase.findUnique({
    where: { userId_itemKey: { userId, itemKey: key } },
  });
  if (!purchase) throw new ShopError("Товар не куплен");
  await db.shopPurchase.update({
    where: { id: purchase.id },
    data: { data: data as never },
  });
}
