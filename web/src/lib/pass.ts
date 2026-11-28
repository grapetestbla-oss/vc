import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { applyTransaction, InsufficientFunds } from "./economy";
import { grantCosmetic } from "./cosmetics";
import { notifyServer } from "./shop";
import {
  PASS_LEVELS,
  PASS_REWARDS,
  rewardsAt,
  type PassReward,
  type PassTrack,
} from "./passRewards";
import type { QuestGoal } from "./quests";

/**
 * Зимний боевой пропуск: триста уровней на три месяца, бесплатная и
 * премиум-ветка.
 *
 * Опыт идёт из трёх мест: активная игра (афк не в счёт — как и у дневной
 * нормы), задания дня и недели, голос в мониторинге. Уровень не хранится, он
 * считается из опыта: тысяча опыта на уровень, ровно и без кривых. Плоская
 * шкала честнее «последние уровни в пять раз дороже»: игрок сам видит, сколько
 * ему осталось, а не открывает это на двухсотом уровне.
 *
 * Расчёт темпа: два часа игры и все задания — около шести уровней в день,
 * пропуск закрывается недель за семь-восемь. Час в день и только ежедневные —
 * около двухсот уровней к концу зимы. До трёхсотого доходят те, кто играет
 * всерьёз, но и средний игрок забирает почти все крупные награды.
 */

export const PASS_SEASON = "winter-2026";
export const PASS_NAME = "Зимний пропуск";
export const XP_PER_LEVEL = 1000;
export const MAX_XP = PASS_LEVELS * XP_PER_LEVEL;

/** Опыт за минуту активной игры. */
export const XP_PER_ACTIVE_MINUTE = 10;
/** Опыт за голос в мониторинге: заодно поднимает сервер в списке. */
export const XP_PER_VOTE = 300;
export const DAILY_COUNT = 3;
export const DAILY_XP = 600;
export const WEEKLY_COUNT = 5;
export const WEEKLY_XP = 3000;

const SETTING_KEY = "winter_pass";

/**
 * Даты сезона записаны явной строкой, как у временных кейсов: сайт
 * пересобирается на каждой выкатке, и срок «плюс девяносто дней от сегодня»
 * сдвигал бы конец зимы при каждом деплое. Полночь по Москве, а не по UTC:
 * задания дня сменяются в полночь игроков, а не в три часа ночи.
 */
const DEFAULT_START = Date.parse("2026-12-01T00:00:00+03:00");
const DEFAULT_END = Date.parse("2027-03-01T00:00:00+03:00");

function envInt(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function passPrices() {
  return {
    premiumVc: envInt("PASS_PREMIUM_VC", 990),
    bundleVc: envInt("PASS_BUNDLE_VC", 2490),
    bundleLevels: envInt("PASS_BUNDLE_LEVELS", 25),
    levelVc: envInt("PASS_LEVEL_VC", 150),
  };
}

export class PassError extends Error {}

// ─────────────────────────────── окно сезона ───────────────────────────────

export type PassWindow = {
  enabled: boolean;
  startsAt: number;
  endsAt: number;
  /** День сезона, считая с первого. До начала и после конца — 0. */
  day: number;
  /** Неделя сезона, считая с первой. */
  week: number;
  /** Время задано из панели, а не взято из расписания. */
  overridden: boolean;
};

type Override = { startsAt?: number; endsAt?: number; stopped?: boolean };

/**
 * Окно пропуска. Конец проверяем при чтении, а не заданием по расписанию —
 * так же, как у ивента и судной ночи.
 *
 * Из панели время можно сдвинуть: запустить раньше на техническом стенде или
 * остановить, если что-то пошло не так. Без правки работает расписание.
 */
export async function getPassWindow(now = Date.now()): Promise<PassWindow> {
  let override: Override = {};
  try {
    const setting = await db.setting.findUnique({ where: { key: SETTING_KEY } });
    override = (setting?.value as Override | null) ?? {};
  } catch {
    // База недоступна — считаем, что пропуск закрыт: лучше пустая витрина,
    // чем опыт, который потом не сохранится.
    return { enabled: false, startsAt: DEFAULT_START, endsAt: DEFAULT_END, day: 0, week: 0, overridden: false };
  }

  const startsAt = typeof override.startsAt === "number" ? override.startsAt : DEFAULT_START;
  const endsAt = typeof override.endsAt === "number" ? override.endsAt : DEFAULT_END;
  const overridden = typeof override.startsAt === "number" || override.stopped === true;

  const running = !override.stopped && now >= startsAt && now < endsAt;
  const day = running ? Math.floor((now - startsAt) / 86_400_000) + 1 : 0;
  return {
    enabled: running,
    startsAt,
    endsAt,
    day,
    week: running ? Math.floor((day - 1) / 7) + 1 : 0,
    overridden,
  };
}

/**
 * Правка окна из панели. `schedule` возвращает расписание из кода, `start`
 * начинает сезон с указанного момента (конец — через девяносто дней от него),
 * `stop` закрывает пропуск до следующей правки.
 */
export async function setPassWindow(options: {
  mode: "schedule" | "start" | "stop";
  startsAt?: number;
  adminId: string;
}): Promise<PassWindow> {
  let value: Override = {};
  if (options.mode === "start") {
    const startsAt = options.startsAt ?? Date.now();
    value = { startsAt, endsAt: startsAt + (DEFAULT_END - DEFAULT_START) };
  } else if (options.mode === "stop") {
    value = { stopped: true };
  }
  await db.setting.upsert({
    where: { key: SETTING_KEY },
    update: { value: value as Prisma.InputJsonValue, updatedById: options.adminId },
    create: { key: SETTING_KEY, value: value as Prisma.InputJsonValue, updatedById: options.adminId },
  });
  await audit({ actorId: options.adminId, action: `pass.${options.mode}`, meta: value as Prisma.InputJsonValue });
  return getPassWindow();
}

export function levelFromXp(xp: number): number {
  return Math.min(PASS_LEVELS, Math.floor(Math.max(0, xp) / XP_PER_LEVEL));
}

// ──────────────────────────────── задания ──────────────────────────────────

type ChallengeSeed = {
  id: string;
  title: string;
  goal: QuestGoal;
  tokens: string[];
  target: number;
};

const LOGS = [
  "OAK_LOG", "SPRUCE_LOG", "BIRCH_LOG", "JUNGLE_LOG", "ACACIA_LOG", "DARK_OAK_LOG",
  "MANGROVE_LOG", "CHERRY_LOG", "PALE_OAK_LOG",
];
const HOSTILE = ["ZOMBIE", "SKELETON", "SPIDER", "CREEPER", "STRAY", "WITCH", "DROWNED", "HUSK", "ZOMBIE_VILLAGER"];
const HOT_FOOD = [
  "BREAD", "BAKED_POTATO", "COOKED_BEEF", "COOKED_PORKCHOP", "COOKED_CHICKEN",
  "COOKED_MUTTON", "COOKED_RABBIT", "COOKED_COD", "COOKED_SALMON", "PUMPKIN_PIE", "RABBIT_STEW",
  "MUSHROOM_STEW", "BEETROOT_SOUP",
];
const SNOW = ["SNOW", "SNOW_BLOCK", "POWDER_SNOW"];
const ICE = ["ICE", "PACKED_ICE", "BLUE_ICE"];

/**
 * Задания дня — короткие, на вечер. Одни и те же для всего сервера: «сегодня
 * все рубят ель» — повод встретиться в лесу и поговорить в чате, а у каждого
 * своё задание такого повода не даёт.
 */
const DAILY_POOL: ChallengeSeed[] = [
  { id: "snow", title: "Расчистить снег", goal: "BREAK", tokens: SNOW, target: 128 },
  { id: "ice", title: "Ледоруб", goal: "BREAK", tokens: ICE, target: 48 },
  { id: "spruce", title: "Ель на дрова", goal: "BREAK", tokens: ["SPRUCE_LOG"], target: 96 },
  { id: "night", title: "Ночные гости", goal: "KILL", tokens: HOSTILE, target: 40 },
  { id: "strays", title: "Зимние лучники", goal: "KILL", tokens: ["STRAY", "SKELETON"], target: 20 },
  { id: "dinner", title: "Горячий ужин", goal: "DELIVER", tokens: HOT_FOOD, target: 64 },
  { id: "lanterns", title: "Свет в окнах", goal: "CRAFT", tokens: ["LANTERN", "SOUL_LANTERN"], target: 16 },
  { id: "campfire", title: "У костра", goal: "CRAFT", tokens: ["CAMPFIRE", "SOUL_CAMPFIRE"], target: 6 },
  { id: "cookies", title: "Печенье к празднику", goal: "CRAFT", tokens: ["COOKIE"], target: 64 },
  { id: "cake", title: "Праздничный торт", goal: "CRAFT", tokens: ["CAKE"], target: 2 },
  { id: "coal", title: "Уголь в печку", goal: "BREAK", tokens: ["COAL_ORE", "DEEPSLATE_COAL_ORE"], target: 48 },
  { id: "iron", title: "Железо на коньки", goal: "BREAK", tokens: ["IRON_ORE", "DEEPSLATE_IRON_ORE"], target: 32 },
  { id: "snowballs", title: "Снежки для битвы", goal: "DELIVER", tokens: ["SNOWBALL"], target: 128 },
  { id: "rockets", title: "Салют", goal: "CRAFT", tokens: ["FIREWORK_ROCKET"], target: 32 },
  { id: "creepers", title: "Тихая ночь", goal: "KILL", tokens: ["CREEPER"], target: 12 },
];

/** Задания недели — на несколько вечеров, за них основная часть опыта. */
const WEEKLY_POOL: ChallengeSeed[] = [
  { id: "firewood", title: "Дрова на всю зиму", goal: "BREAK", tokens: LOGS, target: 1000 },
  { id: "diamonds", title: "Алмазы под снегом", goal: "BREAK", tokens: ["DIAMOND_ORE", "DEEPSLATE_DIAMOND_ORE"], target: 24 },
  { id: "longnight", title: "Долгая ночь", goal: "KILL", tokens: HOSTILE, target: 400 },
  { id: "nether", title: "Погреться в Нижнем мире", goal: "KILL", tokens: ["BLAZE", "WITHER_SKELETON", "PIGLIN", "HOGLIN", "MAGMA_CUBE", "GHAST", "ZOGLIN"], target: 150 },
  { id: "salute", title: "Новогодний салют", goal: "CRAFT", tokens: ["FIREWORK_ROCKET"], target: 256 },
  { id: "feast", title: "Праздничный стол", goal: "DELIVER", tokens: HOT_FOOD, target: 384 },
  { id: "iceroad", title: "Ледяная дорога", goal: "BREAK", tokens: ICE, target: 512 },
  { id: "plow", title: "Снегоуборщик", goal: "BREAK", tokens: SNOW, target: 1024 },
  { id: "endermen", title: "Гости из Края", goal: "KILL", tokens: ["ENDERMAN"], target: 50 },
  { id: "debris", title: "Глубже льда", goal: "BREAK", tokens: ["ANCIENT_DEBRIS"], target: 8 },
  { id: "lights", title: "Огни в городе", goal: "CRAFT", tokens: ["LANTERN", "SOUL_LANTERN", "CAMPFIRE", "SOUL_CAMPFIRE"], target: 64 },
];

/** FNV-1a: детерминированный выбор заданий без хранения расписания в базе. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    value ^= text.charCodeAt(i);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

function pick(pool: ChallengeSeed[], count: number, seed: string): ChallengeSeed[] {
  return [...pool]
    .map((entry) => ({ entry, order: hash(`${seed}:${entry.id}`) }))
    .sort((a, b) => a.order - b.order)
    .slice(0, count)
    .map(({ entry }) => entry);
}

export type PassChallenge = {
  key: string;
  title: string;
  goal: QuestGoal;
  tokens: string[];
  target: number;
  xp: number;
  period: "DAILY" | "WEEKLY";
  /** Открыто ли задание: сезон идёт. */
  open: boolean;
  amount: number;
  done: boolean;
};

/**
 * Задания текущего дня и недели. Ключ включает номер дня или недели: вчерашний
 * прогресс не переезжает в сегодняшнее задание, и обнулять ничего не нужно —
 * завтра просто будет другой ключ.
 */
export function challengesFor(window: PassWindow): Omit<PassChallenge, "amount" | "done">[] {
  if (!window.enabled) return [];
  const daily = pick(DAILY_POOL, DAILY_COUNT, `${PASS_SEASON}:d${window.day}`).map((seed) => ({
    key: `pass:d${window.day}:${seed.id}`,
    title: seed.title,
    goal: seed.goal,
    tokens: seed.tokens,
    target: seed.target,
    xp: DAILY_XP,
    period: "DAILY" as const,
    open: true,
  }));
  const weekly = pick(WEEKLY_POOL, WEEKLY_COUNT, `${PASS_SEASON}:w${window.week}`).map((seed) => ({
    key: `pass:w${window.week}:${seed.id}`,
    title: seed.title,
    goal: seed.goal,
    tokens: seed.tokens,
    target: seed.target,
    xp: WEEKLY_XP,
    period: "WEEKLY" as const,
    open: true,
  }));
  return [...daily, ...weekly];
}

export async function challengeStates(userId: string | null, window: PassWindow): Promise<PassChallenge[]> {
  const list = challengesFor(window);
  const rows = userId && list.length
    ? await db.questProgress.findMany({
        where: { userId, questKey: { in: list.map((challenge) => challenge.key) } },
      })
    : [];
  const byKey = new Map(rows.map((row) => [row.questKey, row]));
  return list.map((challenge) => {
    const row = byKey.get(challenge.key);
    return { ...challenge, amount: row?.amount ?? 0, done: (row?.rounds ?? 0) > 0 };
  });
}

export function isPassQuest(key: string): boolean {
  return key.startsWith("pass:");
}

export type PassAdvance = {
  key: string;
  amount: number;
  rounds: number;
  target: number;
  completed: boolean;
  rewardCase: null;
  cooldownSec: number;
  xp: number;
};

/**
 * Засчитывает попадание в задание пропуска. Повторно задание не сдаётся: ключ
 * привязан к дню или неделе, и следующий круг — это уже следующее задание.
 */
export async function advanceChallenge(options: {
  userId: string;
  key: string;
  token: string;
  amount: number;
  now?: number;
}): Promise<PassAdvance | { error: string }> {
  const window = await getPassWindow(options.now);
  const challenge = challengesFor(window).find((entry) => entry.key === options.key);
  if (!challenge) return { error: "not_open" };
  if (!challenge.tokens.includes(options.token)) return { error: "wrong_token" };

  const amount = Math.max(0, Math.trunc(options.amount));
  if (amount <= 0) return { error: "empty" };

  return db.$transaction(async (tx) => {
    const row = await tx.questProgress.findUnique({
      where: { userId_questKey: { userId: options.userId, questKey: challenge.key } },
    });
    if ((row?.rounds ?? 0) > 0) {
      return {
        key: challenge.key,
        amount: row?.amount ?? challenge.target,
        rounds: 1,
        target: challenge.target,
        completed: false,
        rewardCase: null,
        cooldownSec: 0,
        xp: 0,
      };
    }

    const next = Math.min(challenge.target, (row?.amount ?? 0) + amount);
    const completed = next >= challenge.target;
    await tx.questProgress.upsert({
      where: { userId_questKey: { userId: options.userId, questKey: challenge.key } },
      update: { amount: next, rounds: completed ? 1 : 0, claimedAt: completed ? new Date() : null },
      create: {
        userId: options.userId,
        questKey: challenge.key,
        amount: next,
        rounds: completed ? 1 : 0,
        claimedAt: completed ? new Date() : null,
      },
    });
    if (completed) await addXpIn(tx, options.userId, challenge.xp);

    return {
      key: challenge.key,
      amount: next,
      rounds: completed ? 1 : 0,
      target: challenge.target,
      completed,
      rewardCase: null,
      cooldownSec: 0,
      xp: completed ? challenge.xp : 0,
    };
  });
}

// ───────────────────────────────── опыт ────────────────────────────────────

async function addXpIn(tx: Prisma.TransactionClient, userId: string, amount: number) {
  const before = await tx.passProgress.findUnique({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    select: { xp: true },
  });
  const saved = await tx.passProgress.upsert({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    update: { xp: { increment: amount } },
    create: { userId, seasonKey: PASS_SEASON, xp: amount },
  });
  // Сверх трёхсотого уровня опыт не копим: число в профиле должно совпадать с
  // тем, что видно на шкале, а не расти до миллиона.
  if (saved.xp > MAX_XP) {
    await tx.passProgress.update({ where: { id: saved.id }, data: { xp: MAX_XP } });
  }
  const levelBefore = levelFromXp(before?.xp ?? 0);
  const levelAfter = levelFromXp(Math.min(saved.xp, MAX_XP));
  return { xp: Math.min(saved.xp, MAX_XP), level: levelAfter, leveledUp: levelAfter > levelBefore };
}

/**
 * Начисляет опыт, если сезон идёт. Вне сезона молча ничего не делает: опыт за
 * игру в феврале после конца зимы не должен копиться до следующего пропуска.
 */
export async function addXp(userId: string, amount: number, now?: number) {
  if (amount <= 0) return null;
  const window = await getPassWindow(now);
  if (!window.enabled) return null;
  return db.$transaction((tx) => addXpIn(tx, userId, Math.trunc(amount)));
}

/** Опыт за активные секунды из тика наигранного времени. */
export function xpForActiveSeconds(seconds: number): number {
  return Math.floor((Math.max(0, seconds) * XP_PER_ACTIVE_MINUTE) / 60);
}

// ──────────────────────────────── состояние ────────────────────────────────

export type PassRewardView = PassReward & {
  /** Человеческое название награды: витрина и меню в игре. */
  title: string;
  rarity?: string;
  cosmeticKind?: string;
};

export type PassLevelView = {
  level: number;
  milestone: boolean;
  free: PassRewardView[];
  premium: PassRewardView[];
  freeClaimed: boolean;
  premiumClaimed: boolean;
};

export type PassState = {
  season: string;
  name: string;
  window: PassWindow;
  prices: ReturnType<typeof passPrices>;
  xpPerLevel: number;
  maxLevel: number;
  xp: number;
  level: number;
  premium: boolean;
  /** Сколько наград можно забрать прямо сейчас. */
  claimable: number;
  challenges: PassChallenge[];
  levels: PassLevelView[];
};

async function rewardTitles(): Promise<{
  cosmetics: Map<string, { name: string; rarity: string; kind: string }>;
  cases: Map<string, string>;
  shop: Map<string, string>;
}> {
  const [cosmetics, cases, shop] = await Promise.all([
    db.cosmetic.findMany({
      where: { seasonKey: PASS_SEASON },
      select: { key: true, name: true, rarity: true, kind: true },
    }),
    db.caseType.findMany({ select: { key: true, name: true } }),
    db.shopItem.findMany({ select: { key: true, title: true } }),
  ]);
  return {
    cosmetics: new Map(cosmetics.map((row) => [row.key, { name: row.name, rarity: row.rarity, kind: row.kind }])),
    cases: new Map(cases.map((row) => [row.key, row.name])),
    shop: new Map(shop.map((row) => [row.key, row.title])),
  };
}

const KIND_NAMES: Record<string, string> = {
  TRAIL: "шлейф",
  AURA: "аура",
  PET: "питомец",
  HAT: "шляпа",
  JOIN_EFFECT: "эффект входа",
  NAME_COLOR: "цвет ника",
  TITLE: "титул",
  WORLD_MARK: "метка в мире",
};

function describe(reward: PassReward, names: Awaited<ReturnType<typeof rewardTitles>>): PassRewardView {
  switch (reward.kind) {
    case "VC":
      return { ...reward, title: `${reward.amount} VC` };
    case "CASE": {
      const name = names.cases.get(reward.caseKey) ?? reward.caseKey;
      return { ...reward, title: reward.count > 1 ? `Кейс «${name}» ×${reward.count}` : `Кейс «${name}»` };
    }
    case "CHARGES": {
      const name = names.shop.get(reward.item) ?? reward.item;
      return { ...reward, title: `${name.replace(/\s*×\d+$/, "")} ×${reward.charges}` };
    }
    case "COSMETIC": {
      const cosmetic = names.cosmetics.get(reward.key);
      const kind = cosmetic ? KIND_NAMES[cosmetic.kind] ?? "" : "";
      return {
        ...reward,
        title: cosmetic ? `«${cosmetic.name}»${kind ? `, ${kind}` : ""}` : reward.key,
        rarity: cosmetic?.rarity,
        cosmeticKind: cosmetic?.kind,
      };
    }
    case "ITEM":
      return { ...reward, title: reward.label };
  }
}

export async function passState(userId: string | null, now = Date.now()): Promise<PassState> {
  const window = await getPassWindow(now);
  const [progress, claims, names, challenges] = await Promise.all([
    userId
      ? db.passProgress.findUnique({ where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } } })
      : null,
    userId
      ? db.passClaim.findMany({ where: { userId, seasonKey: PASS_SEASON }, select: { level: true, track: true } })
      : [],
    rewardTitles(),
    challengeStates(userId, window),
  ]);

  const claimed = new Set(claims.map((claim) => `${claim.level}:${claim.track}`));
  const xp = progress?.xp ?? 0;
  const level = levelFromXp(xp);
  const premium = progress?.premium ?? false;

  let claimable = 0;
  const levels = PASS_REWARDS.map((row) => {
    const freeClaimed = claimed.has(`${row.level}:FREE`);
    const premiumClaimed = claimed.has(`${row.level}:PREMIUM`);
    if (row.level <= level) {
      if (!freeClaimed) claimable++;
      if (premium && !premiumClaimed) claimable++;
    }
    return {
      level: row.level,
      milestone: row.milestone,
      free: row.free.map((reward) => describe(reward, names)),
      premium: row.premium.map((reward) => describe(reward, names)),
      freeClaimed,
      premiumClaimed,
    };
  });

  return {
    season: PASS_SEASON,
    name: PASS_NAME,
    window,
    prices: passPrices(),
    xpPerLevel: XP_PER_LEVEL,
    maxLevel: PASS_LEVELS,
    xp,
    level,
    premium,
    claimable,
    challenges,
    levels,
  };
}

// ──────────────────────────────── награды ──────────────────────────────────

export type ClaimedReward = { level: number; track: PassTrack; title: string; note?: string };

async function grant(
  tx: Prisma.TransactionClient,
  user: { id: string; login: string },
  reward: PassReward,
  where: { level: number; track: PassTrack },
): Promise<{ note?: string; shop?: boolean }> {
  switch (reward.kind) {
    case "VC":
      await applyTransaction({
        userId: user.id,
        type: "PASS",
        amount: reward.amount,
        meta: { reason: "pass_reward", season: PASS_SEASON, ...where },
        tx,
      });
      return {};
    case "CASE":
      for (let i = 0; i < reward.count; i++) {
        await tx.caseTicket.create({ data: { userId: user.id, caseKey: reward.caseKey } });
      }
      return {};
    case "CHARGES": {
      const shopItem = await tx.shopItem.findUnique({ where: { key: reward.item } });
      if (!shopItem) throw new PassError(`Товар ${reward.item} не найден в магазине`);
      await tx.shopPurchase.upsert({
        where: { userId_itemKey: { userId: user.id, itemKey: reward.item } },
        create: { userId: user.id, itemKey: reward.item, chargesLeft: reward.charges },
        update: { chargesLeft: { increment: reward.charges } },
      });
      return { shop: true };
    }
    case "COSMETIC": {
      const result = await grantCosmetic(tx, user.id, reward.key);
      if (result.granted) return {};
      // Предмет уже есть — тот же обмен, что у дублей из кейсов.
      await applyTransaction({
        userId: user.id,
        type: "PASS",
        amount: result.refundVc,
        meta: { reason: "pass_duplicate", key: reward.key, ...where },
        tx,
      });
      return { note: `уже был — ${result.refundVc} VC` };
    }
    case "ITEM":
      // Предмет живёт в игре, а не на сайте, поэтому выдачу ставим поручением:
      // плагин отдаст его, когда игрок окажется в сети, и подтвердит только
      // после выдачи — рестарт сервера посылку не потеряет.
      await tx.serverAction.create({
        data: {
          kind: "GIVE_ITEM",
          login: user.login,
          userId: user.id,
          payload: { title: reward.label, items: reward.items, source: "pass", ...where } as Prisma.InputJsonValue,
        },
      });
      return { note: "придёт в игре" };
  }
}

/**
 * Забирает награды. Без уровня — всё, что накопилось; с уровнем и веткой —
 * одну ячейку. Каждая ячейка — своя транзакция с уникальной строкой в
 * PassClaim: двойное нажатие упрётся в индекс, а не выдаст награду дважды.
 */
export async function claimRewards(options: {
  userId: string;
  level?: number;
  track?: PassTrack;
}): Promise<{ claimed: ClaimedReward[]; state: PassState }> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: options.userId },
    select: { id: true, login: true },
  });
  const progress = await db.passProgress.findUnique({
    where: { userId_seasonKey: { userId: user.id, seasonKey: PASS_SEASON } },
  });
  const level = levelFromXp(progress?.xp ?? 0);
  const premium = progress?.premium ?? false;

  const targets: { level: number; track: PassTrack }[] = [];
  if (options.level !== undefined) {
    const track = options.track ?? "FREE";
    if (!Number.isInteger(options.level) || options.level < 1 || options.level > PASS_LEVELS) {
      throw new PassError("Нет такого уровня");
    }
    if (options.level > level) throw new PassError(`Награда откроется на ${options.level} уровне`);
    if (track === "PREMIUM" && !premium) throw new PassError("Это награда премиум-ветки");
    targets.push({ level: options.level, track });
  } else {
    for (let at = 1; at <= level; at++) {
      targets.push({ level: at, track: "FREE" });
      if (premium) targets.push({ level: at, track: "PREMIUM" });
    }
  }

  const done = await db.passClaim.findMany({
    where: { userId: user.id, seasonKey: PASS_SEASON },
    select: { level: true, track: true },
  });
  const taken = new Set(done.map((claim) => `${claim.level}:${claim.track}`));

  const names = await rewardTitles();
  const claimed: ClaimedReward[] = [];
  let touchedShop = false;

  for (const target of targets) {
    if (taken.has(`${target.level}:${target.track}`)) {
      if (options.level !== undefined) throw new PassError("Эта награда уже забрана");
      continue;
    }
    const row = rewardsAt(target.level);
    if (!row) continue;
    const rewards = target.track === "FREE" ? row.free : row.premium;

    try {
      const notes = await db.$transaction(async (tx) => {
        await tx.passClaim.create({
          data: { userId: user.id, seasonKey: PASS_SEASON, level: target.level, track: target.track },
        });
        const out: { title: string; note?: string }[] = [];
        for (const reward of rewards) {
          const result = await grant(tx, user, reward, target);
          if (result.shop) touchedShop = true;
          out.push({ title: describe(reward, names).title, note: result.note });
        }
        return out;
      });
      for (const note of notes) claimed.push({ ...target, ...note });
    } catch (error) {
      // Параллельный запрос успел первым — награда уже у игрока.
      if ((error as { code?: string }).code === "P2002") {
        if (options.level !== undefined) throw new PassError("Эта награда уже забрана");
        continue;
      }
      throw error;
    }
  }

  if (touchedShop) await notifyServer(user.id, user.login);
  if (claimed.length) {
    await audit({
      actorId: user.id,
      action: "pass.claim",
      meta: { count: claimed.length, level: options.level ?? null, track: options.track ?? null },
    });
  }
  return { claimed, state: await passState(user.id) };
}

// ──────────────────────────────── покупки ──────────────────────────────────

/**
 * Премиум-ветка. Покупается только пока сезон идёт: после конца зимы платить
 * за награды, к которым уже не набрать опыта, — не сделка, а ловушка.
 * Набор «премиум + уровни» — то же самое с подарком в двадцать пять уровней.
 */
export async function buyPremium(userId: string, bundle: boolean): Promise<PassState> {
  const window = await getPassWindow();
  if (!window.enabled) throw new PassError("Пропуск сейчас не продаётся: сезон не идёт");
  const prices = passPrices();
  const price = bundle ? prices.bundleVc : prices.premiumVc;

  try {
    await db.$transaction(async (tx) => {
      const progress = await tx.passProgress.findUnique({
        where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
      });
      if (progress?.premium) throw new PassError("Премиум уже куплен");

      await applyTransaction({
        userId,
        type: "PASS",
        amount: -price,
        meta: { reason: bundle ? "pass_bundle" : "pass_premium", season: PASS_SEASON },
        tx,
      });
      const bonus = bundle ? prices.bundleLevels * XP_PER_LEVEL : 0;
      await tx.passProgress.upsert({
        where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
        update: { premium: true, premiumAt: new Date(), xp: { increment: bonus } },
        create: { userId, seasonKey: PASS_SEASON, premium: true, premiumAt: new Date(), xp: bonus },
      });
      await tx.passProgress.updateMany({
        where: { userId, seasonKey: PASS_SEASON, xp: { gt: MAX_XP } },
        data: { xp: MAX_XP },
      });
    });
  } catch (error) {
    if (error instanceof InsufficientFunds) throw new PassError("Недостаточно VC");
    throw error;
  }

  await audit({ actorId: userId, action: bundle ? "pass.bundle" : "pass.premium", meta: { priceVc: price } });
  return passState(userId);
}

/**
 * Покупка уровней. Добавляет ровно тысячу опыта за уровень, поэтому начатый
 * уровень не теряется: купил один — и полоска осталась там же, только на
 * уровень выше. Дороже трёхсотого не продаём.
 */
export async function buyLevels(userId: string, count: number): Promise<PassState> {
  const window = await getPassWindow();
  if (!window.enabled) throw new PassError("Уровни сейчас не продаются: сезон не идёт");
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new PassError("Можно купить от 1 до 100 уровней");

  const prices = passPrices();
  try {
    await db.$transaction(async (tx) => {
      const progress = await tx.passProgress.findUnique({
        where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
      });
      const level = levelFromXp(progress?.xp ?? 0);
      if (level + count > PASS_LEVELS) {
        throw new PassError(`До последнего уровня осталось ${PASS_LEVELS - level}`);
      }
      await applyTransaction({
        userId,
        type: "PASS",
        amount: -prices.levelVc * count,
        meta: { reason: "pass_levels", season: PASS_SEASON, count },
        tx,
      });
      await tx.passProgress.upsert({
        where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
        update: { xp: { increment: count * XP_PER_LEVEL } },
        create: { userId, seasonKey: PASS_SEASON, xp: count * XP_PER_LEVEL },
      });
      await tx.passProgress.updateMany({
        where: { userId, seasonKey: PASS_SEASON, xp: { gt: MAX_XP } },
        data: { xp: MAX_XP },
      });
    });
  } catch (error) {
    if (error instanceof InsufficientFunds) throw new PassError("Недостаточно VC");
    throw error;
  }

  await audit({ actorId: userId, action: "pass.levels", meta: { count, priceVc: prices.levelVc * count } });
  return passState(userId);
}
