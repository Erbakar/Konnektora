import { ExternalLink, Radio } from "lucide-react";
import { useEffect, useState } from "react";
import { useLanguage } from "../lib/i18n";
import { liveStreamBarState, liveStreamBarText, liveStreamBarWindow, type LiveStreamBarInput } from "../lib/liveStreamBar";

const STARTING_TITLE = { tr: "Etkinlik başlıyor", en: "The event is starting" } as const;

/**
 * 28/11 #50: "Biletler" ile "Program" arasındaki canlı yayın bandı. Saniyede bir güncellenir;
 * "Etkinlik başlıyor." durumunda sekme başlığı 2 saniyede bir "Etkinlik başlıyor" ile değişir ve
 * durum bitince o anki sayfa başlığı geri yüklenir.
 */
export function LiveStreamBar({ event }: { event: LiveStreamBarInput }) {
  const { language } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  const hasWindow = liveStreamBarWindow(event) !== null;
  useEffect(() => {
    if (!hasWindow) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasWindow]);
  const state = liveStreamBarState(event, now);
  const starting = state?.variant === "C";
  useEffect(() => {
    if (!starting) return;
    const override = STARTING_TITLE[language];
    let base = document.title;
    let showOverride = false;
    const timer = window.setInterval(() => {
      // Başka bir bileşen başlığı değiştirdiyse (ör. sayfa başlığı), yeni başlık esas alınır.
      if (document.title !== override) base = document.title;
      showOverride = !showOverride;
      document.title = showOverride ? override : base;
    }, 2000);
    return () => {
      window.clearInterval(timer);
      if (document.title === override) document.title = base;
    };
  }, [starting, language]);
  if (!state) return null;
  const liveUrl = event.liveUrl?.trim();
  return (
    <section aria-live="polite" className={`live-stream-bar live-stream-bar-${state.variant.toLowerCase()}`} role="status">
      <p><Radio aria-hidden="true" size={18}/><span>{liveStreamBarText(state, language)}</span></p>
      {liveUrl ? <a className="live-stream-bar-watch" href={liveUrl} rel="noreferrer" target="_blank">{language === "tr" ? "Canlı izle" : "Watch live"}<ExternalLink aria-hidden="true" size={16}/></a> : null}
    </section>
  );
}
