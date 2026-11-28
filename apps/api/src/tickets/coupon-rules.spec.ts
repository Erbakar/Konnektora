import { couponErrors, couponPricing, evaluateCoupon, isValidCouponCode, normalizeCouponCode, type CouponRule } from "./coupon-rules";

describe("28/11 #41 coupon rules", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const base: CouponRule = { status: "active", discountType: "percent", discountPercent: 10, usageCount: 0 };
  const context = { now, unitPrice: 100, quantity: 1, ticketCurrency: "TRY", salesPlatform: "konnektora", userTickets: 0, userOrders: 0 };

  it("normalizes codes ignoring case and Turkish characters", () => {
    expect(normalizeCouponCode("yılbaşı2026")).toBe("YILBASI2026");
    expect(normalizeCouponCode("İNDİRİM")).toBe("INDIRIM");
    expect(normalizeCouponCode("öğrenci-ŞÜÇ")).toBe("OGRENCISUC");
    expect(normalizeCouponCode("indirim")).toBe(normalizeCouponCode("İndırım"));
    expect(isValidCouponCode("AB")).toBe(false);
    expect(isValidCouponCode("YAZ25")).toBe(true);
  });

  it("rounds percent discounts half up to cents", () => {
    expect(couponPricing({ discountType: "percent", discountPercent: 15 }, 33.33, 1, "TRY")).toEqual({ subtotal: 33.33, discount: 5, total: 28.33, currency: "TRY" });
    expect(couponPricing({ discountType: "percent", discountPercent: 12.5 }, 0.99, 3, "TRY")).toEqual({ subtotal: 2.97, discount: 0.37, total: 2.6, currency: "TRY" });
  });

  it("never lets a fixed discount push the total below zero", () => {
    expect(couponPricing({ discountType: "fixed", discountAmount: 500 }, 100, 2, "TRY")).toEqual({ subtotal: 200, discount: 200, total: 0, currency: "TRY" });
    expect(couponPricing({ discountType: "fixed", discountAmount: 50 }, 100, 2, "TRY").total).toBe(150);
  });

  it("makes free-ticket coupons total 0", () => {
    expect(couponPricing({ discountType: "free_ticket" }, 250, 2, "TRY").total).toBe(0);
  });

  it("requires the fixed discount currency to match the ticket currency", () => {
    expect(evaluateCoupon({ ...base, discountType: "fixed", discountAmount: 10, currency: "USD" }, context)).toEqual(expect.objectContaining({ ok: false, code: "currency_mismatch" }));
    expect(evaluateCoupon({ ...base, discountType: "fixed", discountAmount: 10, currency: "TRY" }, context)).toEqual(expect.objectContaining({ ok: true }));
  });

  it("returns the tester's error messages", () => {
    expect(evaluateCoupon(null, context)).toEqual(expect.objectContaining({ message: couponErrors.not_found }));
    expect(evaluateCoupon({ ...base, status: "inactive" }, context)).toEqual(expect.objectContaining({ message: "Kupon kodu bulunamadı." }));
    expect(evaluateCoupon({ ...base, validFrom: new Date("2026-12-02T00:00:00Z") }, context)).toEqual(expect.objectContaining({ message: "Kupon henüz aktif değil." }));
    expect(evaluateCoupon({ ...base, validUntil: new Date("2026-11-30T00:00:00Z") }, context)).toEqual(expect.objectContaining({ message: "Kuponun kullanım süresi dolmuş." }));
    expect(evaluateCoupon({ ...base, totalUsageLimit: 3, usageCount: 3 }, context)).toEqual(expect.objectContaining({ message: "Kupon kullanım limiti dolmuş." }));
    expect(evaluateCoupon(base, { ...context, userOrders: 1, userTickets: 1 })).toEqual(expect.objectContaining({ message: "Bu kuponu daha önce kullandın." }));
    expect(evaluateCoupon({ ...base, minPurchaseAmount: 150 }, context)).toEqual(expect.objectContaining({ message: "Minimum satın alma koşulu karşılanmıyor." }));
    expect(evaluateCoupon({ ...base, minTicketCount: 2 }, context)).toEqual(expect.objectContaining({ message: "Minimum satın alma koşulu karşılanmıyor." }));
  });

  it("accepts the validity window boundaries and minimums when met", () => {
    expect(evaluateCoupon({ ...base, validFrom: now, validUntil: now, minPurchaseAmount: 200, minTicketCount: 2 }, { ...context, quantity: 2 })).toEqual({ ok: true, pricing: { subtotal: 200, discount: 20, total: 180, currency: "TRY" } });
  });

  it("enforces the per-person ticket limit across orders", () => {
    const limited = { ...base, perUserTicketLimit: 4 };
    expect(evaluateCoupon(limited, { ...context, quantity: 3, userTickets: 1, userOrders: 1 }).ok).toBe(true);
    expect(evaluateCoupon(limited, { ...context, quantity: 4, userTickets: 1, userOrders: 1 })).toEqual(expect.objectContaining({ ok: false, code: "per_user_quantity", message: "Bu kuponla en fazla 3 bilet daha alabilirsin." }));
    expect(evaluateCoupon(limited, { ...context, quantity: 1, userTickets: 4, userOrders: 2 })).toEqual(expect.objectContaining({ code: "already_used" }));
  });

  it("only applies to Konnektora online sales", () => {
    expect(evaluateCoupon(base, { ...context, salesPlatform: "door" })).toEqual(expect.objectContaining({ code: "online_only" }));
  });
});
