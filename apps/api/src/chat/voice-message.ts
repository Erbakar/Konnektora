import { BadRequestException } from "@nestjs/common";

/** 28/11 #15.1.7: sesli mesaj en çok 10 dakika. */
export const voiceMessageMaxMs = 10 * 60_000;
/** Dalga formu için saklanan en fazla tepe değeri (çubuk) sayısı. */
export const voicePeaksMaxCount = 200;

/** MediaRecorder çıktıları (Chrome/Firefox: WebM/Ogg Opus, Safari: MP4/AAC) ve yaygın ses dosyaları. */
export const voiceMessageExtensions: Record<string, string> = {
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/x-m4a": ".m4a",
  "audio/aac": ".aac",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
};

export const isVoiceMimeType = (mimeType?: string | null) => Boolean(mimeType?.startsWith("audio/"));

/** İstemciden gelen JSON tepe dizisini doğrular: 0–1 arasına sıkıştırır, en çok 200 değer, 3 basamak. */
export function parseAudioPeaks(raw?: string | null): number[] | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new BadRequestException("Ses dalga formu verisi okunamadı."); }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "number" || !Number.isFinite(item))) throw new BadRequestException("Ses dalga formu verisi geçersiz.");
  return (value as number[]).slice(0, voicePeaksMaxCount).map((item) => Math.round(Math.min(1, Math.max(0, item)) * 1000) / 1000);
}
