jest.mock("../notifications/activity-events", () => ({ notifyEntityCreated: jest.fn().mockResolvedValue(undefined), notifyEntityChanges: jest.fn().mockResolvedValue(undefined), notifyUserActivity: jest.fn().mockResolvedValue(undefined), notifyEventAvailability: jest.fn().mockResolvedValue(undefined),  }));
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { ProfileService } from "./profile.service";

describe("ProfileService", () => {
  const currentProfile = {
    id: "user-1",
    accountType: "individual",
    name: "Ada Lovelace",
    username: "ada",
    email: "ada@example.com",
    phone: null,
    phoneVerified: false,
    country: "Türkiye",
    city: "İstanbul",
    district: null,
    address: null,
    gender: "female",
    birthDate: new Date("1990-01-01T00:00:00Z"),
    website: null,
    companyName: null,
    tradeName: null,
    companyType: null,
    businessCategory: null,
    emailVerified: true,
    status: "active",
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01")
  };

  const createService = () => {
    const prisma = {
      user: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      tag: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn(),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      event: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      place: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      userBlock: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 })
      },
      userFollow: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 })
      },
      privacySettings: {
        findUnique: jest.fn(),
        upsert: jest.fn()
      },
      notification: { findMany: jest.fn().mockResolvedValue([]) },
      notificationPreference: {
        findMany: jest.fn(),
        upsert: jest.fn().mockResolvedValue({})
      },
      userInterestTag: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        upsert: jest.fn().mockResolvedValue({})
      },
      contentComment: { count: jest.fn().mockResolvedValue(0), groupBy: jest.fn().mockResolvedValue([]) },
      profileTagSuggestion: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn().mockResolvedValue({})
      },
      $transaction: jest.fn().mockImplementation((operations: unknown[]) => Promise.all(operations))
    };

    const notifications = { dispatch: jest.fn() };
    const authService = { sendAccountActivatedEmailOnce: jest.fn().mockResolvedValue(true) };
    return { service: new ProfileService(prisma as never, notifications as never, authService as never), prisma, notifications, authService };
  };

  it("links known notification targets without revealing personal names", async () => {
    const { service, prisma } = createService();
    prisma.notification.findMany.mockResolvedValue([{ id: "n1", targetType: "user", targetId: "u2" }, { id: "n2", targetType: "event", targetId: "e2" }]);
    prisma.user.findMany.mockResolvedValue([{ id: "u2", username: "ada" }]);
    prisma.event.findMany.mockResolvedValue([{ id: "e2", title: "Festival", slug: "festival" }]);
    expect(await service.getNotifications("user-1")).toEqual([
      expect.objectContaining({ targetLabel: "@ada", targetUrl: "/users/id/u2" }),
      expect.objectContaining({ targetLabel: "Festival", targetUrl: "/events/festival" }),
    ]);
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-1", type: { notIn: ["private_message", "profile_tag_suggestion"] } } }));
    expect(prisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, username: true } }));
  });

  it("creates a pending profile tag suggestion and notifies the profile owner", async () => {
    const { service, prisma, notifications } = createService();
    prisma.user.findFirst.mockResolvedValue({ id: "user-2" });
    prisma.tag.findFirst.mockResolvedValue({ id: "tag-1", name: "Caz" });
    prisma.userInterestTag.findUnique.mockResolvedValue(null);
    prisma.profileTagSuggestion.findFirst.mockResolvedValue(null);
    prisma.profileTagSuggestion.create.mockResolvedValue({
      id: "suggestion-1", targetUserId: "user-2", suggestedById: "user-1", tagId: "tag-1", sentiment: "like", status: "pending",
      tag: { id: "tag-1", name: "Caz" }, targetUser: { id: "user-2", name: "Selin" }, suggestedBy: { id: "user-1", name: "Ada", username: "ada" }
    });

    await service.createTagSuggestion("user-1", "user-2", { tagId: "tag-1", sentiment: "like" });

    expect(prisma.profileTagSuggestion.create).toHaveBeenCalled();
    expect(notifications.dispatch).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-2", topic: "tag_request" }));
  });

  it("lists profile tag suggestions without exposing either user's email", async () => {
    const { service, prisma } = createService();

    await service.listTagSuggestions("user-1");

    const query = prisma.profileTagSuggestion.findMany.mock.calls[0][0];
    expect(query.include.targetUser.select).toEqual({ id: true, name: true, username: true, role: true, status: true });
    expect(query.include.suggestedBy.select).toEqual({ id: true, name: true, username: true, role: true, status: true });
    expect(query.include.targetUser.select).not.toHaveProperty("email");
    expect(query.include.suggestedBy.select).not.toHaveProperty("email");
  });

  it("accepts a suggestion and adds it to the target profile", async () => {
    const { service, prisma, notifications } = createService();
    prisma.profileTagSuggestion.findUnique.mockResolvedValue({ id: "suggestion-1", targetUserId: "user-2", suggestedById: "user-1", tagId: "tag-1", sentiment: "ok", status: "pending", tag: { id: "tag-1", name: "Caz", slug: "caz" }, targetUser: { username: "ada" } });
    prisma.userInterestTag.findUnique.mockResolvedValue(null);

    await expect(service.decideTagSuggestion("user-2", "suggestion-1", "accept")).resolves.toEqual({ ok: true, status: "accepted" });
    expect(prisma.userInterestTag.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ userId: "user-2", tagId: "tag-1", sentiment: "ok" }) }));
    const notice = notifications.dispatch.mock.calls[0][0];
    expect(notice.body).toContain("@ada");
    expect(notice.body).toContain("“”Caz|caz“”");
  });

  it("enriches existing suggestion result notices with tag and profile links", async () => {
    const { service, prisma } = createService();
    prisma.notification.findMany.mockResolvedValue([{id:"old-result",type:"profile_tag_suggestion_result",body:"Caz etiketi için gönderdiğiniz öneri kabul edildi.",targetType:"user",targetId:"user-2",createdAt:new Date(),context:null}]);
    prisma.user.findMany.mockResolvedValue([{id:"user-2",username:"ada"}]);
    prisma.tag.findMany.mockResolvedValue([{name:"Caz",slug:"caz"}]);
    const result = await service.getNotifications("user-1");
    expect(result[0].body).toBe("@ada profiline “”Caz|caz“” etiketi için gönderdiğiniz öneri kabul edildi.");
  });

  it("returns the authenticated user's profile", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);

    await expect(service.getProfile("user-1")).resolves.toEqual({ ...currentProfile, websites: [] });
  });

  it("preserves the username when an unrelated profile edit omits it", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    prisma.user.findFirst.mockResolvedValue(null);
    await service.updateProfile("user-1", { name: "Ada Byron" });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ username: "ada" }) }));
  });
  it("28/11 #54: stores up to four websites, the first one in the legacy website column", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({ ...currentProfile, website: "https://old.example", extraWebsites: [] });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.update.mockImplementation(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ ...currentProfile, ...data }));
    const result = await service.updateProfile("user-1", { name: "Ada", websites: [" https://a.example ", "", "https://b.example", "https://A.example", "https://c.example", "https://d.example"] });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ website: "https://a.example", extraWebsites: ["https://b.example", "https://c.example", "https://d.example"] }) }));
    expect(result.websites).toEqual(["https://a.example", "https://b.example", "https://c.example", "https://d.example"]);
  });
  it("28/11 #54: keeps the single-website API backward compatible and can clear all websites", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({ ...currentProfile, website: "https://old.example", extraWebsites: ["https://two.example"] });
    prisma.user.findFirst.mockResolvedValue(null);
    await service.updateProfile("user-1", { name: "Ada", website: "https://new.example" });
    const legacy = prisma.user.update.mock.calls[0][0].data;
    expect(legacy.website).toBe("https://new.example");
    expect(legacy).not.toHaveProperty("extraWebsites");
    await service.updateProfile("user-1", { name: "Ada", websites: [] });
    expect(prisma.user.update.mock.calls[1][0].data).toEqual(expect.objectContaining({ website: null, extraWebsites: [] }));
  });
  it("rejects an explicitly empty username", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    await expect(service.updateProfile("user-1", { name: "Ada", username: "  " })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("rejects a username owned by another user", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    prisma.user.findFirst.mockResolvedValue({ id: "user-2" });

    await expect(service.updateProfile("user-1", { name: "Ada Lovelace", username: "taken" })).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it("requires company and trade names for corporate profiles", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue({ ...currentProfile, accountType: "corporate" });
    prisma.user.findFirst.mockResolvedValue(null);

    await expect(service.updateProfile("user-1", { name: "Konnektora", companyName: "", tradeName: "" })).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it("rejects phone changes outside the verification flow", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);

    await expect(
      service.updateProfile("user-1", { name: "Ada Lovelace", phone: "+905551112233" })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it.each(["", "2015-01-01T00:00:00Z", "invalid"])("rejects missing or underage date %s", async birthDate => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(service.updateProfile("user-1", { name: "Ada", birthDate })).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("normalizes optional profile fields before updating", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ ...currentProfile, name: "Ada Byron", city: null });

    await service.updateProfile("user-1", { name: "  Ada Byron  ", username: "ada-byron", city: "" });

    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: "Ada Byron", username: "ada-byron", city: null })
      })
    );
  });

  it("upgrades an individual account without losing its existing profile", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(currentProfile);
    prisma.user.update.mockResolvedValue({ ...currentProfile, accountType: "corporate" });

    await expect(service.upgradeCorporateAccount("user-1", {
      companyName: " Konnektora Events ", tradeName: " Konnektora Teknoloji Ltd. ", companyType: "limited_or_corporation", businessCategory: "event_organizer",
      country: " Türkiye ", city: " İstanbul ", district: " Beyoğlu ", address: " İstiklal Caddesi 10 ",
    })).resolves.toEqual({ ok: true, accountType: "corporate" });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "user-1" },
      data: { region: null, postalCode: null, accountType: "corporate", companyName: "Konnektora Events", tradeName: "Konnektora Teknoloji Ltd.", companyType: "limited_or_corporation", businessCategory: "event_organizer", country: "Türkiye", city: "İstanbul", district: "Beyoğlu", address: "İstiklal Caddesi 10" },
    });
  });

  it("activates a pending individual account only after verified phone and basic profile", async () => {
    const { service, prisma, authService } = createService();
    prisma.user.findUnique.mockResolvedValue({ ...currentProfile, status: "pending", phoneVerified: true });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.update.mockResolvedValue({ ...currentProfile, status: "active" });

    await service.updateProfile("user-1", { name: "Ada Lovelace", username: "ada", country: "Türkiye", birthDate: "1990-01-01T00:00:00.000Z" });

    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "active" }) }));
    expect(authService.sendAccountActivatedEmailOnce).toHaveBeenCalledWith({
      userId: "user-1",
      to: "ada@example.com",
      name: "Ada Lovelace",
    });
  });

  it("fails when the profile no longer exists", async () => {
    const { service, prisma } = createService();
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(service.getProfile("missing")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("returns privacy-safe defaults before settings are created", async () => {
    const { service, prisma } = createService();
    prisma.privacySettings.findUnique.mockResolvedValue(null);

    await expect(service.getPrivacySettings("user-1")).resolves.toEqual({
      userId: "user-1",
      messageAudience: "everybody",
      directoryDiscoverable: true,
      eventAudience: "everybody",
      eventInviteAudience: "everybody",
      placeAudience: "everybody",
      placeInviteAudience: "everybody",
      profileNameAudience: "everybody",
      demographicsAudience: "everybody",
      locationAudience: "everybody",
      websiteAudience: "everybody",
      businessAudience: "everybody",
      addressAudience: "everybody",
      tradeNameAudience: "everybody"
    });
  });

  it("upserts all privacy settings atomically", async () => {
    const { service, prisma } = createService();
    const input = {
      messageAudience: "following" as const,
      directoryDiscoverable: true,
      eventAudience: "network" as const,
      eventInviteAudience: "following" as const,
      placeAudience: "everybody" as const,
      placeInviteAudience: "network" as const
    };
    prisma.privacySettings.upsert.mockResolvedValue({ userId: "user-1", ...input });

    await service.updatePrivacySettings("user-1", input);
    expect(prisma.privacySettings.upsert).toHaveBeenCalledWith({
      where: { userId: "user-1" },
      create: { userId: "user-1", ...input },
      update: input
    });
  });

  it("returns notification defaults merged with stored choices", async () => {
    const { service, prisma } = createService();
    prisma.notificationPreference.findMany.mockResolvedValue([{ topic: "private_message", channel: "none" }]);

    const preferences = await service.getNotificationPreferences("user-1");
    expect(preferences).toContainEqual({ topic: "private_message", channel: "none" });
    expect(preferences).toContainEqual({ topic: "password_changed", channel: "email" });
    expect(preferences).toContainEqual({ topic: "event_invite", channel: "both" });
    expect(preferences).toHaveLength(13);
  });

  it("rejects duplicate notification topics", async () => {
    const { service } = createService();
    await expect(
      service.updateNotificationPreferences("user-1", {
        preferences: [
          { topic: "mention", channel: "push" },
          { topic: "mention", channel: "email" }
        ]
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("prevents users from blocking themselves", async () => {
    const { service, prisma } = createService();
    await expect(service.createBlock("user-1", { targetType: "user", targetId: "user-1" })).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(prisma.userBlock.upsert).not.toHaveBeenCalled();
  });

  it("creates an idempotent event block after validating the target", async () => {
    const { service, prisma } = createService();
    prisma.event.findUnique.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111" });

    await expect(
      service.createBlock("user-1", { targetType: "event", targetId: "11111111-1111-4111-8111-111111111111" })
    ).resolves.toEqual({ ok: true });
    expect(prisma.userBlock.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_targetType_targetId: {
            userId: "user-1",
            targetType: "event",
            targetId: "11111111-1111-4111-8111-111111111111"
          }
        }
      })
    );
  });

  it("updates tag sentiments and usage counts atomically", async () => {
    const { service, prisma } = createService();
    prisma.tag.count.mockResolvedValue(2);
    prisma.userInterestTag.findMany
      .mockResolvedValueOnce([{ tagId: "tag-old" }])
      .mockResolvedValueOnce([
        { tag: { id: "tag-like" }, sentiment: "like", createdAt: new Date(), updatedAt: new Date() },
        { tag: { id: "tag-ok" }, sentiment: "ok", createdAt: new Date(), updatedAt: new Date() }
      ]);

    const result = await service.updateAffinities("user-1", [
      { tagId: "tag-like", sentiment: "like" },
      { tagId: "tag-ok", sentiment: "ok" }
    ]);

    expect(result.map((item) => item.sentiment)).toEqual(["like", "ok"]);
    expect(prisma.userInterestTag.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-1", tagId: { in: ["tag-old"] } }
    });
    expect(prisma.tag.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["tag-like", "tag-ok"] } },
      data: { usageCount: { increment: 1 } }
    });
    expect(prisma.tag.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["tag-old"] }, usageCount: { gt: 0 } },
      data: { usageCount: { decrement: 1 } }
    });
  });
});
