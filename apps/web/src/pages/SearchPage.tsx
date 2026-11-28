import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { DiscoverySearch } from "@konnektora/shared";
import { DiscoveryCard } from "../components/DiscoveryCard";
import { logSearchQuery, searchDiscovery } from "../lib/api";
import { useLanguage } from "../lib/i18n";

/** 28/11 #47-1: içerik tipi sekmeleri (sıra testçinin listesindeki gibi). */
export const SEARCH_TYPE_TABS = ["all", "tag", "event", "place", "user"] as const;
export type SearchTypeTab = (typeof SEARCH_TYPE_TABS)[number];

/** 28/11 #47-2/3: her sekmenin sonuç sayısı; sonucu olmayan sekmeler listeden çıkar. */
export function searchTypeCounts(items: DiscoverySearch["items"]): Array<{ tab: SearchTypeTab; count: number }> {
  return SEARCH_TYPE_TABS
    .map((tab) => ({ tab, count: tab === "all" ? items.length : items.filter((item) => item.kind === tab).length }))
    .filter((entry) => entry.count > 0);
}

export function SearchPage() {
  const { language } = useLanguage();
  const c = language === "tr" ? {
    eyebrow: "Konnektora Keşif", title: "Her şeyi ara", lead: "Üyeleri, ilgi alanlarını, etkinlikleri ve mekânları tek yerden bul.", search: "Ara", placeholder: "Her şeyi ara", min: "Aramak için en az iki karakter yaz.", results: "sonuçları", result: "sonuç", empty: "Eşleşen bir sonuç bulunamadı; ama dilerseniz böyle bir etiket oluşturabilirsiniz.", create: (value: string) => `“${value}” etiketini oluştur`,
    tabs: { all: "Tümü", tag: "Etiketler", event: "Etkinlikler", place: "Mekânlar", user: "Üyeler" } as Record<SearchTypeTab, string>, tabsLabel: "Sonuç türü",
  } : {
    eyebrow: "Konnektora Discovery", title: "Search everything", lead: "Find members, tags, events and places in one place.", search: "Search", placeholder: "Search everything", min: "Enter at least two characters to search.", results: "results", result: "results", empty: "No matching result was found, but you can create a tag with this name.", create: (value: string) => `Create “${value}” tag`,
    tabs: { all: "All", tag: "Tags", event: "Events", place: "Places", user: "Members" } as Record<SearchTypeTab, string>, tabsLabel: "Result type",
  };
  const [params, setParams] = useSearchParams();
  const query = params.get("q")?.trim() ?? "";
  const [tab, setTab] = useState<SearchTypeTab>("all");
  const results = useQuery({ queryKey: ["discovery-search", query], queryFn: () => searchDiscovery(query), enabled: query.length >= 2 });
  // 28/11 #1: arama sayfasındaki aramalar "Trend aramalar" için kaydedilir; yeni aramada "Tümü" sekmesine dönülür.
  useEffect(() => { setTab("all"); if (query.length >= 2) void logSearchQuery(query, "search_page"); }, [query]);
  const items = results.data?.items ?? [];
  const tabs = searchTypeCounts(items);
  const activeTab = tabs.some((entry) => entry.tab === tab) ? tab : "all";
  const visible = activeTab === "all" ? items : items.filter((item) => item.kind === activeTab);
  return <section className="page search-page">
    <header><span className="eyebrow">{c.eyebrow}</span><h1>{c.title}</h1><p>{c.lead}</p></header>
    <form className="global-search" key={query} onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); const value = String(new FormData(event.currentTarget).get("q") ?? "").trim(); if (value.length >= 2) setParams({ q: value }); }}>
      <Search size={22} /><input aria-label={c.search} defaultValue={query} name="q" placeholder={c.placeholder} minLength={2} required /><button className="primary-action" type="submit">{c.search}</button>
    </form>
    {query.length >= 2 ? <div className="section-header"><h2>“{query}” {c.results}</h2><span>{results.data?.total ?? 0} {c.result}</span></div> : <p className="empty-state">{c.min}</p>}
    {/* 28/11 #47: içerik tipi sekmeleri; sıralama sunucudaki başlık aramasıyla aynı öncelikle gelir. */}
    {query.length >= 2 && tabs.length ? <div aria-label={c.tabsLabel} className="feed-tabs search-type-tabs" role="tablist">
      {tabs.map((entry) => <button aria-selected={activeTab === entry.tab} className={activeTab === entry.tab ? "active" : ""} key={entry.tab} onClick={() => setTab(entry.tab)} role="tab" type="button">{c.tabs[entry.tab]} ({entry.count})</button>)}
    </div> : null}
    <div className="discovery-results">{visible.map((item) => <DiscoveryCard item={item} key={`${item.kind}-${item.id}`} />)}</div>
    {!results.isLoading && query.length >= 2 && !items.length ? <div className="empty-state"><p>{c.empty}</p><Link className="primary-action" to={`/tags?create=${encodeURIComponent(query)}`}>{c.create(query)}</Link></div> : null}
  </section>;
}
