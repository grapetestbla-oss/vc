/**
 * Вайп мира: стирает на сайте всё, что привязано к координатам старой карты.
 *
 *   node scripts/world-wipe.mjs            — только показать, что будет стёрто
 *   node scripts/world-wipe.mjs --apply    — стереть
 *
 * Аккаунты, VC, покупки, привилегии, косметика, уровни и государства
 * остаются: вайп обнуляет карту, а не людей. Игроки платили рублями за то, что
 * живёт на сайте, и новая карта не повод это отнимать.
 *
 * Стирается только то, что указывает в старый мир и в новом вело бы в
 * случайное место — в стену, в воздух, под воду:
 *   - точки домов (купленные слоты остаются — дома ставятся заново);
 *   - столицы государств;
 *   - место возврата из деморгана у тех, кто сидит, — их выпустят на спавн.
 *
 * Ловушки X-Ray живут не здесь, а в файле плагина plugins/VanillaCore/xray-traps.yml:
 * его удаляют вместе со старым миром, иначе плагин считал бы ловушками
 * обычный камень на новой карте.
 */
import { Prisma, PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const apply = process.argv.includes("--apply");

async function main() {
  const [homes, legacyHomes, capitals, jails] = await Promise.all([
    db.playerHome.count(),
    db.shopPurchase
      .findMany({ where: { itemKey: "home_point" }, select: { data: true } })
      .then((rows) => rows.filter((row) => row.data !== null).length),
    db.state.count({ where: { capital: { not: null } } }),
    db.punishment.count({ where: { type: "JAIL", active: true, returnLocation: { not: null } } }),
  ]);

  console.log(`Точек домов: ${homes}`);
  console.log(`Старых домов внутри покупки магазина: ${legacyHomes}`);
  console.log(`Столиц государств: ${capitals}`);
  console.log(`Сидящих в деморгане с местом возврата: ${jails}`);

  if (!apply) {
    console.log("\nЭто проверка. Чтобы стереть, запустите с --apply");
    return;
  }

  await db.$transaction([
    db.playerHome.deleteMany({}),
    // До переноса в PlayerHome единственная точка жила в состоянии покупки —
    // без этой строки она «воскресла» бы при первом чтении домов.
    db.shopPurchase.updateMany({ where: { itemKey: "home_point" }, data: { data: Prisma.DbNull } }),
    db.state.updateMany({ data: { capital: null } }),
    db.punishment.updateMany({
      where: { type: "JAIL", active: true },
      data: { returnLocation: null },
    }),
    db.setting.upsert({
      where: { key: "world_wipe" },
      update: { value: { at: Date.now() } },
      create: { key: "world_wipe", value: { at: Date.now() } },
    }),
    db.auditLog.create({
      data: { action: "world.wipe", meta: { homes, legacyHomes, capitals, jails } },
    }),
  ]);
  console.log("\nГотово: координаты старой карты стёрты. Аккаунты и покупки не тронуты.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
