import { randomBytes } from "node:crypto";
import { db } from "./db";
import { levelHas } from "./ranks";

/**
 * Telegram-бот сервера.
 *
 * Токен живёт только в переменных окружения: в репозитории его нет и быть не
 * должно — по нему кто угодно управляет ботом. Вебхук закрыт секретом, который
 * Telegram присылает заголовком, иначе на наш адрес мог бы писать любой.
 */

function api(): string {
  return process.env.TELEGRAM_API_URL?.trim() || "https://api.telegram.org";
}

/** Чат, куда пересылается игровой чат. Пусто — пересылка выключена. */
export function relayChatId(): string | null {
  return process.env.TELEGRAM_CHAT_ID?.trim() || null;
}

/**
 * Канал, куда уходят новости. Это не тот чат, что у пересылки игрового чата:
 * там сидят игроки и болтают, а канал — витрина, и мешать их нельзя.
 */
export function channelChatId(): string | null {
  return process.env.TELEGRAM_CHANNEL_ID?.trim() || null;
}

/** Экранирование под parse_mode=HTML: игрок может написать что угодно. */
export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function botToken(): string | null {
  return process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
}

export function botUsername(): string {
  return process.env.TELEGRAM_BOT_USERNAME?.trim() || "VanillaCraftx_bot";
}

/** Секрет вебхука. Пока не задан, обработчик не принимает ничего. */
export function webhookSecret(): string | null {
  return process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null;
}

export async function sendMessage(chatId: string, text: string): Promise<boolean> {
  return (await send(chatId, text)) !== null;
}

/**
 * Отправка с возвратом id сообщения. Он нужен пересылке чата: ответом на это
 * сообщение в Telegram пишут обратно в игру.
 */
export async function send(chatId: string, text: string): Promise<number | null> {
  const token = botToken();
  if (!token) return null;

  const response = await fetch(`${api()}/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    }),
  }).catch(() => null);
  if (!response?.ok) return null;

  const data = (await response.json().catch(() => null)) as
    | { ok?: boolean; result?: { message_id?: number } }
    | null;
  return data?.ok && typeof data.result?.message_id === "number" ? data.result.message_id : null;
}

/**
 * Решение по заявке на вступление в группу.
 *
 * Телеграм даёт вместе с заявкой отдельный чат для личного ответа, поэтому
 * сначала объясняем человеку решение, а потом принимаем или отклоняем: после
 * обработки заявки писать ему уже нельзя.
 */
export async function answerJoinRequest(
  chatId: string,
  userId: string,
  approve: boolean,
): Promise<boolean> {
  const token = botToken();
  if (!token) return false;

  const method = approve ? "approveChatJoinRequest" : "declineChatJoinRequest";
  const response = await fetch(`${api()}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, user_id: userId }),
  }).catch(() => null);

  return response?.ok === true;
}

/** Ссылка, по которой игрок открывает бота с уже вписанным кодом. */
export function linkUrl(code: string): string {
  return `https://t.me/${botUsername()}?start=${code}`;
}

/** Код без похожих символов: его диктуют в игре и переписывают руками. */
function newCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(8);
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

export const LINK_CODE_MINUTES = 15;

/**
 * Выдаёт код привязки. Прежние коды игрока гасим: иначе украденный из чата
 * старый код работал бы наравне со свежим.
 */
export async function issueLinkCode(userId: string) {
  await db.telegramLinkCode.deleteMany({ where: { userId, usedAt: null } });
  return db.telegramLinkCode.create({
    data: {
      code: newCode(),
      userId,
      expiresAt: new Date(Date.now() + LINK_CODE_MINUTES * 60_000),
    },
  });
}

export type LinkResult =
  | { ok: true; login: string }
  | { ok: false; error: "unknown" | "expired" | "taken" | "already" };

/** Привязка по коду. Один Telegram — один аккаунт, и наоборот. */
export async function linkByCode(
  code: string,
  telegram: { id: string; username?: string; firstName?: string },
): Promise<LinkResult> {
  const entry = await db.telegramLinkCode.findUnique({
    where: { code: code.trim().toUpperCase() },
    include: { user: { select: { id: true, login: true } } },
  });
  if (!entry || entry.usedAt) return { ok: false, error: "unknown" };
  if (entry.expiresAt < new Date()) return { ok: false, error: "expired" };

  const occupied = await db.telegramAccount.findUnique({ where: { telegramId: telegram.id } });
  if (occupied && occupied.userId !== entry.userId) return { ok: false, error: "taken" };

  const existing = await db.telegramAccount.findUnique({ where: { userId: entry.userId } });
  if (existing && existing.telegramId !== telegram.id) return { ok: false, error: "already" };

  const fields = {
    telegramId: telegram.id,
    username: telegram.username ?? null,
    firstName: telegram.firstName ?? null,
  };
  await db.telegramAccount.upsert({
    where: { userId: entry.userId },
    create: { userId: entry.userId, ...fields },
    update: fields,
  });
  await db.telegramLinkCode.update({ where: { code: entry.code }, data: { usedAt: new Date() } });

  return { ok: true, login: entry.user.login };
}

/** Аккаунт сайта по Telegram id — с ним бот и работает. */
export async function accountOf(telegramId: string) {
  const link = await db.telegramAccount.findUnique({
    where: { telegramId },
    include: { user: true },
  });
  return link?.user ?? null;
}

/**
 * Право на командование ботом берём из рангов сайта, а не из списка id.
 * Так админку не приходится держать в двух местах, и снятие прав в панели
 * закрывает доступ и в боте.
 */
export async function mayManageGiveaways(userId: string | null, adminLevel: number) {
  if (!userId) return false;
  return levelHas(adminLevel, "giveaways.manage");
}

// ───────────────────────────── вызовы Bot API ──────────────────────────────

export type InlineButton = { text: string; url?: string; callback_data?: string };

/**
 * Любой метод Bot API. Возвращает result или null: бот — витрина, и сбой
 * Telegram не должен ронять запрос сайта, который его вызвал.
 */
export async function callBot<T = unknown>(method: string, body: Record<string, unknown>): Promise<T | null> {
  const token = botToken();
  if (!token) return null;
  const response = await fetch(`${api()}/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!response?.ok) return null;
  const data = (await response.json().catch(() => null)) as { ok?: boolean; result?: T } | null;
  return data?.ok ? (data.result ?? (true as T)) : null;
}

/** Сообщение с кнопками под ним. */
export async function sendWithButtons(chatId: string, text: string, rows: InlineButton[][]): Promise<number | null> {
  const result = await callBot<{ message_id?: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: rows },
  });
  return typeof result?.message_id === "number" ? result.message_id : null;
}

/** Пост с картинкой и кнопками — для анонса в канале. Подпись до 1024 символов. */
export async function sendPhotoPost(chatId: string, photoUrl: string, caption: string, rows: InlineButton[][]): Promise<number | null> {
  const result = await callBot<{ message_id?: number }>("sendPhoto", {
    chat_id: chatId,
    photo: photoUrl,
    caption,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: rows },
  });
  return typeof result?.message_id === "number" ? result.message_id : null;
}

/**
 * Подписан ли человек на канал. Бот должен быть администратором канала —
 * иначе Telegram не отвечает, и это считаем «не подписан», а не «подписан»:
 * ошибка настройки не должна пускать в розыгрыш всех подряд.
 */
export async function isSubscribed(chat: string, telegramId: string): Promise<boolean> {
  const member = await callBot<{ status?: string; is_member?: boolean }>("getChatMember", { chat_id: chat, user_id: telegramId });
  if (!member?.status) return false;
  if (["creator", "administrator", "member"].includes(member.status)) return true;
  return member.status === "restricted" && member.is_member === true;
}

export async function answerCallback(callbackId: string, text: string, alert = false) {
  await callBot("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 200), show_alert: alert });
}

/** Ссылка на канал для кнопки: «@имя» → t.me/имя; у приватных каналов ссылки нет. */
export function channelLink(channel: string): string | null {
  const name = channel.trim().replace(/^@/, "");
  return /^[A-Za-z0-9_]{4,}$/.test(name) ? `https://t.me/${name}` : null;
}
