import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { statesForPlugin } from "@/lib/states";

/** Кто в каком государстве и кто с кем воюет — плагин держит это в памяти. */
export async function GET(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();
  return Response.json(await statesForPlugin());
}
