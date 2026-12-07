import { randomBytes } from "node:crypto";
import { db } from "./db";
import { audit } from "./audit";
import { CONFIG } from "./config";
import {
  drawGiveaway,
  GiveawayError,
  grantGamePrize,
  hasGamePrize,
  parsePlaces,
  placeFor,
  placeLabel,
  placeOrder,
  type Place,
} from "./giveaways";
import {
  answerCallback,
  botUsername,
  channelLink,
  escapeHtml,
  isSubscribed,
  sendMessage,
  sendPhotoPost,
  sendWithButtons,
  type InlineButton,
} from "./telegram";

/**
 * Розыгрыш в Telegram через бота сервера.
 *
 * Пост в каналах ведёт кнопкой в личку бота, а не нажатием прямо под постом:
 * так каждый участник запускает бота, и бот потом может написать победителю.
 * Иначе приз вне игры (нож, подписка) пришлось бы раздавать через «напишите
 * нам», а писать первыми победители не любят.
 *
 * Подписка проверяется дважды — при участии и при розыгрыше: подписался,
 * нажал «участвую» и отписался — места не получит, его пропускают в порядке
 * сида. Аккаунт сайта для участия не нужен: игровые призы ждут привязки и
 * выдаются сами в момент /link.
 */

const START_PREFIX = "gw_";

export function shortCode(id: string): string {
  return id.slice(-8);
}

export function joinLink(giveawayId: string): string {
  return `https://t.me/${botUsername()}?start=${START_PREFIX}${shortCode(giveawayId)}`;
}

function channelsOf(giveaway: { channels: string | null }): string[] {
  return (giveaway.channels ?? "").split(",").map((item) => item.trim()).filter(Boolean);
}

async function byCode(code: string) {
  const list = await db.giveaway.findMany({ where: { telegram: true }, orderBy: { startsAt: "desc" }, take: 50 });
  return list.find((giveaway) => shortCode(giveaway.id) === code) ?? null;
}

/** Кнопки «подписаться» на каждый канал и «я подписался» — проверка заново. */
function subscribeKeyboard(giveawayId: string, channels: string[]): InlineButton[][] {
  const rows: InlineButton[][] = channels
    .map((channel) => ({ channel, url: channelLink(channel) }))
    .filter((item): item is { channel: string; url: string } => Boolean(item.url))
    .map((item) => [{ text: `📢 ${item.channel}`, url: item.url }]);
  rows.push([{ text: "✅ Я подписался — проверить", callback_data: `gw:${shortCode(giveawayId)}` }]);
  return rows;
}

type Sender = { id: string; username?: string; firstName?: string };

/**
 * Участие: и из /start по ссылке поста, и с кнопки «я подписался».
 * Возвращает, что ответить человеку.
 */
async function join(code: string, sender: Sender): Promise<{ text: string; keyboard?: InlineButton[][]; ok: boolean }> {
  const giveaway = await byCode(code);
  if (!giveaway) return { ok: false, text: "Такого розыгрыша нет — проверьте ссылку." };
  if (giveaway.status !== "active" || (giveaway.endsAt && giveaway.endsAt < new Date())) {
    return { ok: false, text: `Розыгрыш «${escapeHtml(giveaway.title)}» уже закрыт.` };
  }

  const existing = await db.tgGiveawayEntry.findUnique({
    where: { giveawayId_telegramId: { giveawayId: giveaway.id, telegramId: sender.id } },
  });
  if (existing) {
    const number = await db.tgGiveawayEntry.count({ where: { giveawayId: giveaway.id, createdAt: { lte: existing.createdAt } } });
    return { ok: true, text: `Вы уже участвуете в «${escapeHtml(giveaway.title)}». Ваш номер — <b>${number}</b>. Не отписывайтесь от каналов до итогов!` };
  }

  const channels = channelsOf(giveaway);
  const missing: string[] = [];
  for (const channel of channels) {
    if (!(await isSubscribed(channel, sender.id))) missing.push(channel);
  }
  if (missing.length) {
    return {
      ok: false,
      text: [
        `Чтобы участвовать в «${escapeHtml(giveaway.title)}», подпишитесь:`,
        ...missing.map((channel) => `• ${escapeHtml(channel)}`),
        "",
        "Потом нажмите «Я подписался».",
      ].join("\n"),
      keyboard: subscribeKeyboard(giveaway.id, missing),
    };
  }

  // upsert, а не create: два нажатия подряд не должны падать на уникальности.
  const entry = await db.tgGiveawayEntry.upsert({
    where: { giveawayId_telegramId: { giveawayId: giveaway.id, telegramId: sender.id } },
    update: {},
    create: {
      giveawayId: giveaway.id,
      telegramId: sender.id,
      username: sender.username?.slice(0, 64) ?? null,
      firstName: sender.firstName?.slice(0, 64) ?? null,
    },
  });
  const number = await db.tgGiveawayEntry.count({ where: { giveawayId: giveaway.id, createdAt: { lte: entry.createdAt } } });
  const places = parsePlaces(giveaway.places) ?? [];
  const linked = await db.telegramAccount.findUnique({ where: { telegramId: sender.id } });
  return {
    ok: true,
    text: [
      `🎉 Вы участвуете в «${escapeHtml(giveaway.title)}»! Ваш номер — <b>${number}</b>.`,
      "",
      ...places.map((place) => `${placeLabel(place)} — ${escapeHtml(place.prize)}`),
      "",
      "Не отписывайтесь от каналов до итогов: при розыгрыше подписку проверим ещё раз.",
      ...(linked
        ? []
        : [
            "",
            `Игровые призы (VC, привилегии, пропуск) приходят на аккаунт ${CONFIG.siteUrl.replace(/^https?:\/\//, "")}. Аккаунт можно привязать и после итогов: в игре <code>/tg</code>, код — сюда.`,
          ]),
    ].join("\n"),
  };
}

/** /start gw_XXXX из поста в канале. */
export async function startFromPost(chatId: string, sender: Sender, argument: string): Promise<boolean> {
  if (!argument.startsWith(START_PREFIX)) return false;
  const result = await join(argument.slice(START_PREFIX.length), sender);
  if (result.keyboard) await sendWithButtons(chatId, result.text, result.keyboard);
  else await sendMessage(chatId, result.text);
  return true;
}

/** Кнопка «Я подписался». */
export async function handleCallback(callbackId: string, chatId: string | null, sender: Sender, data: string): Promise<boolean> {
  if (!data.startsWith("gw:")) return false;
  const result = await join(data.slice(3), sender);
  await answerCallback(callbackId, result.ok ? "Готово — вы участвуете!" : "Подписка пока не видна", !result.ok);
  if (chatId) {
    if (result.keyboard) await sendWithButtons(chatId, result.text, result.keyboard);
    else await sendMessage(chatId, result.text);
  }
  return true;
}

// ───────────────────────────── пост в каналах ──────────────────────────────

function postCaption(giveaway: { title: string; description: string | null; places: string | null }): string {
  if (giveaway.description?.trim()) return escapeHtml(giveaway.description.trim()).slice(0, 1000);
  const places = parsePlaces(giveaway.places) ?? [];
  return [
    `🎁 <b>${escapeHtml(giveaway.title)}</b>`,
    "",
    ...places.map((place) => `${placeLabel(place)} — ${escapeHtml(place.prize)}`),
    "",
    "Подпишитесь на каналы и нажмите «Участвовать» 👇",
  ].join("\n").slice(0, 1000);
}

/** Публикация анонса с кнопкой во все каналы розыгрыша. */
export async function publishPosts(giveawayId: string, adminId: string) {
  const giveaway = await db.giveaway.findUnique({ where: { id: giveawayId } });
  if (!giveaway?.telegram) throw new GiveawayError("Это не розыгрыш в Telegram");
  if (giveaway.status !== "active") throw new GiveawayError("Розыгрыш уже завершён");
  const keyboard = [[{ text: "🎁 Участвовать", url: joinLink(giveaway.id) }]];
  const caption = postCaption(giveaway);
  const posted: { chat: string; messageId: number }[] = [];
  const failed: string[] = [];
  for (const channel of channelsOf(giveaway)) {
    const messageId = giveaway.imageUrl
      ? await sendPhotoPost(channel, giveaway.imageUrl, caption, keyboard)
      : await sendWithButtons(channel, caption, keyboard);
    if (messageId) posted.push({ chat: channel, messageId });
    else failed.push(channel);
  }
  await db.giveaway.update({ where: { id: giveaway.id }, data: { posts: JSON.stringify(posted) } });
  await audit({ actorId: adminId, action: "admin.giveaway.publish", meta: { giveawayId, posted: posted.length, failed } });
  return { posted: posted.map((item) => item.chat), failed };
}

// ─────────────────────────────── розыгрыш ──────────────────────────────────

function nameOf(entry: { username: string | null; firstName: string | null; telegramId: string }): string {
  return entry.username ? `@${entry.username}` : entry.firstName || `id${entry.telegramId}`;
}

/**
 * Итоги. Порядок — HMAC сида по паре «розыгрыш:telegram-id», как на сайте.
 * Идём по нему и пропускаем тех, кто отписался: сид публикуется вместе со
 * списком пропущенных, и любой может пересчитать места.
 */
export async function drawTelegram(giveawayId: string, adminId: string) {
  const giveaway = await db.giveaway.findUnique({ where: { id: giveawayId }, include: { tgEntries: true } });
  if (!giveaway?.telegram) throw new GiveawayError("Это не розыгрыш в Telegram");
  if (giveaway.status !== "active") throw new GiveawayError("Розыгрыш уже завершён");
  const places = parsePlaces(giveaway.places);
  if (!places) throw new GiveawayError("У розыгрыша нет призовых мест");
  if (giveaway.tgEntries.length === 0) throw new GiveawayError("Участников пока нет");

  const total = places[places.length - 1].to;
  const seed = randomBytes(16).toString("hex");
  const byId = new Map(giveaway.tgEntries.map((entry) => [entry.telegramId, entry]));
  const order = placeOrder(seed, giveaway.id, [...byId.keys()]);
  const channels = channelsOf(giveaway);
  const winners: string[] = [];
  const skipped: string[] = [];
  for (const telegramId of order) {
    if (winners.length >= total) break;
    let ok = true;
    for (const channel of channels) {
      if (!(await isSubscribed(channel, telegramId))) {
        ok = false;
        break;
      }
    }
    if (ok) winners.push(telegramId);
    else skipped.push(telegramId);
  }
  if (winners.length === 0) throw new GiveawayError("Никто из участников не подписан на все каналы");

  const accounts = await db.telegramAccount.findMany({ where: { telegramId: { in: winners } }, select: { telegramId: true, userId: true } });
  const accountOf = new Map(accounts.map((row) => [row.telegramId, row.userId]));

  await db.$transaction(async (tx) => {
    const updated = await tx.giveaway.updateMany({
      where: { id: giveaway.id, status: "active" },
      data: {
        status: "finished",
        winnerId: accountOf.get(winners[0]) ?? null,
        drawnAt: new Date(),
        drawSeed: seed,
        drawnFrom: giveaway.tgEntries.length,
      },
    });
    if (updated.count === 0) throw new GiveawayError("Розыгрыш уже завершён");
    for (const [index, telegramId] of winners.entries()) {
      const place = placeFor(places, index + 1)!;
      await tx.giveawayWinner.create({
        data: {
          giveawayId: giveaway.id,
          place: index + 1,
          userId: accountOf.get(telegramId) ?? null,
          telegramId,
          telegramName: nameOf(byId.get(telegramId)!),
          prize: place.prize,
        },
      });
    }
  });

  // Выдача и личные сообщения — после итога, по одному: сбой одного не
  // отменяет места остальных.
  for (const [index, telegramId] of winners.entries()) {
    const n = index + 1;
    const place = placeFor(places, n)!;
    const userId = accountOf.get(telegramId) ?? null;
    try {
      if (userId && hasGamePrize(place)) await grantGamePrize(userId, place, giveaway.id, n);
      const handed = !place.manual && (!hasGamePrize(place) || Boolean(userId));
      if (handed) {
        await db.giveawayWinner.update({
          where: { giveawayId_place: { giveawayId: giveaway.id, place: n } },
          data: { handedOut: true, handedAt: new Date() },
        });
      }
      await sendMessage(telegramId, winnerMessage(giveaway.title, n, place, Boolean(userId)));
    } catch (error) {
      console.error(`Приз ${n} места TG-розыгрыша ${giveaway.id} не выдан`, error);
    }
  }

  await announceResults(giveaway.id);
  await audit({
    actorId: adminId,
    action: "admin.giveaway.draw",
    meta: { giveawayId: giveaway.id, seed, participants: giveaway.tgEntries.length, places: winners.length, skipped: skipped.length },
  });
  return { places: winners.length, participants: giveaway.tgEntries.length, skipped: skipped.length, seed, winner: nameOf(byId.get(winners[0])!) };
}

function winnerMessage(title: string, n: number, place: Place, linked: boolean): string {
  const lines = [`🏆 Поздравляем! Вы заняли <b>${n} место</b> в «${escapeHtml(title)}».`, `Ваш приз: <b>${escapeHtml(place.prize)}</b>`, ""];
  if (place.manual) {
    lines.push(
      "Ответьте сюда одним сообщением, куда передать приз:",
      "• предмет Steam — ссылка на обмен (Steam → Инвентарь → Предложения обмена → «Кто может отправлять мне предложения»);",
      "• подписка — логин аккаунта или как с вами связаться.",
      "Администрация увидит ответ и передаст приз.",
    );
  }
  if (hasGamePrize(place)) {
    lines.push(
      linked
        ? "Игровая часть приза уже на вашем аккаунте сайта."
        : "Игровая часть приза ждёт вас: зайдите на сервер (IP: vanillacraft.click), введите <code>/tg</code> и пришлите сюда код — приз придёт сам в момент привязки.",
    );
  }
  return lines.join("\n");
}

/** Итоги в каналах: места, имена и сид для проверки. */
async function announceResults(giveawayId: string) {
  const giveaway = await db.giveaway.findUniqueOrThrow({
    where: { id: giveawayId },
    include: { winners: { orderBy: { place: "asc" } } },
  });
  const text = [
    `🏆 <b>Итоги: ${escapeHtml(giveaway.title)}</b>`,
    "",
    ...giveaway.winners.map((row) => `${row.place}. ${escapeHtml(row.telegramName ?? "—")} — ${escapeHtml(row.prize)}`),
    "",
    `Участников: ${giveaway.drawnFrom ?? 0}. Сид: <code>${giveaway.drawSeed}</code>`,
    "Победители получили сообщение от бота.",
  ].join("\n").slice(0, 4000);
  for (const channel of channelsOf(giveaway)) await sendMessage(channel, text);
}

/** Розыгрыш любого вида: панель и команда бота зовут одну функцию. */
export async function drawAny(giveawayId: string, adminId: string) {
  const giveaway = await db.giveaway.findUnique({ where: { id: giveawayId }, select: { telegram: true } });
  if (giveaway?.telegram) {
    const result = await drawTelegram(giveawayId, adminId);
    return { winner: result.winner, participants: result.participants, places: result.places, seed: result.seed };
  }
  const finished = await drawGiveaway({ giveawayId, adminId });
  return {
    winner: finished.winner?.login ?? null,
    participants: finished.drawnFrom,
    places: "placesDrawn" in finished ? Number(finished.placesDrawn) : 1,
    seed: finished.drawSeed,
  };
}

// ───────────────────────── после розыгрыша ─────────────────────────────────

/**
 * Привязал аккаунт — получил всё, что ждало: игровые призы мест, выигранных
 * в Telegram до привязки.
 */
export async function grantPendingFor(telegramId: string, userId: string): Promise<string[]> {
  const pending = await db.giveawayWinner.findMany({
    where: { telegramId, userId: null },
    include: { giveaway: { select: { id: true, title: true, places: true } } },
  });
  const granted: string[] = [];
  for (const row of pending) {
    const place = placeFor(parsePlaces(row.giveaway.places) ?? [], row.place);
    // Условие по userId: null в самом обновлении — двойная привязка не выдаст
    // приз дважды.
    const claimed = await db.giveawayWinner.updateMany({
      where: { id: row.id, userId: null },
      data: { userId, ...(place && !place.manual ? { handedOut: true, handedAt: new Date() } : {}) },
    });
    if (claimed.count === 0 || !place) continue;
    if (hasGamePrize(place)) {
      await grantGamePrize(userId, place, row.giveaway.id, row.place);
      granted.push(`${row.place} место в «${row.giveaway.title}»: ${place.prize}`);
    }
  }
  return granted;
}

/**
 * Обычный текст в личке бота. Если писавший — победитель с призом вне игры
 * и ещё не оставил контакт, сохраняем сообщение как контакт для выдачи.
 */
export async function maybeSaveContact(telegramId: string, text: string): Promise<string | null> {
  const row = await db.giveawayWinner.findFirst({
    where: { telegramId, handedOut: false, contact: null },
    orderBy: { place: "asc" },
    include: { giveaway: { select: { places: true, title: true } } },
  });
  if (!row) return null;
  const place = placeFor(parsePlaces(row.giveaway.places) ?? [], row.place);
  if (!place?.manual) return null;
  await db.giveawayWinner.update({ where: { id: row.id }, data: { contact: text.trim().slice(0, 500) } });
  return `Принято! Передадим приз «${escapeHtml(row.prize)}» сюда:\n<code>${escapeHtml(text.trim().slice(0, 200))}</code>\n\nЕсли ошиблись — напишите ещё раз в поддержку на сайте.`;
}
