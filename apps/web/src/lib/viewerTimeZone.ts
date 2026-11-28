import { formatTimeZoneOffset } from "./formats";

/**
 * 28/11 #29: kullanıcının ayarlarındaki konumdan (ülke + şehir) IANA zaman dilimi bulunur.
 * Birden çok zaman dilimi olan ülkelerde önce şehir eşlenir; bulunamazsa null döner ve
 * etkinlik detayındaki "... saatiyle ... başlayacaktır" notu gösterilmez.
 */
const fold = (value: string) => value.toLocaleLowerCase("tr").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i").trim();

const cityZones: Array<[RegExp, string]> = [
  [/new york|boston|washington|miami|atlanta|philadelphia|toronto|montreal|ottawa/, "America/New_York"],
  [/chicago|houston|dallas|austin|minneapolis|mexico city|meksika/, "America/Chicago"],
  [/denver|phoenix|salt lake|calgary|edmonton/, "America/Denver"],
  [/los angeles|san francisco|seattle|san diego|las vegas|portland|vancouver/, "America/Los_Angeles"],
  [/honolulu/, "Pacific/Honolulu"],
  [/sao paulo|rio de janeiro|brasilia/, "America/Sao_Paulo"],
  [/sydney|melbourne|canberra/, "Australia/Sydney"],
  [/brisbane/, "Australia/Brisbane"],
  [/perth/, "Australia/Perth"],
  [/adelaide/, "Australia/Adelaide"],
  [/moskova|moscow|saint petersburg|st\. petersburg/, "Europe/Moscow"],
];

const countryZones: Record<string, string> = {
  turkiye: "Europe/Istanbul", turkey: "Europe/Istanbul", "kuzey kibris turk cumhuriyeti": "Europe/Istanbul", kibris: "Asia/Nicosia", cyprus: "Asia/Nicosia",
  "birlesik krallik": "Europe/London", "united kingdom": "Europe/London", ingiltere: "Europe/London", irlanda: "Europe/Dublin", ireland: "Europe/Dublin", portekiz: "Europe/Lisbon", portugal: "Europe/Lisbon",
  almanya: "Europe/Berlin", germany: "Europe/Berlin", fransa: "Europe/Paris", france: "Europe/Paris", hollanda: "Europe/Amsterdam", netherlands: "Europe/Amsterdam", belcika: "Europe/Brussels", belgium: "Europe/Brussels",
  ispanya: "Europe/Madrid", spain: "Europe/Madrid", italya: "Europe/Rome", italy: "Europe/Rome", isvicre: "Europe/Zurich", switzerland: "Europe/Zurich", avusturya: "Europe/Vienna", austria: "Europe/Vienna",
  danimarka: "Europe/Copenhagen", denmark: "Europe/Copenhagen", isvec: "Europe/Stockholm", sweden: "Europe/Stockholm", norvec: "Europe/Oslo", norway: "Europe/Oslo", polonya: "Europe/Warsaw", poland: "Europe/Warsaw",
  cekya: "Europe/Prague", czechia: "Europe/Prague", macaristan: "Europe/Budapest", hungary: "Europe/Budapest", hirvatistan: "Europe/Zagreb", croatia: "Europe/Zagreb", sirbistan: "Europe/Belgrade", serbia: "Europe/Belgrade",
  yunanistan: "Europe/Athens", greece: "Europe/Athens", bulgaristan: "Europe/Sofia", bulgaria: "Europe/Sofia", romanya: "Europe/Bucharest", romania: "Europe/Bucharest", finlandiya: "Europe/Helsinki", finland: "Europe/Helsinki",
  ukrayna: "Europe/Kyiv", ukraine: "Europe/Kyiv", azerbaycan: "Asia/Baku", azerbaijan: "Asia/Baku", gurcistan: "Asia/Tbilisi", georgia: "Asia/Tbilisi",
  "birlesik arap emirlikleri": "Asia/Dubai", "united arab emirates": "Asia/Dubai", katar: "Asia/Qatar", qatar: "Asia/Qatar", "suudi arabistan": "Asia/Riyadh", "saudi arabia": "Asia/Riyadh", israil: "Asia/Jerusalem", israel: "Asia/Jerusalem", misir: "Africa/Cairo", egypt: "Africa/Cairo",
  hindistan: "Asia/Kolkata", india: "Asia/Kolkata", pakistan: "Asia/Karachi", singapur: "Asia/Singapore", singapore: "Asia/Singapore", japonya: "Asia/Tokyo", japan: "Asia/Tokyo", "guney kore": "Asia/Seoul", "south korea": "Asia/Seoul", cin: "Asia/Shanghai", china: "Asia/Shanghai", tayland: "Asia/Bangkok", thailand: "Asia/Bangkok",
  "yeni zelanda": "Pacific/Auckland", "new zealand": "Pacific/Auckland",
};

export function viewerTimeZone(location: { country?: string | null; city?: string | null; region?: string | null } | null | undefined): string | null {
  if (!location) return null;
  const places = fold(`${location.city ?? ""} ${location.region ?? ""}`);
  if (places) {
    const match = cityZones.find(([pattern]) => pattern.test(places));
    if (match) return match[1];
  }
  const country = fold(location.country ?? "");
  return country ? countryZones[country] ?? null : null;
}

/** Ayarlardaki "Şehir": Türkiye adreslerinde il (region), diğerlerinde şehir alanı. */
export function viewerCityName(location: { country?: string | null; city?: string | null; region?: string | null }) {
  const turkey = ["turkiye", "turkey"].includes(fold(location.country ?? ""));
  return (turkey ? location.region || location.city : location.city || location.region)?.trim() || null;
}

/**
 * Kullanıcının zaman dilimi etkinliğinkinden farklıysa (başlangıç anındaki UTC farkına göre)
 * "Etkinlik <Şehir> saatiyle <yerel başlangıç> zamanında başlayacaktır." metnini döner; aynıysa null.
 */
export function viewerLocalStartNotice(input: {
  eventTimeZone: string;
  startsAt: string;
  viewer: { country?: string | null; city?: string | null; region?: string | null } | null | undefined;
  language: "tr" | "en";
}): string | null {
  const zone = viewerTimeZone(input.viewer);
  const cityName = input.viewer ? viewerCityName(input.viewer) : null;
  if (!zone || !cityName) return null;
  if (formatTimeZoneOffset(zone, input.startsAt) === formatTimeZoneOffset(input.eventTimeZone, input.startsAt)) return null;
  let local: string;
  try {
    local = new Intl.DateTimeFormat(input.language === "tr" ? "tr-TR" : "en-GB", { dateStyle: "long", timeStyle: "short", timeZone: zone }).format(new Date(input.startsAt));
  } catch {
    return null;
  }
  return input.language === "tr"
    ? `Etkinlik ${cityName} saatiyle ${local} zamanında başlayacaktır.`
    : `The event starts at ${local} ${cityName} time.`;
}
