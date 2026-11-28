import { useEffect, useSyncExternalStore } from "react";

export const SITE_TITLE = "Konnektora";
/** 28/11 #49: ana sayfa ve tanımsız tüm sayfalar için başlık (index.html ile aynı). */
export const DEFAULT_DOCUMENT_TITLE = "Konnektora | Curated Community Events";

/** "Başlık · Bölüm · Konnektora" biçiminde sekme başlığı üretir. */
export function formatDocumentTitle(...parts: Array<string | null | undefined>) {
  return [...parts.map((part) => part?.trim()).filter(Boolean), SITE_TITLE].join(" · ");
}

/** 28/11 #49: detay sayfaları için "%Ad% | Konnektora". */
export function entityDocumentTitle(name: string | null | undefined) {
  const value = name?.trim();
  return value ? `${value} | ${SITE_TITLE}` : null;
}

/** 28/11 #49: yardım merkezi SSS konu ve maddeleri için "Yardım - %Başlık% | Konnektora". */
export function helpDocumentTitle(name: string | null | undefined, language: "tr" | "en" = "tr") {
  const value = name?.trim();
  return value ? `${language === "tr" ? "Yardım" : "Help"} - ${value} | ${SITE_TITLE}` : null;
}

/**
 * 28/11 #49 7A–7C: profil başlığı. Bireysel üyede ad görülebiliyorsa "Ad Soyad (@kullanıcı)", görülemiyorsa
 * "@kullanıcı"; kurumsal üyede "Marka (@kullanıcı)". API ad gizliyken "name" alanına kullanıcı adını koyar.
 */
export function profileDocumentTitle(profile: { name: string; username?: string | null; accountType?: string; companyName?: string | null }) {
  const username = profile.username && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(profile.username) ? profile.username : null;
  const handle = username ? `@${username}` : null;
  const shown = profile.accountType === "corporate" ? profile.companyName?.trim() : profile.name?.trim();
  const nameVisible = Boolean(shown && (!username || shown.toLocaleLowerCase("tr-TR") !== username.toLocaleLowerCase("tr-TR")) && shown !== "Konnektora üyesi");
  if (nameVisible && handle) return `${shown} (${handle}) | ${SITE_TITLE}`;
  if (handle) return `${handle} | ${SITE_TITLE}`;
  return entityDocumentTitle(shown || profile.name);
}

type Language = "tr" | "en";
const pageTitles: Array<[RegExp, string, string]> = [
  [/^\/$/, DEFAULT_DOCUMENT_TITLE, DEFAULT_DOCUMENT_TITLE],
  [/^\/tags(\/[^/]+)?\/?$/, "Konnektora | Etiketler", "Konnektora | Tags"],
  [/^\/events\/create\/?$/, "Etkinlik oluştur | Konnektora", "Create event | Konnektora"],
  [/^\/events(\/[^/]+)?\/?$/, "Konnektora | Etkinlikler", "Konnektora | Events"],
  [/^\/places(\/[^/]+)?\/?$/, "Konnektora | Mekânlar", "Konnektora | Places"],
  [/^\/community(\/.*)?$/, "Üyeler | Konnektora", "Members | Konnektora"],
  [/^\/feed\/?$/, "Olan biten | Konnektora", "What's happening | Konnektora"],
  [/^\/messages\/?$/, "Mesajlar | Konnektora", "Messages | Konnektora"],
  [/^\/notifications\/?$/, "Bildirimler | Konnektora", "Notifications | Konnektora"],
  [/^\/contacts\/?$/, "Üyeliğe davet | Konnektora", "Invite to membership | Konnektora"],
  [/^\/settings(\/.*)?$/, "Ayarlar merkezi | Konnektora", "Settings center | Konnektora"],
  [/^\/tickets\/?$/, "Biletlerim | Konnektora", "My tickets | Konnektora"],
  [/^\/store\/?$/, "Konnektora Store", "Konnektora Store"],
  [/^\/business\/?$/, "Konnektora Business", "Konnektora Business"],
  [/^\/contact\/?$/, "Bize yazın | Konnektora", "Write to us | Konnektora"],
  [/^\/help\/faqs\/?$/, "Yardım - Sık sorulan sorular | Konnektora", "Help - Frequently asked questions | Konnektora"],
  [/^\/help(\/.*)?$/, "Yardım merkezi | Konnektora", "Help center | Konnektora"],
  [/^\/kampanyalar\/?$/, "Konnektora kampanyaları", "Konnektora campaigns"],
  [/^\/login\/?$/, "Giriş yap | Konnektora", "Log in | Konnektora"],
  [/^\/onboarding\/?$/, "Hesap oluştur | Konnektora", "Create account | Konnektora"],
];

/** 28/11 #49: rota → başlık haritası. Detay sayfaları varlık adını useDocumentTitle ile ayrıca verir. */
export function routeDocumentTitle(pathname: string, search = "", language: Language = "tr") {
  if (/^\/places\/?$/.test(pathname) && new URLSearchParams(search).get("create") === "1") return language === "tr" ? "Mekân oluştur | Konnektora" : "Create place | Konnektora";
  const match = pageTitles.find(([pattern]) => pattern.test(pathname));
  return match ? (language === "tr" ? match[1] : match[2]) : DEFAULT_DOCUMENT_TITLE;
}

/** 28/11 #49: okunmamış bildirim + mesaj toplamı varsa başlığın başına "(N) " eklenir. */
export function withUnreadPrefix(title: string, unread: number) {
  return unread > 0 ? `(${unread}) ${title}` : title;
}

// Sayfaların verdiği başlıklar yığını: en son bağlanan sayfa geçerlidir, sayfadan çıkınca bir öncekine dönülür.
let titleStack: Array<{ id: number; title: string }> = [];
let nextTitleId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const currentOverride = () => titleStack[titleStack.length - 1]?.title ?? null;

/**
 * 26/11 #85, 28/11 #49: sayfaya özgü başlık (ör. etiket/etkinlik/mekân/profil adı). Asıl yazma işini
 * AppLayout'taki DocumentTitleManager yapar; böylece okunmamış sayısı öneki her sayfada tutarlı eklenir.
 * Boş başlık verilirse (ör. veri yüklenirken) rota başlığı kullanılır.
 */
export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    if (!title) return;
    const entry = { id: nextTitleId++, title };
    titleStack = [...titleStack, entry];
    emit();
    return () => { titleStack = titleStack.filter((item) => item.id !== entry.id); emit(); };
  }, [title]);
}

export function usePageTitleOverride() {
  return useSyncExternalStore(subscribe, currentOverride, currentOverride);
}

/** 28/11 #49: AppLayout'ta bir kez çağrılır; rota haritası + sayfa başlığı + "(N) " önekini document.title'a yazar. */
export function useDocumentTitleManager(pathname: string, search: string, language: Language, unread: number) {
  const override = usePageTitleOverride();
  const title = withUnreadPrefix(override ?? routeDocumentTitle(pathname, search, language), unread);
  useEffect(() => { document.title = title; }, [title]);
  return title;
}
