import { createHash } from "crypto";

/**
 * 28/11 #55: gönderide oynatıcı olarak gösterilen YouTube / SoundCloud bağlantısı. İstemcideki EmbeddedMedia
 * ile aynı kural: adlandırılmış bağlantılar (""Ad|url"") hariç ilk YouTube, yoksa ilk SoundCloud adresi.
 */
export type EmbedProvider = "youtube" | "soundcloud";
export type EmbedLink = { provider: EmbedProvider; url: string };

const youtubeId = (value: string) => value.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))([\w-]{6,})/i)?.[1];

export function embeddedLink(text: string): EmbedLink | null {
  const withoutNamedLinks = text.replace(/(?:""|““)[^\n|]+\|https?:\/\/[^\s]+?(?:""|””)/g, "");
  const urls = (withoutNamedLinks.match(/https?:\/\/[^\s]+/g) ?? []).map((url) => url.replace(/[),.!?;:]+$/g, ""));
  const youtube = urls.find((url) => youtubeId(url));
  if (youtube) return { provider: "youtube", url: youtube };
  const soundcloud = urls.find((url) => /soundcloud\.com\//i.test(url));
  return soundcloud ? { provider: "soundcloud", url: soundcloud } : null;
}

export const embedUrlKey = (url: string) => createHash("sha256").update(url).digest("hex").slice(0, 24);

export type EmbedCheckResult = "ok" | "broken" | "unknown";
type Fetcher = (input: string, init?: RequestInit) => Promise<Pick<Response, "ok" | "status" | "url">>;

/**
 * oEmbed ile yayında olup olmadığını kontrol eder (anahtarsız, ücretsiz uç noktalar).
 * 401/403 (gizli / gömmeye kapalı), 404 (kaldırılmış) ve 400 (geçersiz adres) → "broken".
 * 5xx, 429 ve ağ hataları kesin sonuç sayılmaz → "unknown" (bildirim gönderilmez).
 */
export async function checkEmbedLink(link: EmbedLink, fetcher: Fetcher = fetch as Fetcher): Promise<EmbedCheckResult> {
  try {
    let target = link.url;
    if (link.provider === "soundcloud" && /\/\/on\.soundcloud\.com\//i.test(target)) {
      // Kısa bağlantı önce çözülür; çözülemiyorsa (404) bağlantı kırıktır.
      const resolved = await fetcher(target, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(10_000) });
      if (resolved.status === 404 || resolved.status === 410) return "broken";
      if (!resolved.ok) return "unknown";
      target = resolved.url || target;
    }
    const endpoint = link.provider === "youtube"
      ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(target)}`
      : `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(target)}`;
    const response = await fetcher(endpoint, { method: "GET", signal: AbortSignal.timeout(10_000) });
    if (response.ok) return "ok";
    return [400, 401, 403, 404, 410].includes(response.status) ? "broken" : "unknown";
  } catch {
    return "unknown";
  }
}

/** "GG/AA/YYYY SS:DD" (İstanbul saati). */
export function formatNoticeDateTime(value: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(value).map((part) => [part.type, part.value]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`;
}

/** 28/11 #55 A/B/C: bildirim metni. Etiket / etkinlik / mekân adı, gönderinin bulunduğu yere bağlanır. */
export function brokenEmbedNoticeBody(kind: "tag" | "event" | "place", name: string, postedAt: Date) {
  const where = kind === "tag" ? "etiketine" : kind === "event" ? "etkinliğine" : "mekânına";
  return `“${name}” ${where} ${formatNoticeDateTime(postedAt)} zamanında yayınladığınız gönderide geçen link şu anda geçerli değil. Lütfen gönderinizi kontrol edip, gerekiyorsa güncelleyiniz.`;
}
