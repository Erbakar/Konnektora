import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, User } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { COUPON_RESERVATION_MINUTES, couponErrors, evaluateCoupon, isValidCouponCode, normalizeCouponCode } from "./coupon-rules";
import { EventCouponInputDto } from "./coupons.dto";

type Tx = Prisma.TransactionClient;
type TicketForCoupon = { id: string; eventId: string; price: Prisma.Decimal.Value; currency: string; salesPlatform?: string | null };

function couponError(message: string) {
  return new BadRequestException(message);
}

/** Süresi dolan rezervasyonları (ödemesi tamamlanmamış siparişler) serbest bırakır. */
export async function releaseExpiredCouponReservations(tx: Tx, couponId: string, now = new Date()) {
  const stale = await tx.eventCouponRedemption.findMany({ where: { couponId, status: "reserved", expiresAt: { lt: now } }, select: { id: true } });
  for (const item of stale) await releaseCouponRedemption(tx, item.id, now);
}

/** Ödeme başarısız olduğunda / süresi dolduğunda kupon hakkını geri verir; kayıt silinmez (geçmiş korunur). */
export async function releaseCouponRedemption(tx: Tx, redemptionId: string, now = new Date()) {
  const released = await tx.eventCouponRedemption.updateMany({ where: { id: redemptionId, status: "reserved" }, data: { status: "released", releasedAt: now } });
  if (!released.count) return false;
  const redemption = await tx.eventCouponRedemption.findUnique({ where: { id: redemptionId }, select: { couponId: true } });
  if (redemption) await tx.eventCoupon.updateMany({ where: { id: redemption.couponId, usageCount: { gt: 0 } }, data: { usageCount: { decrement: 1 } } });
  return true;
}

async function couponUsageForUser(tx: Tx | PrismaService, couponId: string, userId: string, now: Date) {
  const usage = await tx.eventCouponRedemption.aggregate({ where: { couponId, userId, OR: [{ status: "redeemed" }, { status: "reserved", OR: [{ expiresAt: null }, { expiresAt: { gte: now } }] }] }, _sum: { quantity: true }, _count: { _all: true } });
  return { userTickets: usage._sum.quantity ?? 0, userOrders: usage._count._all };
}

async function findCoupon(tx: Tx | PrismaService, eventId: string, code: string) {
  const normalized = normalizeCouponCode(code);
  if (!normalized) return null;
  return tx.eventCoupon.findFirst({ where: { eventId, code: normalized, deletedAt: null } });
}

/** Siparişi oluştururken kupon kullanımını rezerve eder; yalnız başarılı ödemeden sonra "redeemed" olur. */
export async function reserveCoupon(tx: Tx, input: { ticket: TicketForCoupon; quantity: number; userId: string; code: string; now?: Date }) {
  const now = input.now ?? new Date();
  const found = await findCoupon(tx, input.ticket.eventId, input.code);
  if (!found) throw couponError(couponErrors.not_found);
  await releaseExpiredCouponReservations(tx, found.id, now);
  const coupon = (await tx.eventCoupon.findUnique({ where: { id: found.id } })) ?? found;
  const evaluation = evaluateCoupon(coupon, { now, unitPrice: input.ticket.price, quantity: input.quantity, ticketCurrency: input.ticket.currency, salesPlatform: input.ticket.salesPlatform, ...(await couponUsageForUser(tx, coupon.id, input.userId, now)) });
  if (!evaluation.ok) throw couponError(evaluation.message);
  const claimed = await tx.eventCoupon.updateMany({ where: { id: coupon.id, status: "active", deletedAt: null, ...(coupon.totalUsageLimit != null ? { usageCount: { lt: coupon.totalUsageLimit } } : {}) }, data: { usageCount: { increment: 1 } } });
  if (!claimed.count) throw couponError(couponErrors.limit_reached);
  const redemption = await tx.eventCouponRedemption.create({ data: { couponId: coupon.id, eventId: input.ticket.eventId, userId: input.userId, ticketTypeId: input.ticket.id, couponCode: coupon.code, couponName: coupon.name, quantity: input.quantity, subtotalAmount: evaluation.pricing.subtotal, discountAmount: evaluation.pricing.discount, totalAmount: evaluation.pricing.total, currency: evaluation.pricing.currency, status: "reserved", reservedAt: now, expiresAt: new Date(now.getTime() + COUPON_RESERVATION_MINUTES * 60_000) } });
  return { redemption, pricing: evaluation.pricing, coupon };
}

export async function redeemCouponReservation(tx: Tx, redemptionId: string, orderId: string, now = new Date()) {
  const redeemed = await tx.eventCouponRedemption.updateMany({ where: { id: redemptionId, status: "reserved" }, data: { status: "redeemed", orderId, redeemedAt: now, expiresAt: null } });
  if (!redeemed.count) throw couponError("Kupon rezervasyonunun süresi doldu. Kuponu yeniden uygulayın.");
}

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Checkout'ta "Uygula": hiçbir kayıt oluşturmadan indirimi hesaplar. */
  async quote(ticketTypeId: string, code: string, quantity: number, user: User) {
    const ticket = await this.prisma.eventTicketType.findUnique({ where: { id: ticketTypeId }, select: { id: true, eventId: true, price: true, currency: true, salesPlatform: true, status: true } });
    if (!ticket || ticket.status !== "active") throw new NotFoundException("Satıştaki bilet bulunamadı.");
    const now = new Date();
    const coupon = await findCoupon(this.prisma, ticket.eventId, code);
    if (!coupon) throw couponError(couponErrors.not_found);
    const staleReservations = await this.prisma.eventCouponRedemption.count({ where: { couponId: coupon.id, status: "reserved", expiresAt: { lt: now } } });
    const evaluation = evaluateCoupon({ ...coupon, usageCount: Math.max(0, coupon.usageCount - staleReservations) }, { now, unitPrice: ticket.price, quantity, ticketCurrency: ticket.currency, salesPlatform: ticket.salesPlatform, ...(await couponUsageForUser(this.prisma, coupon.id, user.id, now)) });
    if (!evaluation.ok) throw couponError(evaluation.message);
    return { couponId: coupon.id, code: coupon.code, name: coupon.name, discountType: coupon.discountType, ...evaluation.pricing };
  }

  async list(eventId: string, actor: User) {
    await this.ensureManager(eventId, actor);
    const [coupons, redemptions] = await Promise.all([
      this.prisma.eventCoupon.findMany({ where: { eventId, deletedAt: null }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] }),
      this.prisma.eventCouponRedemption.findMany({ where: { eventId, status: "redeemed" }, select: { couponId: true, orderId: true, quantity: true, subtotalAmount: true, discountAmount: true, totalAmount: true, currency: true } }),
    ]);
    const paidOrders = new Set((await this.prisma.eventTicketOrder.findMany({ where: { id: { in: redemptions.map((item) => item.orderId).filter((id): id is string => Boolean(id)) }, status: { in: ["paid", "partially_refunded"] } }, select: { id: true } })).map((order) => order.id));
    const counted = redemptions.filter((item) => item.orderId && paidOrders.has(item.orderId));
    const sum = (items: typeof counted, field: "subtotalAmount" | "discountAmount" | "totalAmount") => items.reduce((total, item) => total.plus(item[field]), new Prisma.Decimal(0));
    const byCoupon = (couponId: string) => counted.filter((item) => item.couponId === couponId);
    const subtotal = sum(counted, "subtotalAmount");
    const discount = sum(counted, "discountAmount");
    return {
      coupons: coupons.map((coupon) => ({ ...this.present(coupon), orders: byCoupon(coupon.id).length, ticketsSold: byCoupon(coupon.id).reduce((total, item) => total + item.quantity, 0), discountTotal: sum(byCoupon(coupon.id), "discountAmount").toNumber(), revenue: sum(byCoupon(coupon.id), "totalAmount").toNumber() })),
      summary: {
        orders: counted.length,
        ticketsSold: counted.reduce((total, item) => total + item.quantity, 0),
        subtotal: subtotal.toNumber(),
        discountTotal: discount.toNumber(),
        discountPercent: subtotal.gt(0) ? discount.mul(100).div(subtotal).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toNumber() : 0,
        revenue: sum(counted, "totalAmount").toNumber(),
        currency: counted[0]?.currency ?? null,
        currencies: [...new Set(counted.map((item) => item.currency))],
      },
    };
  }

  /** Formdaki kupon listesini kaydeder; formdan kaldırılan kuponlar geçmiş korunarak arşivlenir. */
  async sync(eventId: string, inputs: EventCouponInputDto[], actor: User) {
    await this.ensureManager(eventId, actor);
    const rows = inputs.map((input, index) => this.data(input, index));
    const codes = rows.map((row) => row.code);
    const duplicate = codes.find((code, index) => codes.indexOf(code) !== index);
    if (duplicate) throw new BadRequestException(`"${duplicate}" kupon kodu birden fazla kuponda kullanılamaz.`);
    const existing = await this.prisma.eventCoupon.findMany({ where: { eventId } });
    await this.prisma.$transaction(async (tx) => {
      const kept = new Set<string>();
      for (const [index, row] of rows.entries()) {
        const byId = inputs[index]!.id ? existing.find((coupon) => coupon.id === inputs[index]!.id) : undefined;
        const byCode = existing.find((coupon) => coupon.code === row.code);
        if (byId && byCode && byCode.id !== byId.id && !byCode.deletedAt) throw new BadRequestException(`"${row.code}" kupon kodu bu etkinlikte zaten kullanılıyor.`);
        // Arşivlenmiş aynı kodlu kupon varsa geçmişiyle birlikte yeniden etkinleştirilir.
        const target = byId && !(byCode && byCode.id !== byId.id) ? byId : byCode;
        if (target) {
          await tx.eventCoupon.update({ where: { id: target.id }, data: { ...row, deletedAt: null } });
          kept.add(target.id);
        } else {
          const created = await tx.eventCoupon.create({ data: { eventId, ...row } });
          kept.add(created.id);
        }
      }
      const removed = existing.filter((coupon) => !coupon.deletedAt && !kept.has(coupon.id)).map((coupon) => coupon.id);
      if (removed.length) await tx.eventCoupon.updateMany({ where: { id: { in: removed } }, data: { deletedAt: new Date(), status: "inactive" } });
    });
    return this.list(eventId, actor);
  }

  private data(input: EventCouponInputDto, sortOrder: number) {
    const code = normalizeCouponCode(input.code);
    if (!isValidCouponCode(code)) throw new BadRequestException("Kupon kodu 3-32 karakter olmalı ve yalnız A-Z harfleri ile 0-9 rakamlarını içermelidir.");
    if (input.discountType === "percent" && !input.discountPercent) throw new BadRequestException(`"${code}" kuponu için indirim yüzdesini girin.`);
    if (input.discountType === "fixed" && (!input.discountAmount || !input.currency)) throw new BadRequestException(`"${code}" kuponu için indirim tutarını ve para birimini girin.`);
    const validFrom = input.validFrom ? new Date(input.validFrom) : null;
    const validUntil = input.validUntil ? new Date(input.validUntil) : null;
    if (validFrom && validUntil && validUntil <= validFrom) throw new BadRequestException(`"${code}" kuponunun geçerlilik bitişi başlangıcından sonra olmalıdır.`);
    return {
      name: input.name.trim(),
      code,
      description: input.description?.trim() || null,
      status: input.status ?? "active",
      discountType: input.discountType,
      discountPercent: input.discountType === "percent" ? input.discountPercent ?? null : null,
      discountAmount: input.discountType === "fixed" ? input.discountAmount ?? null : null,
      currency: input.discountType === "fixed" ? input.currency!.toUpperCase() : null,
      totalUsageLimit: input.totalUsageLimit ?? null,
      perUserTicketLimit: input.perUserTicketLimit ?? null,
      minPurchaseAmount: input.minPurchaseAmount ?? null,
      minTicketCount: input.minTicketCount ?? null,
      validFrom,
      validUntil,
      sortOrder,
    };
  }

  private present(coupon: Prisma.EventCouponGetPayload<object>) {
    return { id: coupon.id, name: coupon.name, code: coupon.code, description: coupon.description, status: coupon.status, discountType: coupon.discountType, discountPercent: coupon.discountPercent == null ? null : Number(coupon.discountPercent), discountAmount: coupon.discountAmount == null ? null : Number(coupon.discountAmount), currency: coupon.currency, totalUsageLimit: coupon.totalUsageLimit, perUserTicketLimit: coupon.perUserTicketLimit, minPurchaseAmount: coupon.minPurchaseAmount == null ? null : Number(coupon.minPurchaseAmount), minTicketCount: coupon.minTicketCount, validFrom: coupon.validFrom, validUntil: coupon.validUntil, usageCount: coupon.usageCount };
  }

  private async ensureManager(eventId: string, actor: User) {
    if (["admin", "super_admin"].includes(actor.role)) return;
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { createdById: true } });
    if (!event) throw new NotFoundException("Etkinlik bulunamadı.");
    if (event.createdById === actor.id) return;
    const manager = await this.prisma.eventParticipant.findFirst({ where: { eventId, userId: actor.id, status: { in: ["accepted", "attended", "not_attending"] }, role: { in: ["organizer", "manager"] } } });
    if (!manager) throw new ForbiddenException("Etkinlik kuponlarını yönetemezsiniz.");
  }
}
