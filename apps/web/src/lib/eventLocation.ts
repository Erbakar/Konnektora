/**
 * 28/11 #34: bir etkinliğin kullanıcıya uzaklığı yalnız etkinlik yeri (mekân, adres veya yer adı) ve
 * koordinatı gerçekten belirtilmişse gösterilir. Çevrim içi etkinliklerde ya da yeri belirtilmemiş
 * etkinliklerde uzaklık satırı hiç gösterilmez.
 */
export function eventDistanceCoordinates(event: {
  format?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  place?: { id?: string } | null;
  locationAddress?: string | null;
  locationName?: string | null;
}): { latitude: number; longitude: number } | null {
  if (event.format === "online") return null;
  if (event.latitude == null || event.longitude == null) return null;
  const hasVenue = Boolean(event.place || event.locationAddress?.trim() || event.locationName?.trim());
  if (!hasVenue) return null;
  return { latitude: event.latitude, longitude: event.longitude };
}
