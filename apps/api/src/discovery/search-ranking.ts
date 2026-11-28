/**
 * 28/11 #1-6, #47-4: başlık araması ve arama sayfası sonuçlarının ortak öncelik sırası.
 * Her iki yer de aynı `/discover/search` yanıtını kullanır; sıralama yalnız burada yapılır.
 *
 *  1. Aranan ile birebir aynı kullanıcı adı
 *  2. İzleyicinin takip ettiği ve kullanıcı adı / ad soyad (kurumsalda marka) eşleşen üyeler
 *  3. Aranan ile birebir aynı etiket adı
 *  4. İzleyicinin katıldığı, beklediği, davet edildiği, kurucusu ya da yöneticisi olduğu güncel etkinlikler
 *  5. İzleyicinin katıldığı, beklediği, davet edildiği, kurucusu ya da yöneticisi olduğu mekânlar
 *  6. İzleyicinin ülkesindeki (üye değilse konumundaki ülke) son 72 saatte en çok erişilen güncel etkinlikler
 *  7. İzleyicinin ayarlarındaki şehirdeki (ya da konumundaki şehirdeki) mekânlar
 *  8. Birebir aynı olmayan ama izleyicinin profilindeki etiketler
 *  9. Kalan güncel etkinlikler
 * 10. Kalan üyeler
 * 11. Kalan etiketler
 * 12. Kalan mekânlar
 * 13. Güncel olmayan etkinlikler
 * (14. Birebir etiket yoksa "Etiket oluştur" satırı arayüzde en sonda gösterilir.)
 */
export type SearchRankKind = "user" | "tag" | "event" | "place";

export type SearchRankSignals = {
  kind: SearchRankKind;
  /** Kullanıcı: kullanıcı adı birebir aynı; etiket: etiket adı birebir aynı. */
  exact?: boolean;
  /** Kullanıcı: izleyici bu üyeyi takip ediyor. */
  followed?: boolean;
  /** Etkinlik/mekân: izleyici katılımcı, bekleyen, davetli, kurucu ya da yönetici. */
  related?: boolean;
  /** Etkinlik: bitmemiş (bitiş yoksa başlangıcı gelmemiş). */
  current?: boolean;
  /** Etkinlik: izleyicinin ülkesinde. */
  inViewerCountry?: boolean;
  /** Etkinlik: son 72 saatteki erişim (görüntülenme) sayısı. */
  recentViews?: number;
  /** Mekân: izleyicinin şehrinde. */
  inViewerCity?: boolean;
  /** Etiket: izleyicinin profiline ekli. */
  onProfile?: boolean;
};

export function searchPriority(signals: SearchRankSignals): number {
  switch (signals.kind) {
    case "user":
      if (signals.exact) return 1;
      if (signals.followed) return 2;
      return 10;
    case "tag":
      if (signals.exact) return 3;
      if (signals.onProfile) return 8;
      return 11;
    case "event":
      if (!signals.current) return 13;
      if (signals.related) return 4;
      if (signals.inViewerCountry && (signals.recentViews ?? 0) > 0) return 6;
      return 9;
    case "place":
      if (signals.related) return 5;
      if (signals.inViewerCity) return 7;
      return 12;
  }
}

/**
 * Sonuçları öncelik grubuna göre sıralar. Aynı grupta 6. grup (en çok erişilen) erişim sayısına göre azalan,
 * diğerleri veritabanından gelen sırayı (takipçi / kullanım / tarih) korur.
 */
export function rankSearchResults<T>(entries: Array<{ item: T; signals: SearchRankSignals }>): T[] {
  return entries
    .map((entry, index) => ({ ...entry, index, priority: searchPriority(entry.signals) }))
    .sort((a, b) => a.priority - b.priority
      || (a.priority === 6 ? (b.signals.recentViews ?? 0) - (a.signals.recentViews ?? 0) : 0)
      || a.index - b.index)
    .map((entry) => entry.item);
}

/** Karşılaştırma için: baştaki @ / # atılır, Türkçe küçük harfe çevrilir, boşluklar sadeleşir. */
export function normalizeSearchText(value: string | null | undefined) {
  return (value ?? "").trim().replace(/^[@#]+/, "").replace(/\s+/g, " ").toLocaleLowerCase("tr-TR");
}

/** Konum karşılaştırması için Türkçe/ASCII farkını yok sayan sade biçim ("İstanbul" = "istanbul" = "Istanbul"). */
export function foldLocation(value: string | null | undefined) {
  return (value ?? "").trim().toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c")
    .normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Türkiye ülke adının farklı yazımları tek değere iner. */
export function sameCountry(a: string | null | undefined, b: string | null | undefined) {
  const fold = (value: string | null | undefined) => { const folded = foldLocation(value); return folded === "turkey" || folded === "tr" ? "turkiye" : folded; };
  return Boolean(fold(a)) && fold(a) === fold(b);
}
