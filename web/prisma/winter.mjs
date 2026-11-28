/**
 * Зимняя косметика — награды боевого пропуска.
 *
 * В кейсах не выпадает и за VC не продаётся (`obtainable: false`, без цены):
 * пропуск должен быть единственным местом, где её берут, иначе премиум-ветку
 * обходили бы покупкой предмета напрямую. Правило каталога то же — только то,
 * что видно другим, и ничего, что помогает выживать.
 *
 * Сезон свой, `winter-2026`: после конца пропуска эти предметы больше никто не
 * получит, и это часть их цены.
 */

const WINTER = "winter-2026";

const winter = (item) => ({ seasonKey: WINTER, obtainable: false, ...item });

export const WINTER_COSMETICS = [
  // ───────────────────────────── шлейфы ─────────────────────────────
  winter({
    key: "w_trail_snowfall",
    name: "Снегопад",
    description: "Тихий снег идёт за вами по пятам.",
    kind: "TRAIL",
    rarity: "common",
    payload: { particle: "SNOWFLAKE", count: 4, speed: 0.01 },
  }),
  winter({
    key: "w_trail_frost",
    name: "Иней",
    description: "Там, где вы прошли, воздух ещё долго звенит от холода.",
    kind: "TRAIL",
    rarity: "rare",
    payload: { particle: "WHITE_ASH", count: 8, speed: 0.02 },
  }),
  winter({
    key: "w_trail_sparkler",
    name: "Бенгальский огонь",
    description: "Искры, как от новогодней свечки. Только не гаснут.",
    kind: "TRAIL",
    rarity: "epic",
    payload: { particle: "FIREWORK", count: 3, speed: 0.04 },
  }),
  winter({
    key: "w_trail_starfall",
    name: "Звездопад",
    description: "Над вами падают звёзды. Загадывайте, пока идёте.",
    kind: "TRAIL",
    rarity: "legendary",
    payload: { particle: "END_ROD", count: 5, speed: 0.02, halo: true },
  }),

  // ───────────────────────────── ауры ───────────────────────────────
  winter({
    key: "w_aura_frost",
    name: "Морозное кольцо",
    description: "Снежинки кружат вокруг вас, как вокруг фонаря.",
    kind: "AURA",
    rarity: "rare",
    payload: { particle: "SNOWFLAKE", radius: 1.0, count: 5 },
  }),
  winter({
    key: "w_aura_crystal",
    name: "Хрустальная пыль",
    description: "Ледяные блёстки, которые ловят любой свет.",
    kind: "AURA",
    rarity: "epic",
    payload: { particle: "WAX_OFF", radius: 1.1, count: 5 },
  }),
  winter({
    key: "w_aura_garland",
    name: "Гирлянда",
    description: "Вокруг вас мигают огоньки — ёлка не нужна.",
    kind: "AURA",
    rarity: "epic",
    payload: { particle: "ELECTRIC_SPARK", radius: 1.2, count: 6 },
  }),
  winter({
    key: "w_aura_aurora",
    name: "Северное сияние",
    description: "Зелёные отсветы полярной ночи. Последняя аура премиум-ветки.",
    kind: "AURA",
    rarity: "legendary",
    payload: { particle: "GLOW", radius: 1.3, count: 8 },
  }),

  // ──────────────────────────── питомцы ─────────────────────────────
  winter({
    key: "w_pet_snowfox",
    name: "Белый лисёнок",
    description: "Северный лис, ещё совсем маленький.",
    kind: "PET",
    rarity: "epic",
    payload: { entity: "FOX", name: "Белый лисёнок", variant: "SNOW", baby: true },
  }),
  winter({
    key: "w_pet_goat",
    name: "Козлёнок",
    description: "Горный житель. Скачет следом и никого не бодает.",
    kind: "PET",
    rarity: "rare",
    payload: { entity: "GOAT", name: "Козлёнок", baby: true },
  }),
  winter({
    key: "w_pet_wolf",
    name: "Снежный волчонок",
    description: "Волчонок из заснеженной тайги.",
    kind: "PET",
    rarity: "epic",
    payload: { entity: "WOLF", name: "Снежный волчонок", variant: "SNOWY", baby: true },
  }),
  winter({
    key: "w_pet_polar",
    name: "Медвежонок",
    description: "Белый медвежонок. Самый тёплый спутник этой зимы.",
    kind: "PET",
    rarity: "legendary",
    payload: { entity: "POLAR_BEAR", name: "Умка", baby: true },
  }),

  // ───────────────────────────── шляпы ──────────────────────────────
  winter({
    key: "w_hat_snow",
    name: "Снежная шапка",
    description: "Сугроб на голове. Брони не даёт, зато не тает.",
    kind: "HAT",
    rarity: "common",
    payload: { material: "SNOW_BLOCK" },
  }),
  winter({
    key: "w_hat_tree",
    name: "Ёлочка",
    description: "Маленькая ель, которую не нужно наряжать.",
    kind: "HAT",
    rarity: "rare",
    payload: { material: "SPRUCE_SAPLING" },
  }),
  winter({
    key: "w_hat_bell",
    name: "Колокольчик",
    description: "Тот самый, из песни. Звенит только в воображении.",
    kind: "HAT",
    rarity: "rare",
    payload: { material: "BELL" },
  }),
  winter({
    key: "w_hat_gift",
    name: "Подарок",
    description: "Коробка с бантом. Что внутри — не скажем.",
    kind: "HAT",
    rarity: "epic",
    payload: { material: "RED_SHULKER_BOX" },
  }),
  winter({
    key: "w_hat_ice",
    name: "Ледяная корона",
    description: "Глыба голубого льда, который не тает даже в пустыне.",
    kind: "HAT",
    rarity: "legendary",
    payload: { material: "BLUE_ICE" },
  }),

  // ────────────────────────── эффекты входа ─────────────────────────
  winter({
    key: "w_join_bells",
    name: "Бубенцы",
    description: "Ваш заход слышно по звону, как сани издалека.",
    kind: "JOIN_EFFECT",
    rarity: "rare",
    payload: { sound: "BLOCK_NOTE_BLOCK_CHIME", particle: "SNOWFLAKE" },
  }),
  winter({
    key: "w_join_salute",
    name: "Новогодний салют",
    description: "Залп фейерверка при каждом заходе на сервер.",
    kind: "JOIN_EFFECT",
    rarity: "epic",
    payload: { sound: "ENTITY_FIREWORK_ROCKET_LARGE_BLAST", particle: "FIREWORK" },
  }),
  winter({
    key: "w_join_blizzard",
    name: "Шествие зимы",
    description: "О вашем приходе узнаёт весь сервер: над миром проносится вьюга.",
    kind: "JOIN_EFFECT",
    rarity: "legendary",
    payload: { sound: "ENTITY_PLAYER_HURT_FREEZE", particle: "SNOWFLAKE", global: true },
  }),

  // ─────────────────────────── цвет ника ────────────────────────────
  winter({
    key: "w_color_frost",
    name: "Иней",
    description: "Ник цвета замёрзшего стекла.",
    kind: "NAME_COLOR",
    rarity: "rare",
    payload: { color: "#cfeaff" },
  }),
  winter({
    key: "w_color_ice",
    name: "Лёд",
    description: "Холодный голубой.",
    kind: "NAME_COLOR",
    rarity: "epic",
    payload: { color: "#6fd3ff" },
  }),
  winter({
    key: "w_color_holly",
    name: "Остролист",
    description: "Праздничный красный, как ягоды на венке.",
    kind: "NAME_COLOR",
    rarity: "epic",
    payload: { color: "#e5484d" },
  }),
  winter({
    key: "w_color_aurora",
    name: "Полярная ночь",
    description: "Зелень северного сияния.",
    kind: "NAME_COLOR",
    rarity: "legendary",
    payload: { color: "#5cffb0" },
  }),

  // ───────────────────────────── титулы ─────────────────────────────
  winter({
    key: "w_title_snowball",
    name: "Снежок",
    description: "Первый титул зимы.",
    kind: "TITLE",
    rarity: "common",
    payload: { text: "Снежок", color: "#e8f4ff" },
  }),
  winter({
    key: "w_title_winter",
    name: "Зимний",
    description: "Сразу видно, кто купил пропуск.",
    kind: "TITLE",
    rarity: "rare",
    payload: { text: "Зимний", color: "#9fd8ff" },
  }),
  winter({
    key: "w_title_walrus",
    name: "Морж",
    description: "Для тех, кому мороз нипочём.",
    kind: "TITLE",
    rarity: "rare",
    payload: { text: "Морж", color: "#8fb3c9" },
  }),
  winter({
    key: "w_title_newyear",
    name: "С Новым годом!",
    description: "Праздничный титул: на нём ровно один смысл.",
    kind: "TITLE",
    rarity: "epic",
    payload: { text: "С Новым годом!", color: "#ff5b5b" },
  }),
  winter({
    key: "w_title_polar",
    name: "Полярник",
    description: "Пережил полярную ночь и не замёрз.",
    kind: "TITLE",
    rarity: "epic",
    payload: { text: "Полярник", color: "#7cc4ff" },
  }),
  winter({
    key: "w_title_keeper",
    name: "Хранитель зимы",
    description: "Двести уровней премиум-ветки.",
    kind: "TITLE",
    rarity: "legendary",
    payload: { text: "Хранитель зимы", color: "#b6f0ff" },
  }),
  winter({
    key: "w_title_conqueror",
    name: "Покоритель зимы",
    description: "Все триста уровней пропуска. Бесплатная ветка до конца.",
    kind: "TITLE",
    rarity: "legendary",
    payload: { text: "Покоритель зимы", color: "#f5c451" },
  }),
  winter({
    key: "w_title_frostlord",
    name: "Повелитель стужи",
    description: "Последняя награда премиум-ветки. Таких на сервере будет немного.",
    kind: "TITLE",
    rarity: "legendary",
    payload: { text: "❄ Повелитель стужи ❄", color: "#6fd3ff" },
  }),

  // ─────────────────────────── метка в мире ─────────────────────────
  winter({
    key: "w_mark_chronicle",
    name: "Летопись зимы",
    description: "Ваше имя в летописи сезона — среди тех, кто прошёл пропуск до конца.",
    kind: "WORLD_MARK",
    rarity: "legendary",
    payload: { placement: "chronicle" },
  }),
];
