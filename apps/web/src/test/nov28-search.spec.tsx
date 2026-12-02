import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { LanguageProvider } from "../lib/i18n";
import { centeredSearchLeft, clearRecent, defaultSearchTab, HeaderSearch, readRecent, rememberQuery } from "../components/HeaderSearch";
import { SearchPage, searchTypeCounts } from "../pages/SearchPage";
import { TagNotFound } from "../components/TagNotFound";
import { isValidTagName, similarTags, tagNameFromSlug, tagSimilarity } from "../lib/tagSimilarity";

const apiMocks = vi.hoisted(() => ({
  listTrendingSearches: vi.fn(),
  logSearchQuery: vi.fn(),
  searchDiscovery: vi.fn(),
}));
vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, ...apiMocks };
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = (n: number, kind: "user" | "tag" | "event" | "place", title: string) => ({ kind, id: id(n), title, subtitle: null, href: `/${kind}/${n}`, imageUrl: null, meta: null });

function Where() { const location = useLocation(); return <output data-testid="where">{location.pathname}{location.search}</output>; }
function providers(children: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}><LanguageProvider><MemoryRouter initialEntries={[path]}><Routes><Route path="*" element={<>{children}<Where/></>}/></Routes></MemoryRouter></LanguageProvider></QueryClientProvider>;
}

// Üzerine gelince düğme kutuya dönüşür; kutuya tıklayınca odaklanır ve panel açılır.
async function openSearch(user: ReturnType<typeof userEvent.setup>) {
  await user.hover(screen.getByRole("button", { name: "Ara" }));
  await user.click(screen.getByRole("textbox", { name: "Ara" }));
}

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (query: string) => ({ matches: query.includes("min-width"), media: query, addEventListener() {}, removeEventListener() {} }) });
  apiMocks.listTrendingSearches.mockResolvedValue({ items: [{ query: "Caz", count: 4, window: "6h" }, { query: "Tiyatro", count: 9, window: "48h" }] });
  apiMocks.logSearchQuery.mockResolvedValue(undefined);
  apiMocks.searchDiscovery.mockResolvedValue({ query: "caz", total: 0, items: [] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("28/11 #1 başlık arama kutusu", () => {
  it("varsayılan sekme: son arama yoksa trend, varsa son aramalar", () => {
    expect(defaultSearchTab(0)).toBe("trending");
    expect(defaultSearchTab(2)).toBe("recent");
    rememberQuery("caz");
    expect(readRecent()).toHaveLength(1);
    clearRecent();
    expect(readRecent()).toEqual([]);
  });

  it("'Ara' logo ile ilk menü öğesinin tam ortasına konur; yer yoksa menüde kalır", () => {
    // logo sağ kenarı 200, "Akış" (düğme akıştan çıkınca) 400 → orta 300, düğme 80px → nav içinde 300 - 40 - 220 = 40
    expect(centeredSearchLeft({ logoRight: 200, nextLeft: 400, navLeft: 220, width: 80, inFlow: false })).toBe(40);
    // akış içindeyken menü öğeleri (80 + 6) / 2 = 43px sola kayacağı için önceden hesaba katılır
    expect(centeredSearchLeft({ logoRight: 200, nextLeft: 443, navLeft: 220, width: 80, inFlow: true })).toBe(40);
    expect(centeredSearchLeft({ logoRight: 200, nextLeft: 270, navLeft: 220, width: 80, inFlow: false })).toBeNull();
  });

  it("sekmeler, Temizle ve trend aramalar", async () => {
    rememberQuery("seramik");
    const user = userEvent.setup();
    render(providers(<HeaderSearch language="tr"/>));
    await openSearch(user);
    expect(screen.getByRole("tab", { name: "Son aramalarınız" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /seramik/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Temizle" }));
    expect(readRecent()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Temizle" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Trend aramalar" }));
    expect(screen.queryByRole("button", { name: "Temizle" })).toBeNull();
    expect(await screen.findByRole("button", { name: /Caz.*Son 6 saatte çok arandı/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Tiyatro.*Son 48 saatte çok arandı/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Tiyatro/ }));
    expect(screen.getByTestId("where")).toHaveTextContent("/search?q=Tiyatro");
  });

  it("son arama yoksa trend sekmesi açılır; 'Sonuçları arama sayfasında göster' kutuyu temizleyip kapatır", async () => {
    apiMocks.searchDiscovery.mockResolvedValue({ query: "caz", total: 1, items: [item(1, "user", "@caz")] });
    const user = userEvent.setup();
    render(providers(<HeaderSearch language="tr"/>));
    await openSearch(user);
    expect(screen.getByRole("tab", { name: "Trend aramalar" })).toHaveAttribute("aria-selected", "true");
    await user.type(screen.getByRole("textbox", { name: "Ara" }), "caz");
    const more = await screen.findByRole("link", { name: "Sonuçları arama sayfasında göster" });
    await user.click(more);
    expect(screen.getByTestId("where")).toHaveTextContent("/search?q=caz");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Ara" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ara" })).toBeVisible();
  });

  it("seçilen sonuç aramayı trend için kaydeder", async () => {
    apiMocks.searchDiscovery.mockResolvedValue({ query: "caz", total: 1, items: [item(1, "user", "@caz")] });
    const user = userEvent.setup();
    render(providers(<HeaderSearch language="tr"/>));
    await openSearch(user);
    await user.type(screen.getByRole("textbox", { name: "Ara" }), "caz");
    await user.click(await screen.findByRole("button", { name: /@caz/ }));
    expect(apiMocks.logSearchQuery).toHaveBeenCalledWith("caz", "header");
  });
});

describe("28/11 #47 arama sayfası sekmeleri", () => {
  const items = [item(1, "user", "@caz"), item(2, "tag", "#caz"), item(3, "event", "Caz Akşamı"), item(4, "event", "Caz Festivali")];

  it("sayılar ve boş sekmelerin gizlenmesi", () => {
    expect(searchTypeCounts(items)).toEqual([{ tab: "all", count: 4 }, { tab: "tag", count: 1 }, { tab: "event", count: 2 }, { tab: "user", count: 1 }]);
    expect(searchTypeCounts([])).toEqual([]);
  });

  it("sekmeye göre filtreler, sıra sunucudan geldiği gibi kalır; arama kaydedilir", async () => {
    apiMocks.searchDiscovery.mockResolvedValue({ query: "caz", total: 4, items });
    const user = userEvent.setup();
    render(providers(<SearchPage/>, "/search?q=caz"));
    expect(await screen.findByRole("tab", { name: "Tümü (4)" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Etiketler (1)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Etkinlikler (2)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Üyeler (1)" })).toBeVisible();
    expect(screen.queryByRole("tab", { name: /Mekânlar/ })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Etkinlikler (2)" }));
    expect(screen.getByText("Caz Akşamı")).toBeVisible();
    expect(screen.queryByText("@caz")).toBeNull();
    expect(apiMocks.logSearchQuery).toHaveBeenCalledWith("caz", "search_page");
  });

  it("sonuç yoksa sekme yok, etiket oluşturma durumu korunur", async () => {
    render(providers(<SearchPage/>, "/search?q=Seramik"));
    expect(await screen.findByText("Eşleşen bir sonuç bulunamadı; ama dilerseniz böyle bir etiket oluşturabilirsiniz.")).toBeVisible();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByRole("link", { name: "“Seramik” etiketini oluştur" })).toHaveAttribute("href", "/tags?create=Seramik");
  });
});

describe("28/11 #60 bulunamayan etiket sayfası", () => {
  const tags = [
    { id: id(1), name: "caz müzik", slug: "caz-muzik", usageCount: 5 },
    { id: id(2), name: "caz", slug: "caz", usageCount: 50 },
    { id: id(3), name: "yoga", slug: "yoga", usageCount: 9 },
    { id: id(4), name: "cazibe", slug: "cazibe", usageCount: 1 },
  ];

  it("benzerlik Türkçe karakterlere duyarsız; uzak adlar elenir; en fazla 10 öneri", () => {
    expect(tagNameFromSlug("caz-muzigi")).toBe("caz muzigi");
    expect(tagNameFromSlug("%C3%A7ay")).toBe("çay");
    expect(tagSimilarity("Caz Müzik", "caz muzik")).toBe(1);
    expect(similarTags("caz muzigi", tags).map((tag) => tag.name)).toEqual(["caz müzik", "caz", "cazibe"]);
    expect(similarTags("caz", Array.from({ length: 20 }, (_, n) => ({ name: `caz ${n}` })))).toHaveLength(10);
    expect(isValidTagName("a")).toBe(false);
    expect(isValidTagName("--")).toBe(false);
    expect(isValidTagName("caz müziği")).toBe(true);
  });

  it("başlık, 'Şunu mu demek istediniz:' listesi ve etiket oluşturma kutusu", () => {
    render(providers(<TagNotFound language="tr" slug="caz-muzigi" tags={tags}/>));
    expect(screen.getByRole("heading", { level: 1, name: "“caz muzigi” etiketi bulunamadı." })).toBeVisible();
    expect(screen.queryByText("Tüm ilgi alanları")).toBeNull();
    expect(screen.getByRole("heading", { name: "Şunu mu demek istediniz:" })).toBeVisible();
    expect(screen.getByRole("link", { name: "#caz müzik" })).toHaveAttribute("href", "/tags/caz-muzik");
    expect(screen.queryByRole("link", { name: "#yoga" })).toBeNull();
    expect(screen.getByText("Dilerseniz böyle bir etiket oluşturabilirsiniz.")).toBeVisible();
    expect(screen.getByRole("link", { name: "“caz muzigi” etiketini oluştur" })).toHaveAttribute("href", "/tags?create=caz%20muzigi");
  });

  it("geçersiz adda oluşturma kutusu gösterilmez", async () => {
    render(providers(<TagNotFound language="tr" slug="-" tags={tags}/>));
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Etiket bulunamadı."));
    expect(screen.queryByText("Dilerseniz böyle bir etiket oluşturabilirsiniz.")).toBeNull();
  });
});
