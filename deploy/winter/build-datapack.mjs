/**
 * Собирает датапак «Зима» из ванильных определений биомов.
 *
 *   node deploy/winter/build-datapack.mjs <папка с data/minecraft/worldgen/biome>
 *
 * Папку берут из серверного jar той версии, что стоит на сервере: это обычные
 * JSON-файлы внутри META-INF/versions/<версия>/server-<версия>.jar, их можно
 * распаковать любым архиватором — запускать jar не нужно.
 *
 * Почему датапак, а не новая карта со снежными биомами. Новая карта — это вайп:
 * дома, фермы и сундуки игроков остались бы в старом мире. Здесь мир тот же,
 * меняется только климат: каждому тёплому биому ставится температура снежной
 * равнины. Дальше игра всё делает сама — вместо дождя идёт снег, на земле
 * копится снежный покров, у берегов замерзает вода, трава и листва берут
 * зимний оттенок из карты цветов, а новые чанки генерируются уже под снегом.
 * Весной датапак выключается командой, и климат возвращается.
 *
 * Пещерные биомы не трогаем: снег под землёй не идёт, а менять им цвет
 * незачем. Нижний мир и Край — тоже.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = process.argv[2];
if (!source || !fs.existsSync(source)) {
  console.error("Укажите папку с биомами: .../data/minecraft/worldgen/biome");
  process.exit(1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "datapack");

/** Не наземные биомы: пещеры, Нижний мир, Край. */
const SKIP = new Set([
  "lush_caves", "dripstone_caves", "deep_dark", "sulfur_caves",
  "nether_wastes", "crimson_forest", "warped_forest", "soul_sand_valley", "basalt_deltas",
  "the_end", "end_barrens", "end_highlands", "end_midlands", "small_end_islands", "the_void",
]);

/** Температура снежной равнины: ниже 0.15 вместо дождя идёт снег. */
const WINTER_TEMPERATURE = 0.0;
/** Небо снежных биомов — чуть холоднее обычного голубого. */
const WINTER_SKY = "#7fa1ff";

fs.rmSync(path.join(out, "data"), { recursive: true, force: true });
const target = path.join(out, "data", "minecraft", "worldgen", "biome");
fs.mkdirSync(target, { recursive: true });

const changed = [];
for (const file of fs.readdirSync(source).filter((name) => name.endsWith(".json")).sort()) {
  const key = file.slice(0, -5);
  if (SKIP.has(key)) continue;

  const biome = JSON.parse(fs.readFileSync(path.join(source, file), "utf8"));
  // Уже холодные биомы оставляем как есть: у пиков своя, ещё более низкая
  // температура, и поднимать её до нуля значило бы растопить их.
  if (biome.temperature <= WINTER_TEMPERATURE && biome.has_precipitation) continue;

  biome.temperature = Math.min(biome.temperature, WINTER_TEMPERATURE);
  // В пустыне и саванне осадков нет вовсе — без этого снег там так и не пойдёт.
  biome.has_precipitation = true;
  // Пустыню и бесплодные земли с «морозным» модификатором не сравнять: он
  // делает температуру пятнами, а нужен ровный снег.
  delete biome.temperature_modifier;

  biome.attributes = { ...(biome.attributes ?? {}) };
  // Снеговик таял в пустыне; зимой он должен стоять везде.
  delete biome.attributes["minecraft:gameplay/snow_golem_melts"];
  biome.attributes["minecraft:visual/sky_color"] = WINTER_SKY;

  // Свой цвет травы и листвы (болото, бесплодные земли) перебивал бы зимний
  // оттенок из карты цветов — снимаем его.
  if (biome.effects) {
    delete biome.effects.grass_color;
    delete biome.effects.foliage_color;
    delete biome.effects.dry_foliage_color;
    delete biome.effects.grass_color_modifier;
  }

  fs.writeFileSync(path.join(target, file), JSON.stringify(biome, null, 2) + "\n");
  changed.push(key);
}

console.log(`Биомов переведено в зиму: ${changed.length}`);
console.log(changed.join(", "));
