import { db } from "@/lib/db";
import { serverTokenValid, unauthorized } from "@/lib/mcauth";
import { rewardPendingPromo } from "@/lib/promo";
import { addActiveTime, goalSeconds, rewardVc } from "@/lib/daily";
import { levelFromPlaytime } from "@/lib/levels";
import { grantLevelRewards } from "@/lib/progress";
import { addXp, levelFromXp, PASS_SEASON, xpForActiveSeconds } from "@/lib/pass";

/**
 * Плагин раз в минуту присылает наигранные секунды по онлайн-игрокам и
 * признак, был ли игрок активен. В ответ отдаём то, что рисуется на боковой
 * панели: уровень, баланс и прогресс дневной нормы — плагину незачем ходить за
 * этим отдельным запросом.
 */
export async function POST(request: Request) {
  if (!serverTokenValid(request)) return unauthorized();

  const { entries } = (await request.json()) as {
    entries?: { login: string; seconds: number; active?: boolean; hidden?: boolean }[];
  };
  if (!entries?.length) return Response.json({ updated: 0, players: {} });

  let updated = 0;
  const players: Record<string, unknown> = {};

  for (const entry of entries) {
    if (!entry.login || !Number.isFinite(entry.seconds) || entry.seconds <= 0) continue;
    // Больше 120 секунд за минутный тик быть не может — защита от накрутки.
    const seconds = Math.min(120, Math.floor(entry.seconds));
    // Часы идут всем, а «был в сети» не отмечаем невидимой администрации:
    // счётчик онлайна на сайте считается именно по нему, и скрытый админ не
    // должен в нём светиться.
    const result = await db.user.updateMany({
      where: { login: entry.login },
      data: {
        playtimeSec: { increment: seconds },
        ...(entry.hidden ? {} : { lastSeenAt: new Date() }),
      },
    });
    updated += result.count;

    const player = await db.user.findUnique({
      where: { login: entry.login },
      select: { id: true, balanceVc: true, playtimeSec: true, activeSecToday: true, activeDay: true },
    });
    if (!player) continue;

    // Уровень мог только что дорасти до порога промокода — проверяем.
    await rewardPendingPromo(player.id);
    // И до уровня с наградой за прокачку.
    const levelPayout = await grantLevelRewards(player.id);

    // Афк не засчитываем в норму, но время игры считаем как раньше.
    const daily = entry.active
      ? await addActiveTime(player.id, seconds)
      : {
          activeSec: player.activeDay === new Date().toISOString().slice(0, 10) ? player.activeSecToday : 0,
          goalSec: goalSeconds(),
          rewarded: false,
          justRewarded: false,
          rewardVc: rewardVc(),
        };

    // Опыт пропуска — только за активные секунды, по той же причине, что и
    // норма: оставленный на ночь клиент не должен прокачивать триста уровней.
    const passGain = entry.active ? await addXp(player.id, xpForActiveSeconds(seconds)) : null;
    const passRow = passGain
      ? null
      : await db.passProgress.findUnique({
          where: { userId_seasonKey: { userId: player.id, seasonKey: PASS_SEASON } },
          select: { xp: true },
        });

    const fresh = await db.user.findUnique({
      where: { id: player.id },
      select: { balanceVc: true, playtimeSec: true },
    });

    players[entry.login] = {
      level: levelFromPlaytime(fresh?.playtimeSec ?? player.playtimeSec),
      balanceVc: fresh?.balanceVc ?? player.balanceVc,
      activeSec: daily.activeSec,
      goalSec: daily.goalSec,
      rewarded: daily.rewarded,
      justRewarded: daily.justRewarded,
      rewardVc: daily.rewardVc,
      ...(levelPayout ? { levelPayout } : {}),
      passLevel: passGain?.level ?? levelFromXp(passRow?.xp ?? 0),
      ...(passGain?.leveledUp ? { passLevelUp: passGain.level } : {}),
    };
  }

  return Response.json({ updated, players });
}
