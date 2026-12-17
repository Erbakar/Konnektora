/**
 * 28/11 #50: Etkinlik detayındaki "Canlı yayın bandı" durum mantığı (saf fonksiyon, birim testli).
 *
 * Bant yalnız "Çevrim içi" ve "Hibrit" etkinliklerde, başlangıçtan 30 dakika önce görünmeye başlar;
 * bitiş zamanı varsa bitişe kadar, yoksa başlangıçtan 8 saat sonrasına kadar görünür.
 *
 * Metin durumları (test listesindeki 2.1.A–F):
 *  A — başlamaya 30 dk'dan az (ve 60 sn'den fazla) var, canlı URL var:   "Etkinlik mm:ss sonra online yayında."
 *  B — başlamaya 30 dk'dan az var, canlı URL yok:                         "Etkinlik mm:ss sonra online yayında; ama henüz canlı url adresi tanımlanmadı."
 *  C — başlamaya ≤ 60 sn var veya 60 sn içinde başladı, canlı URL var:    "Etkinlik başlıyor."
 *  D — başlayalı 5 dk'dan az oldu, canlı URL yok:                          "Etkinliğin canlı url adresinin tanımlanması bekleniyor.."
 *  E — başlayalı 5 dk'dan fazla oldu, canlı URL yok:                       "Etkinlik mm:ss önce başladı; ama henüz canlı url adresi tanımlanmadı."
 *  F — başladı (60 sn'den fazla önce), canlı URL var:                      "Etkinlik mm:ss önce başladı."
 */
export const LIVE_BAR_LEAD_MS = 30 * 60 * 1000;
export const LIVE_BAR_DEFAULT_DURATION_MS = 8 * 60 * 60 * 1000;
const STARTING_WINDOW_MS = 60 * 1000;
const WAITING_WINDOW_MS = 5 * 60 * 1000;

export type LiveStreamBarVariant = "A" | "B" | "C" | "D" | "E" | "F";

export type LiveStreamBarInput = {
  format?: string | null;
  startsAt: string | Date;
  endsAt?: string | Date | null;
  liveUrl?: string | null;
};

export type LiveStreamBarState = {
  variant: LiveStreamBarVariant;
  /** Geri sayım (başlangıca kalan) ya da ileri sayım (başlangıçtan geçen) saniye; her zaman ≥ 0. */
  seconds: number;
  /** "mm:ss"; 60 dakika ve üzerinde "hh:mm:ss" (ör. "02:05:03"). */
  clock: string;
  hasLiveUrl: boolean;
};

export function formatLiveClock(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  // 15/12 #4: 60 dakika ve üzerinde başa saat eklenir ("01:05:50").
  return hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** Bandın görünür olduğu zaman aralığı; çevrim dışı (yüz yüze) etkinliklerde null. */
export function liveStreamBarWindow(input: LiveStreamBarInput) {
  if (input.format !== "online" && input.format !== "hybrid") return null;
  const start = new Date(input.startsAt).getTime();
  if (!Number.isFinite(start)) return null;
  const parsedEnd = input.endsAt ? new Date(input.endsAt).getTime() : Number.NaN;
  const end = Number.isFinite(parsedEnd) && parsedEnd > start ? parsedEnd : start + LIVE_BAR_DEFAULT_DURATION_MS;
  return { opensAt: start - LIVE_BAR_LEAD_MS, start, closesAt: end };
}

export function liveStreamBarState(input: LiveStreamBarInput, now: number | Date = Date.now()): LiveStreamBarState | null {
  const window = liveStreamBarWindow(input);
  if (!window) return null;
  const nowMs = typeof now === "number" ? now : now.getTime();
  if (nowMs < window.opensAt || nowMs >= window.closesAt) return null;
  const hasLiveUrl = Boolean(input.liveUrl?.trim());
  const elapsedMs = nowMs - window.start; // < 0: henüz başlamadı
  const seconds = elapsedMs < 0 ? Math.ceil(-elapsedMs / 1000) : Math.floor(elapsedMs / 1000);
  let variant: LiveStreamBarVariant;
  if (hasLiveUrl) {
    variant = Math.abs(elapsedMs) <= STARTING_WINDOW_MS ? "C" : elapsedMs < 0 ? "A" : "F";
  } else if (elapsedMs < 0) {
    variant = "B";
  } else {
    variant = elapsedMs < WAITING_WINDOW_MS ? "D" : "E";
  }
  return { variant, seconds, clock: formatLiveClock(seconds), hasLiveUrl };
}

export function liveStreamBarText(state: LiveStreamBarState, language: "tr" | "en") {
  const { clock } = state;
  if (language === "tr") {
    switch (state.variant) {
      case "A": return `Etkinlik ${clock} sonra online yayında.`;
      case "B": return `Etkinlik ${clock} sonra online yayında; ama henüz canlı url adresi tanımlanmadı.`;
      case "C": return "Etkinlik başlıyor.";
      case "D": return "Etkinliğin canlı url adresinin tanımlanması bekleniyor..";
      case "E": return `Etkinlik ${clock} önce başladı; ama henüz canlı url adresi tanımlanmadı.`;
      case "F": return `Etkinlik ${clock} önce başladı.`;
    }
  }
  switch (state.variant) {
    case "A": return `The event goes live in ${clock}.`;
    case "B": return `The event goes live in ${clock}, but no live stream URL has been set yet.`;
    case "C": return "The event is starting.";
    case "D": return "Waiting for the live stream URL to be set..";
    case "E": return `The event started ${clock} ago, but no live stream URL has been set yet.`;
    case "F": return `The event started ${clock} ago.`;
  }
}
