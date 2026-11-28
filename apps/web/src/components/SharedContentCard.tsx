import type { SharedContentCard as SharedContent } from "@konnektora/shared";
import { Building2, Calendar, Hash, MapPin, UserRound } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { resolveMediaUrl } from "../lib/api";
import { formatEventDateRange, localizeCityName, localizeCountryName, placeLocationLabel } from "../lib/formats";
import { FollowStar } from "./MemberSignals";
import { placeTypeLabels, placeTypeLabelsTr } from "./PlaceCard";

/** Paylaşılan gönderinin kısaltılmadan gösterilen karakter sayısı (Akış kartlarıyla aynı yaklaşım). */
export const SHARED_POST_PREVIEW_LIMIT = 200;

export function truncateSharedPost(body: string, limit = SHARED_POST_PREVIEW_LIMIT) {
  const text = body.trim();
  return text.length > limit ? { text: `${text.slice(0, limit).trimEnd()}…`, truncated: true } : { text, truncated: false };
}

/** Kart başlığı: etkinlik gönderisinde "Etkinlik adı @Etkinlik yeri", etikette "# ad", profilde "@kullanıcı". */
export function sharedContentTitle(content: SharedContent) {
  if (content.type === "tag" || content.type === "tag_post") return `# ${content.title}`;
  if (content.type === "event_post") return content.venue ? `${content.title} @${content.venue}` : content.title;
  if ((content.type === "user" || content.type === "social_post") && content.username) return `@${content.username}`;
  return content.title;
}

/**
 * 28/11 #43.4: Postane'de özel mesajla paylaşılan içerik. Kullanıcının mesajından daha içeride, solunda içerik boyunca
 * dikey bir çizgiyle gösterilir; başlık içeriğe bağlantıdır (gönderilerde doğrudan gönderiye kaydırır).
 */
export function SharedContentCard({ content, language }: { content: SharedContent; language: "tr" | "en" }) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const [expanded, setExpanded] = useState(false);
  if (!content.available || !content.href) return <div className="shared-content-card is-unavailable"><p>{t("Paylaşılan içerik artık görüntülenemiyor.", "The shared content is no longer available.")}</p></div>;
  const locale = language === "tr" ? "tr-TR" : "en-GB";
  const title = <Link className="shared-content-title" to={content.href}>{sharedContentTitle(content)}</Link>;
  const avatar = (fallback: ReactNode) => <Link aria-hidden="true" className={`shared-content-avatar${content.type === "user" ? " is-round" : ""}`} tabIndex={-1} to={content.href!}>{content.imageUrl ? <img alt="" src={resolveMediaUrl(content.imageUrl)} /> : fallback}</Link>;
  const location = (value: string) => value ? <span className="shared-content-meta"><MapPin size={14} aria-hidden="true" />{value}</span> : null;
  const isPost = content.type === "event_post" || content.type === "place_post" || content.type === "tag_post" || content.type === "social_post";
  if (isPost) {
    const preview = truncateSharedPost(content.body ?? "");
    return (
      <div className="shared-content-card is-post">
        {title}
        <p className="shared-content-quote">
          {expanded ? content.body : preview.text}
          {preview.truncated && !expanded ? <> <button className="shared-content-more" onClick={() => setExpanded(true)} type="button">{t("daha fazla", "more")}</button></> : null}
        </p>
      </div>
    );
  }
  if (content.type === "event") {
    const venue = content.format === "online" ? t("Çevrim içi", "Online") : [content.venue, localizeCityName(content.city, language), localizeCountryName(content.country, language)].filter(Boolean).join(", ");
    return (
      <div className="shared-content-card has-avatar">
        {avatar(<Calendar size={24} aria-hidden="true" />)}
        <div>
          {title}
          {content.startsAt ? <span className="shared-content-meta"><Calendar size={14} aria-hidden="true" />{formatEventDateRange(new Date(content.startsAt).toISOString(), content.endsAt ? new Date(content.endsAt).toISOString() : null, { locale })}</span> : null}
          {location(venue || t("Mekân açıklanacak", "Venue to be announced"))}
        </div>
      </div>
    );
  }
  if (content.type === "place") {
    return (
      <div className="shared-content-card has-avatar">
        {avatar(<Building2 size={24} aria-hidden="true" />)}
        <div>
          {title}
          <span className="shared-content-meta shared-content-category">{(language === "tr" ? placeTypeLabelsTr : placeTypeLabels)[content.category ?? ""] ?? t("Mekân", "Place")}</span>
          {location(placeLocationLabel(content, language) || t("Konum belirtilmedi", "Location not specified"))}
        </div>
      </div>
    );
  }
  if (content.type === "tag") {
    return (
      <div className="shared-content-card has-avatar">
        <span aria-hidden="true" className="shared-content-avatar is-tag"><Hash size={22} /></span>
        <div>
          {title}
          <span className="shared-content-meta">{content.usageCount ?? 0} {t("kullanım", content.usageCount === 1 ? "use" : "uses")}</span>
        </div>
      </div>
    );
  }
  // Profil: avatar, takip yıldızı + kullanıcı adı, konum (profil detayındaki gibi).
  const place = [localizeCityName(content.city, language), localizeCountryName(content.country, language)].filter(Boolean).join(", ");
  return (
    <div className="shared-content-card has-avatar">
      {avatar(<UserRound size={24} aria-hidden="true" />)}
      <div>
        <span className="member-name-line">{content.userId ? <FollowStar id={content.userId} /> : null}{title}</span>
        {content.username && content.title && content.title !== content.username ? <span className="shared-content-meta">{content.title}</span> : null}
        {location(place)}
      </div>
    </div>
  );
}
