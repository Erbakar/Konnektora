import type { CouponDiscountType, EventCoupon, EventCouponInput } from "./api";

// 28/11 #41: kupon formu yardımcıları. Asıl doğrulama ve tutar hesabı sunucudadır.
const turkishMap: Record<string, string> = { ı: "I", i: "I", İ: "I", ş: "S", Ş: "S", ğ: "G", Ğ: "G", ü: "U", Ü: "U", ö: "O", Ö: "O", ç: "C", Ç: "C", â: "A", Â: "A", î: "I", Î: "I", û: "U", Û: "U" };

/** Yazarken küçük harfi büyük harfe çevirir; yalnız A-Z ve 0-9 bırakır (Türkçe harfler karşılığına dönüşür). */
export function formatCouponCode(value: string) {
  return value
    .replace(/[ıiİşŞğĞüÜöÖçÇâÂîÎûÛ]/g, (char) => turkishMap[char] ?? char)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 32);
}

export type CouponFormRow = {
  key: string;
  id?: string;
  name: string;
  code: string;
  description: string;
  status: "active" | "inactive";
  discountType: CouponDiscountType;
  discountPercent: string;
  discountAmount: string;
  currency: string;
  totalUsageLimit: string;
  perUserTicketLimit: string;
  minPurchaseAmount: string;
  minTicketCount: string;
  validFrom: string;
  validUntil: string;
};

export function emptyCouponRow(): CouponFormRow {
  return { key: crypto.randomUUID(), name: "", code: "", description: "", status: "active", discountType: "percent", discountPercent: "", discountAmount: "", currency: "TRY", totalUsageLimit: "", perUserTicketLimit: "", minPurchaseAmount: "", minTicketCount: "", validFrom: "", validUntil: "" };
}

function toLocalInput(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
const text = (value?: number | null) => (value == null ? "" : String(value));

/** Kayıtlı kuponları forma doldurur. Kopyalamada kimlik ve geçerlilik tarihleri boş gelir. */
export function couponRowsFromRecords(coupons: EventCoupon[], mode: "edit" | "copy"): CouponFormRow[] {
  return coupons.map((coupon) => ({
    key: crypto.randomUUID(),
    id: mode === "edit" ? coupon.id : undefined,
    name: coupon.name,
    code: coupon.code,
    description: coupon.description ?? "",
    status: coupon.status,
    discountType: coupon.discountType,
    discountPercent: text(coupon.discountPercent),
    discountAmount: text(coupon.discountAmount),
    currency: coupon.currency ?? "TRY",
    totalUsageLimit: text(coupon.totalUsageLimit),
    perUserTicketLimit: text(coupon.perUserTicketLimit),
    minPurchaseAmount: text(coupon.minPurchaseAmount),
    minTicketCount: text(coupon.minTicketCount),
    validFrom: mode === "edit" ? toLocalInput(coupon.validFrom) : "",
    validUntil: mode === "edit" ? toLocalInput(coupon.validUntil) : "",
  }));
}

export function isBlankCouponRow(row: CouponFormRow) {
  return !row.name.trim() && !row.code.trim() && !row.description.trim() && !row.discountPercent && !row.discountAmount;
}

const optionalNumber = (value: string) => (value.trim() === "" ? undefined : Number(value));
const optionalDate = (value: string) => (value ? new Date(value).toISOString() : undefined);

export function couponRowsToInputs(rows: CouponFormRow[], language: "tr" | "en" = "tr"): { inputs: EventCouponInput[]; error?: string } {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const inputs: EventCouponInput[] = [];
  for (const [index, row] of rows.entries()) {
    if (isBlankCouponRow(row)) continue;
    const label = t(`Kupon ${index + 1}`, `Coupon ${index + 1}`);
    const code = formatCouponCode(row.code);
    if (row.name.trim().length < 2) return { inputs, error: t(`${label}: kupon adını girin.`, `${label}: enter the coupon name.`) };
    if (code.length < 3) return { inputs, error: t(`${label}: kupon kodu en az 3 karakter olmalı (A-Z, 0-9).`, `${label}: the coupon code needs at least 3 characters (A-Z, 0-9).`) };
    if (row.discountType === "percent" && !(Number(row.discountPercent) > 0 && Number(row.discountPercent) <= 100)) return { inputs, error: t(`${label}: indirim yüzdesi 0 ile 100 arasında olmalı.`, `${label}: the discount percentage must be between 0 and 100.`) };
    if (row.discountType === "fixed" && !(Number(row.discountAmount) > 0)) return { inputs, error: t(`${label}: sabit indirim tutarını girin.`, `${label}: enter the fixed discount amount.`) };
    if (row.validFrom && row.validUntil && new Date(row.validUntil) <= new Date(row.validFrom)) return { inputs, error: t(`${label}: geçerlilik bitişi başlangıçtan sonra olmalı.`, `${label}: the validity end must be after the start.`) };
    inputs.push({
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      code,
      description: row.description.trim() || undefined,
      status: row.status,
      discountType: row.discountType,
      discountPercent: row.discountType === "percent" ? Number(row.discountPercent) : undefined,
      discountAmount: row.discountType === "fixed" ? Number(row.discountAmount) : undefined,
      currency: row.discountType === "fixed" ? row.currency : undefined,
      totalUsageLimit: optionalNumber(row.totalUsageLimit),
      perUserTicketLimit: optionalNumber(row.perUserTicketLimit),
      minPurchaseAmount: optionalNumber(row.minPurchaseAmount),
      minTicketCount: optionalNumber(row.minTicketCount),
      validFrom: optionalDate(row.validFrom),
      validUntil: optionalDate(row.validUntil),
    });
  }
  const codes = inputs.map((input) => input.code);
  const duplicate = codes.find((code, index) => codes.indexOf(code) !== index);
  if (duplicate) return { inputs, error: t(`"${duplicate}" kupon kodu birden fazla kuponda kullanılamaz.`, `The coupon code "${duplicate}" can only be used once.`) };
  return { inputs };
}

export function couponDiscountLabel(coupon: Pick<EventCoupon, "discountType" | "discountPercent" | "discountAmount" | "currency">, language: "tr" | "en") {
  if (coupon.discountType === "percent") return `${language === "tr" ? "Yüzdelik indirim" : "Percentage discount"} · %${new Intl.NumberFormat(language === "tr" ? "tr-TR" : "en-GB").format(coupon.discountPercent ?? 0)}`;
  if (coupon.discountType === "fixed") return `${language === "tr" ? "Sabit tutar indirimi" : "Fixed amount discount"} · ${formatMoney(coupon.discountAmount ?? 0, coupon.currency ?? "TRY", language)}`;
  return language === "tr" ? "Ücretsiz bilet" : "Free ticket";
}

export function formatMoney(amount: number, currency: string, language: "tr" | "en") {
  try {
    return new Intl.NumberFormat(language === "tr" ? "tr-TR" : "en-GB", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}
