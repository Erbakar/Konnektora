import { Prisma } from "@prisma/client";

// 28/11 #41: kupon kuralları ve fiyat hesabı. Tüm doğrulama ve tutar hesabı sunucuda yapılır.
export type CouponDiscountType = "percent" | "fixed" | "free_ticket";
export const COUPON_DISCOUNT_TYPES: CouponDiscountType[] = ["percent", "fixed", "free_ticket"];
export const COUPON_RESERVATION_MINUTES = 15;

export const couponErrors = {
  not_found: "Kupon kodu bulunamadı.",
  expired: "Kuponun kullanım süresi dolmuş.",
  limit_reached: "Kupon kullanım limiti dolmuş.",
  already_used: "Bu kuponu daha önce kullandın.",
  min_not_met: "Minimum satın alma koşulu karşılanmıyor.",
  not_started: "Kupon henüz aktif değil.",
  currency_mismatch: "Bu kupon bu biletin para biriminde geçerli değil.",
  online_only: "Kupon yalnız Konnektora online satış biletlerinde kullanılabilir.",
} as const;
export type CouponErrorCode = keyof typeof couponErrors | "per_user_quantity";

const turkishMap: Record<string, string> = { ı: "I", i: "I", İ: "I", I: "I", ş: "S", Ş: "S", ğ: "G", Ğ: "G", ü: "U", Ü: "U", ö: "O", Ö: "O", ç: "C", Ç: "C", â: "A", Â: "A", î: "I", Î: "I", û: "U", Û: "U" };

/** Büyük/küçük harf ve Türkçe karakter farkını yok sayar; yalnız A-Z ve 0-9 bırakır. */
export function normalizeCouponCode(value: string | null | undefined) {
  return String(value ?? "")
    .replace(/[ıiİIşŞğĞüÜöÖçÇâÂîÎûÛ]/g, (char) => turkishMap[char] ?? char)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function isValidCouponCode(code: string) {
  return /^[A-Z0-9]{3,32}$/.test(code);
}

export type CouponRule = {
  status: string;
  deletedAt?: Date | null;
  discountType: string;
  discountPercent?: Prisma.Decimal.Value | null;
  discountAmount?: Prisma.Decimal.Value | null;
  currency?: string | null;
  totalUsageLimit?: number | null;
  perUserTicketLimit?: number | null;
  minPurchaseAmount?: Prisma.Decimal.Value | null;
  minTicketCount?: number | null;
  validFrom?: Date | null;
  validUntil?: Date | null;
  usageCount: number;
};

export type CouponContext = {
  now: Date;
  unitPrice: Prisma.Decimal.Value;
  quantity: number;
  ticketCurrency: string;
  salesPlatform?: string | null;
  /** Bu kullanıcının bu kuponla daha önce (ödenmiş veya rezerve) aldığı bilet adedi ve sipariş sayısı. */
  userTickets: number;
  userOrders: number;
};

export type CouponPricing = { subtotal: number; discount: number; total: number; currency: string };
export type CouponEvaluation = { ok: true; pricing: CouponPricing } | { ok: false; code: CouponErrorCode; message: string };

const money = (value: Prisma.Decimal.Value) => new Prisma.Decimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);

/** İndirim tutarı: yüzde yarım-yukarı yuvarlanır, sabit tutar ara toplamı aşamaz, ücretsiz bilet tamamını düşer. */
export function couponPricing(coupon: Pick<CouponRule, "discountType" | "discountPercent" | "discountAmount">, unitPrice: Prisma.Decimal.Value, quantity: number, currency: string): CouponPricing {
  const subtotal = money(new Prisma.Decimal(unitPrice).mul(quantity));
  let discount = new Prisma.Decimal(0);
  if (coupon.discountType === "percent") {
    const percent = Prisma.Decimal.min(100, Prisma.Decimal.max(0, new Prisma.Decimal(coupon.discountPercent ?? 0)));
    discount = money(subtotal.mul(percent).div(100));
  } else if (coupon.discountType === "fixed") {
    discount = money(Prisma.Decimal.max(0, new Prisma.Decimal(coupon.discountAmount ?? 0)));
  } else if (coupon.discountType === "free_ticket") {
    discount = subtotal;
  }
  if (discount.gt(subtotal)) discount = subtotal;
  const total = subtotal.minus(discount);
  return { subtotal: subtotal.toNumber(), discount: discount.toNumber(), total: total.isNegative() ? 0 : total.toNumber(), currency };
}

const fail = (code: CouponErrorCode, message?: string): CouponEvaluation => ({ ok: false, code, message: message ?? couponErrors[code as keyof typeof couponErrors] });

export function evaluateCoupon(coupon: CouponRule | null | undefined, context: CouponContext): CouponEvaluation {
  if (!coupon || coupon.deletedAt || coupon.status !== "active" || !COUPON_DISCOUNT_TYPES.includes(coupon.discountType as CouponDiscountType)) return fail("not_found");
  if (context.salesPlatform && context.salesPlatform !== "konnektora") return fail("online_only");
  if (coupon.validFrom && coupon.validFrom > context.now) return fail("not_started");
  if (coupon.validUntil && coupon.validUntil < context.now) return fail("expired");
  if (coupon.totalUsageLimit != null && coupon.usageCount >= coupon.totalUsageLimit) return fail("limit_reached");
  // Kişi başı bilet limiti yoksa kupon kişi başına bir siparişte kullanılabilir.
  if (coupon.perUserTicketLimit == null) {
    if (context.userOrders > 0) return fail("already_used");
  } else {
    const remaining = coupon.perUserTicketLimit - context.userTickets;
    if (remaining <= 0) return fail("already_used");
    if (context.quantity > remaining) return fail("per_user_quantity", `Bu kuponla en fazla ${remaining} bilet ${context.userTickets ? "daha " : ""}alabilirsin.`);
  }
  if (coupon.minTicketCount != null && context.quantity < coupon.minTicketCount) return fail("min_not_met");
  const pricing = couponPricing(coupon, context.unitPrice, context.quantity, context.ticketCurrency);
  if (coupon.minPurchaseAmount != null && new Prisma.Decimal(pricing.subtotal).lt(new Prisma.Decimal(coupon.minPurchaseAmount))) return fail("min_not_met");
  if (coupon.discountType === "fixed" && (coupon.currency ?? "").toUpperCase() !== context.ticketCurrency.toUpperCase()) return fail("currency_mismatch");
  return { ok: true, pricing };
}
