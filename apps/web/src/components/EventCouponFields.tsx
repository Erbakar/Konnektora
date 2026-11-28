import { Plus, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { useLanguage } from "../lib/i18n";
import { emptyCouponRow, formatCouponCode, isBlankCouponRow, type CouponFormRow } from "../lib/coupons";

const couponCurrencies = ["TRY", "USD", "EUR", "GBP", "CAD", "SGD", "AED", "HKD", "INR", "BRL", "KRW", "SAR", "NZD", "ZAR", "CHF", "JPY", "ARS", "AUD"];

/** 28/11 #41: "Adım 7: Promosyonlar & İndirimler" tekrarlanabilir kupon formları. */
export function EventCouponFields({ rows, setRows }: { rows: CouponFormRow[]; setRows: Dispatch<SetStateAction<CouponFormRow[]>> }) {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const optional = <span className="optional-hint"> {t("(opsiyonel)", "(optional)")}</span>;
  const update = (key: string, patch: Partial<CouponFormRow>) => setRows((items) => items.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  return (
    <>
      {rows.map((row, index) => {
        const required = !isBlankCouponRow(row);
        return (
          <fieldset className="ticket-definition coupon-definition" key={row.key} data-testid="coupon-definition">
            <legend>{t("Kupon", "Coupon")} {index + 1}</legend>
            <div className="form-grid">
              <label>
                {t("Kupon adı", "Coupon name")}
                <input maxLength={120} name="couponName" onChange={(event) => update(row.key, { name: event.currentTarget.value })} required={required} value={row.name} />
              </label>
              <label>
                {t("Kupon kodu", "Coupon code")}
                <input autoCapitalize="characters" autoComplete="off" maxLength={32} minLength={required ? 3 : undefined} name="couponCode" onChange={(event) => update(row.key, { code: formatCouponCode(event.currentTarget.value) })} pattern="[A-Z0-9]{3,32}" placeholder={t("Örn: YILBASI25", "E.g. NEWYEAR25")} required={required} spellCheck={false} value={row.code} />
                <span className="form-help">{t("Yalnız A-Z harfleri ve 0-9 rakamları; küçük harfler otomatik büyük harfe çevrilir.", "Only A-Z letters and 0-9 digits; lowercase letters are converted automatically.")}</span>
              </label>
              <label>
                <span>{t("Açıklama", "Description")}{optional}</span>
                <input maxLength={500} name="couponDescription" onChange={(event) => update(row.key, { description: event.currentTarget.value })} value={row.description} />
              </label>
              <label>
                {t("Kupon durumu", "Coupon status")}
                <select name="couponStatus" onChange={(event) => update(row.key, { status: event.currentTarget.value as CouponFormRow["status"] })} value={row.status}>
                  <option value="active">{t("Aktif", "Active")}</option>
                  <option value="inactive">{t("Pasif", "Inactive")}</option>
                </select>
              </label>
              <label>
                {t("İndirim türü", "Discount type")}
                <select name="couponDiscountType" onChange={(event) => update(row.key, { discountType: event.currentTarget.value as CouponFormRow["discountType"] })} value={row.discountType}>
                  <option value="percent">{t("Yüzdelik indirim (%)", "Percentage discount (%)")}</option>
                  <option value="fixed">{t("Sabit tutar indirimi (TL / $)", "Fixed amount discount (TL / $)")}</option>
                  <option value="free_ticket">{t("Ücretsiz bilet", "Free ticket")}</option>
                </select>
              </label>
              {row.discountType === "percent" ? (
                <label>
                  {t("Yüzdelik indirim (%)", "Percentage discount (%)")}
                  <input inputMode="decimal" max="100" min="0.01" name="couponDiscountPercent" onChange={(event) => update(row.key, { discountPercent: event.currentTarget.value })} required={required} step="0.01" type="number" value={row.discountPercent} />
                </label>
              ) : null}
              {row.discountType === "fixed" ? (
                <>
                  <label>
                    {t("Sabit tutar indirimi", "Fixed discount amount")}
                    <input inputMode="decimal" min="0.01" name="couponDiscountAmount" onChange={(event) => update(row.key, { discountAmount: event.currentTarget.value })} required={required} step="0.01" type="number" value={row.discountAmount} />
                  </label>
                  <label>
                    {t("Para birimi", "Currency")}
                    <select name="couponCurrency" onChange={(event) => update(row.key, { currency: event.currentTarget.value })} value={row.currency}>
                      {couponCurrencies.map((currency) => <option key={currency} value={currency}>{currency === "TRY" ? "TL (TRY)" : currency === "USD" ? "$ (USD)" : currency}</option>)}
                    </select>
                    <span className="form-help">{t("Bilet para birimiyle aynı olmalıdır.", "Must match the ticket currency.")}</span>
                  </label>
                </>
              ) : null}
            </div>
            <h4 className="coupon-conditions-title">{t("Kullanım koşulları", "Usage conditions")}</h4>
            <div className="form-grid">
              <label>
                <span>{t("Toplam kullanım limiti", "Total usage limit")}{optional}</span>
                <input min="1" name="couponTotalUsageLimit" onChange={(event) => update(row.key, { totalUsageLimit: event.currentTarget.value })} step="1" type="number" value={row.totalUsageLimit} />
              </label>
              <label>
                <span>{t("Kişi başına bilet limiti", "Ticket limit per person")}{optional}</span>
                <input max="1000" min="1" name="couponPerUserTicketLimit" onChange={(event) => update(row.key, { perUserTicketLimit: event.currentTarget.value })} step="1" type="number" value={row.perUserTicketLimit} />
                <span className="form-help">{t("Boş bırakılırsa her kişi kuponu bir siparişte kullanabilir.", "If empty, each person can use the coupon in one order.")}</span>
              </label>
              <label>
                <span>{t("Minimum alışveriş tutarı", "Minimum purchase amount")}{optional}</span>
                <input min="0" name="couponMinPurchaseAmount" onChange={(event) => update(row.key, { minPurchaseAmount: event.currentTarget.value })} step="0.01" type="number" value={row.minPurchaseAmount} />
              </label>
              <label>
                <span>{t("Minimum bilet adedi", "Minimum ticket count")}{optional}</span>
                <input max="1000" min="1" name="couponMinTicketCount" onChange={(event) => update(row.key, { minTicketCount: event.currentTarget.value })} step="1" type="number" value={row.minTicketCount} />
              </label>
              <label>
                <span>{t("Promosyon geçerlilik başlangıcı (tarih ve saat)", "Promotion valid from (date and time)")}{optional}</span>
                <input name="couponValidFrom" onChange={(event) => update(row.key, { validFrom: event.currentTarget.value })} type="datetime-local" value={row.validFrom} />
              </label>
              <label>
                <span>{t("Promosyon geçerlilik bitişi (tarih ve saat)", "Promotion valid until (date and time)")}{optional}</span>
                <input min={row.validFrom || undefined} name="couponValidUntil" onChange={(event) => update(row.key, { validUntil: event.currentTarget.value })} type="datetime-local" value={row.validUntil} />
              </label>
            </div>
            <div className="lineup-row-actions">
              <button className="ghost-action lineup-remove" onClick={() => setRows((items) => (items.length === 1 ? [emptyCouponRow()] : items.filter((item) => item.key !== row.key)))} type="button">
                <Trash2 size={16} />
                {t("Kuponu kaldır", "Remove coupon")}
              </button>
            </div>
          </fieldset>
        );
      })}
      <button className="create-inline-link" onClick={() => setRows((items) => [...items, emptyCouponRow()])} type="button">
        <Plus size={16} /> {t("Yeni bir kupon tanımla", "Add another coupon")}
      </button>
    </>
  );
}
