import { privacyContext } from "../common/privacy-context";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { SocialService } from "./social.service";

describe("SocialService", () => {
  const createService = () => {
    const prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      userFollow: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn()
      },
      userBlock: { findMany: jest.fn(), findFirst: jest.fn() },
      userInterestTag: { findMany: jest.fn() },
      $transaction: jest.fn().mockImplementation((operations: unknown[]) => Promise.all(operations))
    };
    return { service: new SocialService(prisma as never), prisma };
  };

  describe("28/11 #61 birthdays", () => {
    // Servis istemcinin tarihini yalnız bugüne ±3 gün içindeyse kabul eder; test tarihten bağımsız kalsın diye saat sabitlenir.
    beforeEach(() => { jest.useFakeTimers({ now: new Date("2026-11-28T09:00:00Z"), doNotFake: ["nextTick", "setImmediate", "setTimeout", "setInterval", "queueMicrotask", "clearTimeout", "clearInterval", "clearImmediate"] }); });
    afterEach(() => { jest.useRealTimers(); });
    const member = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: id, username: id, accountType: "individual", companyName: null, city: null, country: "TR", followerCount: 1, gender: "female", birthDate: new Date("2000-11-28T00:00:00Z"), createdAt: new Date(), uploadedMedia: [], privacySettings: null, interestTags: [], ...extra });
    const setup = () => {
      const { service, prisma } = createService();
      const extra = prisma as unknown as Record<string, unknown>;
      extra.guestListMember = { findMany: jest.fn().mockResolvedValue([{ userId: "guest" }]) };
      extra.$queryRaw = jest.fn();
      prisma.userInterestTag.findMany.mockResolvedValue([]);
      prisma.userBlock.findMany.mockResolvedValue([]);
      // viewer follows "friend"; "friend" and "fan" follow the viewer (used by the audience graph)
      prisma.userFollow.findMany.mockImplementation(async (query: { where: { followerId?: string; followingId?: unknown } }) =>
        query.where.followerId === "viewer" ? [{ followingId: "friend" }] : query.where.followingId === "viewer" ? [{ followerId: "friend" }, { followerId: "fan" }] : []);
      return { service, prisma, queryRaw: extra.$queryRaw as jest.Mock };
    };

    it("orders today's birthdays: followed, then guest-listed, then others; hides members whose age audience excludes the viewer", async () => {
      const { service, prisma, queryRaw } = setup();
      queryRaw.mockResolvedValueOnce([{ id: "other" }, { id: "guest" }, { id: "friend" }, { id: "hidden" }, { id: "viewer" }]);
      prisma.user.findMany.mockResolvedValue([member("other", { followerCount: 50 }), member("guest"), member("friend"), member("hidden", { privacySettings: { demographicsAudience: "nobody" } })]);
      const result = await service.birthdays("viewer", "2026-11-28");
      expect(result.todayMembers.map((item) => item.id)).toEqual(["friend", "guest", "other"]);
      expect(result.todayMembers[0]?.birthDate).toEqual(new Date("2000-11-28T00:00:00Z"));
      expect(result.tomorrowMembers).toEqual([]);
      expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: { in: ["other", "guest", "friend", "hidden"] } }) }));
      expect(queryRaw).toHaveBeenCalledTimes(1);
    });

    it("falls back to tomorrow when nobody visible has a birthday today", async () => {
      const { service, prisma, queryRaw } = setup();
      queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: "fan" }]);
      prisma.user.findMany.mockResolvedValue([member("fan", { privacySettings: { demographicsAudience: "following" } })]);
      const result = await service.birthdays("viewer", "2026-11-28");
      expect(result).toEqual(expect.objectContaining({ today: "2026-11-28", tomorrow: "2026-11-29", todayMembers: [] }));
      expect(result.tomorrowMembers.map((item) => item.id)).toEqual(["fan"]);
    });
  });

  it("prevents self-following", async () => {
    const { service } = createService();
    await expect(service.follow("user-1", "user-1")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("creates a private follow and updates aggregate counts", async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: "user-2" });
    prisma.userFollow.findUnique.mockResolvedValue(null);
    prisma.userBlock.findFirst.mockResolvedValue(null);

    await expect(service.follow("user-1", "user-2")).resolves.toEqual({ ok: true, following: true });
    expect(prisma.userFollow.create).toHaveBeenCalledWith({ data: { followerId: "user-1", followingId: "user-2" } });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("lets members follow curator accounts (26/11 #128)", async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: "curator-1" });
    prisma.userFollow.findUnique.mockResolvedValue(null);
    prisma.userBlock.findFirst.mockResolvedValue(null);

    await expect(service.follow("user-1", "curator-1")).resolves.toEqual({ ok: true, following: true });
    expect(prisma.user.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "curator-1", status: "active", role: { in: ["user", "curator"] } } }));
  });

  it("does not allow following across a block", async () => {
    const { service, prisma } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: "user-2" });
    prisma.userFollow.findUnique.mockResolvedValue(null);
    prisma.userBlock.findFirst.mockResolvedValue({ userId: "user-2" });

    await expect(service.follow("user-1", "user-2")).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("ranks suggestions by common tags before follower count", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({ interestTags: [{ tagId: "tag-a" }, { tagId: "tag-b" }] });
    prisma.userFollow.findMany.mockResolvedValue([]);
    prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([
      { id: "user-2", name: "Popular", username: null, accountType: "individual", city: null, country: null, followerCount: 100, interestTags: [] },
      { id: "user-3", name: "Similar", username: "similar", accountType: "individual", city: null, country: null, followerCount: 2, interestTags: [{ tagId: "tag-a" }] }
    ]);

    const suggestions = await service.suggestions("user-1");
    expect(suggestions.map((item) => item.id)).toEqual(["user-3", "user-2"]);
  });

  it("lists the latest 200 active members while excluding blocks and preserving relationship context", async () => {
    const { service, prisma } = createService();
    prisma.userInterestTag.findMany.mockResolvedValue([{ tagId: "tag-a" }]);
    prisma.userFollow.findMany.mockResolvedValue([{ followingId: "user-2" }]);
    prisma.userBlock.findMany
      .mockResolvedValueOnce([{ targetId: "blocked-user" }])
      .mockResolvedValueOnce([{ userId: "blocked-by-user" }]);
    prisma.user.findMany.mockResolvedValue([
      {
        id: "user-2",
        name: "Ada",
        username: "ada",
        accountType: "individual",
        city: "İstanbul",
        country: "Türkiye",
        followerCount: 88,
        gender: "female",
        birthDate: new Date("1992-03-14T00:00:00.000Z"),
        createdAt: new Date("2026-08-28T02:00:00.000Z"),
        uploadedMedia: [{ url: "/uploads/ada.webp" }],
        privacySettings: { demographicsAudience: "everybody" },
        interestTags: [{ tagId: "tag-a" }],
      },
    ]);

    await expect(service.newMembers("viewer-1")).resolves.toEqual([
      expect.objectContaining({
        id: "user-2",
        username: "ada",
        following: true,
        commonTagCount: 1,
        gender: "female",
        avatarUrl: "/uploads/ada.webp",
      }),
    ]);
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        status: "active",
        role: { in: ["user", "curator"] },
        id: { notIn: ["blocked-user", "blocked-by-user"] },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    }));
    expect(prisma.user.findMany.mock.calls[0][0].select.uploadedMedia).toEqual(expect.objectContaining({
      where: { contentType: "user", status: "active", isProfilePicture: true },
      take: 1,
    }));
  });
  it.each([
    ["nobody",false,false], ["everybody",false,true],
    ["following",true,true], ["following",false,false],
    ["network",true,true], ["network",false,false],
  ])("enforces %s location visibility for related=%s",async(audience,related,visible)=>{
    const {service,prisma}=createService();
    prisma.userInterestTag.findMany.mockResolvedValue([]);prisma.userFollow.findMany.mockResolvedValue([]);prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([{id:"target",name:"Ada",username:"ada",accountType:"individual",city:"İstanbul",country:"TR",followerCount:0,interestTags:[],privacySettings:{demographicsAudience:"nobody",locationAudience:audience}}]);
    const context={viewerId:"viewer",following:new Set(related?["target"]:[]),network:new Set(related?["target"]:[]),blocked:new Set<string>()};
    const result=await privacyContext.run(context,()=>service.newMembers("viewer"));
    expect(result[0]!.city).toBe(visible?"İstanbul":null);expect(result[0]!.country).toBe("TR"); // 07/11 #42: ülke her zaman görünür
    expect(prisma.user.findMany.mock.calls[0][0].select.privacySettings.select.locationAudience).toBe(true);
  });
  it("uses the address audience for corporate members' city (07/11 #43)",async()=>{
    const {service,prisma}=createService();prisma.userInterestTag.findMany.mockResolvedValue([]);prisma.userFollow.findMany.mockResolvedValue([]);prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([{id:"firm",name:"Firma",username:"firma",accountType:"corporate",city:"İzmir",country:"TR",followerCount:0,interestTags:[],privacySettings:{demographicsAudience:"nobody",locationAudience:"everybody",addressAudience:"nobody"}}]);
    const result=await privacyContext.run({viewerId:"viewer",following:new Set<string>(),network:new Set<string>(),blocked:new Set<string>()},()=>service.newMembers("viewer"));
    expect(result[0]!.city).toBeNull();expect(result[0]!.country).toBe("TR");
  });
  it("keeps the owner's own location visible to them",async()=>{
    const {service,prisma}=createService();prisma.userInterestTag.findMany.mockResolvedValue([]);prisma.userFollow.findMany.mockResolvedValue([]);prisma.userBlock.findMany.mockResolvedValue([]);
    prisma.user.findMany.mockResolvedValue([{id:"viewer",name:"Ada",username:"ada",accountType:"individual",city:"İstanbul",country:"TR",followerCount:0,interestTags:[],privacySettings:{demographicsAudience:"nobody",locationAudience:"nobody"}}]);
    const result=await privacyContext.run({viewerId:"viewer",following:new Set<string>(),network:new Set<string>(),blocked:new Set<string>()},()=>service.newMembers("viewer"));expect(result[0]!.city).toBe("İstanbul");
  });

});
