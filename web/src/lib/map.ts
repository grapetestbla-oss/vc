import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { parseEmblem } from "./emblem";
import { escapeHtml, relayChatId, sendMessage } from "./telegram";

/**
 * Карта провинций: живая политическая карта поверх ванильного мира.
 *
 * Верхний мир поделен на квадраты 256×256 блоков. Провинция принадлежит
 * государству, чьи граждане провели в ней больше всего времени: каждая минута
 * гражданина в квадрате — очко влияния. Очки выветриваются (половина за двое
 * суток), поэтому карта живая: не играешь — земля уплывает к соседу,
 * активные государства растут, брошенные тают сами.
 *
 * Территория ничего не защищает — ломать и строить можно везде, как и раньше.
 * Владение даёт место на карте, право строить и доход с построек. Так
 * сохраняется главное в сервере: приватов нет, есть только политика.
 */

export const PROVINCE_SIZE = 256;
/** За столько часов влияние уменьшается вдвое. */
export const HALF_LIFE_HOURS = 48;
/**
 * Сколько очков нужно, чтобы забрать провинцию. Владелец держит её, пока у
 * него не меньше половины порога: без такого зазора земля на самой границе
 * порога мигала бы «наша — ничья» от одного тика выветривания.
 */
export const OWN_THRESHOLD = 30;
const KEEP_THRESHOLD = OWN_THRESHOLD / 2;

export type Regime = "MONARCHY" | "REPUBLIC" | "DICTATORSHIP" | "COMMUNE";

export const REGIMES: Record<Regime, {
  title: string;
  alias: string;
  about: string;
  /** Скидка на постройки, доля. */
  buildDiscount: number;
  /** Множитель влияния граждан. */
  influence: number;
  /** Скидка на ракеты, доля, и множитель кулдауна. */
  missileDiscount: number;
  missileCooldown: number;
  /** Строить и собирать урожай может любой гражданин, а не только власть. */
  everyoneManages: boolean;
  /** Сколько VC стоит уйти из государства — уходят в казну. */
  leaveFee: number;
}> = {
  MONARCHY: {
    alias: "монархия",
    title: "Монархия",
    about: "Правитель решает всё сам. Постройки на 10% дешевле.",
    buildDiscount: 0.1,
    influence: 1,
    missileDiscount: 0,
    missileCooldown: 1,
    everyoneManages: false,
    leaveFee: 0,
  },
  REPUBLIC: {
    alias: "республика",
    title: "Республика",
    about: "Граждане держатся за своё: влияние копится на 25% быстрее.",
    buildDiscount: 0,
    influence: 1.25,
    missileDiscount: 0,
    missileCooldown: 1,
    everyoneManages: false,
    leaveFee: 0,
  },
  DICTATORSHIP: {
    alias: "диктатура",
    title: "Диктатура",
    about: "Ракеты вдвое дешевле и чаще. Уйти — 200 VC в казну.",
    buildDiscount: 0,
    influence: 1,
    missileDiscount: 0.5,
    missileCooldown: 0.5,
    everyoneManages: false,
    leaveFee: 200,
  },
  COMMUNE: {
    alias: "коммуна",
    title: "Коммуна",
    about: "Строить и собирать урожай может каждый. Постройки на 25% дешевле.",
    buildDiscount: 0.25,
    influence: 1,
    missileDiscount: 0,
    missileCooldown: 1,
    everyoneManages: true,
    leaveFee: 0,
  },
};

/** Режим меняют не чаще раза в две недели: переворот — событие, а не кнопка. */
export const REGIME_COOLDOWN_DAYS = 14;

export type BuildingKind = "CITY" | "OUTPOST" | "MINE" | "FARM" | "PORT" | "SILO";

/** alias — слово для команды в игре: «/state построить город». */
export const BUILDINGS: Record<BuildingKind, { title: string; alias: string; price: number; core: string; about: string }> = {
  CITY: { title: "Город", alias: "город", price: 2000, core: "BELL", about: "Телепорт для граждан, влияние в соседних провинциях ×1.5" },
  OUTPOST: { title: "Застава", alias: "застава", price: 1200, core: "TARGET", about: "Влияние граждан в своей провинции ×2" },
  MINE: { title: "Шахта", alias: "шахта", price: 1500, core: "BLAST_FURNACE", about: "Раз в сутки — железо, золото, уголь, редстоун" },
  FARM: { title: "Ферма", alias: "ферма", price: 1000, core: "COMPOSTER", about: "Раз в сутки — еда" },
  PORT: { title: "Порт", alias: "порт", price: 2500, core: "LODESTONE", about: "Телепорт ещё и в города союзников" },
  SILO: { title: "Ракетная шахта", alias: "ракетная", price: 4000, core: "CRYING_OBSIDIAN", about: "Ракеты по врагу во время войны" },
};

/** Тип постройки по слову игрока: и «город», и «city». */
export function buildingKind(raw: string): BuildingKind | null {
  const word = raw.trim().toLowerCase();
  const found = Object.entries(BUILDINGS).find(([key, value]) => key.toLowerCase() === word || value.alias === word);
  return found ? (found[0] as BuildingKind) : null;
}

export const MISSILE_PRICE = 500;
export const MISSILE_COOLDOWN_MIN = 30;
/** В каком радиусе от точки удара ракета сносит постройки врага. */
export const MISSILE_RADIUS = 16;
/**
 * Шахты и фермы созревают раз в сутки. Переменная — для сквозного прогона:
 * сутки он ждать не может, а проверять урожай надо настоящим запросом.
 */
function harvestHours(): number {
  const value = Number.parseFloat(process.env.STATE_HARVEST_HOURS ?? "");
  return Number.isFinite(value) && value > 0 ? value : 24;
}

export class MapError extends Error {}

export function provinceOf(x: number, z: number): { px: number; pz: number } {
  return { px: Math.floor(x / PROVINCE_SIZE), pz: Math.floor(z / PROVINCE_SIZE) };
}

export function decayed(points: number, since: Date, now = Date.now()): number {
  const hours = Math.max(0, (now - since.getTime()) / 3_600_000);
  return points * Math.pow(0.5, hours / HALF_LIFE_HOURS);
}

export function regimeOf(key: string | null | undefined) {
  return REGIMES[(key ?? "MONARCHY") as Regime] ?? REGIMES.MONARCHY;
}

/** Координаты из строки LocationCodec: «world;x;y;z;yaw;pitch». */
export function parseLocation(location: string): { world: string; x: number; y: number; z: number } | null {
  const parts = location.split(";");
  if (parts.length !== 6) return null;
  const [world, x, y, z] = [parts[0], Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![x, y, z].every(Number.isFinite)) return null;
  return { world, x, y, z };
}

async function announce(text: string) {
  const chat = relayChatId();
  if (!chat) return;
  try {
    await sendMessage(chat, text);
  } catch {
    // Telegram недоступен — событие всё равно в летописи.
  }
}

// ──────────────────────────────── влияние ──────────────────────────────────

/**
 * Пересчёт владельца провинции по свежим (выветренным) очкам. Владелец
 * меняется, только если новый лидер набрал порог; при равенстве земля
 * остаётся за прежним — иначе провинция мигала бы туда-обратно каждую минуту.
 */
async function recomputeOwner(tx: Prisma.TransactionClient, provinceId: string, now: number) {
  const province = await tx.province.findUniqueOrThrow({
    where: { id: provinceId },
    include: { influence: true },
  });
  let leader: { stateId: string; points: number } | null = null;
  let current = 0;
  for (const row of province.influence) {
    const points = decayed(row.points, row.updatedAt, now);
    if (row.stateId === province.ownerId) current = points;
    if (!leader || points > leader.points) leader = { stateId: row.stateId, points };
  }

  const keep = province.ownerId && current >= KEEP_THRESHOLD && (!leader || leader.points <= current);
  const next = keep ? province.ownerId : leader && leader.points >= OWN_THRESHOLD ? leader.stateId : null;
  if (next === province.ownerId) return null;

  await tx.province.update({
    where: { id: province.id },
    data: { ownerId: next, ownerSince: next ? new Date(now) : null },
  });
  return { px: province.px, pz: province.pz, from: province.ownerId, to: next };
}

/** Начисляет очки и сразу пересчитывает владельца. */
async function addInfluence(
  tx: Prisma.TransactionClient,
  px: number,
  pz: number,
  stateId: string,
  amount: number,
  now: number,
) {
  const province = await tx.province.upsert({
    where: { px_pz: { px, pz } },
    update: {},
    create: { px, pz },
  });
  const row = await tx.provinceInfluence.findUnique({
    where: { provinceId_stateId: { provinceId: province.id, stateId } },
  });
  const base = row ? decayed(row.points, row.updatedAt, now) : 0;
  await tx.provinceInfluence.upsert({
    where: { provinceId_stateId: { provinceId: province.id, stateId } },
    update: { points: base + amount, updatedAt: new Date(now) },
    create: { provinceId: province.id, stateId, points: amount, updatedAt: new Date(now) },
  });
  return recomputeOwner(tx, province.id, now);
}

async function recordTransfer(change: { px: number; pz: number; from: string | null; to: string | null }) {
  const ids = [change.from, change.to].filter(Boolean) as string[];
  const states = await db.state.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  const name = (id: string | null) => states.find((state) => state.id === id)?.name ?? "";
  const where = `${change.px}:${change.pz}`;
  if (change.to) {
    await db.stateEvent.create({
      data: {
        stateId: change.to,
        text: change.from ? `Провинция ${where} отбита у «${name(change.from)}»` : `Провинция ${where} теперь наша`,
      },
    });
  }
  if (change.from) {
    await db.stateEvent.create({
      data: {
        stateId: change.from,
        text: change.to ? `Провинция ${where} ушла к «${name(change.to)}»` : `Провинция ${where} заброшена`,
      },
    });
  }
}

/**
 * Тик плагина раз в минуту: кто из граждан в какой точке верхнего мира.
 * Минута в провинции — очко влияния, умноженное на режим и постройки.
 * Возвращает смены владельцев — плагин объявит их в чате.
 */
export async function tickInfluence(
  entries: { login: string; x: number; z: number }[],
  now = Date.now(),
) {
  const logins = [...new Set(entries.map((entry) => entry.login))].slice(0, 500);
  const members = await db.stateMember.findMany({
    where: { user: { login: { in: logins } } },
    include: { user: { select: { login: true } }, state: { select: { id: true, regime: true } } },
  });
  const byLogin = new Map(members.map((member) => [member.user.login, member]));

  // Минуты складываем по паре «государство + провинция»: десять граждан в
  // одном городе — одна запись на десять очков, а не десять пересчётов.
  const sums = new Map<string, { stateId: string; px: number; pz: number; minutes: number; regime: string }>();
  for (const entry of entries) {
    const member = byLogin.get(entry.login);
    if (!member || !Number.isFinite(entry.x) || !Number.isFinite(entry.z)) continue;
    const { px, pz } = provinceOf(entry.x, entry.z);
    const key = `${member.stateId}|${px}|${pz}`;
    const sum = sums.get(key) ?? { stateId: member.stateId, px, pz, minutes: 0, regime: member.state.regime };
    sum.minutes += 1;
    sums.set(key, sum);
  }
  if (!sums.size) return [];

  const buildings = await db.stateBuilding.findMany({
    where: { stateId: { in: [...new Set([...sums.values()].map((sum) => sum.stateId))] }, kind: { in: ["CITY", "OUTPOST"] } },
    select: { stateId: true, kind: true, px: true, pz: true },
  });

  const changes = [];
  for (const sum of sums.values()) {
    let multiplier = regimeOf(sum.regime).influence;
    for (const building of buildings) {
      if (building.stateId !== sum.stateId) continue;
      const near = Math.abs(building.px - sum.px) <= 1 && Math.abs(building.pz - sum.pz) <= 1;
      if (building.kind === "OUTPOST" && building.px === sum.px && building.pz === sum.pz) multiplier *= 2;
      if (building.kind === "CITY" && near) multiplier *= 1.5;
    }
    const change = await db.$transaction((tx) => addInfluence(tx, sum.px, sum.pz, sum.stateId, sum.minutes * multiplier, now));
    if (change) {
      await recordTransfer(change);
      changes.push(change);
    }
  }
  return changes;
}

// ──────────────────────────────── чтение ───────────────────────────────────

/** Карта для сайта и плагина: провинции с владельцами и лидерами влияния. */
export async function mapState(now = Date.now()) {
  const [provinces, states, buildings] = await Promise.all([
    db.province.findMany({ include: { influence: true } }),
    db.state.findMany({
      select: { id: true, tag: true, name: true, color: true, regime: true, capital: true, emblem: true, _count: { select: { members: true } } },
    }),
    db.stateBuilding.findMany({ select: { id: true, stateId: true, kind: true, name: true, px: true, pz: true, location: true } }),
  ]);
  return {
    provinceSize: PROVINCE_SIZE,
    // Каталог для меню в игре: цены и тексты живут здесь, плагин их только рисует.
    catalog: Object.entries(BUILDINGS).map(([kind, value]) => ({ kind, ...value })),
    regimes: Object.entries(REGIMES).map(([key, value]) => ({ key, title: value.title, alias: value.alias, about: value.about, buildDiscount: value.buildDiscount })),
    states: states.map((state) => ({
      id: state.id,
      tag: state.tag,
      name: state.name,
      color: state.color,
      emblem: parseEmblem(state.emblem),
      regime: state.regime,
      regimeTitle: regimeOf(state.regime).title,
      members: state._count.members,
      provinces: provinces.filter((province) => province.ownerId === state.id).length,
    })),
    provinces: provinces
      .map((province) => ({
        px: province.px,
        pz: province.pz,
        ownerId: province.ownerId,
        // Лидеры влияния — чтобы на карте было видно, кто подбирается к чужой земле.
        influence: province.influence
          .map((row) => ({ stateId: row.stateId, points: Math.round(decayed(row.points, row.updatedAt, now)) }))
          .filter((row) => row.points > 0)
          .sort((a, b) => b.points - a.points)
          .slice(0, 3),
      }))
      .filter((province) => province.ownerId || province.influence.length),
    buildings: buildings.map((building) => {
      const at = parseLocation(building.location);
      return {
        id: building.id,
        stateId: building.stateId,
        kind: building.kind,
        title: BUILDINGS[building.kind as BuildingKind]?.title ?? building.kind,
        core: BUILDINGS[building.kind as BuildingKind]?.core ?? "LODESTONE",
        name: building.name,
        px: building.px,
        pz: building.pz,
        x: at ? Math.round(at.x) : null,
        z: at ? Math.round(at.z) : null,
        location: building.location,
      };
    }),
  };
}

// ──────────────────────────── действия государства ─────────────────────────

type Member = { id: string; stateId: string; role: string; state: { id: string; name: string; tag: string; treasuryVc: number; regime: string; regimeAt: Date | null; missileAt: Date | null } };

function canManage(member: Member): boolean {
  return member.role === "RULER" || member.role === "MINISTER" || regimeOf(member.state.regime).everyoneManages;
}

/** Списание из казны условием по остатку — два запроса разом не уведут её в минус. */
async function spendTreasury(tx: Prisma.TransactionClient, stateId: string, amount: number) {
  const taken = await tx.state.updateMany({
    where: { id: stateId, treasuryVc: { gte: amount } },
    data: { treasuryVc: { decrement: amount } },
  });
  if (taken.count === 0) throw new MapError(`В казне нет ${amount} VC`);
}

export function buildPrice(kind: BuildingKind, regime: string): number {
  return Math.round(BUILDINGS[kind].price * (1 - regimeOf(regime).buildDiscount));
}

/**
 * Постройка в точке, где стоит игрок. Провинция должна быть своей. Исключение —
 * первый город: им государство и заходит на карту, поэтому он ставится в
 * ничейной провинции и сразу даёт ей двойной порог влияния — пару суток
 * форы, чтобы основатели успели обжиться, прежде чем земля начнёт таять.
 */
export async function build(member: Member, login: string, kindRaw: string, location: string, name: string) {
  if (!canManage(member)) throw new MapError("Строить может правитель или министр (в коммуне — каждый)");
  const kind = buildingKind(kindRaw);
  if (!kind) throw new MapError(`Постройки: ${Object.values(BUILDINGS).map((value) => value.alias).join(", ")}`);
  const at = parseLocation(location);
  if (!at) throw new MapError("Строят в игре: /state построить <тип>");
  if (at.world !== "world") throw new MapError("Строить можно только в верхнем мире");

  const { px, pz } = provinceOf(at.x, at.z);
  const province = await db.province.findUnique({ where: { px_pz: { px, pz } } });
  const owned = await db.province.count({ where: { ownerId: member.stateId } });
  const cities = await db.stateBuilding.count({ where: { stateId: member.stateId, kind: "CITY" } });
  const founding = kind === "CITY" && cities === 0 && owned === 0;

  if (founding) {
    if (province?.ownerId && province.ownerId !== member.stateId) throw new MapError("Здесь чужая земля — первый город ставят на ничейной");
  } else if (province?.ownerId !== member.stateId) {
    throw new MapError(`Провинция ${px}:${pz} не ваша. Держите в ней граждан, чтобы набрать влияние`);
  }
  const same = await db.stateBuilding.count({ where: { stateId: member.stateId, kind, px, pz } });
  if (same > 0) throw new MapError(`${BUILDINGS[kind].title} в этой провинции уже есть`);
  if (kind === "CITY" && cities >= 1 + Math.floor(owned / 4)) {
    throw new MapError("Новый город — на каждые четыре провинции");
  }

  const price = buildPrice(kind, member.state.regime);
  const building = await db.$transaction(async (tx) => {
    await spendTreasury(tx, member.stateId, price);
    const created = await tx.stateBuilding.create({
      data: { stateId: member.stateId, kind, px, pz, location, name: name.slice(0, 24) },
    });
    if (founding) await addInfluence(tx, px, pz, member.stateId, OWN_THRESHOLD * 2, Date.now());
    await tx.stateEvent.create({
      data: { stateId: member.stateId, text: `${login} построил: ${BUILDINGS[kind].title.toLowerCase()}${name ? ` «${name}»` : ""} в провинции ${px}:${pz}` },
    });
    return created;
  });
  return { message: `Построено: ${BUILDINGS[kind].title.toLowerCase()} за ${price} VC из казны`, building, core: BUILDINGS[kind].core };
}

/** Урожай шахт и ферм: всё, что накопилось, — одной посылкой тому, кто собрал. */
export async function harvest(member: Member, user: { id: string; login: string }) {
  if (!canManage(member)) throw new MapError("Собирать может правитель или министр (в коммуне — каждый)");
  const now = Date.now();
  const owned = await db.province.count({ where: { ownerId: member.stateId } });
  const ready = await db.stateBuilding.findMany({
    where: {
      stateId: member.stateId,
      kind: { in: ["MINE", "FARM"] },
      harvestAt: { lte: new Date(now - harvestHours() * 3_600_000) },
    },
  });
  if (!ready.length) throw new MapError("Шахты и фермы ещё не созрели — раз в сутки");

  // Выход растёт с землёй: больше провинций — богаче каждая постройка.
  const scale = Math.min(10, owned);
  const items: { material: string; amount: number }[] = [];
  for (const building of ready) {
    if (building.kind === "MINE") {
      items.push(
        { material: "IRON_INGOT", amount: 8 + 2 * scale },
        { material: "COAL", amount: 16 + 3 * scale },
        { material: "GOLD_INGOT", amount: 2 + scale },
        { material: "REDSTONE", amount: 8 + scale },
      );
    } else {
      items.push(
        { material: "BREAD", amount: 16 + 2 * scale },
        { material: "COOKED_BEEF", amount: 8 + scale },
        { material: "GOLDEN_CARROT", amount: 2 + Math.floor(scale / 2) },
      );
    }
  }
  await db.$transaction(async (tx) => {
    const claimed = await tx.stateBuilding.updateMany({
      where: { id: { in: ready.map((building) => building.id) }, harvestAt: { lte: new Date(now - harvestHours() * 3_600_000) } },
      data: { harvestAt: new Date(now) },
    });
    if (claimed.count === 0) throw new MapError("Урожай уже собрали");
    await tx.serverAction.create({
      data: {
        kind: "GIVE_ITEM",
        login: user.login,
        userId: user.id,
        payload: { title: `урожай государства (${ready.length})`, items, source: "harvest" } as Prisma.InputJsonValue,
      },
    });
    await tx.stateEvent.create({ data: { stateId: member.stateId, text: `${user.login} собрал урожай ${ready.length} построек` } });
  });
  return `Собрано с ${ready.length} построек — посылка уже в пути`;
}

export async function changeRegime(member: Member, login: string, raw: string) {
  if (member.role !== "RULER") throw new MapError("Режим меняет правитель");
  const word = raw.trim().toLowerCase();
  const regime = (Object.keys(REGIMES) as Regime[]).find((key) => key.toLowerCase() === word || REGIMES[key].alias === word);
  if (!regime) throw new MapError(`Режимы: ${Object.values(REGIMES).map((value) => value.alias).join(", ")}`);
  if (regime === member.state.regime) throw new MapError("Этот режим уже установлен");
  const readyAt = (member.state.regimeAt?.getTime() ?? 0) + REGIME_COOLDOWN_DAYS * 86_400_000;
  if (readyAt > Date.now()) {
    throw new MapError(`Новый режим — не раньше чем через ${Math.ceil((readyAt - Date.now()) / 86_400_000)} дн.`);
  }
  await db.$transaction(async (tx) => {
    await tx.state.update({ where: { id: member.stateId }, data: { regime, regimeAt: new Date() } });
    await tx.stateEvent.create({ data: { stateId: member.stateId, text: `${login} провозгласил: ${REGIMES[regime].title.toLowerCase()}` } });
  });
  await announce(`🏛 В «${escapeHtml(member.state.name)}» [${escapeHtml(member.state.tag)}] новый строй: ${REGIMES[regime].title.toLowerCase()}`);
  return `Новый строй: ${REGIMES[regime].title}. ${REGIMES[regime].about}`;
}

/**
 * Ракета по провинции врага. Нужны ракетная шахта и война с владельцем
 * провинции. Удар уполовинивает влияние врага в провинции и сносит его
 * постройки рядом с точкой — блоки мира ракета не ломает: война не должна
 * превращаться в стирание чужих домов.
 */
export async function launchMissile(member: Member, login: string, x: number, z: number) {
  if (member.role !== "RULER" && member.role !== "MINISTER") throw new MapError("Запускает правитель или министр");
  if (!Number.isFinite(x) || !Number.isFinite(z)) throw new MapError("Цель: /state ракета <x> <z>");
  const silo = await db.stateBuilding.findFirst({ where: { stateId: member.stateId, kind: "SILO" } });
  if (!silo) throw new MapError("Нужна ракетная шахта");

  const regime = regimeOf(member.state.regime);
  const cooldownMs = MISSILE_COOLDOWN_MIN * regime.missileCooldown * 60_000;
  const readyAt = (member.state.missileAt?.getTime() ?? 0) + cooldownMs;
  if (readyAt > Date.now()) throw new MapError(`Шахта перезаряжается: ещё ${Math.ceil((readyAt - Date.now()) / 60_000)} мин.`);

  const { px, pz } = provinceOf(x, z);
  const province = await db.province.findUnique({ where: { px_pz: { px, pz } } });
  if (!province?.ownerId || province.ownerId === member.stateId) throw new MapError("Цель — провинция вражеского государства");
  const [aId, bId] = [member.stateId, province.ownerId].sort();
  const war = await db.stateRelation.findUnique({ where: { aId_bId: { aId, bId } } });
  if (war?.kind !== "WAR") throw new MapError("Стрелять можно только по тем, с кем идёт война");

  const enemy = await db.state.findUniqueOrThrow({ where: { id: province.ownerId }, select: { id: true, name: true, tag: true } });
  const price = Math.round(MISSILE_PRICE * (1 - regime.missileDiscount));
  const targets = await db.stateBuilding.findMany({ where: { stateId: enemy.id, px, pz } });
  const destroyed = targets.filter((building) => {
    const at = parseLocation(building.location);
    return at && Math.hypot(at.x - x, at.z - z) <= MISSILE_RADIUS;
  });

  await db.$transaction(async (tx) => {
    await spendTreasury(tx, member.stateId, price);
    await tx.state.update({ where: { id: member.stateId }, data: { missileAt: new Date() } });
    const row = await tx.provinceInfluence.findUnique({ where: { provinceId_stateId: { provinceId: province.id, stateId: enemy.id } } });
    if (row) {
      await tx.provinceInfluence.update({
        where: { id: row.id },
        data: { points: decayed(row.points, row.updatedAt) / 2, updatedAt: new Date() },
      });
    }
    if (destroyed.length) await tx.stateBuilding.deleteMany({ where: { id: { in: destroyed.map((building) => building.id) } } });
    const ruins = destroyed.map((building) => BUILDINGS[building.kind as BuildingKind]?.title.toLowerCase()).join(", ");
    await tx.stateEvent.create({ data: { stateId: member.stateId, text: `${login} ударил ракетой по провинции ${px}:${pz} «${enemy.name}»${ruins ? `, разрушено: ${ruins}` : ""}` } });
    await tx.stateEvent.create({ data: { stateId: enemy.id, text: `Ракетный удар «${member.state.name}» по провинции ${px}:${pz}${ruins ? `, разрушено: ${ruins}` : ""}` } });
  });
  const change = await db.$transaction((tx) => recomputeOwner(tx, province.id, Date.now()));
  if (change) await recordTransfer(change);
  await announce(`🚀 «${escapeHtml(member.state.name)}» ударило ракетой по «${escapeHtml(enemy.name)}» (провинция ${px}:${pz})`);
  return {
    message: `Ракета запущена за ${price} VC${destroyed.length ? `, будет разрушено построек: ${destroyed.length}` : ""}`,
    silo: silo.location,
    destroyed: destroyed.map((building) => building.location),
  };
}

/**
 * Ядро постройки сломали в игре. Плагин пускает ломать только врагов на войне,
 * но сайт проверяет сам: запрос подделать проще, чем удар киркой.
 */
export async function destroyByCore(breakerLogin: string, location: string) {
  const building = await db.stateBuilding.findFirst({ where: { location }, include: { state: { select: { name: true } } } });
  if (!building) return { ok: false, reason: "not_found" };
  const breaker = await db.stateMember.findFirst({ where: { user: { login: breakerLogin } }, include: { state: { select: { name: true } } } });
  if (!breaker || breaker.stateId === building.stateId) return { ok: false, reason: "not_enemy" };
  const [aId, bId] = [breaker.stateId, building.stateId].sort();
  const war = await db.stateRelation.findUnique({ where: { aId_bId: { aId, bId } } });
  if (war?.kind !== "WAR") return { ok: false, reason: "not_at_war" };

  await db.$transaction(async (tx) => {
    await tx.stateBuilding.delete({ where: { id: building.id } });
    const title = BUILDINGS[building.kind as BuildingKind]?.title.toLowerCase() ?? "постройка";
    await tx.stateEvent.create({ data: { stateId: building.stateId, text: `Диверсия: ${breakerLogin} из «${breaker.state.name}» разрушил ${title} в ${building.px}:${building.pz}` } });
    await tx.stateEvent.create({ data: { stateId: breaker.stateId, text: `${breakerLogin} разрушил ${title} «${building.state.name}» в ${building.px}:${building.pz}` } });
  });
  return { ok: true };
}
