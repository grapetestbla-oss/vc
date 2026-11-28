import { currentUser } from "@/lib/session";
import { passState } from "@/lib/pass";

/** Состояние пропуска: витрина на сайте. Гость видит награды без прогресса. */
export async function GET() {
  const user = await currentUser();
  return Response.json(await passState(user?.id ?? null));
}
