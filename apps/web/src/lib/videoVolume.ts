/**
 * 28/11 #58: Medya Detay'da video sesi açıldığında, kısıldığında ya da kapatıldığında tercih tarayıcıda
 * saklanır; sonraki tüm videolar bu ses düzeyiyle oynatılır.
 */
export const VIDEO_VOLUME_KEY = "konnektora:video-volume";

export type VideoVolumePreference = { volume: number; muted: boolean };

export function readVideoVolume(): VideoVolumePreference | null {
  try {
    const raw = window.localStorage.getItem(VIDEO_VOLUME_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VideoVolumePreference>;
    if (typeof parsed.volume !== "number" || !Number.isFinite(parsed.volume)) return null;
    return { volume: Math.min(1, Math.max(0, parsed.volume)), muted: Boolean(parsed.muted) };
  } catch {
    return null;
  }
}

export function writeVideoVolume(preference: VideoVolumePreference) {
  try {
    window.localStorage.setItem(VIDEO_VOLUME_KEY, JSON.stringify({ volume: Math.min(1, Math.max(0, preference.volume)), muted: preference.muted }));
  } catch {
    // Depolama kapalıysa tercih yalnız açık videoda kalır.
  }
}

/** Kayıtlı tercihi videoya uygular; kayıt yoksa tarayıcının varsayılanı kalır. */
export function applyVideoVolume(video: HTMLVideoElement | null) {
  const preference = readVideoVolume();
  if (!video || !preference) return;
  video.volume = preference.volume;
  video.muted = preference.muted;
}

/** `onVolumeChange` için: kullanıcının yaptığı değişikliği saklar. */
export function rememberVideoVolume(video: HTMLVideoElement) {
  writeVideoVolume({ volume: video.volume, muted: video.muted });
}
