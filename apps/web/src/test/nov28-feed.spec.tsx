import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider } from "../lib/i18n";
import { FeedPage } from "../pages/FeedPage";
import { usePostAnchorScroll, postAnchorHref } from "../lib/postAnchor";
import { activityMatchesContentType, feedContentTypes, sortByNameAZ, truncateLabel, truncateText } from "../lib/feedFilters";

const api = vi.hoisted(() => ({ getUserSession: vi.fn(), getDiscoveryFeed: vi.fn(), listSocialPosts: vi.fn(), listAnnouncements: vi.fn(), listFollowing: vi.fn(), listGuestLists: vi.fn() }));
const entitlement = vi.hoisted(() => ({ value: false }));
vi.mock("../lib/api", async () => ({ ...await vi.importActual<typeof import("../lib/api")>("../lib/api"), ...api }));
vi.mock("../lib/useGuestListEntitlement", () => ({ useGuestListEntitlement: () => ({ canUseGuestLists: entitlement.value }) }));

const me = { id: "11111111-1111-4111-8111-111111111111", accountType: "individual", name: "Ada", role: "user" };
const friend = { id: "33333333-3333-4333-8333-333333333333", name: "Bora", username: "bora", avatarUrl: null };
const stranger = { id: "44444444-4444-4444-8444-444444444444", name: "Cem", username: "cem", avatarUrl: null };
const now = Date.now();
const placePost = { id: "22222222-2222-4222-8222-222222222222", activityId: "comment-abc", kind: "place", title: "Moda Sahnesi", href: "/places/moda-sahnesi", subtitle: null, imageUrl: null, meta: "Kadıköy", city: "Kadıköy", region: "İstanbul", country: "Türkiye", action: "Mekâna ileti yazdı", body: "Merhaba", occurredAt: new Date(now).toISOString(), ownerId: friend.id, actor: friend, canManageContent: false };
const eventCreated = { id: "55555555-5555-4555-8555-555555555555", activityId: "Etkinlik oluşturuldu-e-x", kind: "event", title: "Caz Gecesi", href: "/events/caz-gecesi", subtitle: "Güncel açıklama", imageUrl: null, meta: null, startsAt: new Date(now + 86400000).toISOString(), action: "Etkinlik oluşturuldu", occurredAt: new Date(now - 1000).toISOString(), ownerId: stranger.id, actor: stranger, canManageContent: true };
const mediaUpload = { id: stranger.id, activityId: "profile-media-x", kind: "user", title: "", href: `/users/id/${stranger.id}`, subtitle: null, imageUrl: null, meta: null, action: "Profiline yeni medya ekledi", media: [{ id: "m1", url: "/uploads/a.webp", type: "image" }], occurredAt: new Date(now - 2000).toISOString(), ownerId: stranger.id, actor: stranger, canManageContent: false };

function mount(child: React.ReactNode, path = "/feed") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LanguageProvider><MemoryRouter initialEntries={[path]}>{child}</MemoryRouter></LanguageProvider></QueryClientProvider>);
}

beforeEach(() => {
  window.localStorage.clear();
  entitlement.value = false;
  api.getUserSession.mockReturnValue(me);
  api.listSocialPosts.mockResolvedValue({ items: [] });
  api.listAnnouncements.mockResolvedValue([]);
  api.listFollowing.mockResolvedValue([]);
  api.getDiscoveryFeed.mockResolvedValue({ activities: [placePost, eventCreated, mediaUpload] });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("28/11 Akış maddeleri", () => {
  it("#16 giriş yapmamış ziyaretçiye giriş sayfası gösterir", () => {
    api.getUserSession.mockReturnValue(null);
    mount(<FeedPage/>);
    expect(screen.getByText("Akışı görmek için giriş yap.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Giriş yap" })).toHaveAttribute("href", "/login?next=%2Ffeed");
    expect(api.getDiscoveryFeed).not.toHaveBeenCalled();
  });

  it("#7 içerik türü barı yeni sırada; Gönderiler mekân gönderisini, Medyalar medyalı kartı gösterir", async () => {
    mount(<FeedPage/>);
    await screen.findByRole("link", { name: "Moda Sahnesi" });
    const bar = screen.getByLabelText("İçerik türü filtresi");
    expect(within(bar).getAllByRole("button").map((button) => button.textContent)).toEqual(["Tüm içerikler", "Etiketler", "Etkinlikler", "Mekânlar", "Gönderiler", "Medyalar"]);
    fireEvent.click(within(bar).getByRole("button", { name: "Gönderiler" }));
    expect(screen.getByRole("link", { name: "Moda Sahnesi" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Caz Gecesi" })).not.toBeInTheDocument();
    fireEvent.click(within(bar).getByRole("button", { name: "Medyalar" }));
    expect(screen.queryByRole("link", { name: "Moda Sahnesi" })).not.toBeInTheDocument();
    expect(screen.getByText("Profiline yeni medya ekledi")).toBeInTheDocument();
  });

  it("#12 #23 mekân gönderisi başlığı gönderi çapasına gider, konum adın altında İlçe, İl olarak görünür", async () => {
    mount(<FeedPage/>);
    const link = await screen.findByRole("link", { name: "Moda Sahnesi" });
    expect(link).toHaveAttribute("href", "/places/moda-sahnesi#post-abc");
    const location = link.closest("h2")!.nextElementSibling!;
    expect(location).toHaveClass("feed-place-location");
    expect(location.textContent).toBe("Kadıköy, İstanbul");
    expect(location.querySelector("svg")).not.toBeNull();
    expect(link.closest("article")!.querySelector(":scope > small")).toBeNull();
  });

  it("#20 uzun ileti '…' ile kesilir, yeşil 'Daha fazla' bağlantısıyla açılır", async () => {
    api.getDiscoveryFeed.mockResolvedValue({ activities: [{ ...placePost, body: `${"kelime ".repeat(60)}SON` }] });
    mount(<FeedPage/>);
    const more = await screen.findByText("Daha fazla");
    expect(more.tagName).toBe("A");
    expect(more).toHaveClass("feed-more-link");
    const copy = more.closest(".post-copy")!;
    expect(copy.textContent).toContain("…");
    expect(copy.textContent).not.toContain("SON");
    fireEvent.click(more);
    expect(copy.textContent).toContain("SON");
    expect(copy.textContent).not.toContain("…");
  });

  it("#17 sekme sırası; Guest list sekmesi yalnız yetkili kullanıcıya görünür", async () => {
    mount(<FeedPage/>);
    await screen.findByRole("link", { name: "Moda Sahnesi" });
    const tabs = screen.getByRole("tablist");
    expect(within(tabs).getAllByRole("button").map((button) => button.textContent?.trim())).toEqual(["Popüler", "Tümü", "Sana özel", "Takip ettiklerim"]);
  });

  it("#17 Guest list sekmesi açık listeyle gelir, A–Z sıralar, uzun adı kısaltır ve akışı listeye daraltır", async () => {
    entitlement.value = true;
    const longName = "Çok uzun bir guest list adı ki sığmaması gerekir";
    api.listGuestLists.mockResolvedValue([
      { id: "l2", ownerId: me.id, name: "VIP", access: "owner", members: [{ id: "x", userId: friend.id, user: { id: friend.id, name: "Bora" } }] },
      { id: "l1", ownerId: "other", name: "arkadaşlar", access: "read", members: [{ id: "y", userId: stranger.id, user: { id: stranger.id, name: "Cem" } }] },
      { id: "l3", ownerId: me.id, name: longName, access: "owner", members: [] },
    ]);
    mount(<FeedPage/>);
    await screen.findByRole("link", { name: "Moda Sahnesi" });
    fireEvent.click(within(screen.getByRole("tablist")).getByRole("button", { name: /Guest list/ }));
    const listbox = await screen.findByRole("listbox");
    await waitFor(() => expect(within(listbox).getAllByRole("option")).toHaveLength(3));
    const names = within(listbox).getAllByRole("option").map((option) => option.textContent);
    expect(names[0]).toBe("arkadaşlar");
    expect(names[1]).toMatch(/^Çok uzun.*…$/);
    expect(names[1]!.length).toBeLessThanOrEqual(30);
    expect(names[2]).toBe("VIP");
    expect(screen.getByRole("button", { name: /Guest list seçiniz\.\.\./ })).toBeInTheDocument();
    expect(screen.getByText("Akışı görmek için bir Guest List seç.")).toBeInTheDocument();
    fireEvent.click(within(listbox).getByText("VIP"));
    expect(await screen.findByRole("link", { name: "Moda Sahnesi" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Caz Gecesi" })).not.toBeInTheDocument();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("#24 açık ⋮ menüsü olan kart öne alınır", async () => {
    mount(<FeedPage/>);
    const card = (await screen.findByRole("link", { name: "Moda Sahnesi" })).closest("article")!;
    const menu = card.querySelector("details.action-menu") as HTMLDetailsElement;
    menu.open = true;
    fireEvent(menu, new Event("toggle"));
    await waitFor(() => expect(card).toHaveClass("menu-open"));
  });
});

describe("28/11 yardımcılar", () => {
  it("metni kelime sonundan keser, Guest List adını kısaltır ve A–Z sıralar", () => {
    expect(truncateText("kısa", 10)).toEqual({ text: "kısa", truncated: false });
    expect(truncateText("bir iki üç dört beş altı", 13)).toEqual({ text: "bir iki üç", truncated: true });
    expect(truncateText("bir iki üç dört beş altı", 15)).toEqual({ text: "bir iki üç dört", truncated: true });
    expect(truncateLabel("abcdefghij", 5)).toBe("abcd…");
    expect(sortByNameAZ([{ name: "Zeytin" }, { name: "çay" }, { name: "Armut" }]).map((item) => item.name)).toEqual(["Armut", "çay", "Zeytin"]);
    expect(feedContentTypes).toEqual(["all", "tags", "events", "places", "posts", "media"]);
    expect(activityMatchesContentType(placePost as never, "posts")).toBe(true);
    expect(activityMatchesContentType(eventCreated as never, "posts")).toBe(false);
    expect(postAnchorHref("/events/a#x", "p1")).toBe("/events/a#post-p1");
  });

  it("#12–#14 #post-<id> çapası hazır olduğunda gönderiye kaydırır", async () => {
    const scroll = vi.fn();
    function Probe() { usePostAnchorScroll(true); return <article id="post-p1" ref={(node) => { if (node) node.scrollIntoView = scroll; }}>Gönderi</article>; }
    mount(<Probe/>, "/events/a#post-p1");
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: "center" }));
    expect(screen.getByText("Gönderi")).toHaveClass("post-anchor-highlight");
  });
});
