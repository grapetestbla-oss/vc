import { mapState } from "@/lib/map";

export const dynamic = "force-dynamic";

/**
 * Публичная карта для сайта. Точные координаты построек не отдаём: приватов
 * нет, и карта с крестиком над каждой базой стала бы путеводителем для
 * грифера. Постройка видна на карте провинцией, а найти её — уже игра.
 */
export async function GET() {
  const map = await mapState();
  return Response.json({
    ...map,
    buildings: map.buildings.map(({ id, stateId, kind, title, name, px, pz }) => ({ id, stateId, kind, title, name, px, pz })),
  });
}
