/**
 * Герб государства — геральдический щит из частей, а не загруженная картинка.
 *
 * Картинки пришлось бы модерировать (на щит повесят что угодно) и хранить.
 * Щит из поля, деления, второго цвета и фигуры собирается за полминуты,
 * весит строку в базе и одинаково рисуется на сайте, на карте и в ролике.
 * Модуль без зависимостей от сервера: его импортируют и страница, и редактор.
 */

export type Emblem = { field: string; pattern: string; tincture: string; charge: string };

export const PATTERNS: Record<string, string> = {
  plain: "Без деления",
  pale: "Столб",
  fess: "Пояс",
  "per-pale": "Рассечён",
  "per-fess": "Пересечён",
  bend: "Перевязь",
  cross: "Крест",
  saltire: "Андреевский крест",
  chevron: "Стропило",
  chief: "Глава",
  quarterly: "Четверочастный",
  bordure: "Кайма",
};

/** Фигуры — эмодзи: узнаваемы с первого взгляда и не требуют своих рисунков. */
export const CHARGES = ["", "👑", "⚔️", "🛡", "🦅", "🐺", "🐻", "🦁", "🐉", "🐍", "🌲", "🌾", "⭐", "☀️", "🌙", "❄️", "🔥", "⚓", "⛏", "🏰", "💀", "🌹", "🗝", "⚒"];

/** Цвета — как у красителей в майнкрафте: игрокам привычна эта палитра. */
export const TINCTURES = [
  "#f9fffe", "#9d9d97", "#474f52", "#1d1d21", "#835432", "#b02e26", "#f9801d", "#fed83d",
  "#80c71f", "#5e7c16", "#169c9c", "#3ab3da", "#3c44aa", "#8932b8", "#c74ebd", "#f38baa",
];

export const DEFAULT_EMBLEM: Emblem = { field: "#3c44aa", pattern: "plain", tincture: "#fed83d", charge: "👑" };

const COLOR_RE = /^#[0-9a-f]{6}$/i;

/** Разбор из базы или запроса. Всё непонятное — к значению по умолчанию. */
export function parseEmblem(raw: unknown): Emblem | null {
  if (!raw) return null;
  let value: Partial<Emblem>;
  try {
    value = typeof raw === "string" ? JSON.parse(raw) : (raw as Partial<Emblem>);
  } catch {
    return null;
  }
  return {
    field: COLOR_RE.test(String(value.field)) ? String(value.field) : DEFAULT_EMBLEM.field,
    pattern: String(value.pattern) in PATTERNS ? String(value.pattern) : "plain",
    tincture: COLOR_RE.test(String(value.tincture)) ? String(value.tincture) : DEFAULT_EMBLEM.tincture,
    charge: CHARGES.includes(String(value.charge ?? "")) ? String(value.charge ?? "") : "",
  };
}

/** Строгая проверка для записи: ошибку игрок должен увидеть, а не получить молча «исправленный» герб. */
export function validateEmblem(raw: unknown): Emblem | string {
  const value = (raw ?? {}) as Partial<Emblem>;
  if (!COLOR_RE.test(String(value.field)) || !COLOR_RE.test(String(value.tincture))) return "Цвета герба — в формате #rrggbb";
  if (!(String(value.pattern) in PATTERNS)) return "Неизвестное деление щита";
  if (!CHARGES.includes(String(value.charge ?? ""))) return "Такой фигуры на гербе нет";
  return { field: String(value.field), pattern: String(value.pattern), tincture: String(value.tincture), charge: String(value.charge ?? "") };
}
