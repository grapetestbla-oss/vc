import type { Prisma } from "@prisma/client";
import { db } from "./db";
import { audit } from "./audit";
import { applyTransaction, InsufficientFunds } from "./economy";
import { levelFromPlaytime } from "./levels";
import { escapeHtml, relayChatId, sendMessage } from "./telegram";
import { parseEmblem, validateEmblem } from "./emblem";
import { build, BUILDINGS, changeRegime, harvest, launchMissile, MapError, parseLocation, regimeOf } from "./map";

function coords(location: string): string | null {
  const at = parseLocation(location);
  return at ? `${Math.round(at.x)} ${Math.round(at.y)} ${Math.round(at.z)}` : null;
}

/**
 * Государства игроков.
 *
 * Приватов на сервере нет и не будет: земля на карте провинций (map.ts) —
 * это влияние и доход, а не защита блоков. Государство держится на людях,
 * казне и дипломатии — это способ договориться и воевать организованно, а не
 * способ запереть кусок карты.
 *
 * Считает и решает сайт. Плагин присылает «игрок X хочет сделать Y» одним
 * маршрутом и показывает ответ словами — правила живут в одном месте, и для
 * сайта и игры они одинаковые.
 */

export type Role = "RULER" | "MINISTER" | "CITIZEN";

export const ROLE_TITLE: Record<Role, string> = {
  RULER: "Правитель",
  MINISTER: "Министр",
  CITIZEN: "Гражданин",
};

/**
 * Основание стоит денег и уровня: государство на каждого твинка превратило бы
 * рейтинг в свалку, а войну — в способ травить новичков с пустых аккаунтов.
 */
export function foundPriceVc(): number {
  const value = Number.parseInt(process.env.STATE_FOUND_VC ?? "", 10);
  return Number.isFinite(value) && value >= 0 ? value : 1000;
}
export const FOUND_MIN_LEVEL = 3;

export class StateError extends Error {}

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

const TAG_RE = /^[A-ZА-ЯЁ0-9]{2,5}$/u;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

// ─────────────────────────────── чтение ───────────────────────────────

function pair(a: string, b: string): { aId: string; bId: string; flipped: boolean } {
  return a < b ? { aId: a, bId: b, flipped: false } : { aId: b, bId: a, flipped: true };
}

export async function membershipOf(userId: string) {
  return db.stateMember.findUnique({ where: { userId }, include: { state: true } });
}

/** Рейтинг: больше людей — выше, при равенстве — богаче казна. */
export async function listStates() {
  const states = await db.state.findMany({
    include: {
      members: { include: { user: { select: { login: true } } } },
    },
  });
  const relations = await db.stateRelation.findMany();
  return states
    .map((state) => {
      const ruler = state.members.find((member) => member.role === "RULER");
      const wars = relations.filter((r) => r.kind === "WAR" && (r.aId === state.id || r.bId === state.id));
      const allies = relations.filter((r) => r.kind === "ALLY" && (r.aId === state.id || r.bId === state.id));
      const warKills = wars.reduce((sum, r) => sum + (r.aId === state.id ? r.killsA : r.killsB), 0);
      return {
        id: state.id,
        name: state.name,
        tag: state.tag,
        color: state.color,
        motto: state.motto,
        emblem: parseEmblem(state.emblem),
        treasuryVc: state.treasuryVc,
        ruler: ruler?.user.login ?? null,
        members: state.members.length,
        wars: wars.length,
        allies: allies.length,
        warKills,
        createdAt: state.createdAt,
      };
    })
    .sort((a, b) => b.members - a.members || b.treasuryVc - a.treasuryVc || a.createdAt.getTime() - b.createdAt.getTime());
}

/** Страница государства: люди, отношения, летопись, а зрителю — его права. */
export async function stateDetails(tag: string, viewerId: string | null) {
  const state = await db.state.findUnique({
    where: { tag: tag.toUpperCase() },
    include: {
      members: {
        include: { user: { select: { login: true } } },
        orderBy: { joinedAt: "asc" },
      },
      invites: { include: { user: { select: { login: true } } }, orderBy: { createdAt: "asc" } },
      events: { orderBy: { createdAt: "desc" }, take: 50 },
      buildings: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!state) return null;

  const [relations, proposals, others, provinces] = await Promise.all([
    db.stateRelation.findMany({ where: { OR: [{ aId: state.id }, { bId: state.id }] } }),
    db.stateProposal.findMany({ where: { OR: [{ fromId: state.id }, { toId: state.id }] } }),
    db.state.findMany({ select: { id: true, tag: true, name: true, color: true } }),
    db.province.count({ where: { ownerId: state.id } }),
  ]);
  const byId = new Map(others.map((other) => [other.id, other]));

  const viewer = viewerId ? state.members.find((member) => member.userId === viewerId) : undefined;
  const viewerRole = (viewer?.role as Role | undefined) ?? null;
  const officer = viewerRole === "RULER" || viewerRole === "MINISTER";
  const viewerInvite = viewerId ? state.invites.find((invite) => invite.userId === viewerId) : undefined;

  const roleOrder: Record<string, number> = { RULER: 0, MINISTER: 1, CITIZEN: 2 };
  return {
    id: state.id,
    name: state.name,
    tag: state.tag,
    color: state.color,
    motto: state.motto,
    emblem: parseEmblem(state.emblem),
    treasuryVc: state.treasuryVc,
    hasCapital: Boolean(state.capital),
    createdAt: state.createdAt,
    regime: state.regime,
    regimeTitle: regimeOf(state.regime).title,
    regimeAbout: regimeOf(state.regime).about,
    provinces,
    // Где стоят постройки — видно только своим: координаты чужих баз сайт не раздаёт.
    buildings: state.buildings.map((building) => ({
      id: building.id,
      title: BUILDINGS[building.kind as keyof typeof BUILDINGS]?.title ?? building.kind,
      name: building.name,
      province: `${building.px}:${building.pz}`,
      at: viewerId && state.members.some((member) => member.userId === viewerId) ? coords(building.location) : null,
    })),
    members: state.members
      .map((member) => ({ login: member.user.login, role: member.role as Role, joinedAt: member.joinedAt }))
      .sort((a, b) => roleOrder[a.role] - roleOrder[b.role] || a.joinedAt.getTime() - b.joinedAt.getTime()),
    relations: relations.map((relation) => {
      const mine = relation.aId === state.id;
      const other = byId.get(mine ? relation.bId : relation.aId);
      return {
        kind: relation.kind as "ALLY" | "WAR",
        tag: other?.tag ?? "?",
        name: other?.name ?? "?",
        color: other?.color ?? "#999999",
        ourKills: mine ? relation.killsA : relation.killsB,
        theirKills: mine ? relation.killsB : relation.killsA,
        since: relation.since,
      };
    }),
    // Входящие предложения видят только правитель и министры: остальным
    // кнопки «принять» всё равно нечего делать.
    incoming: officer
      ? proposals
          .filter((proposal) => proposal.toId === state.id)
          .map((proposal) => ({ kind: proposal.kind, tag: byId.get(proposal.fromId)?.tag ?? "?" }))
      : [],
    outgoing: officer
      ? proposals
          .filter((proposal) => proposal.fromId === state.id)
          .map((proposal) => ({ kind: proposal.kind, tag: byId.get(proposal.toId)?.tag ?? "?" }))
      : [],
    applications: officer
      ? state.invites.filter((invite) => invite.kind === "APPLICATION").map((invite) => invite.user.login)
      : [],
    invited: officer
      ? state.invites.filter((invite) => invite.kind === "INVITE").map((invite) => invite.user.login)
      : [],
    events: state.events.map((event) => ({ text: event.text, at: event.createdAt })),
    others: others.filter((other) => other.id !== state.id).map((other) => ({ tag: other.tag, name: other.name })),
    viewer: {
      role: viewerRole,
      invited: viewerInvite?.kind === "INVITE",
      applied: viewerInvite?.kind === "APPLICATION",
    },
  };
}

/**
 * Всё, что нужно плагину: кто в каком государстве и кто с кем воюет. Плагин
 * держит это в памяти — по нему рисует метку в чате и не даёт союзникам бить
 * друг друга, а спрашивать сайт на каждый удар было бы немыслимо.
 */
export async function statesForPlugin() {
  const [states, relations] = await Promise.all([
    db.state.findMany({
      include: { members: { include: { user: { select: { login: true } } } } },
    }),
    db.stateRelation.findMany(),
  ]);
  return {
    states: states.map((state) => ({
      id: state.id,
      tag: state.tag,
      name: state.name,
      color: state.color,
      capital: state.capital,
      regime: state.regime,
      members: state.members.map((member) => ({ login: member.user.login, role: member.role })),
    })),
    relations: relations.map((relation) => ({ a: relation.aId, b: relation.bId, kind: relation.kind })),
  };
}

// ─────────────────────────────── запись ───────────────────────────────

async function event(tx: Prisma.TransactionClient, stateId: string, text: string) {
  await tx.stateEvent.create({ data: { stateId, text } });
}

/** Громкие события дипломатии — в общий чат Telegram: пусть сервер обсуждает. */
async function announce(text: string) {
  const chat = relayChatId();
  if (!chat) return;
  try {
    await sendMessage(chat, text);
  } catch {
    // Telegram недоступен — событие всё равно записано в летописи.
  }
}

type Actor = { id: string; login: string; playtimeSec: number };

async function actor(userId: string): Promise<Actor> {
  return db.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, login: true, playtimeSec: true } });
}

async function mine(userId: string) {
  const member = await membershipOf(userId);
  if (!member) throw new StateError("Вы не состоите в государстве");
  return member;
}

function requireRole(member: { role: string }, roles: Role[], what: string) {
  if (!roles.includes(member.role as Role)) {
    throw new StateError(`${what} может только ${roles.map((role) => ROLE_TITLE[role].toLowerCase()).join(" или ")}`);
  }
}

async function userByLogin(login: string) {
  const user = await db.user.findFirst({
    where: { login: { equals: String(login ?? "").trim(), mode: "insensitive" } },
    select: { id: true, login: true },
  });
  if (!user) throw new StateError(`Игрок ${login} не найден`);
  return user;
}

async function stateByTag(tag: string) {
  const state = await db.state.findUnique({ where: { tag: String(tag ?? "").trim().toUpperCase() } });
  if (!state) throw new StateError(`Государства [${String(tag ?? "").toUpperCase()}] нет`);
  return state;
}

async function join(tx: Prisma.TransactionClient, stateId: string, user: { id: string; login: string }, how: string) {
  await tx.stateMember.create({ data: { stateId, userId: user.id, role: "CITIZEN" } });
  // Вступил — все прочие приглашения и заявки сгорают: государство одно.
  await tx.stateInvite.deleteMany({ where: { userId: user.id } });
  await event(tx, stateId, `${user.login} ${how}`);
}

/**
 * Одна точка входа для всех действий — и с сайта, и из игры. Возвращает
 * готовый текст: плагин и страница показывают его как есть.
 */
export async function stateAction(
  userId: string,
  action: string,
  args: Record<string, unknown> = {},
): Promise<ActionResult> {
  try {
    const message = await run(await actor(userId), action, args);
    await audit({ actorId: userId, action: `state.${action}`, meta: args as Prisma.InputJsonValue });
    return { ok: true, message };
  } catch (error) {
    if (error instanceof StateError || error instanceof MapError) return { ok: false, message: error.message };
    if (error instanceof InsufficientFunds) return { ok: false, message: "Недостаточно VC" };
    if ((error as { code?: string }).code === "P2002") {
      return { ok: false, message: "Так уже есть — возможно, вы нажали дважды" };
    }
    throw error;
  }
}

async function run(me: Actor, action: string, args: Record<string, unknown>): Promise<string> {
  const text = (key: string) => String(args[key] ?? "").trim();

  switch (action) {
    case "create": {
      if (await membershipOf(me.id)) throw new StateError("Сначала выйдите из своего государства");
      const level = levelFromPlaytime(me.playtimeSec);
      if (level < FOUND_MIN_LEVEL) {
        throw new StateError(`Основать государство можно с ${FOUND_MIN_LEVEL} уровня аккаунта, у вас ${level}`);
      }
      const tag = text("tag").toUpperCase();
      const name = text("name").replace(/\s+/g, " ");
      if (!TAG_RE.test(tag)) throw new StateError("Тег — от 2 до 5 букв или цифр");
      // От двух букв: «Юг» — законное название, а не опечатка.
      if (name.length < 2 || name.length > 24) throw new StateError("Название — от 2 до 24 символов");
      const color = COLOR_RE.test(text("color")) ? text("color") : "#9fe3ff";
      // Герб при основании — по желанию: из игры государство создают без него.
      const emblem = args.emblem ? validateEmblem(args.emblem) : null;
      if (typeof emblem === "string") throw new StateError(emblem);
      const price = foundPriceVc();

      await db.$transaction(async (tx) => {
        if (await tx.state.findUnique({ where: { tag } })) throw new StateError(`Тег [${tag}] занят`);
        if (await tx.state.findUnique({ where: { nameKey: name.toLowerCase() } })) {
          throw new StateError(`Название «${name}» занято`);
        }
        if (price > 0) {
          await applyTransaction({ userId: me.id, type: "STATE", amount: -price, meta: { reason: "state_found", tag }, tx });
        }
        const state = await tx.state.create({
          data: { name, nameKey: name.toLowerCase(), tag, color, motto: text("motto").slice(0, 80), emblem: emblem ? JSON.stringify(emblem) : null },
        });
        await tx.stateMember.create({ data: { stateId: state.id, userId: me.id, role: "RULER" } });
        await tx.stateInvite.deleteMany({ where: { userId: me.id } });
        await event(tx, state.id, `${me.login} основал государство «${name}»`);
      });
      await announce(`🏰 <b>${escapeHtml(me.login)}</b> основал государство «${escapeHtml(name)}» [${escapeHtml(tag)}]`);
      return `Государство «${name}» [${tag}] основано. Вы — правитель.`;
    }

    case "invite": {
      const member = await mine(me.id);
      requireRole(member, ["RULER", "MINISTER"], "Приглашать");
      const target = await userByLogin(text("login"));
      if (await membershipOf(target.id)) throw new StateError(`${target.login} уже состоит в государстве`);
      const existing = await db.stateInvite.findUnique({
        where: { stateId_userId: { stateId: member.stateId, userId: target.id } },
      });
      // Игрок сам просился — приглашение и есть согласие, принимаем сразу.
      if (existing?.kind === "APPLICATION") {
        await db.$transaction((tx) => join(tx, member.stateId, target, `принят по заявке (${me.login})`));
        return `${target.login} принят в государство`;
      }
      await db.stateInvite.create({ data: { stateId: member.stateId, userId: target.id, kind: "INVITE" } });
      return `${target.login} приглашён. Он примет приглашение на сайте или командой /state принять ${member.state.tag}`;
    }

    case "apply": {
      if (await membershipOf(me.id)) throw new StateError("Вы уже состоите в государстве");
      const state = await stateByTag(text("tag"));
      const existing = await db.stateInvite.findUnique({
        where: { stateId_userId: { stateId: state.id, userId: me.id } },
      });
      if (existing?.kind === "INVITE") {
        await db.$transaction((tx) => join(tx, state.id, me, "принял приглашение"));
        return `Вы вступили в «${state.name}»`;
      }
      await db.stateInvite.create({ data: { stateId: state.id, userId: me.id, kind: "APPLICATION" } });
      return `Заявка в «${state.name}» отправлена — её рассмотрят правитель или министры`;
    }

    case "accept": {
      if (await membershipOf(me.id)) throw new StateError("Вы уже состоите в государстве");
      const invites = await db.stateInvite.findMany({
        where: { userId: me.id, kind: "INVITE" },
        include: { state: true },
      });
      const tag = text("tag").toUpperCase();
      const invite = tag ? invites.find((entry) => entry.state.tag === tag) : invites.length === 1 ? invites[0] : undefined;
      if (!invite) {
        throw new StateError(
          invites.length > 1
            ? `Приглашений несколько: ${invites.map((entry) => entry.state.tag).join(", ")}. Укажите тег`
            : "Приглашения нет",
        );
      }
      await db.$transaction((tx) => join(tx, invite.stateId, me, "принял приглашение"));
      return `Вы вступили в «${invite.state.name}»`;
    }

    case "decline": {
      const state = await stateByTag(text("tag"));
      await db.stateInvite.deleteMany({ where: { stateId: state.id, userId: me.id } });
      return `Приглашение в «${state.name}» отклонено`;
    }

    case "approve":
    case "reject": {
      const member = await mine(me.id);
      requireRole(member, ["RULER", "MINISTER"], "Разбирать заявки");
      const target = await userByLogin(text("login"));
      const application = await db.stateInvite.findUnique({
        where: { stateId_userId: { stateId: member.stateId, userId: target.id } },
      });
      if (application?.kind !== "APPLICATION") throw new StateError(`От ${target.login} заявки нет`);
      if (action === "reject") {
        await db.stateInvite.delete({ where: { id: application.id } });
        return `Заявка ${target.login} отклонена`;
      }
      if (await membershipOf(target.id)) {
        await db.stateInvite.delete({ where: { id: application.id } });
        throw new StateError(`${target.login} уже вступил в другое государство`);
      }
      await db.$transaction((tx) => join(tx, member.stateId, target, `принят по заявке (${me.login})`));
      return `${target.login} принят в государство`;
    }

    case "leave": {
      const member = await mine(me.id);
      if (member.role === "RULER") {
        throw new StateError("Правитель не уходит просто так: передайте власть или распустите государство");
      }
      // Из диктатуры просто так не уходят: выкуп идёт в казну.
      const fee = regimeOf(member.state.regime).leaveFee;
      await db.$transaction(async (tx) => {
        if (fee > 0) {
          await applyTransaction({ userId: me.id, type: "STATE", amount: -fee, meta: { reason: "state_leave_fee", tag: member.state.tag }, tx });
          await tx.state.update({ where: { id: member.stateId }, data: { treasuryVc: { increment: fee } } });
        }
        await tx.stateMember.delete({ where: { id: member.id } });
        await event(tx, member.stateId, `${me.login} покинул государство${fee ? ` (выкуп ${fee} VC)` : ""}`);
      });
      return `Вы покинули «${member.state.name}»${fee ? `, выкуп ${fee} VC ушёл в казну` : ""}`;
    }

    case "kick": {
      const member = await mine(me.id);
      requireRole(member, ["RULER", "MINISTER"], "Изгонять");
      const target = await userByLogin(text("login"));
      const victim = await db.stateMember.findUnique({ where: { userId: target.id } });
      if (!victim || victim.stateId !== member.stateId) throw new StateError(`${target.login} не ваш гражданин`);
      if (victim.role === "RULER") throw new StateError("Правителя изгнать нельзя");
      if (victim.role === "MINISTER" && member.role !== "RULER") {
        throw new StateError("Министра может изгнать только правитель");
      }
      await db.$transaction(async (tx) => {
        await tx.stateMember.delete({ where: { id: victim.id } });
        await event(tx, member.stateId, `${target.login} изгнан (${me.login})`);
      });
      return `${target.login} изгнан`;
    }

    case "promote":
    case "demote": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Назначать министров");
      const target = await userByLogin(text("login"));
      const subject = await db.stateMember.findUnique({ where: { userId: target.id } });
      if (!subject || subject.stateId !== member.stateId || subject.role === "RULER") {
        throw new StateError(`${target.login} не ваш гражданин`);
      }
      const role = action === "promote" ? "MINISTER" : "CITIZEN";
      await db.$transaction(async (tx) => {
        await tx.stateMember.update({ where: { id: subject.id }, data: { role } });
        await event(tx, member.stateId, `${target.login} ${action === "promote" ? "назначен министром" : "больше не министр"}`);
      });
      return `${target.login} — ${ROLE_TITLE[role].toLowerCase()}`;
    }

    case "transfer": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Передать власть");
      const target = await userByLogin(text("login"));
      const heir = await db.stateMember.findUnique({ where: { userId: target.id } });
      if (!heir || heir.stateId !== member.stateId || heir.id === member.id) {
        throw new StateError(`${target.login} не ваш гражданин`);
      }
      await db.$transaction(async (tx) => {
        await tx.stateMember.update({ where: { id: heir.id }, data: { role: "RULER" } });
        await tx.stateMember.update({ where: { id: member.id }, data: { role: "MINISTER" } });
        await event(tx, member.stateId, `${me.login} передал власть ${target.login}`);
      });
      return `Теперь правитель — ${target.login}. Вы остаётесь министром`;
    }

    case "disband": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Распустить государство");
      // Казна распущенного государства возвращается правителю: иначе VC
      // граждан просто исчезли бы вместе со строкой.
      const state = member.state;
      await db.$transaction(async (tx) => {
        if (state.treasuryVc > 0) {
          await applyTransaction({
            userId: me.id,
            type: "STATE",
            amount: state.treasuryVc,
            meta: { reason: "state_disband", tag: state.tag },
            tx,
          });
        }
        await tx.stateRelation.deleteMany({ where: { OR: [{ aId: state.id }, { bId: state.id }] } });
        await tx.stateProposal.deleteMany({ where: { OR: [{ fromId: state.id }, { toId: state.id }] } });
        // Провинции ссылаются на государство без внешнего ключа (у ничейной
        // земли владельца нет), поэтому освобождаем их руками.
        await tx.province.updateMany({ where: { ownerId: state.id }, data: { ownerId: null, ownerSince: null } });
        await tx.provinceInfluence.deleteMany({ where: { stateId: state.id } });
        await tx.state.delete({ where: { id: state.id } });
      });
      await announce(`🏚 Государство «${escapeHtml(state.name)}» [${escapeHtml(state.tag)}] распущено`);
      return `Государство «${state.name}» распущено${state.treasuryVc ? `, казна (${state.treasuryVc} VC) — вам` : ""}`;
    }

    case "motto":
    case "color": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], action === "motto" ? "Менять девиз" : "Менять цвет");
      if (action === "color") {
        if (!COLOR_RE.test(text("color"))) throw new StateError("Цвет — в виде #a1b2c3");
        await db.state.update({ where: { id: member.stateId }, data: { color: text("color") } });
        return "Цвет государства изменён";
      }
      await db.state.update({ where: { id: member.stateId }, data: { motto: text("motto").slice(0, 80) } });
      return "Девиз изменён";
    }

    case "emblem": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Менять герб");
      const emblem = validateEmblem(args.emblem);
      if (typeof emblem === "string") throw new StateError(emblem);
      await db.$transaction(async (tx) => {
        await tx.state.update({ where: { id: member.stateId }, data: { emblem: JSON.stringify(emblem) } });
        await event(tx, member.stateId, `${me.login} утвердил новый герб`);
      });
      return "Герб утверждён";
    }

    case "capital": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Назначать столицу");
      const location = text("location");
      // Координаты пишет Java через Double.toString — там бывает и «1.0E7».
      if (!/^[^;]+(;-?[\d.]+(E-?\d+)?){5}$/.test(location)) throw new StateError("Столицу назначают в игре: /state столица");
      await db.$transaction(async (tx) => {
        await tx.state.update({ where: { id: member.stateId }, data: { capital: location } });
        await event(tx, member.stateId, `${me.login} перенёс столицу`);
      });
      return "Столица назначена здесь. Граждане попадут сюда по /state столица";
    }

    case "donate": {
      const member = await mine(me.id);
      const amount = Math.trunc(Number(args.amount));
      if (!Number.isFinite(amount) || amount < 1 || amount > 1_000_000) throw new StateError("Сумма — целое число VC");
      await db.$transaction(async (tx) => {
        await applyTransaction({ userId: me.id, type: "STATE", amount: -amount, meta: { reason: "state_donate", tag: member.state.tag }, tx });
        await tx.state.update({ where: { id: member.stateId }, data: { treasuryVc: { increment: amount } } });
        await event(tx, member.stateId, `${me.login} внёс в казну ${amount} VC`);
      });
      return `В казну внесено ${amount} VC`;
    }

    case "pay": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Платить из казны");
      const target = await userByLogin(text("login"));
      const subject = await db.stateMember.findUnique({ where: { userId: target.id } });
      if (!subject || subject.stateId !== member.stateId) throw new StateError(`${target.login} не ваш гражданин`);
      const amount = Math.trunc(Number(args.amount));
      if (!Number.isFinite(amount) || amount < 1) throw new StateError("Сумма — целое число VC");
      await db.$transaction(async (tx) => {
        // Условие по остатку — в самом обновлении: два платежа разом не уведут
        // казну в минус.
        const taken = await tx.state.updateMany({
          where: { id: member.stateId, treasuryVc: { gte: amount } },
          data: { treasuryVc: { decrement: amount } },
        });
        if (taken.count === 0) throw new StateError("В казне столько нет");
        await applyTransaction({ userId: target.id, type: "STATE", amount, meta: { reason: "state_pay", tag: member.state.tag, by: me.login }, tx });
        await event(tx, member.stateId, `${me.login} выплатил ${target.login} ${amount} VC из казны`);
      });
      return `${target.login} получил ${amount} VC из казны`;
    }

    case "war": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Объявлять войну");
      const enemy = await stateByTag(text("tag"));
      if (enemy.id === member.stateId) throw new StateError("Сами с собой не воюют");
      // Воевать можно при любом составе: государство из одного человека — тоже
      // держава на карте. От травли новичков защищает цена основания и уровень.
      const key = pair(member.stateId, enemy.id);
      const existing = await db.stateRelation.findUnique({ where: { aId_bId: { aId: key.aId, bId: key.bId } } });
      if (existing?.kind === "WAR") throw new StateError("Вы уже воюете");
      if (existing?.kind === "ALLY") throw new StateError("Сначала разорвите союз: /state разрыв " + enemy.tag);
      await db.$transaction(async (tx) => {
        await tx.stateRelation.create({ data: { aId: key.aId, bId: key.bId, kind: "WAR" } });
        await tx.stateProposal.deleteMany({
          where: { OR: [{ fromId: member.stateId, toId: enemy.id }, { fromId: enemy.id, toId: member.stateId }] },
        });
        await event(tx, member.stateId, `Объявлена война государству «${enemy.name}»`);
        await event(tx, enemy.id, `«${member.state.name}» объявило нам войну`);
      });
      await announce(
        `⚔️ «${escapeHtml(member.state.name)}» [${escapeHtml(member.state.tag)}] объявило войну «${escapeHtml(enemy.name)}» [${escapeHtml(enemy.tag)}]`,
      );
      return `Война «${enemy.name}» объявлена`;
    }

    case "peace":
    case "ally": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], action === "ally" ? "Заключать союзы" : "Заключать мир");
      const other = await stateByTag(text("tag"));
      if (other.id === member.stateId) throw new StateError("Это ваше государство");
      const key = pair(member.stateId, other.id);
      const relation = await db.stateRelation.findUnique({ where: { aId_bId: { aId: key.aId, bId: key.bId } } });
      const kind = action === "ally" ? "ALLY" : "PEACE";
      if (kind === "PEACE" && relation?.kind !== "WAR") throw new StateError("Вы не воюете");
      if (kind === "ALLY" && relation?.kind === "ALLY") throw new StateError("Вы уже союзники");
      if (kind === "ALLY" && relation?.kind === "WAR") throw new StateError("Сначала заключите мир");

      // Встречное предложение уже лежит — значит, обе стороны согласны.
      const counter = await db.stateProposal.findUnique({
        where: { fromId_toId_kind: { fromId: other.id, toId: member.stateId, kind } },
      });
      if (!counter) {
        await db.stateProposal.create({ data: { fromId: member.stateId, toId: other.id, kind } });
        return `Предложение ${kind === "ALLY" ? "союза" : "мира"} отправлено «${other.name}». Оно вступит в силу, когда они согласятся`;
      }

      await db.$transaction(async (tx) => {
        await tx.stateProposal.delete({ where: { id: counter.id } });
        if (kind === "ALLY") {
          await tx.stateRelation.create({ data: { aId: key.aId, bId: key.bId, kind: "ALLY" } });
        } else {
          await tx.stateRelation.delete({ where: { id: relation!.id } });
        }
        const word = kind === "ALLY" ? "Заключён союз" : "Заключён мир";
        // Счёт войны пишем обеим сторонам, каждой — со своей точки зрения.
        const ours = relation ? (key.flipped ? relation.killsB : relation.killsA) : 0;
        const theirs = relation ? (key.flipped ? relation.killsA : relation.killsB) : 0;
        const score = (a: number, b: number) => (kind === "PEACE" ? ` (счёт войны ${a}:${b})` : "");
        await event(tx, member.stateId, `${word} с «${other.name}»${score(ours, theirs)}`);
        await event(tx, other.id, `${word} с «${member.state.name}»${score(theirs, ours)}`);
      });
      await announce(
        `${kind === "ALLY" ? "🤝 Союз" : "🕊 Мир"}: «${escapeHtml(member.state.name)}» и «${escapeHtml(other.name)}»`,
      );
      return kind === "ALLY" ? `Союз с «${other.name}» заключён` : `Мир с «${other.name}» заключён`;
    }

    case "break": {
      const member = await mine(me.id);
      requireRole(member, ["RULER"], "Разрывать союзы");
      const other = await stateByTag(text("tag"));
      const key = pair(member.stateId, other.id);
      const relation = await db.stateRelation.findUnique({ where: { aId_bId: { aId: key.aId, bId: key.bId } } });
      if (relation?.kind !== "ALLY") throw new StateError("Вы не союзники");
      await db.$transaction(async (tx) => {
        await tx.stateRelation.delete({ where: { id: relation.id } });
        await event(tx, member.stateId, `Союз с «${other.name}» разорван`);
        await event(tx, other.id, `«${member.state.name}» разорвало союз`);
      });
      return `Союз с «${other.name}» разорван`;
    }

    // Карта: постройки, урожай, строй и ракеты считает map.ts.
    case "build":
      return (await build(await mine(me.id), me.login, text("kind"), text("location"), text("name"))).message;

    case "harvest":
      return harvest(await mine(me.id), me);

    case "regime":
      return changeRegime(await mine(me.id), me.login, text("regime"));

    case "missile":
      return (await launchMissile(await mine(me.id), me.login, Number(args.x), Number(args.z))).message;

    default:
      throw new StateError("Неизвестное действие");
  }
}

/**
 * Убийство в игре. Засчитывается в военный счёт, только если государства
 * убийцы и жертвы воюют: остальное — обычное выживание без приватов, и сайту
 * до него дела нет.
 */
export async function recordKill(killerLogin: string, victimLogin: string): Promise<{ counted: boolean }> {
  const [killer, victim] = await Promise.all([
    db.user.findUnique({ where: { login: killerLogin }, select: { id: true, stateMember: true } }),
    db.user.findUnique({ where: { login: victimLogin }, select: { id: true, stateMember: true } }),
  ]);
  const a = killer?.stateMember?.stateId;
  const b = victim?.stateMember?.stateId;
  if (!a || !b || a === b) return { counted: false };
  const key = pair(a, b);
  const updated = await db.stateRelation.updateMany({
    where: { aId: key.aId, bId: key.bId, kind: "WAR" },
    data: key.flipped ? { killsB: { increment: 1 } } : { killsA: { increment: 1 } },
  });
  return { counted: updated.count > 0 };
}
