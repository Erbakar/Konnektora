export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export function normalizePhone(value: string) {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");

  if (!digits) return "";
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  if (digits.startsWith("90") && digits.length === 12) return `+${digits}`;
  if (digits.startsWith("0") && digits.length === 11) return `+90${digits.slice(1)}`;
  if (digits.length === 10) return `+90${digits}`;
  return `+${digits}`;
}

export function formatPhone(value: string) {
  const normalized = normalizePhone(value);
  const digits = normalized.replace(/\D/g, "").slice(0, 15);

  if (digits.startsWith("90")) {
    const local = digits.slice(2, 12);
    return ["+90", local.slice(0, 3), local.slice(3, 6), local.slice(6, 8), local.slice(8, 10)]
      .filter(Boolean)
      .join(" ");
  }

  return normalized;
}

const countryNames = {
  tr: {
    Turkey: "Türkiye", Germany: "Almanya", Netherlands: "Hollanda", France: "Fransa", Spain: "İspanya", Italy: "İtalya", Greece: "Yunanistan", "United Kingdom": "Birleşik Krallık", "United States": "Amerika Birleşik Devletleri",
  },
  en: {
    Türkiye: "Turkey", Almanya: "Germany", Hollanda: "Netherlands", Fransa: "France", İspanya: "Spain", İtalya: "Italy", Yunanistan: "Greece", "Birleşik Krallık": "United Kingdom", "Amerika Birleşik Devletleri": "United States",
  },
} as const;

export function localizeCountryName(value: string | null | undefined, language: "tr" | "en") {
  if (!value) return value ?? "";
  return (countryNames[language] as Record<string, string>)[value] ?? value;
}

export function localizeCityName(value: string | null | undefined, language: "tr" | "en") {
  if (!value) return value ?? "";
  if (language === "tr" && value === "Istanbul") return "İstanbul";
  if (language === "en" && value === "İstanbul") return "Istanbul";
  return value;
}

/** Üye kartı konumu: "İstanbul, Türkiye merkezli" / yalnız ülke görünürse "Türkiye merkezli" (07/11 #42, #43). */
export function memberLocationLabel(city: string | null | undefined, country: string | null | undefined, language: "tr" | "en") {
  const place = [localizeCityName(city, language), localizeCountryName(country, language)].filter(Boolean).join(", ");
  if (!place) return language === "tr" ? "Konum belirtilmedi" : "Location not specified";
  return language === "tr" ? `${place} merkezli` : `Based in ${place}`;
}

export function formatPostDateTime(
  value: string | Date,
  language: "tr" | "en",
  now = new Date(),
) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const calendarDay = (item: Date) => Date.UTC(
    item.getFullYear(),
    item.getMonth(),
    item.getDate(),
  );
  const dayDifference = Math.round(
    (calendarDay(now) - calendarDay(date)) / 86_400_000,
  );
  const locale = language === "tr" ? "tr-TR" : "en-GB";
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);

  if (dayDifference === 0) return `${language === "tr" ? "Bugün" : "Today"}, ${time}`;
  if (dayDifference === 1) return `${language === "tr" ? "Dün" : "Yesterday"}, ${time}`;

  const dateText = new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(date);
  return `${dateText} ${time}`;
}

function dateParts(value: Date, locale: string, includeYear: boolean) {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(includeYear ? { year: "numeric" as const } : {}),
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

function timeParts(value: Date, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(value);
}

export function formatEventDuration(startsAt: string, endsAt?: string | null, locale = "tr-TR") {
  if (!endsAt) return locale.startsWith("tr") ? "süre belirtilmedi" : "unknown duration";
  const duration = Math.max(0, new Date(endsAt).getTime() - new Date(startsAt).getTime());
  const totalMinutes = Math.round(duration / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor(totalMinutes % 1_440 / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days) parts.push(`${days} ${locale.startsWith("tr") ? "gün" : days === 1 ? "day" : "days"}`);
  if (hours) parts.push(`${hours} ${locale.startsWith("tr") ? "saat" : hours === 1 ? "hour" : "hours"}`);
  if (minutes) parts.push(`${minutes} ${locale.startsWith("tr") ? "dk" : "min"}`);
  return parts.join(", ") || (locale.startsWith("tr") ? "0 dk" : "0 min");
}

export function formatEventDateRange(
  startsAt: string,
  endsAt?: string | null,
  options: { locale?: string; withDuration?: boolean } = {},
) {
  const locale = options.locale ?? "tr-TR";
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  const currentYear = new Date().getFullYear();
  const startText = dateParts(start, locale, start.getFullYear() !== currentYear);
  let range = `${startText} – ${locale.startsWith("tr") ? "bitiş belirtilmedi" : "end"}`;

  if (end) {
    const sameDay = start.getFullYear() === end.getFullYear()
      && start.getMonth() === end.getMonth()
      && start.getDate() === end.getDate();
    range = `${startText} – ${sameDay ? timeParts(end, locale) : dateParts(end, locale, end.getFullYear() !== currentYear || end.getFullYear() !== start.getFullYear())}`;
  }

  return options.withDuration
    ? `${range} (${formatEventDuration(startsAt, endsAt, locale)})`
    : range;
}

export function formatTimeZoneOffset(timeZone: string, value: string | Date) {
  try {
    const part = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "longOffset",
    }).formatToParts(new Date(value)).find((item) => item.type === "timeZoneName")?.value;
    if (!part || part === "GMT") return "GMT+0";
    return part.replace(/^GMT([+-])0?(\d+):00$/, "GMT$1$2").replace(/^GMT([+-])0?(\d+):/, "GMT$1$2:");
  } catch {
    return timeZone;
  }
}

/** "07.11.2026" — kısa gün/ay/yıl. */
export function formatShortDate(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" }).format(date);
}

/** "01.11.2026 02:00" — kullanıcıya okunur tarih ve saat. */
export function formatShortDateTime(value: string | Date | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const time = new Intl.DateTimeFormat("tr-TR", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  return `${formatShortDate(date)} ${time}`;
}

/**
 * 23/11 #48, #49: mekân konumu. Türkiye'de "city" ilçe, "region" il (şehir); eyaletli ülkelerde "city" şehir, "region" eyalet/bölge.
 * Kart: "İlçe, Şehir, Ülke" / "Şehir, Eyalet, Ülke". Detay: "Adres, İlçe, posta kodu, Şehir, Ülke" / "Adres, Şehir, posta kodu, Eyalet, Ülke".
 */
export function placeLocationLabel(place: { address?: string | null; city?: string | null; region?: string | null; postalCode?: string | null; country?: string | null }, language: "tr" | "en", withAddress = false) {
  const city = localizeCityName(place.city, language);
  const region = localizeCityName(place.region, language);
  const parts = [
    withAddress ? place.address : null,
    city,
    withAddress ? place.postalCode : null,
    region && region.toLocaleLowerCase("tr-TR") !== city.toLocaleLowerCase("tr-TR") ? region : null,
    localizeCountryName(place.country, language),
  ];
  return parts.map((part) => part?.trim()).filter(Boolean).join(", ");
}

/**
 * 28/11 #53: profilde gösterilecek kısa web adresi. "https://www." / "http://www." tamamen,
 * başka bir alt alan adı varsa yalnız "https://" / "http://" gizlenir; sondaki "/" atılır.
 * Bağlantının href'i değişmez.
 */
export function displayWebsite(url: string) {
  return url.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/$/, "");
}
