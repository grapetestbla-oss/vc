import { db } from "@/lib/db";
import { requirePanel } from "@/lib/panel";
import { applyTransaction } from "@/lib/economy";
import { audit, clientIp } from "@/lib/audit";
import { payPartnerShare } from "@/lib/partnershare";
import { fulfilProduct } from "@/lib/payments";

/** Разбор заявки на пополнение. Одобряет и отклоняет только 5 уровень. */
export async function POST(request: Request) {
  const admin = await requirePanel(5, "payments.review");
  if (!admin) return Response.json({ error: "forbidden" }, { status: 403 });

  const { paymentId, action, note } = (await request.json()) as {
    paymentId?: string;
    action?: "approve" | "reject";
    note?: string;
  };
  if (!paymentId) return Response.json({ error: "paymentId required" }, { status: 400 });
  const verdict = action ?? "approve";
  if (verdict !== "approve" && verdict !== "reject") {
    return Response.json({ error: "Неизвестное действие" }, { status: 400 });
  }

  const payment = await db.payment.findUnique({ where: { id: paymentId } });
  if (!payment) return Response.json({ error: "Не найдена" }, { status: 404 });
  if (payment.status !== "pending") {
    return Response.json({ error: "Заявка уже разобрана" }, { status: 409 });
  }
  // Счета касс разбирает сама касса. Одобрение руками означало бы, что VC
  // выдаются до подтверждения оплаты — и выдаются ещё раз, когда придёт
  // уведомление или досверка.
  if (payment.provider !== "manual") {
    return Response.json(
      { error: "Пополнение через кассу подтверждается автоматически" },
      { status: 400 },
    );
  }

  const reviewNote = (note ?? "").trim().slice(0, 500) || null;

  if (verdict === "reject") {
    await db.payment.update({
      where: { id: paymentId },
      data: {
        status: "rejected",
        reviewedById: admin.id,
        reviewedAt: new Date(),
        reviewNote,
      },
    });
    await audit({
      actorId: admin.id,
      action: "admin.payment.reject",
      targetUserId: payment.userId,
      ip: clientIp(request),
      meta: { paymentId, amountRub: payment.amountRub, note: reviewNote },
    });
    return Response.json({ ok: true, status: "rejected" });
  }

  // Статус меняем условно: два администратора не начислят одну заявку дважды.
  const claimed = await db.payment.updateMany({
    where: { id: paymentId, status: "pending" },
    data: {
      status: "paid",
      paidAt: new Date(),
      reviewedById: admin.id,
      reviewedAt: new Date(),
      reviewNote,
    },
  });
  if (claimed.count === 0) {
    return Response.json({ error: "Заявку уже разобрали" }, { status: 409 });
  }

  const balance = payment.vcAmount === 0 ? null : await applyTransaction({
    userId: payment.userId,
    type: "TOPUP",
    amount: payment.vcAmount,
    meta: { paymentId, amountRub: payment.amountRub, confirmedBy: admin.login },
  });
  // Медиапартнёр получает свой процент с пополнения приведённого игрока.
  const share = await payPartnerShare({
    userId: payment.userId,
    creditedVc: payment.vcAmount,
    paymentId: payment.id,
  });
  await fulfilProduct(payment);

  await audit({
    actorId: admin.id,
    action: "admin.payment.confirm",
    targetUserId: payment.userId,
    ip: clientIp(request),
    meta: {
      paymentId,
      vcAmount: payment.vcAmount,
      amountRub: payment.amountRub,
      partnerShare: share,
    },
  });

  return Response.json({ ok: true, status: "paid", balance, partnerShare: share });
}
