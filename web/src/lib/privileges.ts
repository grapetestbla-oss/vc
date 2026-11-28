import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { notifyServer } from "./shop";
import type { ItemStackSpec } from "./passRewards";

/**
 * Привилегии: Hero, Paladin, King. Покупаются навсегда.
 *
 * Покупка — это пополнение с привилегией в придачу, а не трата VC. Игрок
 * платит рубли, VC начисляются по обычному курсу, и тем же зачислением ему
 * выдаётся привилегия. Отсюда «King за 499 ₽ и 998 VC бонусом»: если бы
 * привилегия продавалась за VC, бонус в VC просто возвращал бы её цену и она
 * доставалась бы даром. Повышение — доплата разницы, тоже с VC по курсу.
 *
 * Перки не дают силы в бою: телепорты, дома, верстак и сундук с собой — это
 * удобства из того же магазина, только без счёта зарядов, а набор раз в неделю
 * — железо и стройматериалы, а не незерит. Сайт считает всё сам: плагин видит
 * только «товар куплен навсегда, кулдаун такой-то».
 */

export const PRIVILEGE_KEYS = ["HERO", "PALADIN", "KING"] as const;
export type PrivilegeKey = (typeof PRIVILEGE_KEYS)[number];

export type Privilege = {
  key: PrivilegeKey;
  title: string;
  priceRub: number;
  /** Метка в чате и списке игроков. */
  prefix: string;
  color: string;
  /** Сколько точек дома даётся сверх купленных. Первая точка — тоже даром. */
  homes: number;
  /** Надбавка к опыту пропуска за игру и задания, в процентах. */
  passXpBonus: number;
  /** Возможность магазина → бесплатное использование раз в столько секунд. */
  features: Partial<Record<"tp" | "back" | "craft" | "enderchest", number>>;
  kitTitle: string;
  kit: ItemStackSpec[];
  /** Что написать на витрине. */
  perks: string[];
};

const KIT_LORE = ["Недельный набор привилегии"];

function kitItem(material: string, name: string, enchants: Record<string, number>): ItemStackSpec {
  return { material, amount: 1, name, lore: KIT_LORE, enchants };
}

function blocks(material: string, amount: number): ItemStackSpec {
  return { material, amount };
}

export const PRIVILEGES: Privilege[] = [
  {
    key: "HERO",
    title: "Hero",
    priceRub: 199,
    prefix: "Hero",
    color: "#6ee7a8",
    homes: 1,
    passXpBonus: 10,
    features: { tp: 15 * 60, craft: 0 },
    kitTitle: "Набор героя",
    kit: [
      kitItem("IRON_SWORD", "Меч героя", { sharpness: 2, unbreaking: 2 }),
      kitItem("IRON_PICKAXE", "Кирка героя", { efficiency: 2, unbreaking: 2 }),
      blocks("COOKED_BEEF", 32),
      blocks("BRICKS", 64),
      blocks("SMOOTH_STONE", 64),
      blocks("LANTERN", 16),
    ],
    perks: [
      "Метка [Hero] в чате и списке игроков",
      "Первая точка дома и ещё одна — даром",
      "Телепорт к игроку без зарядов, раз в 15 минут",
      "Верстак с собой без ограничений",
      "Набор героя раз в неделю: железо и стройматериалы",
      "+10% опыта зимнего пропуска",
    ],
  },
  {
    key: "PALADIN",
    title: "Paladin",
    priceRub: 349,
    prefix: "Paladin",
    color: "#7cc4ff",
    homes: 3,
    passXpBonus: 20,
    features: { tp: 5 * 60, back: 15 * 60, craft: 0, enderchest: 0 },
    kitTitle: "Набор паладина",
    kit: [
      kitItem("IRON_HELMET", "Шлем паладина", { protection: 2, unbreaking: 2 }),
      kitItem("IRON_CHESTPLATE", "Нагрудник паладина", { protection: 2, unbreaking: 2 }),
      kitItem("IRON_SWORD", "Меч паладина", { sharpness: 3, unbreaking: 3 }),
      kitItem("IRON_PICKAXE", "Кирка паладина", { efficiency: 3, unbreaking: 3 }),
      blocks("GOLDEN_CARROT", 32),
      blocks("BRICKS", 64),
      blocks("QUARTZ_BLOCK", 32),
      blocks("PRISMARINE_BRICKS", 32),
      blocks("SEA_LANTERN", 16),
    ],
    perks: [
      "Метка [Paladin] в чате и списке игроков",
      "Первая точка дома и ещё три — даром",
      "Телепорт к игроку раз в 5 минут, возврат на место смерти раз в 15",
      "Верстак и эндер-сундук с собой без ограничений",
      "Набор паладина раз в неделю: зачарованное железо и редкие блоки",
      "+20% опыта зимнего пропуска",
    ],
  },
  {
    key: "KING",
    title: "King",
    priceRub: 499,
    prefix: "King",
    color: "#f5c451",
    homes: 5,
    passXpBonus: 30,
    features: { tp: 2 * 60, back: 5 * 60, craft: 0, enderchest: 0 },
    kitTitle: "Королевский набор",
    kit: [
      kitItem("IRON_HELMET", "Королевский шлем", { protection: 3, unbreaking: 3 }),
      kitItem("IRON_CHESTPLATE", "Королевский нагрудник", { protection: 3, unbreaking: 3 }),
      kitItem("IRON_LEGGINGS", "Королевские поножи", { protection: 3, unbreaking: 3 }),
      kitItem("IRON_BOOTS", "Королевские сапоги", { protection: 3, unbreaking: 3, feather_falling: 2 }),
      kitItem("IRON_SWORD", "Королевский меч", { sharpness: 4, unbreaking: 3 }),
      kitItem("IRON_PICKAXE", "Королевская кирка", { efficiency: 4, unbreaking: 3 }),
      blocks("GOLDEN_CARROT", 64),
      blocks("BRICKS", 64),
      blocks("QUARTZ_BRICKS", 64),
      blocks("PURPUR_BLOCK", 32),
      blocks("END_STONE_BRICKS", 32),
      blocks("SEA_LANTERN", 32),
      blocks("AMETHYST_BLOCK", 16),
    ],
    perks: [
      "Метка [King] в чате и списке игроков",
      "Первая точка дома и ещё пять — даром",
      "Телепорт к игроку раз в 2 минуты, возврат на место смерти раз в 5",
      "Верстак и эндер-сундук с собой без ограничений",
      "Королевский набор раз в неделю: железо с зачарованиями III и блоки Края",
      "+30% опыта зимнего пропуска",
    ],
  },
];

export const KIT_COOLDOWN_SEC = 7 * 86_400;

/** Магазинная возможность → ключ товара, который её даёт. */
const FEATURE_ITEMS: Record<string, string> = {
  tp: "tp_pack",
  back: "back_pack",
  craft: "craft_pack",
  enderchest: "ender_pack",
};

export class PrivilegeError extends Error {}

export function privilegeOf(key: string | null | undefined): Privilege | null {
  return PRIVILEGES.find((privilege) => privilege.key === key) ?? null;
}

function rankIndex(key: string | null | undefined): number {
  return PRIVILEGES.findIndex((privilege) => privilege.key === key);
}

/**
 * Сколько доплатить за привилегию. Уже купленную или младшую не продаём:
 * понизить привилегию за деньги — это просто отдать деньги.
 */
export function upgradePriceRub(current: string | null, target: PrivilegeKey): number {
  const next = privilegeOf(target);
  if (!next) throw new PrivilegeError("Нет такой привилегии");
  if (rankIndex(current) >= rankIndex(target)) {
    throw new PrivilegeError("Эта привилегия у вас уже есть или выше");
  }
  return next.priceRub - (privilegeOf(current)?.priceRub ?? 0);
}

/** Товар пополнения: «privilege:KING» → KING. */
export function productPrivilege(product: string | null | undefined): PrivilegeKey | null {
  if (!product?.startsWith("privilege:")) return null;
  const key = product.slice("privilege:".length);
  return (PRIVILEGE_KEYS as readonly string[]).includes(key) ? (key as PrivilegeKey) : null;
}

/**
 * Выдаёт привилегию. Повторный вызов ничего не портит, а младшая поверх
 * старшей не ложится: уведомление кассы может прийти дважды, а два счёта —
 * оплатиться в обратном порядке.
 */
export async function grantPrivilege(userId: string, key: PrivilegeKey, source: string) {
  const privilege = privilegeOf(key)!;
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { login: true, privilege: true },
  });
  if (rankIndex(user.privilege) >= rankIndex(key)) return { granted: false };

  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { privilege: key, privilegeAt: new Date() },
    });
    await applyFeatures(tx, userId, privilege);
  });

  await notifyServer(userId, user.login);
  await audit({ actorId: null, action: "privilege.grant", targetUserId: userId, meta: { key, source } });
  return { granted: true };
}

/**
 * Возможности магазина «навсегда, с кулдауном». Заряды, купленные раньше,
 * остаются: пока идёт кулдаун бесплатного использования, тратятся они.
 */
async function applyFeatures(tx: Prisma.TransactionClient, userId: string, privilege: Privilege) {
  // Первая точка дома — тот же товар магазина, что и за VC: плагин включает
  // /sethome по нему, и второй путь к той же команде был бы лишним.
  const home = await tx.shopItem.findUnique({ where: { key: "home_point" }, select: { key: true } });
  if (home) {
    await tx.shopPurchase.upsert({
      where: { userId_itemKey: { userId, itemKey: "home_point" } },
      create: { userId, itemKey: "home_point", permanent: true, chargesLeft: 0, boughtTimes: 0 },
      update: { permanent: true },
    });
  }
  for (const [feature, cooldownSec] of Object.entries(privilege.features)) {
    const itemKey = FEATURE_ITEMS[feature];
    const exists = await tx.shopItem.findUnique({ where: { key: itemKey }, select: { key: true } });
    if (!exists) continue;
    await tx.shopPurchase.upsert({
      where: { userId_itemKey: { userId, itemKey } },
      create: { userId, itemKey, permanent: true, cooldownSec, chargesLeft: 0, boughtTimes: 0 },
      update: { permanent: true, cooldownSec },
    });
  }
}

// ──────────────────────────────── набор ────────────────────────────────────

/**
 * Недельный набор. Срок считает сайт: перезаход или второй сервер не должны
 * давать набор чаще раза в неделю. Предметы отдаём плагину ответом — он
 * кладёт их в рюкзак сразу, без очереди поручений.
 */
export async function claimKit(userId: string, now = Date.now()) {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: { privilege: true, kitClaimedAt: true },
  });
  const privilege = privilegeOf(user.privilege);
  if (!privilege) return { status: "no_privilege" as const };

  const readyAt = (user.kitClaimedAt?.getTime() ?? 0) + KIT_COOLDOWN_SEC * 1000;
  if (readyAt > now) {
    return { status: "cooldown" as const, leftSec: Math.ceil((readyAt - now) / 1000) };
  }

  // Условное обновление: два одновременных /kit упрутся в старую отметку.
  const claimed = await db.user.updateMany({
    where: { id: userId, kitClaimedAt: user.kitClaimedAt },
    data: { kitClaimedAt: new Date(now) },
  });
  if (claimed.count === 0) return { status: "cooldown" as const, leftSec: KIT_COOLDOWN_SEC };

  await audit({ actorId: userId, action: "privilege.kit", meta: { key: privilege.key } });
  return { status: "ok" as const, title: privilege.kitTitle, items: privilege.kit };
}

/** Надбавка к опыту пропуска для игрока, в долях: 0.3 у King. */
export async function passXpMultiplier(
  tx: Prisma.TransactionClient | typeof db,
  userId: string,
): Promise<number> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { privilege: true } });
  return 1 + (privilegeOf(user?.privilege)?.passXpBonus ?? 0) / 100;
}

/** Сколько домов даёт привилегия — homes.ts прибавляет их к купленным. */
export function privilegeHomes(key: string | null | undefined): number {
  return privilegeOf(key)?.homes ?? 0;
}
