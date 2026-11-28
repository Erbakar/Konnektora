jest.mock("../notifications/activity-events", () => ({ actorLabel: jest.requireActual("../notifications/activity-events").actorLabel, notifyEntityCreated: jest.fn().mockResolvedValue(undefined), notifyEntityChanges: jest.fn().mockResolvedValue(undefined), notifyUserActivity: jest.fn().mockResolvedValue(undefined), notifyEventAvailability: jest.fn().mockResolvedValue(undefined), isUndiscoverable: jest.fn().mockResolvedValue(false), notifyRegistration: jest.fn().mockResolvedValue(undefined), notifyMembershipInvite: jest.fn().mockResolvedValue(undefined), notifyComment: jest.fn().mockResolvedValue(undefined), recordActivity: jest.fn().mockResolvedValue(undefined) }));
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { PlaceMemberRole, PlaceMemberStatus } from "@prisma/client";
import { PlacesService } from "./places.service";

describe("PlacesService", () => {
  const place = {
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
  };
  const placeMember = {
    create: jest.fn(),
    findUnique: jest.fn(),
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    upsert: jest.fn(),
  };
  const placeInvitation = { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn() };
  const placeFollow = {
    findUnique: jest.fn(),
    create: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const user = { findFirst: jest.fn(), create: jest.fn() };
  const userBlock = { findMany: jest.fn(), findUnique: jest.fn() };
  const privacySettings = { findUnique: jest.fn() };
  const userFollow = { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() };
  const userInterestTag = { findMany: jest.fn() };
  const guestList = { findMany: jest.fn() };
  const notification = { create: jest.fn() };
  const notifications = { dispatch: jest.fn() };
  const tx = { place, placeMember, placeFollow, notification };
  const contentView = { groupBy: jest.fn() };
  const prisma = {
    contentView,
    place,
    placeMember,
    placeInvitation,
    placeFollow,
    user,
    userBlock,
    privacySettings,
    userFollow,
    userInterestTag,
    guestList,
    notification,
    $transaction: jest.fn(async (operation: unknown) =>
      typeof operation === "function"
        ? operation(tx)
        : Promise.all(operation as Promise<unknown>[]),
    ),
  };
  const identity = { resolveMemberPass: jest.fn() };
  const auth = { createInviteAcceptToken: jest.fn() };
  const mail = { sendContactInviteEmail: jest.fn().mockResolvedValue({}), sendPlaceInviteEmail: jest.fn() };
  const sms = { sendContactInvite: jest.fn().mockResolvedValue({}), sendPlaceInvite: jest.fn() };
  const service = new PlacesService(
    prisma as never,
    notifications as never,
    identity as never,
    auth as never,
    mail as never,
    sms as never,
  );
  const actor = {
    id: "11111111-1111-4111-8111-111111111111",
    role: "user",
    name: "Owner",
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    userBlock.findMany.mockResolvedValue([]);
    userBlock.findUnique.mockResolvedValue(null);
    privacySettings.findUnique.mockResolvedValue(null);
    userFollow.findMany.mockResolvedValue([]);
    userFollow.findFirst.mockResolvedValue(null);
    place.findUnique.mockResolvedValue(null);
    place.findFirst.mockResolvedValue(null);
    placeMember.count.mockResolvedValue(0);
    placeInvitation.findUnique.mockResolvedValue(null);
    placeInvitation.findMany.mockResolvedValue([]);
    guestList.findMany.mockResolvedValue([]);
    userFollow.count.mockResolvedValue(0);
    userInterestTag.findMany.mockResolvedValue([]);
  });

  it("ranks trendy places by the last seven days of detail views before pagination", async () => {
    const base = { status: "active", visibility: "open", followerCount: 0, followers: [], members: [], tags: [], _count: { members: 0, followers: 0, events: 0 } };
    place.findMany.mockResolvedValueOnce([{ id: "new", createdAt: new Date("2026-10-02") }, { id: "trendy", createdAt: new Date("2026-09-01") }]).mockResolvedValueOnce([{ ...base, id: "trendy", name: "Trendy", slug: "trendy-100001" }]);
    contentView.groupBy.mockResolvedValue([{ targetId: "trendy", _count: { _all: 12 } }]);
    const before = Date.now();
    const result = await service.list({ scope: "trendy", pageSize: 1 });
    expect(result.items.map((item) => item.id)).toEqual(["trendy"]);
    expect(result.hasNextPage).toBe(true);
    const query = contentView.groupBy.mock.calls[0][0];
    expect(query.where.kind).toBe("detail");
    expect(query.where.createdAt.gte.getTime()).toBeGreaterThanOrEqual(before - 7 * 86400000);
    expect(place.findMany.mock.calls[1][0].where.AND[1]).toEqual({ id: { in: ["trendy"] } });
  });

  it("ranks nearby places using distance and shared interests before paginating", async () => {
    userInterestTag.findMany.mockResolvedValue([{ tagId: "music" }]);
    const base = {
      status: "active",
      visibility: "open",
      followerCount: 0,
      followers: [],
      members: [],
      _count: { members: 0, followers: 0, events: 0 },
    };
    place.findMany.mockResolvedValue([
      { ...base, id: "far", name: "Far", slug: "far-100001", latitude: 42, longitude: 30, tags: [] },
      { ...base, id: "relevant", name: "Relevant", slug: "relevant-100002", latitude: 41.01, longitude: 29.01, tags: [{ tagId: "music", tag: { id: "music", name: "Music", slug: "music", status: "active" } }] },
    ]);
    place.count.mockResolvedValue(2);

    const result = await service.list({ scope: "near", latitude: 41, longitude: 29, page: 1, pageSize: 1 } as never, actor.id);

    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.id).toBe("relevant");
    expect(place.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 200 }));
  });

  it("counts followed accepted and invited members instead of general place followers", async () => {
    place.findMany.mockResolvedValue([{
      id: "place-1",
      name: "Community Hub",
      slug: "community-hub-310001",
      status: "active",
      visibility: "open",
      followerCount: 99,
      inviteCount: 1,
      tags: [],
      followers: [{ userId: actor.id }],
      members: [
        { userId: actor.id, status: "accepted", role: "member", user: { followers: [] } },
        { userId: "friend-1", status: "accepted", role: "member", user: { followers: [{ followerId: actor.id }] } },
        { userId: "friend-2", status: "invited", role: "member", user: { followers: [{ followerId: actor.id }] } },
      ],
      _count: { members: 2, events: 0 },
    }]);
    place.count.mockResolvedValue(1);

    const result = await service.list({ page: 1, pageSize: 12 } as never, actor.id);

    expect(result.items[0]).toEqual(expect.objectContaining({
      isFollowing: true,
      memberCount: 2,
      inviteCount: 1,
      followingMemberCount: 2,
      viewerMembership: expect.objectContaining({ userId: actor.id, status: "accepted" }),
    }));
    const include = place.findMany.mock.calls[0][0].include;
    expect(include.members.where).toEqual(expect.objectContaining({ OR: expect.any(Array) }));
  });

  it("creates the owner as an accepted organizer", async () => {
    place.create.mockResolvedValue({
      id: "22222222-2222-4222-8222-222222222222",
      slug: "studio",
      name: "Studio",
    });
    placeMember.create.mockResolvedValue({});
    place.findUnique.mockResolvedValue({
      id: "22222222-2222-4222-8222-222222222222",
    });
    place.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "22222222-2222-4222-8222-222222222222" }).mockResolvedValueOnce({
      id: "22222222-2222-4222-8222-222222222222",
      slug: "studio",
      name: "Studio",
      followers: [],
      members: [{ status: "accepted", role: "organizer" }],
    });

    await service.create({ name: "Studio", tagIds: ["tag-b", "tag-a"] }, actor);

    expect(placeMember.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: actor.id,
        status: "accepted",
        role: "organizer",
      }),
    });
    expect(place.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        tags: { create: [
          { tagId: "tag-b", sortOrder: 0 },
          { tagId: "tag-a", sortOrder: 1 },
        ] },
      }),
    }));
  });

  it("accepts pending members when an approval-required place becomes open", async () => {
    place.findUnique.mockResolvedValue({
      id: "place-1",
      name: "Studio",
      slug: "studio-310001",
      legacySlugs: [],
      visibility: "approval_required",
      createdById: actor.id,
      members: [],
    });
    place.update.mockResolvedValue({ id: "place-1", slug: "studio-310001" });
    place.findFirst
      .mockResolvedValueOnce({ id: "place-1" })
      .mockResolvedValueOnce({
        id: "place-1",
        name: "Studio",
        slug: "studio-310001",
        status: "active",
        latitude: null,
        longitude: null,
        followers: [],
        members: [],
        tags: [],
        _count: { members: 0, followers: 0, events: 0 },
      });
    placeMember.findMany.mockResolvedValue([]);

    await service.update("place-1", { visibility: "open" }, actor);

    expect(placeMember.updateMany).toHaveBeenCalledWith({
      where: { placeId: "place-1", status: "pending" },
      data: { status: "accepted" },
    });
  });

  it("keeps follow requests idempotent", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1" });
    placeFollow.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "user-1",
    });

    await expect(service.follow("place-1", "user-1")).resolves.toEqual({
      following: true,
    });
    expect(placeFollow.create).not.toHaveBeenCalled();
    expect(place.update).not.toHaveBeenCalled();
  });

  it("increments follower count only for a new follow", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1" });
    placeFollow.findUnique.mockResolvedValue(null);
    placeFollow.create.mockResolvedValue({});
    place.update.mockResolvedValue({});

    await service.follow("place-1", "user-1");

    expect(placeFollow.create).toHaveBeenCalledTimes(1);
    expect(place.update).toHaveBeenCalledWith({
      where: { id: "place-1" },
      data: { followerCount: { increment: 1 } },
    });
  });

  it("rejects following an invite-only place without an invitation (26/11 #103)", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1", visibility: "invite_only", createdById: "owner-1" });
    placeFollow.findUnique.mockResolvedValue(null);
    placeMember.findUnique.mockResolvedValue(null);

    await expect(service.follow("place-1", "user-1")).rejects.toBeInstanceOf(ForbiddenException);
    expect(placeFollow.create).not.toHaveBeenCalled();
  });

  it("lets an invited user follow an invite-only place (26/11 #103)", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1", visibility: "invite_only", createdById: "owner-1" });
    placeFollow.findUnique.mockResolvedValue(null);
    placeMember.findUnique.mockResolvedValue({ status: "invited", role: "member" });
    placeFollow.create.mockResolvedValue({});
    place.update.mockResolvedValue({});

    await expect(service.follow("place-1", "user-1")).resolves.toEqual({ following: true });
    expect(placeFollow.create).toHaveBeenCalledTimes(1);
  });

  describe("28/11 #48: stale place follows", () => {
    const listed = (membership: Record<string, unknown> | null) => ({
      id: "place-1", name: "Mini Müzikhol", slug: "mini-muzikhol-354519", status: "active", visibility: "open", followerCount: 3, inviteCount: 0, tags: [],
      followers: [{ userId: actor.id }],
      members: membership ? [{ userId: actor.id, role: "member", user: { followers: [] }, ...membership }] : [],
      _count: { members: 1, events: 0 },
    });

    it("does not report a banned or invitation-declined viewer as following even if a follow row is left over", async () => {
      for (const [membership, expected] of [
        [{ status: "banned", checkInDecisionAt: null }, false],
        [{ status: "declined", checkInDecisionAt: null }, false],
        [{ status: "declined", checkInDecisionAt: new Date() }, true],
        [{ status: "accepted", checkInDecisionAt: null }, true],
        [null, true],
      ] as const) {
        place.findMany.mockResolvedValueOnce([listed(membership)]);
        place.count.mockResolvedValueOnce(1);
        const result = await service.list({ page: 1, pageSize: 12 } as never, actor.id);
        expect(result.items[0]?.isFollowing).toBe(expected);
      }
    });

    it("removes the follow row when a member is banned", async () => {
      place.findUnique.mockResolvedValue({ id: "place-1", createdById: actor.id, members: [] });
      placeMember.findUnique.mockResolvedValue({ placeId: "place-1", userId: "member-1", role: "member", status: "accepted" });
      placeMember.update.mockResolvedValue({ userId: "member-1", status: "banned" });
      placeFollow.deleteMany.mockResolvedValue({ count: 1 });
      await service.updateMember("place-1", "member-1", { status: PlaceMemberStatus.banned }, actor);
      expect(placeFollow.deleteMany).toHaveBeenCalledWith({ where: { placeId: "place-1", userId: "member-1" } });
      expect(place.updateMany).toHaveBeenCalledWith({ where: { id: "place-1", followerCount: { gt: 0 } }, data: { followerCount: { decrement: 1 } } });
    });

    it("removes a leftover follow row when an invitation is declined", async () => {
      placeMember.findUnique.mockResolvedValue({ placeId: "place-1", userId: "user-1", status: PlaceMemberStatus.invited });
      placeMember.update.mockResolvedValue({ status: PlaceMemberStatus.declined });
      placeFollow.deleteMany.mockResolvedValue({ count: 0 });
      await service.respondToInvite("place-1", PlaceMemberStatus.declined, "user-1");
      expect(placeFollow.deleteMany).toHaveBeenCalledWith({ where: { placeId: "place-1", userId: "user-1" } });
      expect(place.updateMany).not.toHaveBeenCalled();
    });

    it("does not let a banned member follow again", async () => {
      place.findFirst.mockResolvedValue({ id: "place-1", visibility: "open", createdById: "owner-1" });
      placeFollow.findUnique.mockResolvedValue({ placeId: "place-1", userId: "user-1" });
      placeMember.findUnique.mockResolvedValue({ status: "banned", role: "member" });
      await expect(service.follow("place-1", "user-1")).rejects.toBeInstanceOf(ForbiddenException);
      expect(placeFollow.create).not.toHaveBeenCalled();
    });

    it("re-opens a declined invitation membership when the user follows an open place", async () => {
      place.findFirst.mockResolvedValue({ id: "place-1", visibility: "open", createdById: "owner-1" });
      placeFollow.findUnique.mockResolvedValue(null);
      placeFollow.deleteMany.mockResolvedValue({ count: 0 });
      placeMember.findUnique.mockResolvedValueOnce({ status: "declined", role: "member", checkInDecisionAt: null }).mockResolvedValueOnce({ status: "accepted", role: "member" });
      placeMember.update.mockResolvedValue({});
      placeFollow.create.mockResolvedValue({});
      place.update.mockResolvedValue({});
      await expect(service.follow("place-1", "user-1")).resolves.toEqual({ following: true });
      expect(placeMember.update).toHaveBeenCalledWith({ where: { placeId_userId: { placeId: "place-1", userId: "user-1" } }, data: { status: PlaceMemberStatus.accepted } });
      expect(placeFollow.create).toHaveBeenCalledTimes(1);
    });
  });

  it("shows invite-only place details to users who were not invited (26/11 #103)", async () => {
    place.findFirst.mockResolvedValueOnce({ id: "place-1" }).mockResolvedValueOnce({ id: "place-1", slug: "gizli-kulup-123456", visibility: "invite_only", followers: [], members: [], tags: [], _count: { members: 0, events: 0 } });
    userBlock.findUnique.mockResolvedValue(null);
    placeMember.findMany.mockResolvedValue([]);

    await expect(service.getBySlug("gizli-kulup-123456", "stranger-1")).resolves.toEqual(expect.objectContaining({ id: "place-1", visibility: "invite_only", viewerMembership: null }));
    expect(JSON.stringify(place.findFirst.mock.calls[1][0].where)).not.toContain("invite_only");
  });

  it("prevents a place manager (organizer) from making founders", async () => {
    place.findUnique.mockResolvedValue({
      id: "place-1",
      createdById: "owner-1",
      members: [{ role: "organizer" }],
    });
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      role: "member",
      status: "accepted",
    });

    await expect(
      service.updateMember("place-1", "member-1", { role: "manager" }, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("allows an organiser to promote a regular member to organiser", async () => {
    place.findUnique.mockResolvedValue({
      id: "place-1",
      createdById: "creator-1",
      members: [{ role: "organizer" }],
    });
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      role: "member",
      status: "accepted",
    });
    placeMember.update.mockResolvedValue({ userId: "member-1", role: "organizer" });

    await service.updateMember("place-1", "member-1", { role: "organizer" as never }, actor);

    expect(placeMember.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: "organizer" }) }));
  });

  it("prevents an organiser from removing the place owner role", async () => {
    place.findUnique.mockResolvedValue({
      id: "place-1",
      createdById: "creator-1",
      members: [{ role: "organizer" }],
    });
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "owner-2",
      role: "manager",
      status: "accepted",
    });

    await expect(service.updateMember("place-1", "owner-2", { role: "member" as never }, actor)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("only accepts accepted or declined invitation responses", async () => {
    await expect(
      service.respondToInvite("place-1", PlaceMemberStatus.banned, "user-1"),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("decrements the active place invite count when an invitation is accepted", async () => {
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "user-1",
      status: PlaceMemberStatus.invited,
    });
    placeMember.update.mockResolvedValue({
      placeId: "place-1",
      userId: "user-1",
      status: PlaceMemberStatus.accepted,
    });
    place.update.mockResolvedValue({});

    await service.respondToInvite("place-1", PlaceMemberStatus.accepted, "user-1");

    expect(place.update).toHaveBeenCalledWith({
      where: { id: "place-1" },
      data: { inviteCount: { decrement: 1 } },
    });
  });

  it("checks in only an accepted place member", async () => {
    place.findUnique.mockResolvedValue({
      id: "place-1",
      createdById: actor.id,
      members: [],
    });
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      status: "accepted",
    });
    placeMember.update.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      checkedInAt: new Date(),
    });
    await service.checkInMember("place-1", "member-1", actor);
    expect(placeMember.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ checkedInAt: expect.any(Date) }) }),
    );
  });

  it("creates a member invitation and notification atomically", async () => {
    const invitedUser = {
      id: "33333333-3333-4333-8333-333333333333",
      email: "member@example.com",
      name: "Member",
      role: "user",
      status: "active",
    };
    place.findUnique.mockResolvedValue({
      id: "place-1",
      name: "Hub",
      createdById: actor.id,
      members: [],
    });
    user.findFirst.mockResolvedValue(invitedUser);
    placeMember.findUnique.mockResolvedValue(null);
    placeMember.upsert.mockResolvedValue({
      placeId: "place-1",
      userId: invitedUser.id,
      status: "invited",
      role: "member",
    });
    place.update.mockResolvedValue({});

    await service.invite("place-1", { email: invitedUser.email }, actor);

    expect(notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: invitedUser.id,
        type: "place_invite",
        targetId: "place-1",
      }),
    );
    expect(place.update).toHaveBeenCalledWith({
      where: { id: "place-1" },
      data: { inviteCount: { increment: 1 } },
    });
  });

  it("blocks a duplicate place invitation from the same inviter", async () => {
    const invitedUser = { id: "33333333-3333-4333-8333-333333333333", email: "member@example.com", name: "Member", role: "user", status: "active" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", createdById: actor.id, members: [] });
    user.findFirst.mockResolvedValue(invitedUser);
    placeInvitation.findUnique.mockResolvedValue({ id: "invite-1" });

    await expect(service.invite("place-1", { userId: invitedUser.id }, actor)).rejects.toBeInstanceOf(ConflictException);
    expect(placeInvitation.create).not.toHaveBeenCalled();
    expect(placeMember.upsert).not.toHaveBeenCalled();
  });

  it("lists only invitations sent by the current visitor for Already invited grouping", async () => {
    placeInvitation.findMany.mockResolvedValue([{
      id: "invite-1",
      createdAt: new Date("2026-08-02T12:00:00Z"),
      invitee: { id: "member-2", name: "Ece", username: "ece", uploadedMedia: [{ url: "/ece.jpg" }] },
    }]);

    await expect(service.listSentInvitations("place-1", actor.id)).resolves.toEqual([{
      id: "member-2",
      name: "Ece",
      username: "ece",
      avatarUrl: "/ece.jpg",
      invitedAt: new Date("2026-08-02T12:00:00Z"),
    }]);
    expect(placeInvitation.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { placeId: "place-1", inviterId: actor.id },
    }));
  });

  it("rejects an existing active member before writing an orphan invitation record", async () => {
    const invitedUser = { id: "33333333-3333-4333-8333-333333333333", email: "member@example.com", name: "Member", role: "user", status: "active" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", createdById: actor.id, members: [] });
    user.findFirst.mockResolvedValue(invitedUser);
    placeMember.findUnique.mockResolvedValue({ status: PlaceMemberStatus.accepted });

    await expect(service.invite("place-1", { userId: invitedUser.id }, actor)).rejects.toBeInstanceOf(BadRequestException);

    expect(placeInvitation.findUnique).not.toHaveBeenCalled();
    expect(placeInvitation.create).not.toHaveBeenCalled();
    expect(placeMember.upsert).not.toHaveBeenCalled();
  });

  it("creates an invited account and emails a non-member place invite", async () => {
    const external = { id: "44444444-4444-4444-8444-444444444444", email: "new@example.com", name: "New", role: "user", status: "invited" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", slug: "hub", createdById: actor.id, members: [] });
    user.findFirst.mockResolvedValue(null);
    user.create.mockResolvedValue(external);
    placeMember.findUnique.mockResolvedValue(null);
    placeMember.upsert.mockResolvedValue({ placeId: "place-1", userId: external.id, status: "invited", role: "member" });
    place.update.mockResolvedValue({});
    auth.createInviteAcceptToken.mockResolvedValue("accept-token");

    await service.invite("place-1", { email: external.email, name: external.name }, actor);
    expect(user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ email: external.email, status: "invited" }) }));
    expect(mail.sendPlaceInviteEmail).toHaveBeenCalledWith(expect.objectContaining({ to: external.email, placeSlug: "hub", acceptToken: "accept-token" }));
  });

  it("#14 uses an existing active phone owner for a place invitation", async () => {
    const existing = { id: "phone-existing", email: "member@example.com", phone: "+905551112233", name: "Existing", role: "user", status: "active" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", slug: "hub", createdById: actor.id, members: [] });
    user.findFirst.mockResolvedValue(existing);
    placeMember.findUnique.mockResolvedValue(null);
    placeMember.upsert.mockResolvedValue({ placeId: "place-1", userId: existing.id, status: "invited", role: "member" });
    place.update.mockResolvedValue({});
    auth.createInviteAcceptToken.mockResolvedValue("accept-token");
    await service.invite("place-1", { phone: "0090 555 111 22 33" }, actor);
    expect(user.create).not.toHaveBeenCalled();
    expect(user.findFirst).toHaveBeenCalledWith({where:{phone:{in:["+905551112233","905551112233","00905551112233"]},status:"active"}});
    expect(placeMember.upsert).toHaveBeenCalledWith(expect.objectContaining({where:{placeId_userId:{placeId:"place-1",userId:existing.id}}}));
  });

  it("creates an invited account and sends SMS for a non-member phone invite", async () => {
    const external = { id: "phone-user-1", email: "phone-hash@invite.konnektora.local", phone: "+905551112233", name: "+905551112233", role: "user", status: "invited" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", slug: "hub", createdById: actor.id, members: [] });
    user.findFirst.mockResolvedValue(null);
    user.create.mockResolvedValue(external);
    placeMember.findUnique.mockResolvedValue(null);
    placeMember.upsert.mockResolvedValue({ placeId: "place-1", userId: external.id, status: "invited", role: "member" });
    place.update.mockResolvedValue({});
    auth.createInviteAcceptToken.mockResolvedValue("accept-token");

    await service.invite("place-1", { phone: "+90 555 111 22 33" }, actor);

    expect(user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phone: "+905551112233", status: "invited" }) }));
    expect(sms.sendPlaceInvite).toHaveBeenCalledWith("+905551112233", "Bir üye", "Hub", "hub", "accept-token");
  });

  it("lets an accepted member invite another member but rejects a manager role (26/11 #116)", async () => {
    const invitedUser = { id: "55555555-5555-4555-8555-555555555555", email: "peer@example.com", name: "Peer", role: "user", status: "active" };
    place.findUnique.mockResolvedValue({ id: "place-1", name: "Hub", slug: "hub", createdById: "owner-1", members: [{ role: "member" }] });
    user.findFirst.mockResolvedValue(invitedUser);
    placeMember.findUnique.mockResolvedValue(null);
    placeMember.upsert.mockResolvedValue({ placeId: "place-1", userId: invitedUser.id, status: "invited", role: "member" });
    place.update.mockResolvedValue({});

    await expect(service.invite("place-1", { userId: invitedUser.id, role: PlaceMemberRole.organizer }, actor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(placeMember.upsert).not.toHaveBeenCalled();
    await service.invite("place-1", { userId: invitedUser.id }, actor);
    expect(placeMember.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ role: PlaceMemberRole.member }) }));
  });

  it("previews a member passport without completing check-in", async () => {
    identity.resolveMemberPass.mockResolvedValue("member-1");
    place.findUnique.mockResolvedValue({ id: "place-1", createdById: actor.id, members: [] });
    placeMember.findUnique.mockResolvedValue({
      place: { id: "place-1", name: "Hub" },
      user: { id: "member-1", email: "member@example.com", name: "Member", username: "member", role: "user", status: "active", accountType: "individual", followerCount: 2, profileVerifiedAt: null, uploadedMedia: [] },
      status: PlaceMemberStatus.accepted,
      role: "member",
      checkedInAt: null,
      checkInOrder: null,
      checkInMethod: null,
    });

    await expect(service.previewMemberPass("place-1", "signed-pass", "nfc", actor)).resolves.toEqual(expect.objectContaining({ alreadyInside: false, checkInMethod: "nfc" }));
    expect(placeMember.update).not.toHaveBeenCalled();
  });

  it("records a place entrance decision and notifies the member", async () => {
    place.findUnique.mockResolvedValue({ id: "place-1", createdById: actor.id, members: [] });
    placeMember.findUnique.mockResolvedValue({ checkedInAt: null, place: { name: "Hub" } });
    placeMember.count.mockResolvedValue(5);
    placeMember.update.mockResolvedValue({ placeId: "place-1", userId: "member-1", status: PlaceMemberStatus.accepted });

    await service.decideCheckInPassport("place-1", "member-1", { decision: "admit", method: "qr" }, actor);
    expect(placeMember.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ checkInMethod: "qr", checkInOrder: 6, checkedInAt: expect.any(Date) }) }));
    expect(notifications.dispatch).toHaveBeenCalledWith(expect.objectContaining({ userId: "member-1", type: "place_check_in_admitted" }));
  });

  it("respects the recipient's place invitation privacy", async () => {
    const invitedUser = {
      id: "33333333-3333-4333-8333-333333333333",
      email: "private@example.com",
      name: "Private",
      role: "user",
      status: "active",
    };
    place.findUnique.mockResolvedValue({
      id: "place-1",
      name: "Hub",
      createdById: actor.id,
      members: [],
    });
    user.findFirst.mockResolvedValue(invitedUser);
    privacySettings.findUnique.mockResolvedValue({
      placeInviteAudience: "following",
    });
    userFollow.findMany.mockResolvedValue([]);

    await expect(
      service.invite("place-1", { userId: invitedUser.id }, actor),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(placeMember.upsert).not.toHaveBeenCalled();
  });

  it("checks in a signed member pass through the place control screen", async () => {
    identity.resolveMemberPass.mockResolvedValue("member-1");
    place.findUnique.mockResolvedValue({
      id: "place-1",
      createdById: actor.id,
      members: [],
    });
    placeMember.findUnique.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      status: PlaceMemberStatus.accepted,
    });
    placeMember.update.mockResolvedValue({
      placeId: "place-1",
      userId: "member-1",
      checkedInAt: new Date(),
    });

    await service.checkInMemberPass("place-1", "signed-member-pass", actor);
    expect(identity.resolveMemberPass).toHaveBeenCalledWith(
      "signed-member-pass",
    );
    expect(placeMember.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { placeId_userId: { placeId: "place-1", userId: "member-1" } },
      }),
    );
  });

  it("keeps the stable numeric place code when the name changes", async () => {
    place.findUnique.mockResolvedValue({ slug: "eski-mekan-731482" });
    await expect((service as any).uniqueSlug("Yeni Mekân", "place-1")).resolves.toBe("yeni-mekan-731482");
  });

  it("shows a regular visitor only accepted members and people they invited", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1", createdById: "owner-1" });
    placeMember.findFirst.mockResolvedValue(null);
    placeInvitation.findMany.mockResolvedValue([{ inviteeId: "my-invite-1" }]);
    placeMember.findMany.mockResolvedValue([]);

    await service.listRelatedUsers("place-1", actor);

    expect(placeInvitation.findMany).toHaveBeenCalledWith({
      where: { placeId: "place-1", inviterId: actor.id },
      select: { inviteeId: true },
    });
    expect(placeMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          placeId: "place-1",
          OR: [
            { status: PlaceMemberStatus.accepted },
            {
              status: PlaceMemberStatus.invited,
              userId: { in: ["my-invite-1"] },
            },
          ],
        },
      }),
    );
  });

  it("shows all membership states to a place manager", async () => {
    place.findFirst.mockResolvedValue({ id: "place-1", createdById: actor.id });
    placeMember.findFirst.mockResolvedValue(null);
    placeMember.findMany.mockResolvedValue([]);

    await service.listRelatedUsers("place-1", actor);

    expect(placeInvitation.findMany).not.toHaveBeenCalled();
    expect(placeMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { placeId: "place-1" } }),
    );
  });

  it("resolves a previous place address after its name changes", async () => {
    place.findFirst
      .mockResolvedValueOnce({ id: "place-1" })
      .mockResolvedValueOnce({
        id: "place-1",
        slug: "yeni-mekan-731482",
        name: "Yeni Mekân",
        status: "active",
        latitude: null,
        longitude: null,
        followers: [],
        members: [],
        tags: [],
        events: [],
        _count: { followers: 0 },
      });
    placeMember.findMany.mockResolvedValue([]);

    await service.getBySlug("eski-mekan-731482");

    expect(place.findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          OR: expect.arrayContaining([
            { slug: "eski-mekan-731482" },
            { legacySlugs: { has: "eski-mekan-731482" } },
            { slug: { endsWith: "-731482" } },
          ]),
        },
      }),
    );
  });
});
