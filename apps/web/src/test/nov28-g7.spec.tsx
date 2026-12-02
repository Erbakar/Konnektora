import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider } from "../lib/i18n";
import { displayWebsite } from "../lib/formats";
import { birthdayHeading, isBirthdayOn, mergeProfileTags } from "../lib/profileDisplay";
import { DEFAULT_DOCUMENT_TITLE, entityDocumentTitle, helpDocumentTitle, profileDocumentTitle, routeDocumentTitle, withUnreadPrefix } from "../lib/useDocumentTitle";
import { normalizeWebsiteInputs, visibleWebsiteSlots, WebsiteFields } from "../components/WebsiteFields";
import { frameDifference, pickVerificationTasks } from "../components/ProfileVerificationPanel";
import { CommunityPage } from "../pages/CommunityPage";

const apiMocks = vi.hoisted(() => ({
  getUserSession: vi.fn(),
  listFollowing: vi.fn(),
  listGuestLists: vi.fn(),
  listMemberSuggestions: vi.fn(),
  listNewMembers: vi.fn(),
  listBirthdayMembers: vi.fn(),
  getMembership: vi.fn(),
}));
vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, ...apiMocks };
});

function providers(children: ReactNode, initialEntry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}><LanguageProvider><MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter></LanguageProvider></QueryClientProvider>;
}

describe("28/11 #49 sayfa başlıkları", () => {
  it("rota haritasından başlık üretir", () => {
    expect(routeDocumentTitle("/")).toBe("Konnektora | Curated Community Events");
    expect(routeDocumentTitle("/tags")).toBe("Konnektora | Etiketler");
    expect(routeDocumentTitle("/events")).toBe("Konnektora | Etkinlikler");
    expect(routeDocumentTitle("/places")).toBe("Konnektora | Mekânlar");
    expect(routeDocumentTitle("/events/create")).toBe("Etkinlik oluştur | Konnektora");
    expect(routeDocumentTitle("/places", "?create=1")).toBe("Mekân oluştur | Konnektora");
    expect(routeDocumentTitle("/community")).toBe("Üyeler | Konnektora");
    expect(routeDocumentTitle("/feed")).toBe("Olan biten | Konnektora");
    expect(routeDocumentTitle("/messages")).toBe("Mesajlar | Konnektora");
    expect(routeDocumentTitle("/notifications")).toBe("Bildirimler | Konnektora");
    expect(routeDocumentTitle("/contacts")).toBe("Üyeliğe davet | Konnektora");
    expect(routeDocumentTitle("/settings/privacy")).toBe("Ayarlar merkezi | Konnektora");
    expect(routeDocumentTitle("/tickets")).toBe("Biletlerim | Konnektora");
    expect(routeDocumentTitle("/store")).toBe("Konnektora Store");
    expect(routeDocumentTitle("/business")).toBe("Konnektora Business");
    expect(routeDocumentTitle("/contact")).toBe("Bize yazın | Konnektora");
    expect(routeDocumentTitle("/help")).toBe("Yardım merkezi | Konnektora");
    expect(routeDocumentTitle("/help/faqs")).toBe("Yardım - Sık sorulan sorular | Konnektora");
    expect(routeDocumentTitle("/kampanyalar")).toBe("Konnektora kampanyaları");
    expect(routeDocumentTitle("/login")).toBe("Giriş yap | Konnektora");
    expect(routeDocumentTitle("/onboarding")).toBe("Hesap oluştur | Konnektora");
    expect(routeDocumentTitle("/privacy")).toBe(DEFAULT_DOCUMENT_TITLE);
  });
  it("detay, yardım ve profil başlıklarını ve okunmamış önekini üretir", () => {
    expect(entityDocumentTitle(" Caz ")).toBe("Caz | Konnektora");
    expect(helpDocumentTitle("Biletler")).toBe("Yardım - Biletler | Konnektora");
    expect(profileDocumentTitle({ name: "Ada Yılmaz", username: "ada", accountType: "individual" })).toBe("Ada Yılmaz (@ada) | Konnektora");
    expect(profileDocumentTitle({ name: "ada", username: "ada", accountType: "individual" })).toBe("@ada | Konnektora");
    expect(profileDocumentTitle({ name: "Yetkili", username: "studio", accountType: "corporate", companyName: "Studio Ada" })).toBe("Studio Ada (@studio) | Konnektora");
    expect(profileDocumentTitle({ name: "Yetkili", username: "studio", accountType: "corporate", companyName: null })).toBe("@studio | Konnektora");
    expect(withUnreadPrefix("Mesajlar | Konnektora", 3)).toBe("(3) Mesajlar | Konnektora");
    expect(withUnreadPrefix("Mesajlar | Konnektora", 0)).toBe("Mesajlar | Konnektora");
  });
});

describe("28/11 #53 #54 web siteleri", () => {
  it("görünen adresi kısaltır", () => {
    expect(displayWebsite("https://www.ornek.com/")).toBe("ornek.com");
    expect(displayWebsite("http://www.ornek.com/sayfa")).toBe("ornek.com/sayfa");
    expect(displayWebsite("https://blog.ornek.com")).toBe("blog.ornek.com");
  });
  it("son alan dolunca 4'e kadar yeni alan açar", () => {
    expect(visibleWebsiteSlots([])).toEqual([""]);
    expect(visibleWebsiteSlots(["a.com"])).toEqual(["a.com", ""]);
    expect(visibleWebsiteSlots(["a.com", "", ""])).toEqual(["a.com", ""]);
    expect(visibleWebsiteSlots(["a", "b", "c", "d"])).toHaveLength(4);
    expect(normalizeWebsiteInputs([" ornek.com ", "", "https://ornek.com", "http://b.com"])).toEqual(["https://ornek.com", "http://b.com"]);
    render(<WebsiteFields initial={[]} label="Web sitesi"/>);
    fireEvent.change(screen.getByRole("textbox", { name: "Web sitesi 1" }), { target: { value: "a.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Web sitesi 2" }), { target: { value: "b.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Web sitesi 3" }), { target: { value: "c.com" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Web sitesi 4" }), { target: { value: "d.com" } });
    expect(screen.getAllByRole("textbox")).toHaveLength(4);
    cleanup();
  });
});

describe("28/11 #27 #62 profil yardımcıları", () => {
  it("gönderi yazılmış etiketleri duygu olmadan birleştirir", () => {
    const merged = mergeProfileTags(
      [{ tag: { id: "1", slug: "a", name: "A" }, sentiment: "like", lastActivityAt: "2026-11-01T00:00:00Z" }],
      [{ tag: { id: "2", slug: "b", name: "B" }, commentCount: 2, lastActivityAt: "2026-11-20T00:00:00Z" }, { tag: { id: "1", slug: "a", name: "A" }, commentCount: 1 }],
    );
    expect(merged.map((item) => item.tag.id)).toEqual(["2", "1"]);
    expect(merged[0]?.sentiment).toBeUndefined();
  });
  it("doğum gününü gün/ay olarak karşılaştırır (29 Şubat → 28 Şubat)", () => {
    expect(isBirthdayOn("2007-11-28T00:00:00.000Z", new Date(2026, 10, 28, 23, 30))).toBe(true);
    expect(isBirthdayOn("2007-11-29T00:00:00.000Z", new Date(2026, 10, 28))).toBe(false);
    expect(isBirthdayOn("2004-02-29T00:00:00.000Z", new Date(2027, 1, 28))).toBe(true);
    expect(isBirthdayOn(null, new Date())).toBe(false);
    expect(birthdayHeading("2026-11-28", "tr")).toBe("28 Kasım");
  });
});

describe("28/11 #22 sıralı hareket görevleri", () => {
  it("her denemede üç farklı görev seçer ve kare farkını ölçer", () => {
    const tasks = pickVerificationTasks(() => 0.3);
    expect(tasks).toHaveLength(3);
    expect(new Set(tasks.map((task) => task.value)).size).toBe(3);
    const still = new Uint8ClampedArray([10, 10, 10, 255, 20, 20, 20, 255]);
    expect(frameDifference(still, still)).toBe(0);
    expect(frameDifference(still, new Uint8ClampedArray([40, 40, 40, 255, 20, 20, 20, 255]))).toBe(15);
  });
});

describe("28/11 #61 Üyeler sekmeleri", () => {
  const member = { id: "11111111-1111-4111-8111-111111111111", name: "Ece", username: "ece", accountType: "individual", city: null, country: "Türkiye", followerCount: 3, commonTagCount: 0, following: true, birthDate: "2000-11-28T00:00:00.000Z", gender: "female" };
  beforeEach(() => {
    apiMocks.getUserSession.mockReturnValue({ id: "viewer", name: "Kadir", username: "kadir", role: "user", accountType: "individual" });
    apiMocks.listFollowing.mockResolvedValue([]);
    apiMocks.listMemberSuggestions.mockResolvedValue([]);
    apiMocks.listNewMembers.mockResolvedValue([]);
    apiMocks.listGuestLists.mockResolvedValue([]);
    apiMocks.getMembership.mockResolvedValue({ plan: "free", features: [] });
  });
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("Guest lists sekmesi her zaman görünür; yetki yoksa paket mesajı gösterilir", async () => {
    render(providers(<CommunityPage/>, "/community?scope=guests"));
    expect(await screen.findByText("Guest List erişimi için uygun paket veya paylaşılmış bir liste gerekli.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Paketleri incele" })).toHaveAttribute("href", "/store");
  });

  it("bugün doğum günü olan yoksa yarını başlıkla listeler", async () => {
    apiMocks.listBirthdayMembers.mockResolvedValue({ today: "2026-11-28", tomorrow: "2026-11-29", todayMembers: [], tomorrowMembers: [{ ...member, birthDate: "2000-11-29T00:00:00.000Z" }] });
    render(providers(<CommunityPage/>, "/community?scope=birthday"));
    expect(await screen.findByRole("heading", { name: "29 Kasım (Yarın)" })).toBeVisible();
    expect(within(document.querySelector(".community-grid")!).getByRole("link", { name: "@ece" })).toHaveAttribute("href", "/users/ece");
  });

  it("ne bugün ne yarın doğum günü yoksa mesaj gösterir", async () => {
    apiMocks.listBirthdayMembers.mockResolvedValue({ today: "2026-11-28", tomorrow: "2026-11-29", todayMembers: [], tomorrowMembers: [] });
    render(providers(<CommunityPage/>, "/community?scope=birthday"));
    expect(await screen.findByText("Ne bugün, ne de yarın için görebileceğiniz bir doğum günü bulunmamaktadır.")).toBeVisible();
  });
});
