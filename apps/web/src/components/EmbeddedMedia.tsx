import { Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getUserSession, reportBrokenEmbed } from "../lib/api";
import { useLanguage } from "../lib/i18n";

function youtubeId(value: string) {
  const match = value.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/))([\w-]{6,})/i);
  return match?.[1];
}

function embeddedUrls(text: string) {
  const textWithoutNamedLinks = text.replace(
    /(?:""|““)[^\n|]+\|https?:\/\/[^\s]+?(?:""|””)/g,
    "",
  );
  return (textWithoutNamedLinks.match(/https?:\/\/[^\s]+/g) ?? []).map((url) =>
    url.replace(/[),.!?;:]+$/g, ""),
  );
}

/**
 * 07/11 #54: youtube-nocookie gömmesi çerezsiz oturumlarda "bot olmadığını doğrula" ekranına düşüyordu.
 * Standart youtube.com gömmesi, origin parametresi ve playsinline ile oynatılır.
 */
export function youtubeEmbedUrl(id: string) {
  const params = new URLSearchParams({ autoplay: "1", playsinline: "1", rel: "0" });
  if (typeof window !== "undefined") params.set("origin", window.location.origin);
  return `https://www.youtube.com/embed/${id}?${params}`;
}

/** 28/11 #55: aynı oturumda her gönderi bağlantısı en fazla bir kez bildirilir. */
const reportedEmbeds = new Set<string>();
function reportBroken(commentId: string | undefined, url: string) {
  const key = `${commentId}|${url}`;
  try {
    if (!commentId || reportedEmbeds.has(key) || !getUserSession()) return;
    reportedEmbeds.add(key);
    void reportBrokenEmbed({ commentId, url }).catch(() => undefined);
  } catch {
    // Bildirim isteğe bağlıdır; oynatıcıyı hiçbir koşulda bozmaz.
  }
}

export function EmbeddedMedia({ text, report }: { text: string; /** 28/11 #55: gönderi kimliği verilirse yüklenemeyen gömme sunucuya bildirilir. */ report?: { commentId: string } }) {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => language === "tr" ? tr : en;
  const [playing, setPlaying] = useState(false);
  const urls = embeddedUrls(text);
  const youtube = urls.map((url) => ({ url, id: youtubeId(url) })).find((item) => item.id);
  const soundcloud = urls.find((url) => /soundcloud\.com\//i.test(url));
  const sourceUrl = youtube?.url ?? soundcloud;
  const { title: sourceTitle, soundcloudPlayerUrl } = useEmbedMetadata(sourceUrl, youtube ? t("YouTube videosu", "YouTube video") : t("SoundCloud kaydı", "SoundCloud recording"), report ? (url) => reportBroken(report.commentId, url) : undefined);
  if (youtube) return <div className="embedded-media"><a href={youtube.url} rel="noreferrer" target="_blank">{sourceTitle}</a>{playing ? <iframe allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowFullScreen loading="lazy" referrerPolicy="strict-origin-when-cross-origin" src={youtubeEmbedUrl(youtube.id!)} title={sourceTitle}/> : <button className="youtube-preview" onClick={() => setPlaying(true)} type="button"><img alt={t(`${sourceTitle} önizlemesi`, `${sourceTitle} preview`)} src={`https://i.ytimg.com/vi/${youtube.id}/hqdefault.jpg`}/><span><Play fill="currentColor" size={25}/></span></button>}</div>;
  if (soundcloud) return <div className="embedded-media embedded-audio"><a href={soundcloud} rel="noreferrer" target="_blank">{sourceTitle}</a>{soundcloudPlayerUrl ? <iframe allow="autoplay" loading="lazy" src={soundcloudPlayerUrl} title={sourceTitle}/> : null}</div>;
  return null;
}

function directSoundcloudPlayerUrl(url: string | undefined) {
  if (!url || /\/\/on\.soundcloud\.com\//i.test(url)) return undefined;
  return `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%231f5f46&show_artwork=true`;
}

function playerUrlFromOembed(html: string | undefined) {
  const src = html?.match(/<iframe[^>]+src=["']([^"']+)["']/i)?.[1]?.replaceAll("&amp;", "&");
  return src && /^https:\/\/w\.soundcloud\.com\/player\//i.test(src) ? src : undefined;
}

function useEmbedMetadata(url: string | undefined, fallback: string, onBroken?: (url: string) => void) {
  const brokenRef = useRef(onBroken);
  brokenRef.current = onBroken;
  const [title, setTitle] = useState(fallback);
  const [soundcloudPlayerUrl, setSoundcloudPlayerUrl] = useState(() => directSoundcloudPlayerUrl(url));
  useEffect(() => {
    setTitle(fallback);
    setSoundcloudPlayerUrl(directSoundcloudPlayerUrl(url));
    if (!url) return;
    const isYoutube = /youtu(?:\.be|be\.com)/i.test(url);
    const endpoint = isYoutube
      ? `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`
      : `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`;
    const controller = new AbortController();
    void fetch(endpoint, { signal: controller.signal }).then((response) => {
      if (response.ok) return response.json() as Promise<{ title?: string; html?: string }>;
      // 28/11 #55: kaldırılmış / gizli / geçersiz bağlantı (oEmbed 400, 401, 403, 404) sunucuya bildirilir.
      if ([400, 401, 403, 404].includes(response.status)) brokenRef.current?.(url);
      return Promise.reject();
    }).then((data) => {
      if (data.title?.trim()) setTitle(data.title.trim());
      if (!isYoutube) setSoundcloudPlayerUrl(playerUrlFromOembed(data.html) ?? directSoundcloudPlayerUrl(url));
    }).catch(() => undefined);
    return () => controller.abort();
  }, [fallback, url]);
  return { title, soundcloudPlayerUrl };
}
