/**
 * Награды зимнего пропуска: двести пятьдесят уровней, две ветки.
 *
 * Платная ветка открывается ступенями: бронза — уровни 1–50, серебро — 51–100,
 * золото — 101–250. Каждая ступень кончается крупной наградой, чтобы на
 * пятидесятом и сотом уровне был повод взять следующую.
 *
 * Главное в пропуске — реликвии: предметы, которых нет в ванилле (бур 3×3,
 * топор лесоруба, магнит, коньки, вечный фонарь). Каждая есть в обеих ветках,
 * но в платной приходит раньше: бур — на 30 уровне платной и на 60 бесплатной.
 * Купивший получает вещь на месяц раньше, а не вещь, которой у других не будет
 * никогда. Финал на 250 есть в обеих ветках, и платный вдвое богаче.
 *
 * Таблица собирается функцией, а не перечисляется построчно: пятьсот ячеек
 * руками — это пятьсот мест для опечатки. Особые уровни заданы явно, всё
 * между ними заполняется по ритму «каждый пятый — заряды, каждый десятый —
 * кейс», чтобы на каждом уровне было что забрать.
 */

export type ItemStackSpec = {
  material: string;
  amount: number;
  /** Имя предмета в игре. Пусто — обычное название. */
  name?: string;
  lore?: string[];
  /** Ключ зачарования → уровень. Только ванильные уровни: «острота X» не выдаём. */
  enchants?: Record<string, number>;
  /** Цвет кожаной брони, #rrggbb. */
  color?: string;
  /**
   * Реликвия: предмет с механикой плагина. Плагин собирает его сам по ключу —
   * имя, описание и зачарования живут рядом с механикой, а не здесь.
   */
  custom?: string;
};

export type PassReward =
  | { kind: "VC"; amount: number }
  | { kind: "CASE"; caseKey: string; count: number }
  | { kind: "COSMETIC"; key: string }
  | { kind: "CHARGES"; item: string; charges: number }
  | { kind: "ITEM"; label: string; items: ItemStackSpec[] };

export type PassTrack = "FREE" | "PREMIUM";

export type PassLevelRewards = {
  level: number;
  free: PassReward[];
  premium: PassReward[];
  /** Особый уровень: витрина выделяет его крупнее. */
  milestone: boolean;
};

export const PASS_LEVELS = 250;

/** Ступени платной ветки: до какого уровня каждая открывает награды. */
export const PASS_TIERS = [
  { tier: 1, key: "BRONZE", title: "Бронзовый", cap: 50 },
  { tier: 2, key: "SILVER", title: "Серебряный", cap: 100 },
  { tier: 3, key: "GOLD", title: "Золотой", cap: 250 },
] as const;

export function tierCap(tier: number): number {
  return PASS_TIERS.find((entry) => entry.tier === tier)?.cap ?? 0;
}

/**
 * Реликвии. Ключ — тот же, что понимает плагин (`CustomItems`), название —
 * для витрины: плагин называет предмет сам.
 */
export const RELICS: Record<string, { title: string; material: string; about: string }> = {
  skates: { title: "Ледяные коньки", material: "LEATHER_BOOTS", about: "Скорость II на льду и снегу" },
  lumber: { title: "Топор лесоруба", material: "DIAMOND_AXE", about: "Рубит дерево целиком" },
  drill: { title: "Ледяной бур", material: "DIAMOND_PICKAXE", about: "Копает 3×3, с шифтом — как обычно" },
  magnet: { title: "Магнит", material: "LODESTONE", about: "В левой руке притягивает предметы" },
  scroll: { title: "Свиток возврата", material: "PAPER", about: "Пять секунд — и вы на точке возрождения" },
  lantern: { title: "Вечный фонарь", material: "LANTERN", about: "В левой руке освещает всё вокруг" },
  heart: { title: "Сердце зимы", material: "NETHERITE_PICKAXE", about: "Бур 3×3 с автоплавкой руды" },
  totem: { title: "Тотем стужи", material: "TOTEM_OF_UNDYING", about: "Спасает от смерти раз в 6 часов и не тратится" },
  wings: { title: "Вечные крылья", material: "ELYTRA", about: "Элитры, которые не ломаются" },
};

const vc = (amount: number): PassReward => ({ kind: "VC", amount });
const box = (caseKey: string, count = 1): PassReward => ({ kind: "CASE", caseKey, count });
const look = (key: string): PassReward => ({ kind: "COSMETIC", key });
const charges = (item: string, count: number): PassReward => ({ kind: "CHARGES", item, charges: count });
const item = (label: string, ...items: ItemStackSpec[]): PassReward => ({ kind: "ITEM", label, items });

function relic(key: keyof typeof RELICS, amount = 1): PassReward {
  const info = RELICS[key];
  return item(amount > 1 ? `${info.title} ×${amount}` : info.title, {
    material: info.material,
    amount,
    custom: key,
  });
}

const WINTER_LORE = "Зимний пропуск · 2026/27";

/** Именной предмет с отметкой сезона: по ней видно, откуда вещь. */
function named(material: string, name: string, enchants?: Record<string, number>, color?: string): ItemStackSpec {
  return { material, amount: 1, name, lore: [WINTER_LORE], enchants, color };
}

function stack(material: string, amount: number): ItemStackSpec {
  return { material, amount };
}

const MENDING: ItemStackSpec = { material: "ENCHANTED_BOOK", amount: 1, enchants: { mending: 1 } };

const FREE_MILESTONES: Record<number, PassReward[]> = {
  1: [look("w_title_snowball")],
  10: [item("32 стейка", stack("COOKED_BEEF", 32))],
  15: [item("Ледоруб", named("IRON_PICKAXE", "Ледоруб", { efficiency: 3, unbreaking: 2 }))],
  20: [look("w_trail_snowfall")],
  25: [relic("skates")],
  30: [item("3 золотых яблока", stack("GOLDEN_APPLE", 3))],
  35: [
    item(
      "Шуба полярника",
      named("LEATHER_CHESTPLATE", "Шуба полярника", { protection: 3, unbreaking: 2 }, "#eef5ff"),
    ),
  ],
  40: [look("w_hat_snow")],
  45: [relic("lumber")],
  50: [item("Тотем бессмертия", stack("TOTEM_OF_UNDYING", 1))],
  55: [look("w_color_frost")],
  60: [relic("drill")],
  70: [box("legends")],
  75: [
    item(
      "Морозный клинок",
      named("DIAMOND_SWORD", "Морозный клинок", { sharpness: 4, unbreaking: 3, looting: 2 }),
    ),
  ],
  80: [look("w_join_bells")],
  90: [item("64 пузырька опыта", stack("EXPERIENCE_BOTTLE", 64))],
  100: [relic("magnet")],
  105: [look("w_pet_goat")],
  110: [item("Ящик для подарков", named("LIGHT_BLUE_SHULKER_BOX", "Ящик для подарков"))],
  120: [look("w_aura_frost")],
  125: [
    item(
      "Ледяная кирка",
      named("DIAMOND_PICKAXE", "Ледяная кирка", { efficiency: 5, unbreaking: 3, fortune: 3 }),
    ),
  ],
  130: [relic("scroll", 3)],
  140: [item("Книга «Починка»", MENDING)],
  150: [item("Элитры «Крылья метели»", named("ELYTRA", "Крылья метели"))],
  160: [box("legends")],
  170: [relic("lantern")],
  175: [item("Сосулька", named("TRIDENT", "Сосулька", { loyalty: 3, impaling: 4, unbreaking: 3 }))],
  180: [look("w_hat_tree")],
  190: [look("w_title_polar")],
  200: [
    item(
      "Набор кузнеца",
      stack("NETHERITE_UPGRADE_SMITHING_TEMPLATE", 1),
      stack("NETHERITE_INGOT", 1),
    ),
  ],
  210: [item("Зачарованное золотое яблоко", stack("ENCHANTED_GOLDEN_APPLE", 1))],
  220: [look("w_pet_snowfox")],
  225: [item("Книга «Починка»", MENDING)],
  230: [item("2 тотема бессмертия", stack("TOTEM_OF_UNDYING", 2))],
  240: [item("18 алмазов", stack("DIAMOND", 18))],
  // Финал бесплатной ветки: незеритовый бур с автоплавкой — вещь, ради
  // которой стоит заходить каждый день все три месяца.
  250: [relic("heart"), look("w_title_conqueror"), item("Маяк", named("BEACON", "Ледяное сердце"))],
};

const PREMIUM_MILESTONES: Record<number, PassReward[]> = {
  1: [look("w_title_winter"), look("w_trail_frost")],
  2: [vc(100)],
  5: [look("w_hat_bell")],
  10: [relic("skates")],
  12: [box("legends")],
  15: [relic("lumber")],
  18: [look("w_color_holly")],
  20: [
    item(
      "Ёлочный набор",
      stack("SPRUCE_SAPLING", 8),
      stack("LANTERN", 16),
      stack("RED_CANDLE", 16),
      stack("GOLD_BLOCK", 1),
    ),
  ],
  25: [charges("keepinv_token", 1)],
  30: [relic("drill")],
  // Тридцать первый уровень к тридцать первому декабря — тот, кто играет
  // каждый день, дойдёт до него как раз к празднику.
  31: [look("w_title_newyear"), look("w_join_salute")],
  35: [look("w_aura_garland")],
  40: [item("3 бирки", stack("NAME_TAG", 3))],
  45: [look("w_pet_wolf")],
  // Конец бронзы: магнит и два кейса — повод взять серебро.
  50: [relic("magnet"), box("legends", 2)],
  55: [
    item(
      "Шаблоны отделки «Страж» и «Око»",
      stack("WARD_ARMOR_TRIM_SMITHING_TEMPLATE", 1),
      stack("EYE_ARMOR_TRIM_SMITHING_TEMPLATE", 1),
    ),
  ],
  60: [look("w_color_ice")],
  65: [relic("scroll", 5)],
  70: [charges("keepinv_token", 2)],
  75: [look("w_hat_gift")],
  80: [relic("lantern")],
  85: [item("Морозный набор", stack("BLUE_ICE", 32), stack("PACKED_ICE", 64))],
  90: [look("w_trail_sparkler")],
  95: [item("Две пластинки", stack("MUSIC_DISC_OTHERSIDE", 1), stack("MUSIC_DISC_PIGSTEP", 1))],
  // Конец серебра.
  100: [look("w_aura_crystal"), box("legends", 3)],
  110: [look("w_title_walrus")],
  120: [charges("tp_pack", 10)],
  130: [look("w_color_aurora")],
  140: [
    item(
      "Шаблоны отделки «Тишина» и «Шпиль»",
      stack("SILENCE_ARMOR_TRIM_SMITHING_TEMPLATE", 1),
      stack("SPIRE_ARMOR_TRIM_SMITHING_TEMPLATE", 1),
    ),
  ],
  150: [item("Голова дракона", stack("DRAGON_HEAD", 1)), box("legends", 3)],
  160: [look("w_trail_starfall")],
  170: [look("w_title_keeper")],
  180: [vc(300)],
  190: [look("w_hat_ice")],
  200: [look("w_join_blizzard"), box("legends", 5)],
  210: [item("Яйцо нюхача", stack("SNIFFER_EGG", 1))],
  220: [look("w_pet_polar")],
  230: [vc(500)],
  240: [relic("heart")],
  // Финал платной ветки — вдвое богаче бесплатного: неломающиеся элитры,
  // тотем, который не тратится, и всё, что отличает прошедшего пропуск.
  250: [
    relic("wings"),
    relic("totem"),
    look("w_title_frostlord"),
    look("w_aura_aurora"),
    look("w_mark_chronicle"),
  ],
};

const FREE_CASES = ["wild", "zoo", "daily"];
const PREMIUM_CASES = ["legends", "zoo", "wild"];
const CHARGE_ROTATION: [string, number][] = [
  ["tp_pack", 2],
  ["back_pack", 2],
  ["ender_pack", 3],
  ["craft_pack", 3],
];

function freeFiller(level: number): PassReward[] {
  if (level % 10 === 0) return [box(FREE_CASES[(level / 10) % FREE_CASES.length])];
  if (level % 5 === 0) {
    const [key, count] = CHARGE_ROTATION[(level / 5) % CHARGE_ROTATION.length];
    return [charges(key, count)];
  }
  return [vc(10)];
}

function premiumFiller(level: number): PassReward[] {
  if (level % 10 === 0) return [box(PREMIUM_CASES[(level / 10) % PREMIUM_CASES.length])];
  if (level % 5 === 0) return [vc(30)];
  switch (level % 3) {
    case 0:
      return [vc(15)];
    case 1:
      return [box("daily")];
    default: {
      const [key] = CHARGE_ROTATION[level % CHARGE_ROTATION.length];
      return [charges(key, 1)];
    }
  }
}

function build(): PassLevelRewards[] {
  const table: PassLevelRewards[] = [];
  for (let level = 1; level <= PASS_LEVELS; level++) {
    const free = FREE_MILESTONES[level];
    const premium = PREMIUM_MILESTONES[level];
    table.push({
      level,
      free: free ?? freeFiller(level),
      premium: premium ?? premiumFiller(level),
      milestone: Boolean(free || premium),
    });
  }
  return table;
}

export const PASS_REWARDS: PassLevelRewards[] = build();

export function rewardsAt(level: number): PassLevelRewards | undefined {
  return PASS_REWARDS[level - 1];
}

/** Ключи косметики, которые пропуск обещает: прогон сверяет их с каталогом. */
export function passCosmeticKeys(): string[] {
  const keys = new Set<string>();
  for (const row of PASS_REWARDS) {
    for (const reward of [...row.free, ...row.premium]) {
      if (reward.kind === "COSMETIC") keys.add(reward.key);
    }
  }
  return [...keys];
}
