jest.mock("../notifications/activity-events", () => ({ actorLabel: jest.fn(), isUndiscoverable: jest.fn().mockResolvedValue(false), notifyMembershipInvite: jest.fn() }));
jest.mock("./ticket-pdf", () => ({ createTransferPdf: jest.fn() }));
import { BadRequestException } from "@nestjs/common";
import { CouponsService, releaseCouponRedemption, releaseExpiredCouponReservations, reserveCoupon } from "./coupons.service";
import { TicketsService } from "./tickets.service";

function createPrisma() {
  const coupon = { id: "coupon-1", eventId: "event-1", name: "Yılbaşı", code: "YILBASI", status: "active", discountType: "percent", discountPercent: 20, discountAmount: null, currency: null, totalUsageLimit: 2, perUserTicketLimit: null, minPurchaseAmount: null, minTicketCount: null, validFrom: null, validUntil: null, usageCount: 0, deletedAt: null };
  const prisma: any = {
    eventCoupon: { findFirst: jest.fn().mockResolvedValue(coupon), findUnique: jest.fn().mockResolvedValue(coupon), findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn(), create: jest.fn().mockResolvedValue({ id: "new" }) },
    eventCouponRedemption: { findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn().mockResolvedValue({ couponId: "coupon-1" }), aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: null }, _count: { _all: 0 } }), count: jest.fn().mockResolvedValue(0), create: jest.fn().mockImplementation(({ data }) => ({ id: "redemption-1", ...data })), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    eventTicketType: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    eventTicketOrder: { create: jest.fn().mockImplementation(({ data }) => ({ id: "order-1", ...data, tickets: [{ id: "t1" }] })), aggregate: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    paymentTransaction: { create: jest.fn().mockImplementation(({ data }) => ({ id: "payment-1", ...data })) },
    financialAccount: { upsert: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    curatorAgreement: { findMany: jest.fn().mockResolvedValue([]) },
    eventParticipant: { upsert: jest.fn(), findFirst: jest.fn().mockResolvedValue({ id: "p" }) },
    event: { findUnique: jest.fn().mockResolvedValue({ createdById: "owner-1" }), findFirst: jest.fn() },
  };
  prisma.$transaction = jest.fn((callback) => callback(prisma));
  return { prisma, coupon };
}

const ticket = { id: "type-1", eventId: "event-1", price: 100, currency: "TRY", salesPlatform: "konnektora" };

describe("28/11 #41 coupon reservations", () => {
  it("reserves a coupon use atomically against the total usage limit", async () => {
    const { prisma } = createPrisma();
    const result = await reserveCoupon(prisma, { ticket, quantity: 2, userId: "buyer-1", code: "yılbaşı" });
    expect(prisma.eventCoupon.findFirst).toHaveBeenCalledWith({ where: { eventId: "event-1", code: "YILBASI", deletedAt: null } });
    expect(prisma.eventCoupon.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ usageCount: { lt: 2 } }), data: { usageCount: { increment: 1 } } }));
    expect(result.pricing).toEqual({ subtotal: 200, discount: 40, total: 160, currency: "TRY" });
    expect(prisma.eventCouponRedemption.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: "reserved", couponCode: "YILBASI", discountAmount: 40, totalAmount: 160 }) });
  });

  it("reports the limit as reached when a concurrent order took the last use", async () => {
    const { prisma } = createPrisma();
    prisma.eventCoupon.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(reserveCoupon(prisma, { ticket, quantity: 1, userId: "buyer-1", code: "YILBASI" })).rejects.toThrow("Kupon kullanım limiti dolmuş.");
  });

  it("rejects unknown codes with the not-found message", async () => {
    const { prisma } = createPrisma();
    prisma.eventCoupon.findFirst.mockResolvedValueOnce(null);
    await expect(reserveCoupon(prisma, { ticket, quantity: 1, userId: "buyer-1", code: "YOK" })).rejects.toThrow("Kupon kodu bulunamadı.");
  });

  it("releases a reserved use without deleting the history record", async () => {
    const { prisma } = createPrisma();
    await expect(releaseCouponRedemption(prisma, "redemption-1")).resolves.toBe(true);
    expect(prisma.eventCouponRedemption.updateMany).toHaveBeenCalledWith({ where: { id: "redemption-1", status: "reserved" }, data: expect.objectContaining({ status: "released" }) });
    expect(prisma.eventCoupon.updateMany).toHaveBeenCalledWith({ where: { id: "coupon-1", usageCount: { gt: 0 } }, data: { usageCount: { decrement: 1 } } });
  });

  it("does not release an already redeemed use", async () => {
    const { prisma } = createPrisma();
    prisma.eventCouponRedemption.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(releaseCouponRedemption(prisma, "redemption-1")).resolves.toBe(false);
    expect(prisma.eventCoupon.updateMany).not.toHaveBeenCalled();
  });

  it("frees expired reservations (failed or abandoned payments)", async () => {
    const { prisma } = createPrisma();
    prisma.eventCouponRedemption.findMany.mockResolvedValueOnce([{ id: "stale-1" }]);
    await releaseExpiredCouponReservations(prisma, "coupon-1", new Date());
    expect(prisma.eventCouponRedemption.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "stale-1", status: "reserved" } }));
  });
});

describe("28/11 #41 ticket purchase with coupon", () => {
  const buyer = { id: "buyer-1" } as never;
  const type = { ...ticket, name: "Genel", capacity: 10, soldCount: 0, status: "active", perUserLimit: null, saleStartsAt: null, saleEndsAt: null, event: { id: "event-1", title: "Demo", slug: "demo", status: "published", visibility: "open", createdById: "owner-1", startsAt: new Date(), endsAt: null } };
  function service(prisma: any) { return new TicketsService(prisma, {} as never, {} as never, {} as never, {} as never); }

  it("charges only the discounted total and marks the coupon redeemed", async () => {
    const { prisma } = createPrisma();
    prisma.eventTicketType.findUnique.mockResolvedValue(type);
    const result = await service(prisma).purchase("type-1", 2, buyer, "yilbasi");
    expect(prisma.paymentTransaction.create).toHaveBeenCalledWith({ data: expect.objectContaining({ grossAmount: 160, platformFee: 8, netAmount: 152 }) });
    expect(prisma.eventTicketOrder.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalAmount: 160, unitPrice: 100 }) }));
    expect(prisma.eventCouponRedemption.updateMany).toHaveBeenCalledWith({ where: { id: "redemption-1", status: "reserved" }, data: expect.objectContaining({ status: "redeemed", orderId: "order-1" }) });
    expect(result).toEqual(expect.objectContaining({ subtotalAmount: 200, discountAmount: 40, totalAmount: 160 }));
  });

  it("completes a 0,00 order without creating a payment", async () => {
    const { prisma, coupon } = createPrisma();
    prisma.eventCoupon.findFirst.mockResolvedValue({ ...coupon, discountType: "free_ticket" });
    prisma.eventCoupon.findUnique.mockResolvedValue({ ...coupon, discountType: "free_ticket" });
    prisma.eventTicketType.findUnique.mockResolvedValue(type);
    const previousEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await service(prisma).purchase("type-1", 1, buyer, "YILBASI");
    } finally {
      process.env.NODE_ENV = previousEnv;
    }
    expect(prisma.paymentTransaction.create).not.toHaveBeenCalled();
    expect(prisma.eventTicketOrder.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ totalAmount: 0, paymentId: undefined }) }));
  });

  it("rolls the coupon reservation back with the order when payment crediting fails", async () => {
    const { prisma } = createPrisma();
    prisma.eventTicketType.findUnique.mockResolvedValue(type);
    prisma.financialAccount.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service(prisma).purchase("type-1", 1, buyer, "YILBASI")).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.eventTicketOrder.create).not.toHaveBeenCalled();
    expect(prisma.eventCouponRedemption.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "redeemed" }) }));
  });
});

describe("28/11 #41 coupon management", () => {
  const owner = { id: "owner-1", role: "member" } as never;

  it("normalizes codes on save and archives removed coupons", async () => {
    const { prisma } = createPrisma();
    prisma.eventCoupon.findMany.mockResolvedValueOnce([{ id: "old", code: "ESKI", deletedAt: null }]).mockResolvedValue([]);
    await new CouponsService(prisma).sync("event-1", [{ name: "Öğrenci", code: "öğrenci", discountType: "percent", discountPercent: 15 }], owner);
    expect(prisma.eventCoupon.create).toHaveBeenCalledWith({ data: expect.objectContaining({ code: "OGRENCI", discountPercent: 15, discountAmount: null, validFrom: null }) });
    expect(prisma.eventCoupon.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["old"] } }, data: expect.objectContaining({ status: "inactive" }) });
  });

  it("rejects duplicate codes in one form", async () => {
    const { prisma } = createPrisma();
    await expect(new CouponsService(prisma).sync("event-1", [{ name: "A", code: "yaz", discountType: "free_ticket" }, { name: "B", code: "YAZ", discountType: "free_ticket" }], owner)).rejects.toThrow("birden fazla");
  });

  it("summarizes coupon usage from paid orders only", async () => {
    const { prisma, coupon } = createPrisma();
    prisma.eventCoupon.findMany.mockResolvedValue([coupon]);
    prisma.eventCouponRedemption.findMany.mockResolvedValue([
      { couponId: "coupon-1", orderId: "o1", quantity: 2, subtotalAmount: 200, discountAmount: 40, totalAmount: 160, currency: "TRY" },
      { couponId: "coupon-1", orderId: "o2", quantity: 1, subtotalAmount: 100, discountAmount: 20, totalAmount: 80, currency: "TRY" },
    ]);
    prisma.eventTicketOrder.findMany.mockResolvedValue([{ id: "o1" }]);
    const result = await new CouponsService(prisma).list("event-1", owner);
    expect(result.coupons[0]).toEqual(expect.objectContaining({ orders: 1, ticketsSold: 2, discountTotal: 40, revenue: 160 }));
    expect(result.summary).toEqual(expect.objectContaining({ orders: 1, ticketsSold: 2, discountTotal: 40, discountPercent: 20, revenue: 160, currency: "TRY" }));
  });
});
