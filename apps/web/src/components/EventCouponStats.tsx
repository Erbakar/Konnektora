import { useQuery } from "@tanstack/react-query";
import { BadgePercent } from "lucide-react";
import { listEventCoupons } from "../lib/api";
import { couponDiscountLabel, formatMoney } from "../lib/coupons";
import { useLanguage } from "../lib/i18n";
import { ChartPanel } from "./StatsCharts";

/** 28/11 #41: Etkinlik istatistikleri → "Promosyon & İndirim" penceresi (kupon kullanımı tablosu + özet). */
export function EventCouponStats({ eventId }: { eventId: string }) {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const query = useQuery({ queryKey: ["event-coupons", eventId, "stats"], queryFn: () => listEventCoupons(eventId), enabled: Boolean(eventId), retry: false, refetchOnWindowFocus: false });
  if (query.isError) return null;
  const coupons = query.data?.coupons ?? [];
  const summary = query.data?.summary;
  const currency = summary?.currency ?? "TRY";
  const number = (value: number) => value.toLocaleString(language === "tr" ? "tr-TR" : "en-GB");
  const money = (value: number) => (summary && summary.currencies.length > 1 ? `${number(value)} (${summary.currencies.join(" / ")})` : formatMoney(value, currency, language));
  return (
    <ChartPanel className="stats-coupon-panel" title={<><BadgePercent aria-hidden size={19} /> {t("Promosyon & İndirim", "Promotions & Discounts")}</>}>
      {query.isPending ? <p className="stats-empty">{t("Kuponlar yükleniyor…", "Loading coupons…")}</p> : coupons.length ? <>
        <h3 className="stats-coupon-subtitle">{t("Kupon kullanımı", "Coupon usage")}</h3>
        <div className="stats-table-wrap">
          <table className="stats-table">
            <thead>
              <tr>
                <th scope="col">{t("Kupon adı", "Coupon name")}</th>
                <th scope="col">{t("Kupon kodu", "Coupon code")}</th>
                <th scope="col">{t("İndirim türü ve miktarı", "Discount type and amount")}</th>
                <th scope="col">{t("Kaç siparişte uygulandı", "Orders applied")}</th>
              </tr>
            </thead>
            <tbody>
              {coupons.map((coupon) => (
                <tr key={coupon.id}>
                  <td>{coupon.name}{coupon.status === "inactive" ? <small className="stats-coupon-status"> · {t("Pasif", "Inactive")}</small> : null}</td>
                  <td><code>{coupon.code}</code></td>
                  <td>{couponDiscountLabel(coupon, language)}</td>
                  <td>{number(coupon.orders)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {summary ? <dl className="stats-coupon-summary">
          <div><dt>{t("Kuponla satılan bilet", "Tickets sold with coupons")}</dt><dd>{number(summary.ticketsSold)}</dd></div>
          <div><dt>{t("Toplam indirim", "Total discount")}</dt><dd>%{number(summary.discountPercent)} · {money(summary.discountTotal)}</dd></div>
          <div><dt>{t("Toplam ciro", "Total revenue")}</dt><dd>{money(summary.revenue)}</dd></div>
        </dl> : null}
      </> : <p className="stats-empty">{t("Bu etkinlik için tanımlanmış bir kupon yok.", "No coupons are defined for this event.")}</p>}
    </ChartPanel>
  );
}
