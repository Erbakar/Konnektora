/**
 * 28/11 #60: bulunamayan etiket sayfasındaki "Şunu mu demek istediniz:" önerileri.
 * Etiket adları Türkçe karakter ve büyük/küçük harf farkı yok sayılarak karşılaştırılır; puan, içerme,
 * harf üçlüsü (trigram) benzerliği ve düzenleme uzaklığının en iyisidir.
 */
export function foldTagText(value: string) {
  return value.trim().toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a").replace(/î/g, "i").replace(/û/g, "u")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

/** Adres çubuğundaki etiket kısaltmasından (slug) okunur ad: "caz-muzik" → "caz muzik". */
export function tagNameFromSlug(slug: string | undefined) {
  if (!slug) return "";
  let decoded = slug;
  try { decoded = decodeURIComponent(slug); } catch { /* bozuk kodlama: olduğu gibi */ }
  return decoded.replace(/^#/, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Oluşturulabilir etiket adı: 2–80 karakter ve en az bir harf/rakam (API ile aynı sınırlar). */
export function isValidTagName(name: string) {
  const value = name.trim();
  return value.length >= 2 && value.length <= 80 && /[\p{L}\p{N}]/u.test(value);
}

function trigrams(value: string) {
  const padded = `  ${value} `;
  const grams = new Map<string, number>();
  for (let index = 0; index < padded.length - 2; index += 1) { const gram = padded.slice(index, index + 3); grams.set(gram, (grams.get(gram) ?? 0) + 1); }
  return grams;
}
function diceSimilarity(a: string, b: string) {
  const left = trigrams(a); const right = trigrams(b);
  let shared = 0; let total = 0;
  for (const [gram, count] of left) { shared += Math.min(count, right.get(gram) ?? 0); total += count; }
  for (const count of right.values()) total += count;
  return total ? (2 * shared) / total : 0;
}
function editSimilarity(a: string, b: string) {
  if (!a.length || !b.length) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) current[j] = Math.min((previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1, (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return 1 - (previous[b.length] ?? 0) / Math.max(a.length, b.length);
}

export function tagSimilarity(wanted: string, candidate: string) {
  const a = foldTagText(wanted); const b = foldTagText(candidate);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const compactA = a.replace(/ /g, ""); const compactB = b.replace(/ /g, "");
  if (compactA === compactB) return 0.98;
  const contains = compactA.length >= 3 && compactB.includes(compactA) || compactB.length >= 3 && compactA.includes(compactB)
    ? 0.6 + 0.35 * (Math.min(compactA.length, compactB.length) / Math.max(compactA.length, compactB.length))
    : 0;
  return Math.max(contains, diceSimilarity(a, b), editSimilarity(compactA, compactB));
}

/** En çok benzeyen (varsayılan ilk 10) etiket; çok uzak adlar elenir, eşit puanda kullanımı fazla olan önde. */
export function similarTags<T extends { name: string; usageCount?: number }>(wanted: string, tags: T[], limit = 10, threshold = 0.34): T[] {
  return tags
    .map((tag) => ({ tag, score: tagSimilarity(wanted, tag.name) }))
    .filter((entry) => entry.score >= threshold)
    .sort((a, b) => b.score - a.score || (b.tag.usageCount ?? 0) - (a.tag.usageCount ?? 0) || a.tag.name.localeCompare(b.tag.name, "tr"))
    .slice(0, limit)
    .map((entry) => entry.tag);
}
