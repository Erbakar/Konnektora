import { DiscoveryService } from "./discovery.service";
import { foldLocation, normalizeSearchText, rankSearchResults, sameCountry, searchPriority, type SearchRankSignals } from "./search-ranking";

describe("28/11 #1-6 / #47-4 ortak arama sıralaması", () => {
  it("14 maddelik öncelik gruplarını uygular", () => {
    const cases: Array<[SearchRankSignals, number]> = [
      [{ kind: "user", exact: true, followed: true }, 1],
      [{ kind: "user", followed: true }, 2],
      [{ kind: "tag", exact: true, onProfile: true }, 3],
      [{ kind: "event", current: true, related: true, inViewerCountry: true, recentViews: 9 }, 4],
      [{ kind: "place", related: true, inViewerCity: true }, 5],
      [{ kind: "event", current: true, inViewerCountry: true, recentViews: 3 }, 6],
      [{ kind: "event", current: true, inViewerCountry: true, recentViews: 0 }, 9],
      [{ kind: "event", current: true, inViewerCountry: false, recentViews: 5 }, 9],
      [{ kind: "place", inViewerCity: true }, 7],
      [{ kind: "tag", onProfile: true }, 8],
      [{ kind: "user" }, 10],
      [{ kind: "tag" }, 11],
      [{ kind: "place" }, 12],
      [{ kind: "event", current: false, related: true }, 13],
    ];
    for (const [signals, priority] of cases) expect(searchPriority(signals)).toBe(priority);
  });

  it("gruplara göre sıralar; 6. grupta erişim sayısı, diğerlerinde gelen sıra korunur", () => {
    const ranked = rankSearchResults([
      { item: "past-event", signals: { kind: "event", current: false } },
      { item: "user-b", signals: { kind: "user" } },
      { item: "trend-low", signals: { kind: "event", current: true, inViewerCountry: true, recentViews: 2 } },
      { item: "user-a", signals: { kind: "user" } },
      { item: "trend-high", signals: { kind: "event", current: true, inViewerCountry: true, recentViews: 7 } },
      { item: "exact-tag", signals: { kind: "tag", exact: true } },
      { item: "exact-user", signals: { kind: "user", exact: true } },
      { item: "place", signals: { kind: "place" } },
    ]);
    expect(ranked).toEqual(["exact-user", "exact-tag", "trend-high", "trend-low", "user-b", "user-a", "place", "past-event"]);
  });

  it("metin ve konum karşılaştırmaları Türkçe karakterlere duyarsızdır", () => {
    expect(normalizeSearchText("  @Ada  Yılmaz ")).toBe("ada yılmaz");
    expect(normalizeSearchText("#İstanbul")).toBe("istanbul");
    expect(foldLocation("İstanbul")).toBe(foldLocation("Istanbul"));
    expect(sameCountry("Türkiye", "TR")).toBe(true);
    expect(sameCountry("Turkey", "türkiye")).toBe(true);
    expect(sameCountry("Almanya", "Türkiye")).toBe(false);
    expect(sameCountry(null, null)).toBe(false);
  });
});

describe("28/11 #1 DiscoveryService.search sıralama sinyalleri", () => {
  const now = Date.now();
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const baseUser = { status: "active", city: null, country: null, createdAt: new Date(), accountType: "individual", companyName: null, privacySettings: null, uploadedMedia: [] };
  const baseEvent = { summary: "", coverImageUrl: null, tags: [], place: null, locationName: null, format: "offline", region: null, createdById: null };
  const basePlace = { description: null, coverImageUrl: null, followerCount: 0, tags: [], region: null, createdById: null };
  const prisma = {
    user: { findUnique: jest.fn(), findMany: jest.fn() },
    userBlock: { findMany: jest.fn().mockResolvedValue([]) },
    tag: { findMany: jest.fn() },
    event: { findMany: jest.fn() },
    place: { findMany: jest.fn() },
    userFollow: { findMany: jest.fn() },
    eventParticipant: { findMany: jest.fn() },
    eventInvitation: { findMany: jest.fn().mockResolvedValue([]) },
    placeMember: { findMany: jest.fn() },
    placeInvitation: { findMany: jest.fn().mockResolvedValue([]) },
    userInterestTag: { findMany: jest.fn() },
    contentView: { groupBy: jest.fn() },
    searchQueryLog: { findFirst: jest.fn(), create: jest.fn(), groupBy: jest.fn(), findMany: jest.fn() },
  };
  const service = new DiscoveryService(prisma as never);

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.user.findUnique.mockResolvedValue({ role: "user", city: "Kadıköy", region: "İstanbul", country: "Türkiye" });
    prisma.user.findMany.mockResolvedValue([
      { ...baseUser, id: id(1), name: "Caz Sever", username: "cazsever", followerCount: 90 },
      { ...baseUser, id: id(2), name: "Takip", username: "cazci", followerCount: 10 },
      { ...baseUser, id: id(3), name: "Caz", username: "caz", followerCount: 1 },
    ]);
    prisma.tag.findMany.mockResolvedValue([
      { id: id(10), name: "caz müzik", slug: "caz-muzik", description: null, usageCount: 50 },
      { id: id(11), name: "Caz", slug: "caz", description: null, usageCount: 5 },
      { id: id(12), name: "cazda yeni", slug: "cazda-yeni", description: null, usageCount: 1 },
    ]);
    prisma.event.findMany
      .mockResolvedValueOnce([
        { ...baseEvent, id: id(20), title: "Caz Akşamı", slug: "a", city: "Kadıköy", country: "Türkiye", startsAt: new Date(now + 3_600_000), endsAt: null },
        { ...baseEvent, id: id(21), title: "Caz Festivali", slug: "b", city: "Berlin", country: "Almanya", startsAt: new Date(now + 7_200_000), endsAt: null },
        { ...baseEvent, id: id(22), title: "Caz Atölyesi", slug: "c", city: "Ankara", country: "Türkiye", startsAt: new Date(now + 9_000_000), endsAt: null },
      ])
      .mockResolvedValueOnce([{ ...baseEvent, id: id(23), title: "Eski Caz", slug: "d", city: "İzmir", country: "Türkiye", startsAt: new Date(now - 86_400_000), endsAt: new Date(now - 80_000_000) }]);
    prisma.place.findMany.mockResolvedValue([
      { ...basePlace, id: id(30), name: "Caz Bar Berlin", slug: "p1", city: "Berlin", country: "Almanya" },
      { ...basePlace, id: id(31), name: "Caz Kulübü", slug: "p2", city: "Beşiktaş", region: "Istanbul", country: "Türkiye" },
      { ...basePlace, id: id(32), name: "Caz Evi", slug: "p3", city: "Ankara", country: "Türkiye" },
    ]);
    prisma.userFollow.findMany.mockResolvedValue([{ followingId: id(2) }]);
    prisma.eventParticipant.findMany.mockResolvedValue([{ eventId: id(22) }]);
    prisma.placeMember.findMany.mockResolvedValue([{ placeId: id(32) }]);
    prisma.userInterestTag.findMany.mockResolvedValue([{ tagId: id(12) }]);
    prisma.contentView.groupBy.mockResolvedValue([{ targetId: id(20), _count: { _all: 4 } }, { targetId: id(21), _count: { _all: 99 } }]);
  });

  it("izleyiciye göre tüm öncelik gruplarını tek listede sıralar", async () => {
    const result = await service.search("caz", "viewer-id");
    const titles = (result.items as Array<{ title: string }>).map((item) => item.title);
    expect(titles).toEqual([
      "@caz", // 1 birebir kullanıcı adı
      "@cazci", // 2 takip edilen
      "#Caz", // 3 birebir etiket
      "Caz Atölyesi", // 4 katıldığı güncel etkinlik
      "Caz Evi", // 5 üyesi olduğu mekân
      "Caz Akşamı", // 6 ülkesinde 72 saatte erişilen
      "Caz Kulübü", // 7 şehrindeki mekân (il düzeyi, "Istanbul" = "İstanbul")
      "#cazda yeni", // 8 profilindeki etiket
      "Caz Festivali", // 9 kalan güncel etkinlik (başka ülke)
      "@cazsever", // 10 kalan üyeler
      "#caz müzik", // 11 kalan etiketler
      "Caz Bar Berlin", // 12 kalan mekânlar
      "Eski Caz", // 13 geçmiş etkinlik
    ]);
    expect(result.total).toBe(13);
    expect(prisma.userFollow.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ followerId: "viewer-id" }) }));
  });

  it("üye değilse ülke istekteki konumdan gelir; sinyal sorgusu hata verse de arama sonuç döndürür", async () => {
    prisma.contentView.groupBy.mockRejectedValue(new Error("db"));
    const result = await service.search("caz", undefined, { country: "TR", city: "Ankara" });
    const titles = (result.items as Array<{ title: string }>).map((item) => item.title);
    expect(titles.indexOf("Caz Evi")).toBeLessThan(titles.indexOf("Caz Kulübü"));
    expect(prisma.userFollow.findMany).not.toHaveBeenCalled();
    expect(result.total).toBe(13);
  });

  it("aramayı kaydeder; aynı üyenin 10 dakika içindeki tekrarını saymaz", async () => {
    prisma.searchQueryLog.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "x" });
    await expect(service.logSearch("  #Caz   Gecesi ", "header", "viewer-id")).resolves.toEqual({ logged: true });
    expect(prisma.searchQueryLog.create).toHaveBeenCalledWith({ data: { query: "Caz Gecesi", normalized: "caz gecesi", userId: "viewer-id", source: "header" } });
    await expect(service.logSearch("caz gecesi", "search_page", "viewer-id")).resolves.toEqual({ logged: false });
    await expect(service.logSearch("a", "search_page")).resolves.toEqual({ logged: false });
    expect(prisma.searchQueryLog.create).toHaveBeenCalledTimes(1);
  });

  it("trend aramalar önce son 6 saat, sonra 48 saatten tamamlanır; tek kişinin araması gösterilmez", async () => {
    const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
    const rows = [
      ...["u1", "u2", null].map((userId) => ({ normalized: "caz", userId, createdAt: hoursAgo(1) })),
      ...["u1", "u2", "u3", "u4"].map((userId) => ({ normalized: "tiyatro", userId, createdAt: hoursAgo(20) })),
      { normalized: "caz", userId: "u5", createdAt: hoursAgo(30) },
      ...[null, null].map((userId) => ({ normalized: "yoga", userId, createdAt: hoursAgo(10) })),
      // Tek üyenin defalarca araması trende girmez (gizlilik).
      ...[1, 2, 3, 4, 5, 6].map(() => ({ normalized: "ozel isim", userId: "u9", createdAt: hoursAgo(2) })),
    ];
    prisma.searchQueryLog.findMany
      .mockResolvedValueOnce(rows)
      .mockResolvedValueOnce([{ normalized: "caz", query: "Caz" }, { normalized: "tiyatro", query: "Tiyatro" }]);
    const result = await service.trendingSearches();
    expect(result.items).toEqual([
      { query: "Caz", count: 3, window: "6h" },
      { query: "Tiyatro", count: 4, window: "48h" },
      { query: "yoga", count: 2, window: "48h" },
    ]);
  });
});
