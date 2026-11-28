/** 28/11 #54: boşları ve tekrarları atar, en fazla 4 adres tutar. */
export function normalizeWebsites(values: Array<string | null | undefined>) {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw?.trim();
    if (!value || value === "null" || value === "undefined" || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    result.push(value);
    if (result.length === 4) break;
  }
  return result;
}

/** 28/11 #54: "website" (ilk adres) + "extraWebsites" → "websites" listesi; eski tek adresli kayıtlar da çalışır. */
export function withWebsites<T extends { website: string | null; extraWebsites?: string[] | null }>(profile: T) {
  return { ...profile, websites: normalizeWebsites([profile.website, ...(profile.extraWebsites ?? [])]) };
}
