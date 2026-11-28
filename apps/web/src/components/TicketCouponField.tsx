import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { quoteTicketCoupon } from "../lib/api";
import { formatCouponCode, formatMoney } from "../lib/coupons";
import { useLanguage } from "../lib/i18n";
import { getServiceErrorMessage } from "../lib/serviceErrors";

type CouponTicket = { id: string; quantity: number };

/**
 * 28/11 #41: checkout'ta indirim kupon kodu alanı ve "Uygula" bağlantısı. İndirim sunucuda hesaplanır;
 * geçerli kupon kodu satın almada sunucuya gönderilir ve orada yeniden doğrulanır.
 */
export function TicketCouponField({ tickets, onChange }: { tickets: CouponTicket[]; onChange: (code: string | undefined) => void }) {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const [value, setValue] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const target = tickets.find((ticket) => ticket.quantity > 0);
  const quote = useQuery({
    queryKey: ["ticket-coupon-quote", applied, target?.id, target?.quantity],
    queryFn: () => quoteTicketCoupon(target!.id, applied!, target!.quantity),
    enabled: Boolean(applied && target),
    retry: false,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    onChange(applied && quote.isSuccess ? applied : undefined);
  }, [applied, onChange, quote.isSuccess]);
  function apply() {
    const code = formatCouponCode(value);
    setLocalError(null);
    if (!code) {
      setLocalError(t("Kupon kodunu gir.", "Enter the coupon code."));
      return;
    }
    if (!target) {
      setLocalError(t("Kuponu uygulamak için önce bilet adedini seç.", "Select a ticket quantity before applying the coupon."));
      return;
    }
    setApplied(code);
  }
  function remove() {
    setApplied(null);
    setValue("");
    setLocalError(null);
  }
  const error = localError ?? (applied && target && quote.isError ? getServiceErrorMessage(quote.error, t("Kupon kodu bulunamadı.", "Coupon code not found.")) : null);
  return (
    <section aria-label={t("İndirim kuponu", "Discount coupon")} className="ticket-coupon-field">
      <label htmlFor="ticket-coupon-code">{t("İndirim kupon kodu", "Discount coupon code")}</label>
      <div className="ticket-coupon-row">
        <input
          autoCapitalize="characters"
          autoComplete="off"
          id="ticket-coupon-code"
          maxLength={32}
          onChange={(event) => { setValue(formatCouponCode(event.currentTarget.value)); if (applied) setApplied(null); setLocalError(null); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } }}
          placeholder={t("Kupon kodunu gir", "Enter coupon code")}
          spellCheck={false}
          value={value}
        />
        {applied && quote.isSuccess ? (
          <button className="create-inline-link" onClick={remove} type="button">{t("Kaldır", "Remove")}</button>
        ) : (
          <button className="create-inline-link" disabled={quote.isFetching} onClick={apply} type="button">{t("Uygula", "Apply")}</button>
        )}
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {applied && target && quote.isSuccess ? (
        <dl className="ticket-coupon-summary" role="status">
          <div><dt>{t("Kupon", "Coupon")}</dt><dd>{quote.data.name} ({quote.data.code})</dd></div>
          <div><dt>{t("Ara toplam", "Subtotal")}</dt><dd>{formatMoney(quote.data.subtotal, quote.data.currency, language)}</dd></div>
          <div><dt>{t("İndirim", "Discount")}</dt><dd>−{formatMoney(quote.data.discount, quote.data.currency, language)}</dd></div>
          <div className="ticket-coupon-total"><dt>{t("Sepet toplamı", "Basket total")}</dt><dd>{formatMoney(quote.data.total, quote.data.currency, language)}</dd></div>
          {quote.data.total === 0 ? <p className="form-help">{t("Ödenecek tutar 0,00 olduğu için kart bilgisi gerekmeden biletini alabilirsin.", "The total is 0.00, so you can get your ticket without entering card details.")}</p> : null}
        </dl>
      ) : null}
    </section>
  );
}
