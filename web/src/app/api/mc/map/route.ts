import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { mapState } from "@/lib/map";

/**
 * Карта целиком для плагина: по ней он ставит голограммы над ядрами построек,
 * охраняет ядра от чужих кирок и пишет игроку, чья под ним провинция.
 */
export async function GET(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  return Response.json(await mapState());
}
