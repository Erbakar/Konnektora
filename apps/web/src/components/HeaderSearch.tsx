import { useQuery } from "@tanstack/react-query";
import { History, Search, Tag, TrendingUp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { DiscoverySearch } from "@konnektora/shared";
import { createUserTag, getUserSession, listTrendingSearches, logSearchQuery, resolveMediaUrl, searchDiscovery } from "../lib/api";
import { formatShortDateTime, placeLocationLabel } from "../lib/formats";

type SearchItem = DiscoverySearch["items"][number];
/** 26/11 #82-4: son aramalar yalnız seçilen sonuçları değil, Enter / "Arama sayfasında göster" ile yapılan aramaları da tutar. */
type RecentItem = Omit<SearchItem, "kind"> & { kind: SearchItem["kind"] | "query" };
const RECENT_KEY = "konnektora:recent-searches";
const RECENT_LIMIT = 5;

export function readRecent(): RecentItem[] {
  try { const value = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(value) ? value.filter((row) => row && typeof row.id === "string" && typeof row.href === "string").slice(0, RECENT_LIMIT) : []; } catch { return []; }
}
export function rememberRecent(item: RecentItem) {
  try { window.localStorage.setItem(RECENT_KEY, JSON.stringify([item, ...readRecent().filter((row) => row.id !== item.id)].slice(0, RECENT_LIMIT))); } catch { /* depolama kapalı */ }
}
/** 28/11 #1-3: "Temizle" — kullanıcının arama geçmişi silinir. */
export function clearRecent() {
  try { window.localStorage.removeItem(RECENT_KEY); } catch { /* depolama kapalı */ }
}
/** 28/11 #1-4: açılışta son arama varsa "Son aramalarınız", yoksa "Trend aramalar" seçili gelir. */
export function defaultSearchTab(recentCount: number): "recent" | "trending" {
  return recentCount > 0 ? "recent" : "trending";
}

/**
 * 28/11 #1-5: "Ara" düğmesinin logonun sağ kenarı ile ilk menü öğesinin ("Akış") sol kenarının tam ortasına gelmesi için
 * düğmenin nav içindeki sol konumu. Yer yetmiyorsa null (düğme menünün başında kalır).
 * `inFlow`: ölçüm sırasında düğme henüz akış içinde; çıkınca menü öğeleri (genişlik + 6px) / 2 kadar sola kayar.
 */
export function centeredSearchLeft(input: { logoRight: number; nextLeft: number; navLeft: number; width: number; inFlow: boolean }): number | null {
  const nextLeft = input.inFlow ? input.nextLeft - (input.width + 6) / 2 : input.nextLeft;
  const gap = nextLeft - input.logoRight;
  if (gap < input.width + (input.inFlow ? 16 : 8)) return null;
  return Math.round((input.logoRight + nextLeft) / 2 - input.width / 2 - input.navLeft);
}

export function rememberQuery(text: string) {
  const query = text.trim();
  if (!query) return;
  rememberRecent({ kind: "query", id: `query:${query.toLocaleLowerCase("tr-TR")}`, title: query, subtitle: null, meta: null, imageUrl: null, href: `/search?q=${encodeURIComponent(query)}` });
}

/**
 * 26/11 #82-2, #82-3: başlık aramasında etkinlik ve mekân sonuçlarının ikinci satırı.
 * Etkinlik: "Başlangıç @Çevrim içi" / "Başlangıç @Mekân, İlçe, Şehir, Ülke" / hibritte "Başlangıç @Çevrim içi & Mekân, …".
 * Mekân: "İlçe, Şehir, Ülke". Diğer türler değişmeden alt başlık/meta gösterir.
 */
export function searchItemSubtitle(item: RecentItem, language: "tr" | "en"): string | null {
  if (item.kind === "event") {
    const online = language === "tr" ? "Çevrim içi" : "Online";
    const place = [item.venueName?.trim(), placeLocationLabel({ city: item.city, region: item.region, country: item.country }, language)].filter(Boolean).join(", ");
    const where = item.eventFormat === "online" ? online : item.eventFormat === "hybrid" ? [online, place].filter(Boolean).join(" & ") : place;
    const when = formatShortDateTime(item.startsAt as string | Date | undefined);
    return [when, where ? `@${where}` : ""].filter(Boolean).join(" ") || null;
  }
  if (item.kind === "place") return placeLocationLabel({ city: item.city, region: item.region, country: item.country }, language) || null;
  if (item.kind === "query") return language === "tr" ? "Arama" : "Search";
  return item.subtitle ?? item.meta ?? null;
}

/**
 * 23/11 #50: masaüstü başlığında navigasyonun başındaki "Ara".
 * Üzerine gelince kutu sağa doğru açılır; tıklanınca odaklanır; yazdıkça etkinlik, mekân, etiket ve üyelerde anlık arama yapılır.
 * 28/11 #1: boşken iki sekme — "Son aramalarınız / Trend aramalar" (+ "Temizle"); sonuçlar sunucudaki ortak öncelik
 * sırasıyla gelir; birebir etiket yoksa en sonda "Etiket oluştur", en altta "Sonuçları arama sayfasında göster".
 * Kutu ve pencere dışına tıklanınca her şey kapanır. Tablette (≤1100px) doğrudan arama sayfasına gider.
 */
export function HeaderSearch({ language }: { language: "tr" | "en" }) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const navigate = useNavigate();
  const user = getUserSession();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const triggerWidth = useRef(0);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [recent, setRecent] = useState<RecentItem[]>([]);
  const [tab, setTab] = useState<"recent" | "trending">("recent");
  const [tagError, setTagError] = useState("");
  const [centerLeft, setCenterLeft] = useState<number | null>(null);
  const centered = useRef(false);
  centered.current = centerLeft !== null;
  useEffect(() => { const timer = window.setTimeout(() => setDebounced(query.trim()), 200); return () => window.clearTimeout(timer); }, [query]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) { setOpen(false); setQuery(""); setTagError(""); } };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { setOpen(false); setQuery(""); input.current?.blur(); } };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", escape); };
  }, [open]);
  // 28/11 #1-5: "Ara" logo ile ilk menü öğesinin tam ortasında; ekran boyutu, yazı tipi ve menü değiştikçe yeniden ölçülür.
  useLayoutEffect(() => {
    const element = root.current;
    const nav = element?.parentElement;
    if (!element || !nav) return;
    const measure = () => {
      const trigger = element.querySelector<HTMLElement>(".header-search-trigger");
      if (trigger?.offsetWidth) triggerWidth.current = trigger.offsetWidth;
      const logo = document.querySelector<HTMLElement>(".corp-topbar .brand img") ?? document.querySelector<HTMLElement>(".corp-topbar .brand");
      const next = Array.from(nav.children).find((child): child is HTMLElement => child !== element && child instanceof HTMLElement && child.getClientRects().length > 0);
      const desktop = window.matchMedia?.("(min-width: 1101px)").matches ?? false;
      if (!desktop || !logo || !next || !triggerWidth.current) { setCenterLeft(null); return; }
      setCenterLeft(centeredSearchLeft({ logoRight: logo.getBoundingClientRect().right, nextLeft: next.getBoundingClientRect().left, navLeft: nav.getBoundingClientRect().left, width: triggerWidth.current, inFlow: !centered.current }));
    };
    measure();
    window.addEventListener("resize", measure);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    resize?.observe(nav);
    const brand = document.querySelector(".corp-topbar .brand");
    if (brand) resize?.observe(brand);
    const mutation = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => measure());
    mutation?.observe(nav, { childList: true });
    void document.fonts?.ready.then(measure);
    return () => { window.removeEventListener("resize", measure); resize?.disconnect(); mutation?.disconnect(); };
  }, [centerLeft]);
  const results = useQuery({ queryKey: ["header-search", debounced], queryFn: () => searchDiscovery(debounced), enabled: open && debounced.length >= 1, staleTime: 30_000 });
  const trending = useQuery({ queryKey: ["search-trending"], queryFn: () => listTrendingSearches(), enabled: open, staleTime: 60_000 });
  const items = results.data?.items ?? [];
  const exactTag = items.some((item) => item.kind === "tag" && item.title.replace(/^#/, "").toLocaleLowerCase("tr-TR") === debounced.replace(/^#/, "").toLocaleLowerCase("tr-TR"));
  const expanded = open || hover || Boolean(query);

  function openPanel() {
    const stored = readRecent();
    setRecent(stored);
    if (!open) setTab(defaultSearchTab(stored.length));
    setOpen(true);
  }
  function activate() {
    if (window.matchMedia("(max-width: 1100px)").matches) { navigate("/search"); return; }
    openPanel();
    window.requestAnimationFrame(() => input.current?.focus());
  }
  /** 28/11 #1-7.2: arama sayfasına geçerken kutu temizlenir; odak ve üzerine gelme görünümü kalkar. */
  function reset() { setOpen(false); setQuery(""); setDebounced(""); setHover(false); setTagError(""); input.current?.blur(); }
  function goToSearchPage(text: string) { const value = text.trim(); if (!value) return; rememberQuery(value); reset(); navigate(`/search?q=${encodeURIComponent(value)}`); }
  function choose(item: RecentItem) {
    if (debounced) void logSearchQuery(debounced, "header");
    rememberRecent(item); reset(); navigate(item.href);
  }
  async function createTag() {
    const name = debounced.replace(/^#/, "").trim();
    if (!name) return;
    if (!user) { navigate(`/login?next=${encodeURIComponent("/tags")}`); return; }
    try { const tag = await createUserTag({ name }); reset(); navigate(`/tags/${tag.slug}`); }
    catch (error) { setTagError(error instanceof Error ? error.message : t("Etiket oluşturulamadı.", "The tag could not be created.")); }
  }
  // 26/11 #82-6: etiket ikonu başlık navigasyonundaki "İlgi alanları" ikonuyla aynı ve daha belirgin.
  const row = (item: RecentItem) => { const subtitle = searchItemSubtitle(item, language); return <button className="header-search-row" key={`${item.kind}-${item.id}`} onClick={() => choose(item)} type="button">
    <span className="header-search-thumb">{item.kind === "tag" ? <Tag size={22} strokeWidth={2.2}/> : item.kind === "query" ? <History size={20}/> : item.imageUrl ? <img alt="" src={resolveMediaUrl(item.imageUrl)}/> : <span>{item.title.slice(0, 1).toUpperCase()}</span>}</span>
    <span><strong>{item.kind === "tag" ? `# ${item.title.replace(/^#/, "")}` : item.title}</strong>{subtitle ? <small>{subtitle}</small> : null}</span>
  </button>; };
  const trendingItems = trending.data?.items ?? [];
  // 28/11 #1-2: seçili sekme bugünkü başlık stiliyle, seçili olmayan aynı yazı tipinde ama yeşil.
  const tabButton = (value: "recent" | "trending", label: string) => <button aria-selected={tab === value} className={`header-search-tab${tab === value ? " is-active" : ""}`} onClick={() => { setTab(value); input.current?.focus(); }} role="tab" type="button">{label}</button>;

  return <div className={`header-search${expanded ? " is-expanded" : ""}${open ? " is-open" : ""}${centerLeft !== null ? " is-centered" : ""}`} ref={root} style={centerLeft !== null ? { left: `${centerLeft}px` } : undefined} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
    {expanded ? <label className="header-search-box">
      <Search size={17} aria-hidden="true"/>
      <input ref={input} aria-label={t("Ara", "Search")} onChange={(event) => { setQuery(event.target.value); setTagError(""); }} onFocus={openPanel} onKeyDown={(event) => { if (event.key === "Enter" && query.trim()) goToSearchPage(query); }} placeholder={t("Herhangi bir şey ara…", "Search anything…")} value={query}/>
    </label> : <button className="header-search-trigger" onClick={activate} onFocus={() => setHover(true)} type="button"><Search size={17} aria-hidden="true"/><span>{t("Ara", "Search")}</span></button>}
    {open ? <div className="header-search-panel" role="dialog" aria-label={t("Arama", "Search")}>
      {!debounced ? <>
        <div className="header-search-tabs" role="tablist" aria-label={t("Arama listeleri", "Search lists")}>
          {tabButton("recent", t("Son aramalarınız", "Your recent searches"))}
          <span aria-hidden="true">/</span>
          {tabButton("trending", t("Trend aramalar", "Trending searches"))}
          {tab === "recent" && recent.length ? <button className="header-search-clear" onClick={() => { clearRecent(); setRecent([]); input.current?.focus(); }} type="button">{t("Temizle", "Clear")}</button> : null}
        </div>
        {tab === "recent"
          ? recent.length ? recent.map(row) : <p className="header-search-empty">{t("Henüz arama yapmadınız. Etkinlik, mekân, etiket veya üye arayın.", "No searches yet. Search events, places, tags or members.")}</p>
          : trending.isLoading ? <p className="header-search-empty">{t("Yükleniyor…", "Loading…")}</p>
          : trendingItems.length ? trendingItems.map((item) => <button className="header-search-row" key={`trend-${item.query}`} onClick={() => goToSearchPage(item.query)} type="button">
            <span className="header-search-thumb"><TrendingUp size={20}/></span>
            <span><strong>{item.query}</strong><small>{item.window === "6h" ? t("Son 6 saatte çok arandı", "Popular in the last 6 hours") : t("Son 48 saatte çok arandı", "Popular in the last 48 hours")}</small></span>
          </button>)
          : <p className="header-search-empty">{t("Son 48 saatte öne çıkan bir arama yok.", "No trending searches in the last 48 hours.")}</p>}
      </> : <>
        <small className="header-search-caption">{results.isLoading ? t("Aranıyor…", "Searching…") : t(`${results.data?.total ?? items.length} sonuç:`, `${results.data?.total ?? items.length} results:`)}</small>
        <div className="header-search-results">
          {items.map(row)}
          {!results.isLoading && debounced.replace(/^#/, "").trim() && !exactTag ? <button className="header-search-row is-create" onClick={() => void createTag()} type="button"><span className="header-search-thumb"><Tag size={22} strokeWidth={2.2}/></span><span><strong><span className="muted">{t("Etiket oluştur:", "Create tag:")}</span> # {debounced.replace(/^#/, "").trim()}</strong></span></button> : null}
          {tagError ? <p className="form-error">{tagError}</p> : null}
        </div>
        <Link className="header-search-more" onClick={(event) => { event.preventDefault(); goToSearchPage(debounced); }} to={`/search?q=${encodeURIComponent(debounced)}`}>{t("Sonuçları arama sayfasında göster", "Show results on the search page")}</Link>
      </>}
    </div> : null}
  </div>;
}
