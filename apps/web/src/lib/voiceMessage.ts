/**
 * 28/11 #15: Postane sesli mesaj yardımcıları (kayıt süresi, dalga formu, oynatma hızı).
 */
export const VOICE_MAX_MS = 10 * 60_000;
/** Mesajda saklanan dalga formu çubuk sayısı. */
export const VOICE_PEAK_COUNT = 48;
export const VOICE_SPEEDS = [1, 1.5, 2] as const;
export type VoiceSpeed = (typeof VOICE_SPEEDS)[number];

const pad = (value: number) => String(value).padStart(2, "0");

/** Kayıt sırasında gösterilen süre: "Dakika:Saniye:Salise" (ör. 01:05:42). */
export function formatRecorderTime(ms: number) {
  const safe = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(safe / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const centiseconds = Math.floor((safe % 1000) / 10);
  return `${pad(minutes)}:${pad(seconds)}:${pad(centiseconds)}`;
}

/** Gönderilmiş sesli mesajda süre / geri sayım: "Dakika:Saniye" (ör. 0:42, 10:00). */
export function formatVoiceClock(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds - 0.001)) : 0;
  return `${Math.floor(safe / 60)}:${pad(safe % 60)}`;
}

/** Çalarken kalan süre (0:00'a doğru geri sayım), dururken toplam süre. */
export function voiceClockLabel(durationSeconds: number, currentSeconds: number, playing: boolean) {
  return formatVoiceClock(playing ? Math.max(0, durationSeconds - currentSeconds) : durationSeconds);
}

/** Oynatma hızı etiketi: 1x, 1,5x, 2x (Türkçede ondalık virgül). */
export function formatVoiceSpeed(speed: number, language: "tr" | "en" = "tr") {
  const text = Number.isInteger(speed) ? String(speed) : String(speed).replace(".", language === "tr" ? "," : ".");
  return `${text}x`;
}

export function nextVoiceSpeed(speed: number): VoiceSpeed {
  const index = VOICE_SPEEDS.indexOf(speed as VoiceSpeed);
  return VOICE_SPEEDS[(index + 1) % VOICE_SPEEDS.length]!;
}

/** Kayıt sırasında toplanan ses düzeylerini sabit sayıda çubuğa indirger ve 0–1 aralığına normalleştirir. */
export function summarizePeaks(levels: readonly number[], count = VOICE_PEAK_COUNT): number[] {
  if (!levels.length) return Array.from({ length: count }, () => 0);
  const bucket = levels.length / count;
  const peaks = Array.from({ length: count }, (_, index) => {
    const start = Math.floor(index * bucket);
    const end = Math.max(start + 1, Math.floor((index + 1) * bucket));
    let max = 0;
    for (let position = start; position < Math.min(end, levels.length); position += 1) max = Math.max(max, levels[position] ?? 0);
    return max;
  });
  const top = Math.max(...peaks);
  return peaks.map((peak) => (top > 0 ? Math.round((peak / top) * 1000) / 1000 : 0));
}

/** Analizör örneklerinden (0–255, 128 = sessizlik) anlık ses düzeyi (0–1). */
export function levelFromTimeDomain(samples: ArrayLike<number>) {
  if (!samples.length) return 0;
  let sum = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const value = ((samples[index] ?? 128) - 128) / 128;
    sum += value * value;
  }
  return Math.min(1, Math.sqrt(sum / samples.length) * 2.5);
}

/** Dalga formunda tıklanan noktanın oranı (0–1). */
export function seekRatio(clientX: number, rect: { left: number; width: number }) {
  if (!rect.width) return 0;
  return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
}

/** Tarayıcının desteklediği kayıt biçimi (Chrome/Firefox: WebM/Ogg Opus, Safari: MP4/AAC). */
export function pickRecorderMimeType(isSupported: (type: string) => boolean = (type) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(type)) {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4", "audio/aac"].find((type) => { try { return isSupported(type); } catch { return false; } }) ?? "";
}

/** Sunucuya gönderilen dosya türü ve uzantısı (codecs eki atılır). */
export function voiceFileName(mimeType: string) {
  const base = mimeType.split(";")[0]?.trim() || "audio/webm";
  const extension = base === "audio/mp4" ? "m4a" : base === "audio/ogg" ? "ogg" : base === "audio/aac" ? "aac" : "webm";
  return { type: base, name: `sesli-mesaj.${extension}` };
}

export const isVoiceAttachment = (type?: string | null) => Boolean(type?.startsWith("audio/"));
