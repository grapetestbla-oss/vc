import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { applyTransaction, InsufficientFunds } from "./economy";
import { grantCosmetic } from "./cosmetics";
import { notifyServer } from "./shop";
import { passXpMultiplier } from "./privileges";
import {
  PASS_LEVELS,
  PASS_REWARDS,
  PASS_TIERS,
  rewardsAt,
  tierCap,
  type PassReward,
  type PassTrack,
} from "./passRewards";
import type { QuestGoal } from "./quests";

/**
 * Зимний боевой пропуск: двести пятьдесят уровней на три месяца, бесплатная
 * ветка и платная, которая открывается ступенями — бронза, серебро, золото.
 *
 * Опыт идёт из трёх мест: активная игра (афк не в счёт — как и у дневной
 * нормы), девять заданий дня и голос в мониторинге. Уровень не хранится, он
 * считается из опыта: четыре тысячи на уровень, ровно и без кривых. Плоская
 * шкала честнее «последние уровни в пять раз дороже»: игрок сам видит, сколько
 * ему осталось.
 *
 * Расчёт темпа: все девять заданий и два часа игры — около семнадцати тысяч
 * опыта, четыре уровня в день, финал недель через девять. Только лёгкие и пара
 * средних — около ста двадцати уровней к концу зимы. До двухсот пятидесятого
 * доходят те, кто заходит каждый день, — ради этого финал и сделан таким.
 */

export const PASS_SEASON = "winter-2026";
export const PASS_NAME = "Зимний пропуск";
export const XP_PER_LEVEL = 4000;
export const MAX_XP = PASS_LEVELS * XP_PER_LEVEL;

/** Опыт за минуту активной игры. */
export const XP_PER_ACTIVE_MINUTE = 10;
/** Опыт за голос в мониторинге: заодно поднимает сервер в списке. */
export const XP_PER_VOTE = 1000;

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

/**
 * Цены ступеней в VC. Ступени покупаются по порядку, а золото можно взять
 * сразу — дешевле, чем тремя покупками: кто решился на весь пропуск, не
 * должен переплачивать за то, что не брал бронзу отдельно.
 */
export function passPrices() {
  return {
    steps: [
      envInt("PASS_BRONZE_VC", 500),
      envInt("PASS_SILVER_VC", 500),
      envInt("PASS_GOLD_VC", 700),
    ],
    goldDirectVc: envInt("PASS_GOLD_DIRECT_VC", 1400),
    levelVc: envInt("PASS_LEVEL_VC", 100),
  };
}

/** Сколько стоит дойти от текущей ступени до нужной. */
export function tierPrice(current: number, target: number): number {
  const prices = passPrices();
  if (current === 0 && target === 3) return prices.goldDirectVc;
  let sum = 0;
  for (let step = current + 1; step <= target; step++) sum += prices.steps[step - 1];
  return sum;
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
  xp: number;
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
const NETHER = ["BLAZE", "WITHER_SKELETON", "PIGLIN", "HOGLIN", "MAGMA_CUBE", "GHAST", "ZOGLIN"];

export type Difficulty = "EASY" | "MEDIUM" | "HARD";

/** Сколько заданий каждой сложности в день: три лёгких, четыре средних, два тяжёлых. */
export const DAILY_PLAN: Record<Difficulty, number> = { EASY: 3, MEDIUM: 4, HARD: 2 };

/**
 * Пулы заданий дня. Задания одни на весь сервер: «сегодня все рубят ель» —
 * повод встретиться в лесу и поговорить в чате, а у каждого своё задание
 * такого повода не даёт.
 *
 * Лёгкие — на пять минут, чтобы зайти было за чем даже без времени на игру.
 * Средние — на вечер, опыт по трудности. Тяжёлые — ради них и садятся играть:
 * два тяжёлых в день дают почти уровень.
 */
const POOLS: Record<Difficulty, ChallengeSeed[]> = {
  EASY: [
    { id: "snow", title: "Слепить сугроб", goal: "BREAK", tokens: SNOW, target: 32, xp: 250 },
    { id: "logs", title: "Охапка дров", goal: "BREAK", tokens: LOGS, target: 16, xp: 250 },
    { id: "guests", title: "Незваные гости", goal: "KILL", tokens: HOSTILE, target: 5, xp: 300 },
    { id: "snack", title: "Перекус", goal: "DELIVER", tokens: HOT_FOOD, target: 8, xp: 250 },
    { id: "torches", title: "Факелы на зиму", goal: "CRAFT", tokens: ["TORCH"], target: 16, xp: 200 },
    { id: "coal", title: "Уголь в печку", goal: "BREAK", tokens: ["COAL_ORE", "DEEPSLATE_COAL_ORE"], target: 8, xp: 250 },
    { id: "bread", title: "Свежий хлеб", goal: "CRAFT", tokens: ["BREAD"], target: 6, xp: 200 },
    { id: "snowballs", title: "Снежки", goal: "DELIVER", tokens: ["SNOWBALL"], target: 16, xp: 200 },
    { id: "campfire", title: "Свой костёр", goal: "CRAFT", tokens: ["CAMPFIRE", "SOUL_CAMPFIRE"], target: 1, xp: 300 },
  ],
  MEDIUM: [
    { id: "spruce", title: "Ель на дрова", goal: "BREAK", tokens: ["SPRUCE_LOG"], target: 128, xp: 1500 },
    { id: "ice", title: "Ледоруб", goal: "BREAK", tokens: ICE, target: 96, xp: 1500 },
    { id: "night", title: "Ночные гости", goal: "KILL", tokens: HOSTILE, target: 50, xp: 2000 },
    { id: "strays", title: "Зимние лучники", goal: "KILL", tokens: ["STRAY", "SKELETON"], target: 25, xp: 1500 },
    { id: "iron", title: "Железо на коньки", goal: "BREAK", tokens: ["IRON_ORE", "DEEPSLATE_IRON_ORE"], target: 48, xp: 2000 },
    { id: "dinner", title: "Горячий ужин", goal: "DELIVER", tokens: HOT_FOOD, target: 64, xp: 1500 },
    { id: "lanterns", title: "Свет в окнах", goal: "CRAFT", tokens: ["LANTERN", "SOUL_LANTERN"], target: 16, xp: 1200 },
    { id: "cookies", title: "Печенье к празднику", goal: "CRAFT", tokens: ["COOKIE"], target: 64, xp: 1000 },
    { id: "cake", title: "Праздничный торт", goal: "CRAFT", tokens: ["CAKE"], target: 3, xp: 1500 },
    { id: "rockets", title: "Салют", goal: "CRAFT", tokens: ["FIREWORK_ROCKET"], target: 64, xp: 2000 },
    { id: "creepers", title: "Тихая ночь", goal: "KILL", tokens: ["CREEPER"], target: 15, xp: 2500 },
    { id: "endermen", title: "Гости из Края", goal: "KILL", tokens: ["ENDERMAN"], target: 10, xp: 3000 },
    { id: "nether", title: "Погреться в Нижнем мире", goal: "KILL", tokens: NETHER, target: 40, xp: 3000 },
    { id: "plow", title: "Снегоуборщик", goal: "BREAK", tokens: SNOW, target: 512, xp: 2500 },
  ],
  HARD: [
    { id: "diamonds", title: "Алмазы под снегом", goal: "BREAK", tokens: ["DIAMOND_ORE", "DEEPSLATE_DIAMOND_ORE"], target: 16, xp: 4000 },
    { id: "longnight", title: "Долгая ночь", goal: "KILL", tokens: HOSTILE, target: 200, xp: 3500 },
    { id: "firewood", title: "Дрова на всю зиму", goal: "BREAK", tokens: LOGS, target: 640, xp: 3500 },
    { id: "debris", title: "Глубже льда", goal: "BREAK", tokens: ["ANCIENT_DEBRIS"], target: 4, xp: 4000 },
    { id: "blazes", title: "Огонь против холода", goal: "KILL", tokens: ["BLAZE"], target: 40, xp: 4000 },
    { id: "feast", title: "Праздничный стол", goal: "DELIVER", tokens: HOT_FOOD, target: 256, xp: 3500 },
    { id: "iceroad", title: "Ледяная дорога", goal: "BREAK", tokens: ICE, target: 512, xp: 3500 },
    { id: "wither", title: "Чёрные кости", goal: "KILL", tokens: ["WITHER_SKELETON"], target: 20, xp: 4000 },
  ],
};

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
  /** Сложность. Поле зовётся period по старой памяти плагина: он группирует по нему меню. */
  period: Difficulty;
  /** Открыто ли задание: сезон идёт. */
  open: boolean;
  amount: number;
  done: boolean;
};

/**
 * Задания текущего дня. Ключ включает номер дня: вчерашний
 * прогресс не переезжает в сегодняшнее задание, и обнулять ничего не нужно —
 * завтра просто будет другой ключ.
 */
export function challengesFor(window: PassWindow): Omit<PassChallenge, "amount" | "done">[] {
  if (!window.enabled) return [];
  const list: Omit<PassChallenge, "amount" | "done">[] = [];
  for (const difficulty of ["EASY", "MEDIUM", "HARD"] as Difficulty[]) {
    const seeds = pick(POOLS[difficulty], DAILY_PLAN[difficulty], `${PASS_SEASON}:d${window.day}:${difficulty}`);
    for (const seed of seeds) {
      list.push({
        key: `pass:d${window.day}:${seed.id}`,
        title: seed.title,
        goal: seed.goal,
        tokens: seed.tokens,
        target: seed.target,
        xp: seed.xp,
        period: difficulty,
        open: true,
      });
    }
  }
  return list;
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
    const gained = completed ? await addXpIn(tx, options.userId, challenge.xp) : null;

    return {
      key: challenge.key,
      amount: next,
      rounds: completed ? 1 : 0,
      target: challenge.target,
      completed,
      rewardCase: null,
      cooldownSec: 0,
      xp: gained?.gained ?? 0,
    };
  });
}

// ───────────────────────────────── опыт ────────────────────────────────────

async function addXpIn(tx: Prisma.TransactionClient, userId: string, raw: number, boost = true) {
  // Надбавка привилегии — только к заработанному игрой: купленные уровни и
  // так ровно уровни, умножать их было бы странно.
  const amount = boost ? Math.floor(raw * (await passXpMultiplier(tx, userId))) : raw;
  const before = await tx.passProgress.findUnique({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    select: { xp: true },
  });
  const saved = await tx.passProgress.upsert({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    update: { xp: { increment: amount } },
    create: { userId, seasonKey: PASS_SEASON, xp: amount },
  });
  // Сверх последнего уровня опыт не копим: число в профиле должно совпадать с
  // тем, что видно на шкале, а не расти до миллиона.
  if (saved.xp > MAX_XP) {
    await tx.passProgress.update({ where: { id: saved.id }, data: { xp: MAX_XP } });
  }
  const levelBefore = levelFromXp(before?.xp ?? 0);
  const levelAfter = levelFromXp(Math.min(saved.xp, MAX_XP));
  return {
    xp: Math.min(saved.xp, MAX_XP),
    gained: amount,
    level: levelAfter,
    leveledUp: levelAfter > levelBefore,
  };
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
  /** Куплена ли хоть одна ступень. */
  premium: boolean;
  premiumTier: number;
  /** До какого уровня открыта платная ветка. */
  premiumCap: number;
  /** Королевский старт: цена в рублях и куплен ли. */
  royal: { priceRub: number; levels: number; bought: boolean };
  /** Ступени с ценой доплаты от текущей; у купленных цены нет. */
  tiers: { tier: number; title: string; cap: number; owned: boolean; priceVc: number | null }[];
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
  const premiumTier = progress?.premiumTier ?? 0;
  const premiumCap = tierCap(premiumTier);

  let claimable = 0;
  const levels = PASS_REWARDS.map((row) => {
    const freeClaimed = claimed.has(`${row.level}:FREE`);
    const premiumClaimed = claimed.has(`${row.level}:PREMIUM`);
    if (row.level <= level) {
      if (!freeClaimed) claimable++;
      if (row.level <= premiumCap && !premiumClaimed) claimable++;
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
    premium: premiumTier > 0,
    premiumTier,
    premiumCap,
    royal: { priceRub: royalPriceRub(), levels: ROYAL_LEVELS, bought: progress?.royalStart ?? false },
    tiers: PASS_TIERS.map((entry) => ({
      tier: entry.tier,
      title: entry.title,
      cap: entry.cap,
      owned: entry.tier <= premiumTier,
      priceVc: entry.tier <= premiumTier ? null : tierPrice(premiumTier, entry.tier),
    })),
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
  const premiumCap = tierCap(progress?.premiumTier ?? 0);

  const targets: { level: number; track: PassTrack }[] = [];
  if (options.level !== undefined) {
    const track = options.track ?? "FREE";
    if (!Number.isInteger(options.level) || options.level < 1 || options.level > PASS_LEVELS) {
      throw new PassError("Нет такого уровня");
    }
    if (options.level > level) throw new PassError(`Награда откроется на ${options.level} уровне`);
    if (track === "PREMIUM" && options.level > premiumCap) {
      throw new PassError(
        premiumCap === 0 ? "Это награда платной ветки" : `Ваша ступень открывает платную ветку до ${premiumCap} уровня`,
      );
    }
    targets.push({ level: options.level, track });
  } else {
    for (let at = 1; at <= level; at++) {
      targets.push({ level: at, track: "FREE" });
      if (at <= premiumCap) targets.push({ level: at, track: "PREMIUM" });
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
 * Ступень платной ветки. Продаётся только пока сезон идёт: платить за
 * награды, к которым уже не набрать опыта, — не сделка, а ловушка. Ступень
 * выше купленной стоит доплату за пропущенные; золото с нуля — своей ценой,
 * дешевле трёх покупок подряд. Награды уже пройденных уровней открываются сразу.
 */
export async function buyTier(userId: string, target: number): Promise<PassState> {
  const window = await getPassWindow();
  if (!window.enabled) throw new PassError("Пропуск сейчас не продаётся: сезон не идёт");
  if (!PASS_TIERS.some((entry) => entry.tier === target)) throw new PassError("Нет такой ступени");

  let price = 0;
  try {
    await db.$transaction(async (tx) => {
      const progress = await tx.passProgress.findUnique({
        where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
      });
      const current = progress?.premiumTier ?? 0;
      if (current >= target) throw new PassError("Эта ступень у вас уже есть");
      price = tierPrice(current, target);

      await applyTransaction({
        userId,
        type: "PASS",
        amount: -price,
        meta: { reason: "pass_tier", season: PASS_SEASON, from: current, to: target },
        tx,
      });
      // Условие по текущей ступени: две вкладки с одной покупкой не спишут дважды.
      const updated = await tx.passProgress.updateMany({
        where: { userId, seasonKey: PASS_SEASON, premiumTier: current },
        data: { premiumTier: target, premiumAt: new Date() },
      });
      if (updated.count === 0) {
        if (progress) throw new PassError("Ступень уже куплена в другой вкладке");
        await tx.passProgress.create({
          data: { userId, seasonKey: PASS_SEASON, premiumTier: target, premiumAt: new Date() },
        });
      }
    });
  } catch (error) {
    if (error instanceof InsufficientFunds) throw new PassError("Недостаточно VC");
    throw error;
  }

  await audit({ actorId: userId, action: "pass.tier", meta: { tier: target, priceVc: price } });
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

// ─────────────────────────── выдача без оплаты ────────────────────────────

/**
 * Ступень в подарок — приз розыгрыша. Ниже уже купленной не опускает: если у
 * победителя золото, серебряный приз ничего не меняет.
 */
export async function grantTier(userId: string, tier: number, source: string): Promise<number> {
  if (!PASS_TIERS.some((entry) => entry.tier === tier)) throw new PassError("Нет такой ступени");
  const progress = await db.passProgress.upsert({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    update: {},
    create: { userId, seasonKey: PASS_SEASON },
  });
  if (progress.premiumTier >= tier) return progress.premiumTier;
  await db.passProgress.update({
    where: { id: progress.id },
    data: { premiumTier: tier, premiumAt: new Date() },
  });
  await audit({ actorId: null, action: "pass.tier.gift", targetUserId: userId, meta: { tier, source } });
  return tier;
}

/** Королевский старт: +50 уровней разом, один раз за сезон, за рубли. */
export const ROYAL_LEVELS = 50;

export function royalPriceRub(): number {
  return envInt("PASS_ROYAL_RUB", 500);
}

/** Можно ли ещё купить старт: не куплен и сезон не кончился. */
export async function royalAvailable(userId: string): Promise<{ ok: boolean; reason?: string }> {
  const window = await getPassWindow();
  if (Date.now() >= window.endsAt) return { ok: false, reason: "Сезон уже закончился" };
  const progress = await db.passProgress.findUnique({
    where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
    select: { royalStart: true },
  });
  if (progress?.royalStart) return { ok: false, reason: "Королевский старт уже куплен — он продаётся один раз" };
  return { ok: true };
}

/**
 * Выдача старта после оплаты. Отметка ставится условным обновлением: касса
 * может прислать уведомление дважды, а уровни должны прийти один раз.
 */
export async function grantRoyalStart(userId: string, source: string): Promise<boolean> {
  const granted = await db.$transaction(async (tx) => {
    const progress = await tx.passProgress.upsert({
      where: { userId_seasonKey: { userId, seasonKey: PASS_SEASON } },
      update: {},
      create: { userId, seasonKey: PASS_SEASON },
    });
    const claimed = await tx.passProgress.updateMany({
      where: { id: progress.id, royalStart: false },
      data: { royalStart: true, xp: { increment: ROYAL_LEVELS * XP_PER_LEVEL } },
    });
    if (claimed.count === 0) return false;
    await tx.passProgress.updateMany({ where: { id: progress.id, xp: { gt: MAX_XP } }, data: { xp: MAX_XP } });
    return true;
  });
  if (granted) await audit({ actorId: null, action: "pass.royal", targetUserId: userId, meta: { source } });
  return granted;
}
