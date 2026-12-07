import { createHmac, randomBytes } from "node:crypto";
import { db } from "./db";
import { audit } from "./audit";
import { grantTier } from "./pass";
import { applyTransaction } from "./economy";
import { grantPrivilege, PRIVILEGE_KEYS, type PrivilegeKey } from "./privileges";

export class GiveawayError extends Error {}

export const GIVEAWAY_STATUS_LABEL: Record<string, string> = {
  active: "Идёт",
  finished: "Завершён",
  cancelled: "Отменён",
};

/**
 * Призовое место (или группа мест «с 4 по 6»). Игровая часть — VC, привилегия,
 * ступень пропуска — выдаётся сайтом при розыгрыше. manual — приз вне игры
 * (нож в CS2, подписка): его выдаёт администратор, а победителю сразу
 * открывается обращение, где договариваются о выдаче.
 */
export type Place = {
  from: number;
  to: number;
  prize: string;
  vc?: number;
  privilege?: PrivilegeKey;
  passTier?: number;
  manual?: boolean;
};

/** Больше мест — уже не розыгрыш, а раздача: держим предел, чтобы не ошибиться в форме. */
const MAX_PLACES = 50;

/** Проверка мест: подряд с первого, без дыр и наложений, у каждого — приз. */
export function validatePlaces(raw: unknown): Place[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new GiveawayError("Добавьте хотя бы одно призовое место");
  const places: Place[] = raw.map((item) => {
    const value = (item ?? {}) as Record<string, unknown>;
    const place: Place = {
      from: Math.trunc(Number(value.from)),
      to: Math.trunc(Number(value.to ?? value.from)),
      prize: String(value.prize ?? "").trim().slice(0, 120),
    };
    const vc = Math.trunc(Number(value.vc ?? 0));
    if (vc) place.vc = vc;
    if (value.privilege) place.privilege = String(value.privilege).toUpperCase() as PrivilegeKey;
    const tier = Math.trunc(Number(value.passTier ?? 0));
    if (tier) place.passTier = tier;
    if (value.manual) place.manual = true;
    return place;
  });
  places.sort((a, b) => a.from - b.from);
  let next = 1;
  for (const place of places) {
    if (!Number.isFinite(place.from) || place.from !== next) {
      throw new GiveawayError(`Места идут подряд с первого: ожидалось место ${next}`);
    }
    if (!Number.isFinite(place.to) || place.to < place.from) throw new GiveawayError(`Неверный диапазон мест ${place.from}–${place.to}`);
    if (place.prize.length < 2) throw new GiveawayError(`Укажите приз для мест ${place.from}–${place.to}`);
    if (place.vc !== undefined && (place.vc < 0 || place.vc > 1_000_000)) throw new GiveawayError("VC за место — от 0 до 1 000 000");
    if (place.privilege && !PRIVILEGE_KEYS.includes(place.privilege)) throw new GiveawayError("Привилегия — HERO, PALADIN или KING");
    if (place.passTier !== undefined && (place.passTier < 1 || place.passTier > 3)) throw new GiveawayError("Пропуск — ступень 1, 2 или 3");
    if (!place.vc && !place.privilege && !place.passTier && !place.manual) {
      throw new GiveawayError(`Места ${place.from}–${place.to}: укажите, что выдаёт сайт, или отметьте «выдаю руками»`);
    }
    next = place.to + 1;
  }
  if (next - 1 > MAX_PLACES) throw new GiveawayError(`Не больше ${MAX_PLACES} призовых мест`);
  return places;
}

/** Каналы: «@имя» или числовой id вида -100…, через запятую или пробел. */
export function parseChannels(raw: string): string[] {
  const list = raw.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean).map((item) => {
    const link = item.match(/^(?:https?:\/\/)?t\.me\/([A-Za-z0-9_]{4,})\/?$/);
    return link ? `@${link[1]}` : item;
  });
  for (const item of list) {
    if (!/^@[A-Za-z0-9_]{4,}$/.test(item) && !/^-100\d{5,}$/.test(item)) {
      throw new GiveawayError(`Канал «${item}» — нужен @username или id вида -100…`);
    }
  }
  return [...new Set(list)];
}

export function parsePlaces(raw: string | null | undefined): Place[] | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) && value.length ? (value as Place[]) : null;
  } catch {
    return null;
  }
}

export function placeFor(places: Place[], n: number): Place | undefined {
  return places.find((place) => n >= place.from && n <= place.to);
}

/** «1», «2–3» — подпись места на странице. */
export function placeLabel(place: Place): string {
  return place.from === place.to ? `${place.from}` : `${place.from}–${place.to}`;
}

/**
 * Порядок участников для мест: HMAC сида по паре «розыгрыш:игрок». Сид
 * публикуется после розыгрыша, и любой может пересчитать, кто какое место
 * занял, — порядок записи в участники и прочие случайности ни при чём.
 */
export function placeOrder(seed: string, giveawayId: string, userIds: string[]): string[] {
  return userIds
    .map((userId) => ({ userId, key: createHmac("sha256", seed).update(`${giveawayId}:${userId}`).digest("hex") }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map((row) => row.userId);
}

export function hoursOf(playtimeSec: number): number {
  return Math.floor((playtimeSec / 3600) * 10) / 10;
}

/** Активные розыгрыши: те, что не завершены и не просрочены. */
export function activeGiveaways() {
  return db.giveaway.findMany({
    where: {
      status: "active",
      OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }],
    },
    orderBy: { startsAt: "desc" },
    include: { _count: { select: { entries: true, tgEntries: true } } },
  });
}

export async function createGiveaway(params: {
  adminId: string;
  title: string;
  prize: string;
  description: string;
  requiredHours: number;
  endsAt: Date | null;
  passTier?: number | null;
  places?: unknown;
  telegram?: boolean;
  channels?: string;
  imageUrl?: string;
}) {
  const places = params.places ? validatePlaces(params.places) : null;
  // Розыгрыш в Telegram — только по местам и только с каналами: условие
  // участия там — подписка, а не часы на сервере.
  const channels = params.telegram ? parseChannels(params.channels ?? "") : null;
  if (params.telegram && !places) throw new GiveawayError("Для розыгрыша в Telegram задайте призовые места");
  if (params.telegram && (!channels || channels.length === 0)) throw new GiveawayError("Укажите каналы для подписки: @имя через запятую");
  const imageUrl = params.imageUrl?.trim() || null;
  if (imageUrl && !/^https:\/\/\S+$/.test(imageUrl)) throw new GiveawayError("Картинка — публичная ссылка https://");
  const title = params.title.trim().slice(0, 120);
  // С местами общий приз в карточке — главный: первое место.
  const prize = (params.prize.trim() || places?.[0]?.prize || "").slice(0, 200);
  if (title.length < 3) throw new GiveawayError("Слишком короткое название");
  if (prize.length < 2) throw new GiveawayError("Укажите приз");

  const hours = Math.floor(params.requiredHours);
  if (!Number.isFinite(hours) || hours < 0 || hours > 1000) {
    throw new GiveawayError("Часы от 0 до 1000");
  }
  if (params.endsAt && params.endsAt.getTime() < Date.now()) {
    throw new GiveawayError("Дата окончания уже прошла");
  }

  const giveaway = await db.giveaway.create({
    data: {
      title,
      prize,
      description: params.description.trim().slice(0, 1000) || null,
      requiredHours: hours,
      endsAt: params.endsAt,
      passTier: !places && params.passTier && params.passTier >= 1 && params.passTier <= 3 ? params.passTier : null,
      places: places ? JSON.stringify(places) : null,
      telegram: Boolean(params.telegram),
      channels: channels ? channels.join(",") : null,
      imageUrl: params.telegram ? imageUrl : null,
      createdById: params.adminId,
    },
  });
  await audit({
    actorId: params.adminId,
    action: "admin.giveaway.create",
    meta: { giveawayId: giveaway.id, title, requiredHours: hours },
  });
  return giveaway;
}

/** Участие. Часы проверяются на сервере: кнопка на сайте — только подсказка. */
export async function joinGiveaway(params: { giveawayId: string; userId: string }) {
  const [giveaway, user] = await Promise.all([
    db.giveaway.findUnique({ where: { id: params.giveawayId } }),
    db.user.findUniqueOrThrow({
      where: { id: params.userId },
      select: { playtimeSec: true },
    }),
  ]);

  if (!giveaway) throw new GiveawayError("Розыгрыш не найден");
  if (giveaway.telegram) throw new GiveawayError("В этом розыгрыше участвуют через Telegram-бота");
  if (giveaway.status !== "active") throw new GiveawayError("Розыгрыш уже завершён");
  if (giveaway.endsAt && giveaway.endsAt < new Date()) {
    throw new GiveawayError("Приём заявок закончился");
  }

  const hours = hoursOf(user.playtimeSec);
  if (hours < giveaway.requiredHours) {
    throw new GiveawayError(
      `Нужно ${giveaway.requiredHours} ч на сервере, у вас ${hours} ч`,
    );
  }

  const existing = await db.giveawayEntry.findUnique({
    where: { giveawayId_userId: { giveawayId: giveaway.id, userId: params.userId } },
  });
  if (existing) throw new GiveawayError("Вы уже участвуете");

  await db.giveawayEntry.create({
    data: {
      giveawayId: giveaway.id,
      userId: params.userId,
      hoursAtEntry: Math.floor(hours),
    },
  });

  return giveaway;
}

/**
 * Розыгрыш победителя. Сид генерируется здесь и сохраняется: по нему любой
 * может пересчитать выбор — «рукой» победителя не назначить.
 */
export async function drawGiveaway(params: { giveawayId: string; adminId: string }) {
  const giveaway = await db.giveaway.findUnique({
    where: { id: params.giveawayId },
    include: {
      entries: {
        orderBy: { createdAt: "asc" },
        include: { user: { select: { id: true, login: true, playtimeSec: true } } },
      },
    },
  });
  if (!giveaway) throw new GiveawayError("Розыгрыш не найден");
  if (giveaway.telegram) throw new GiveawayError("Розыгрыш в Telegram разыгрывается через drawTelegram");
  if (giveaway.status !== "active") throw new GiveawayError("Розыгрыш уже завершён");

  // К моменту розыгрыша условие должно выполняться — иначе приз уйдёт тому,
  // кто набрал часы, а потом их «потерял» после обнуления аккаунта.
  const eligible = giveaway.entries.filter(
    (entry) => hoursOf(entry.user.playtimeSec) >= giveaway.requiredHours,
  );
  if (eligible.length === 0) throw new GiveawayError("Нет участников, подходящих по условию");

  const seed = randomBytes(16).toString("hex");
  const places = parsePlaces(giveaway.places);
  if (places) return drawPlaces(giveaway, places, eligible.map((entry) => entry.userId), seed, params.adminId);

  const digest = createHmac("sha256", seed).update(giveaway.id).digest("hex");
  const index = parseInt(digest.slice(0, 12), 16) % eligible.length;
  const winner = eligible[index];

  const finished = await db.giveaway.update({
    where: { id: giveaway.id },
    data: {
      status: "finished",
      winnerId: winner.userId,
      drawnAt: new Date(),
      drawSeed: seed,
      drawnFrom: eligible.length,
    },
    include: { winner: { select: { login: true } } },
  });
  // Ступень пропуска победитель получает сразу: приз выдаёт сайт, а не
  // администратор руками через неделю после розыгрыша.
  if (giveaway.passTier) await grantTier(winner.userId, giveaway.passTier, `giveaway:${giveaway.id}`);
  await audit({
    actorId: params.adminId,
    action: "admin.giveaway.draw",
    targetUserId: winner.userId,
    meta: { giveawayId: giveaway.id, seed, participants: eligible.length },
  });

  return finished;
}

/**
 * Розыгрыш по местам. Сначала фиксируем итог одной транзакцией — места и сид,
 * потом выдаём призы по одному: сбой выдачи одному победителю не должен
 * отменять места остальных, а недовыданное видно в панели и выдаётся руками.
 */
async function drawPlaces(
  giveaway: { id: string; title: string },
  places: Place[],
  eligibleIds: string[],
  seed: string,
  adminId: string,
) {
  const total = places[places.length - 1].to;
  const order = placeOrder(seed, giveaway.id, eligibleIds).slice(0, total);

  const finished = await db.$transaction(async (tx) => {
    const updated = await tx.giveaway.updateMany({
      where: { id: giveaway.id, status: "active" },
      data: { status: "finished", winnerId: order[0], drawnAt: new Date(), drawSeed: seed, drawnFrom: eligibleIds.length },
    });
    // Две вкладки панели нажали «разыграть» разом — второй розыгрыш не нужен.
    if (updated.count === 0) throw new GiveawayError("Розыгрыш уже завершён");
    for (const [index, userId] of order.entries()) {
      const place = placeFor(places, index + 1)!;
      await tx.giveawayWinner.create({ data: { giveawayId: giveaway.id, place: index + 1, userId, prize: place.prize } });
    }
    return tx.giveaway.findUniqueOrThrow({ where: { id: giveaway.id }, include: { winner: { select: { login: true } } } });
  });

  for (const [index, userId] of order.entries()) {
    const n = index + 1;
    const place = placeFor(places, n)!;
    try {
      await grantGamePrize(userId, place, giveaway.id, n);
      let ticketId: string | null = null;
      if (place.manual) {
        // Обращение открываем от имени администрации: победитель видит его в
        // «Поддержке» и отвечает там же — контакты не теряются в личках.
        const ticket = await db.ticket.create({
          data: {
            userId,
            subject: `Приз: ${n} место в «${giveaway.title}»`,
            status: "answered",
            messages: {
              create: {
                authorId: adminId,
                fromStaff: true,
                text: `Поздравляем! Вы заняли ${n} место в розыгрыше «${giveaway.title}». Ваш приз: ${place.prize}.\n\nОтветьте здесь, куда его передать: для предметов Steam — ссылку на обмен (Steam → Инвентарь → Предложения обмена → «Кто может отправлять мне предложения»), для подписок — логин аккаунта или как удобнее связаться. Приз выдаёт администрация вручную.`,
              },
            },
          },
        });
        ticketId = ticket.id;
      }
      await db.giveawayWinner.update({
        where: { giveawayId_place: { giveawayId: giveaway.id, place: n } },
        data: { ticketId, handedOut: !place.manual, handedAt: place.manual ? null : new Date() },
      });
    } catch (error) {
      // Остаётся «не выдано» — администратор увидит это в панели.
      console.error(`Приз ${n} места розыгрыша ${giveaway.id} не выдан`, error);
    }
  }

  await audit({
    actorId: adminId,
    action: "admin.giveaway.draw",
    targetUserId: order[0],
    meta: { giveawayId: giveaway.id, seed, participants: eligibleIds.length, places: order.length },
  });
  // Не «places»: так называется JSON-поле розыгрыша, и одно затёрло бы другое.
  return { ...finished, placesDrawn: order.length };
}

/**
 * Игровая часть приза места: VC, привилегия, ступень пропуска. Общая для
 * розыгрыша на сайте и в Telegram — у второго она срабатывает, когда
 * победитель привяжет аккаунт.
 */
export async function grantGamePrize(userId: string, place: Place, giveawayId: string, n: number) {
  const source = `giveaway:${giveawayId}:${n}`;
  if (place.vc) {
    await applyTransaction({ userId, type: "GIVEAWAY", amount: place.vc, meta: { giveawayId, place: n } });
  }
  if (place.privilege) await grantPrivilege(userId, place.privilege, source);
  if (place.passTier) await grantTier(userId, place.passTier, source);
}

/** Есть ли у места что выдавать в игре. */
export function hasGamePrize(place: Place): boolean {
  return Boolean(place.vc || place.privilege || place.passTier);
}

/** Администратор отметил, что приз вне игры выдан. */
export async function markHandedOut(params: { giveawayId: string; place: number; adminId: string }) {
  const updated = await db.giveawayWinner.updateMany({
    where: { giveawayId: params.giveawayId, place: params.place, handedOut: false },
    data: { handedOut: true, handedAt: new Date() },
  });
  if (updated.count === 0) throw new GiveawayError("Приз уже отмечен выданным или места нет");
  await audit({ actorId: params.adminId, action: "admin.giveaway.handout", meta: { giveawayId: params.giveawayId, place: params.place } });
}

export async function cancelGiveaway(params: { giveawayId: string; adminId: string }) {
  const giveaway = await db.giveaway.findUnique({ where: { id: params.giveawayId } });
  if (!giveaway) throw new GiveawayError("Розыгрыш не найден");
  if (giveaway.status === "finished") throw new GiveawayError("Розыгрыш уже завершён");

  const cancelled = await db.giveaway.update({
    where: { id: giveaway.id },
    data: { status: "cancelled" },
  });
  await audit({
    actorId: params.adminId,
    action: "admin.giveaway.cancel",
    meta: { giveawayId: giveaway.id },
  });
  return cancelled;
}
