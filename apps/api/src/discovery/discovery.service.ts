import { visibleEventWhere } from "../common/event-visibility";
import { audienceAllows } from "../common/privacy-context";
import { additionalActivities, activityRelations, eventActivityRelations } from "./activity-cards";
import { publicName } from "../common/public-name";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { MEMBER_ROLES } from "../common/member-roles";
import { DiscoveryFeedQueryDto } from "./discovery.dto";
import { territoryNameVariants } from "../curator-finance/territory";
import { foldLocation, normalizeSearchText, rankSearchResults, sameCountry } from "./search-ranking";

const userSelect = {
  id: true,
  name: true,
  status: true,
  privacySettings: { select: { profileNameAudience: true, eventAudience: true, placeAudience: true } },
  accountType: true,
  companyName: true,
  username: true,
  city: true,
  country: true,
  followerCount: true,
  createdAt: true,
  uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 },
} as const;

@Injectable()
export class DiscoveryService {
  constructor(private readonly prisma: PrismaService) {}

  async feed(userId?: string, query: DiscoveryFeedQueryDto = {}) {
    const [viewer, blockedIds] = await Promise.all([
      userId
        ? this.prisma.user.findUnique({
            where: { id: userId },
            select: { city: true, region: true, country: true },
          })
        : null,
      this.blockedUserIds(userId),
    ]);
    // 17/10 #14: gizli etkinlikler akış ve keşif kartlarına yalnız ilgili kişiler için girer.
    const visibleEvents = { AND: [await visibleEventWhere(this.prisma, userId)] };
    // 17/10 #13: Türkiye adreslerinde il "region", ilçe "city" alanındadır; "yakınındaki" içerik il düzeyinde eşleşir.
    const viewerLocality = viewer?.region && /^t[uü]rk[iı]ye$|^turkey$/i.test(viewer.country ?? "") ? viewer.region : viewer?.city;
    const city = query.city?.trim() || viewerLocality || undefined;
    const country = query.country?.trim() || viewer?.country || undefined;
    const userWhere = {
      status: "active" as const,
      role: { in: MEMBER_ROLES },
      ...(blockedIds.filter(id => id !== userId).length ? { id: { notIn: blockedIds.filter(id => id !== userId) } } : {}),
    };
    const localWhere =
      query.scope === "global"
        ? {}
        : city
          ? localityFilter(city)
          : country
            ? { country: { equals: country, mode: "insensitive" as const } }
            : {};
    const trendLocationWhere =
      query.scope === "global" || (!city && !country)
        ? {}
        : {
            OR: [
              {
                events: {
                  some: {
                    event: {
                      ...(city
                        ? {
                            ...localityFilter(city),
                          }
                        : {
                            country: {
                              equals: country,
                              mode: "insensitive" as const,
                            },
                          }),
                    },
                  },
                },
              },
              {
                places: {
                  some: {
                    place: {
                      ...(city
                        ? {
                            ...localityFilter(city),
                          }
                        : {
                            country: {
                              equals: country,
                              mode: "insensitive" as const,
                            },
                          }),
                    },
                  },
                },
              },
              {
                interestedUsers: {
                  some: {
                    user: {
                      ...(city
                        ? {
                            ...localityFilter(city),
                          }
                        : {
                            country: {
                              equals: country,
                              mode: "insensitive" as const,
                            },
                          }),
                    },
                  },
                },
              },
            ],
          };
    const activeSince = new Date(Date.now() - 15 * 60_000);
    // Ana sayfa "Popüler hesaplar" ve "Yeni üyeler" yalnız profil fotoğrafı olan üyeleri listeler (07/11 #12).
    const memberWithAvatarWhere = { ...userWhere, uploadedMedia: { some: { contentType: "user" as const, status: "active" as const, isProfilePicture: true } } };
    const [
      initialPopularMembers,
      initialNewMembers,
      initialLocalEvents,
      trendingTags,
      initialPopularPlaces,
      activeUserCount,
    ] = await Promise.all([
      this.prisma.user.findMany({
        where: memberWithAvatarWhere,
        select: userSelect,
        orderBy: { followerCount: "desc" },
        take: 8,
      }),
      this.prisma.user.findMany({
        where: memberWithAvatarWhere,
        select: userSelect,
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      this.prisma.event.findMany({
        include: eventActivityRelations,
        where: {
          status: "published",
          startsAt: { gte: new Date() },
          ...localWhere,
          ...visibleEvents,
        },
        orderBy: { startsAt: "asc" },
        take: 8,
      }),
      this.prisma.tag.findMany({
        where: { status: "active", ...trendLocationWhere },
        orderBy: { usageCount: "desc" },
        take: 10,
      }),
      this.prisma.place.findMany({
        include: activityRelations,
        where: { status: "active", ...localWhere },
        orderBy: { followerCount: "desc" },
        take: 8,
      }),
      this.prisma.user.count({
        where: {
          ...userWhere,
          ...localWhere,
          lastOnlineAt: { gte: activeSince },
        },
      }),
    ]);
    let popularMembers = initialPopularMembers;
    let newMembers = initialNewMembers;
    let localEvents = initialLocalEvents;
    let popularPlaces = initialPopularPlaces;
    const [globalPopularMembers, globalNewMembers, globalEvents, globalPlaces] =
      await Promise.all([
        popularMembers.length
          ? Promise.resolve([])
          : this.prisma.user.findMany({
              where: memberWithAvatarWhere,
              select: userSelect,
              orderBy: { followerCount: "desc" },
              take: 8,
            }),
        newMembers.length
          ? Promise.resolve([])
          : this.prisma.user.findMany({
              where: memberWithAvatarWhere,
              select: userSelect,
              orderBy: { createdAt: "desc" },
              take: 8,
            }),
        localEvents.length
          ? Promise.resolve([])
          : this.prisma.event.findMany({
        include: eventActivityRelations,
              where: { status: "published", startsAt: { gte: new Date() }, ...visibleEvents },
              orderBy: { startsAt: "asc" },
              take: 8,
            }),
        popularPlaces.length
          ? Promise.resolve([])
          : this.prisma.place.findMany({
        include: activityRelations,
              where: { status: "active" },
              orderBy: { followerCount: "desc" },
              take: 8,
            }),
      ]);
    if (!popularMembers.length) popularMembers = globalPopularMembers;
    if (!newMembers.length) newMembers = globalNewMembers;
    if (!localEvents.length) localEvents = globalEvents;
    if (!popularPlaces.length) popularPlaces = globalPlaces;
    const createdAt = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    };
    const dateWhere = query.from || query.to ? { createdAt } : {};
    const [
      initialActivityEvents,
      initialActivityPlaces,
      activityTags,
      eventJoins,
      placeJoins,
    ] = await Promise.all([
      this.prisma.event.findMany({
        include: eventActivityRelations,
        where: { status: "published", ...localWhere, ...dateWhere, ...visibleEvents },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      this.prisma.place.findMany({
        include: activityRelations,
        where: { status: "active", ...localWhere, ...dateWhere },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      this.prisma.tag.findMany({
        where: { status: "active", ...dateWhere },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      this.prisma.eventParticipant.findMany({
        where: {
          status: { in: ["accepted", "attended"] },
          ...dateWhere,
          event: { status: "published", ...localWhere, ...visibleEvents },
          ...(blockedIds.length ? { userId: { notIn: blockedIds } } : {}),
        },
        include: { event: { include: eventActivityRelations }, user: { select: userSelect } },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
      this.prisma.placeMember.findMany({
        where: {
          status: "accepted",
          ...dateWhere,
          place: { status: "active", ...localWhere },
          ...(blockedIds.length ? { userId: { notIn: blockedIds } } : {}),
        },
        include: { place: { include: activityRelations }, user: { select: userSelect } },
        orderBy: { createdAt: "desc" },
        take: 15,
      }),
    ]);
    let activityEvents = initialActivityEvents;
    let activityPlaces = initialActivityPlaces;
    if (!activityEvents.length && Object.keys(localWhere).length)
      activityEvents = await this.prisma.event.findMany({
        include: eventActivityRelations,
        where: { status: "published", ...dateWhere, ...visibleEvents },
        orderBy: { createdAt: "desc" },
        take: 15,
      });
    if (!activityPlaces.length && Object.keys(localWhere).length)
      activityPlaces = await this.prisma.place.findMany({
        include: activityRelations,
        where: { status: "active", ...dateWhere },
        orderBy: { createdAt: "desc" },
        take: 15,
      });
    const rawActivities = [
      ...activityEvents.map((item) => ({
        ...this.eventItem(item),
        // 28/11 #21: kart her istekte etkinliğin güncel açıklamasını gösterir (özet yalnız açıklama yoksa).
        subtitle: item.description?.trim() || item.summary,
        action: "Etkinlik oluşturuldu",
        occurredAt: item.createdAt,
        ownerId: item.createdById,
      })),
      ...activityPlaces.map((item) => ({
        ...this.placeItem(item),
        action: "Mekân oluşturuldu",
        occurredAt: item.createdAt,
        ownerId: item.createdById,
      })),
      ...activityTags.map((item) => ({
        ...this.tagItem(item),
        action: "Etiket oluşturuldu",
        occurredAt: item.createdAt,
        ownerId: item.createdById,
      })),
      // 07/11 #58: "Topluluğa katıldı" akış kartı iptal edildi.
      ...eventJoins.filter(item => item.user.status !== "invited" && audienceAllows(item.userId, item.user.privacySettings?.eventAudience ?? "everybody")).map((item) => ({
        ...this.eventItem(item.event),
        action: "Etkinliğe katıldı",
        occurredAt: item.createdAt,
        ownerId: item.userId,
      })),
      ...placeJoins.filter(item => item.user.status !== "invited" && item.userId !== item.place.createdById && audienceAllows(item.userId, item.user.privacySettings?.placeAudience ?? "everybody")).map((item) => ({
        ...this.placeItem(item.place),
        action: "Mekâna katıldı",
        occurredAt: item.createdAt,
        ownerId: item.userId,
      })),
    ]
      .sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime())
      .slice(0, 30);
    const actorIds = [...new Set(rawActivities.map((item) => item.ownerId).filter((id): id is string => Boolean(id)))];
    const actors = actorIds.length ? await this.prisma.user.findMany({ where: { id: { in: actorIds }, status: "active" }, select: userSelect }) : [];
    const identities = new Map((actors ?? []).map((actor) => [actor.id, { id: actor.id, name: publicName(actor), username: actor.username, avatarUrl: actor.uploadedMedia?.[0]?.url ?? null }]));
    const baseActivities = rawActivities.map((activity) => ({ ...activity, activityId: `${activity.action}-${activity.id}-${activity.ownerId}`, canManageContent: activity.action.endsWith("oluşturuldu"), actor: activity.ownerId ? identities.get(activity.ownerId) ?? null : null }));
    const extra = await additionalActivities(this.prisma, userId, blockedIds, createdAt);
    const activities = [...new Map([...baseActivities, ...extra].map(item => [item.activityId, item])).values()].sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime()).slice(0, 60);
    return {
      popularMembers: popularMembers.map((item) => this.userItem(item)),
      newMembers: newMembers.map((item) => this.userItem(item)),
      localEvents: localEvents.map((item) => this.eventItem(item, true)),
      trendingTags: trendingTags.map((item) => this.tagItem(item)),
      popularPlaces: popularPlaces.map((item) => this.placeItem(item)),
      activeUserCount,
      scope: query.scope ?? "local",
      location: city || country || null,
      city: city ?? null,
      country: country ?? null,
      activities,
      hiddenParticipantCount: new Set([...eventJoins, ...placeJoins].filter(item => item.user.status === "invited").map(item => item.userId)).size,
    };
  }

  /**
   * Birleşik arama (başlık araması ve arama sayfası). 28/11 #1-6, #47-4: sonuçlar `rankSearchResults` ile
   * ortak öncelik sırasına dizilir; izleyicinin takip, katılım, profil etiketi ve konum bilgisi burada toplanır.
   */
  async search(rawQuery: string, userId?: string, location: { city?: string; country?: string } = {}) {
    const query = rawQuery.trim().replace(/^[@#]+/, "");
    const normalizedQuery = normalizeSearchText(query);
    const contains = { contains: query, mode: "insensitive" as const };
    const now = new Date();
    const [blockedIds, viewer, eventVisibility] = await Promise.all([
      this.blockedUserIds(userId),
      userId ? safely(() => this.prisma.user.findUnique({ where: { id: userId }, select: { city: true, region: true, country: true } }), null) : Promise.resolve(null),
      visibleEventWhere(this.prisma, userId),
    ]);
    const eventMatch = [{ title: contains }, { summary: contains }, { city: contains }];
    const [users, tags, currentEvents, pastEvents, places] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          status: "active",
          role: { in: MEMBER_ROLES },
          ...(blockedIds.length ? { id: { notIn: blockedIds } } : {}),
          // Kurumsal hesaplarda ad soyad yerine marka adına bakılır.
          OR: [{ name: contains, OR: [{ privacySettings: null }, { privacySettings: { profileNameAudience: "everybody" } }] }, { username: contains }, { accountType: "corporate", companyName: contains }],
        },
        select: userSelect,
        orderBy: { followerCount: "desc" },
        take: 20,
      }),
      this.prisma.tag.findMany({
        where: {
          status: "active",
          OR: [{ name: contains }, { description: contains }],
        },
        orderBy: { usageCount: "desc" },
        take: 20,
      }),
      this.prisma.event.findMany({
        include: eventActivityRelations,
        where: {
          status: "published",
          AND: [eventVisibility, { OR: [{ endsAt: { gte: now } }, { endsAt: null, startsAt: { gte: now } }] }],
          OR: eventMatch,
        },
        orderBy: { startsAt: "asc" },
        take: 30,
      }),
      this.prisma.event.findMany({
        include: eventActivityRelations,
        where: {
          status: "published",
          AND: [eventVisibility, { OR: [{ endsAt: { lt: now } }, { endsAt: null, startsAt: { lt: now } }] }],
          OR: eventMatch,
        },
        orderBy: { startsAt: "desc" },
        take: 10,
      }),
      this.prisma.place.findMany({
        include: activityRelations,
        where: {
          status: "active",
          OR: [
            { name: contains },
            { description: contains },
            { city: contains },
          ],
        },
        orderBy: { followerCount: "desc" },
        take: 20,
      }),
    ]);
    const events = [...new Map([...(currentEvents ?? []), ...(pastEvents ?? [])].map((item) => [item.id, item])).values()];
    const userIds = (users ?? []).map((item) => item.id);
    const eventIds = events.map((item) => item.id);
    const placeIds = (places ?? []).map((item) => item.id);
    const tagIds = (tags ?? []).map((item) => item.id);
    const isCurrent = (event: { startsAt: Date; endsAt?: Date | null }) => (event.endsAt ?? event.startsAt).getTime() >= now.getTime();
    const currentEventIds = events.filter(isCurrent).map((item) => item.id);
    const [follows, participations, eventInvites, memberships, placeInvites, profileTags, views] = await Promise.all([
      userId && userIds.length ? safely(() => this.prisma.userFollow.findMany({ where: { followerId: userId, followingId: { in: userIds } }, select: { followingId: true } }), []) : [],
      userId && eventIds.length ? safely(() => this.prisma.eventParticipant.findMany({ where: { userId, eventId: { in: eventIds }, OR: [{ status: { in: ["accepted", "attended", "requested", "invited"] } }, { role: { in: ["organizer", "manager"] } }] }, select: { eventId: true } }), []) : [],
      userId && eventIds.length ? safely(() => this.prisma.eventInvitation.findMany({ where: { inviteeId: userId, eventId: { in: eventIds } }, select: { eventId: true } }), []) : [],
      userId && placeIds.length ? safely(() => this.prisma.placeMember.findMany({ where: { userId, placeId: { in: placeIds }, OR: [{ status: { in: ["accepted", "pending", "invited"] } }, { role: { in: ["organizer", "manager"] } }] }, select: { placeId: true } }), []) : [],
      userId && placeIds.length ? safely(() => this.prisma.placeInvitation.findMany({ where: { inviteeId: userId, placeId: { in: placeIds } }, select: { placeId: true } }), []) : [],
      userId && tagIds.length ? safely(() => this.prisma.userInterestTag.findMany({ where: { userId, tagId: { in: tagIds }, sentiment: { in: ["like", "ok"] } }, select: { tagId: true } }), []) : [],
      currentEventIds.length ? safely(() => this.prisma.contentView.groupBy({ by: ["targetId"], where: { targetType: "event", targetId: { in: currentEventIds }, createdAt: { gte: new Date(now.getTime() - 72 * 3_600_000) } }, _count: { _all: true } }), []) : [],
    ]);
    const followedIds = new Set((follows ?? []).map((row) => row.followingId));
    const relatedEventIds = new Set([...(participations ?? []), ...(eventInvites ?? [])].map((row) => row.eventId));
    const relatedPlaceIds = new Set([...(memberships ?? []), ...(placeInvites ?? [])].map((row) => row.placeId));
    const profileTagIds = new Set((profileTags ?? []).map((row) => row.tagId));
    const viewCounts = new Map((views ?? []).map((row) => [row.targetId, row._count?._all ?? 0]));
    // Üyenin ayarlarındaki şehir/ülke; üye değilse (ya da boşsa) istekteki konum (IP / GPS).
    const viewerCities = new Set([viewer?.city, viewer?.region, viewer?.city || viewer?.region ? undefined : location.city].map(foldLocation).filter(Boolean));
    const viewerCountry = viewer?.country || location.country;
    const ranked = rankSearchResults<object>([
      ...(users ?? []).map((item) => ({ item: this.userItem(item), signals: { kind: "user" as const, exact: normalizeSearchText(item.username) === normalizedQuery, followed: followedIds.has(item.id) } })),
      ...(tags ?? []).map((item) => ({ item: this.tagItem(item), signals: { kind: "tag" as const, exact: normalizeSearchText(item.name) === normalizedQuery, onProfile: profileTagIds.has(item.id) } })),
      // 26/11 #82: başlık aramasında "Başlangıç @Mekân, İlçe, İl, Ülke" / "İlçe, İl, Ülke" satırı için konum alanları.
      ...events.map((item) => ({
        item: { ...this.eventItem(item), eventFormat: item.format, venueName: item.place?.name?.trim() || item.locationName?.trim() || null, region: item.region ?? null, country: item.country ?? null },
        signals: { kind: "event" as const, current: isCurrent(item), related: Boolean(userId) && item.createdById === userId || relatedEventIds.has(item.id), inViewerCountry: sameCountry(item.country, viewerCountry), recentViews: viewCounts.get(item.id) ?? 0 },
      })),
      ...(places ?? []).map((item) => ({
        item: { ...this.placeItem(item), region: item.region ?? null },
        signals: { kind: "place" as const, related: Boolean(userId) && item.createdById === userId || relatedPlaceIds.has(item.id), inViewerCity: [item.city, item.region].some((value) => viewerCities.has(foldLocation(value))) },
      })),
    ]);
    return { query, total: ranked.length, items: ranked };
  }

  /** 28/11 #1: başlık araması / arama sayfasında yapılan aramayı "Trend aramalar" için kaydeder. */
  async logSearch(rawQuery: string, source: "header" | "search_page", userId?: string) {
    const query = rawQuery.trim().replace(/\s+/g, " ").slice(0, 100);
    const normalized = normalizeSearchText(query).slice(0, 100);
    if (normalized.length < 2) return { logged: false };
    // Aynı üyenin aynı aramayı kısa sürede tekrarlaması trendi şişirmez.
    if (userId && await this.prisma.searchQueryLog.findFirst({ where: { userId, normalized, createdAt: { gte: new Date(Date.now() - 10 * 60_000) } }, select: { id: true } })) return { logged: false };
    await this.prisma.searchQueryLog.create({ data: { query: query.replace(/^[@#]+/, "") || query, normalized, userId: userId ?? null, source } });
    return { logged: true };
  }

  /** 28/11 #1: "Trend aramalar" — önce son 6 saatte, sonra son 48 saatte en çok arananlar (tekrarsız). */
  async trendingSearches(limit = 8) {
    const now = Date.now();
    // Gizlilik: bir arama ancak en az 2 farklı kişi (üye ya da ayrı ziyaretçi araması) tarafından yapıldıysa trend olur;
    // tek bir kişinin araması başkalarına gösterilmez.
    const rows = await this.prisma.searchQueryLog.findMany({
      where: { createdAt: { gte: new Date(now - 48 * 3_600_000) } },
      select: { normalized: true, userId: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 20_000,
    });
    const top = (hours: number) => {
      const since = now - hours * 3_600_000;
      const stats = new Map<string, { count: number; people: Set<string> }>();
      rows.forEach((row, index) => {
        if (row.createdAt.getTime() < since) return;
        const entry = stats.get(row.normalized) ?? { count: 0, people: new Set<string>() };
        entry.count += 1;
        entry.people.add(row.userId ?? `guest-${index}`);
        stats.set(row.normalized, entry);
      });
      return [...stats.entries()]
        .filter(([, entry]) => entry.people.size >= 2)
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([normalized, entry]) => ({ normalized, _count: { normalized: entry.count } }));
    };
    const [last6, last48] = [top(6), top(48)];
    const picked: Array<{ normalized: string; count: number; window: "6h" | "48h" }> = [];
    for (const row of last6) picked.push({ normalized: row.normalized, count: row._count.normalized, window: "6h" });
    for (const row of last48) if (picked.length < limit && !picked.some((item) => item.normalized === row.normalized)) picked.push({ normalized: row.normalized, count: row._count.normalized, window: "48h" });
    const labels = picked.length ? await this.prisma.searchQueryLog.findMany({ where: { normalized: { in: picked.map((item) => item.normalized) }, createdAt: { gte: new Date(now - 48 * 3_600_000) } }, distinct: ["normalized"], orderBy: { createdAt: "desc" }, select: { normalized: true, query: true } }) : [];
    const label = new Map(labels.map((row) => [row.normalized, row.query]));
    return { items: picked.slice(0, limit).map((item) => ({ query: label.get(item.normalized) ?? item.normalized, count: item.count, window: item.window })) };
  }

  private async blockedUserIds(userId?: string) {
    if (!userId) return [];
    const blocks = await this.prisma.userBlock.findMany({
      where: { targetType: "user", OR: [{ userId }, { targetId: userId }] },
      select: { userId: true, targetId: true },
    });
    return [
      userId,
      ...blocks.map((block) =>
        block.userId === userId ? block.targetId : block.userId,
      ),
    ];
  }

  private userItem(user: {
    privacySettings?: { profileNameAudience: string } | null;
    accountType?: string; companyName?: string | null;
    uploadedMedia?: Array<{ url: string }>;
    id: string;
    name: string;
    username: string | null;
    city: string | null;
    country: string | null;
    followerCount: number;
  }) {
    return {
      kind: "user" as const,
      id: user.id,
      title: user.username ? `@${user.username}` : publicName(user),
      subtitle: publicName(user) !== user.username ? publicName(user) : null,
      href: `/users/id/${user.id}`,
      imageUrl: user.uploadedMedia?.[0]?.url ?? null,
      meta: `${user.followerCount} takipçi`,
    };
  }
  private tagItem(tag: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    usageCount: number;
  }) {
    return {
      kind: "tag" as const,
      id: tag.id,
      title: `#${tag.name}`,
      subtitle: tag.description,
      href: `/tags/${tag.slug}`,
      imageUrl: null,
      meta: `${tag.usageCount} kullanım`,
    };
  }
  private eventItem(event: {
    tags?: { tag: { id: string; name: string; slug: string } }[];
    place?: { name: string; slug: string } | null;
    id: string;
    title: string;
    slug: string;
    summary: string;
    coverImageUrl: string | null;
    city: string | null;
    startsAt: Date;
    endsAt?: Date | null;
    locationName?: string | null;
  }, venueFirst = false) {
    // 26/09 #2: "Yakınındaki etkinlikler" kartlarında varsa mekân adı, yoksa şehir gösterilir.
    const location = venueFirst ? event.place?.name?.trim() || event.locationName?.trim() || event.city : event.city;
    return {
      tags: event.tags?.map(t => t.tag) ?? [],
      place: event.place ?? null,
      startsAt: event.startsAt,
      endsAt: event.endsAt ?? null,
      city: event.city ?? null,
      locationName: event.locationName ?? null,
      kind: "event" as const,
      id: event.id,
      title: event.title,
      subtitle: event.summary,
      href: `/events/${event.slug}`,
      imageUrl: event.coverImageUrl,
      meta: `${location ?? "Online"} · ${event.startsAt.toISOString()}`,
    };
  }
  private placeItem(place: {
    tags?: { tag: { id: string; name: string; slug: string } }[];
    id: string;
    name: string;
    slug: string;
    description: string | null;
    coverImageUrl: string | null;
    city: string | null;
    country?: string | null;
    placeType?: string | null;
    followerCount: number;
  }) {
    return {
      tags: place.tags?.map(t => t.tag) ?? [],
      city: place.city ?? null,
      country: place.country ?? null,
      placeType: place.placeType ?? null,
      followerCount: place.followerCount,
      kind: "place" as const,
      id: place.id,
      title: place.name,
      subtitle: place.description,
      href: `/places/${place.slug}`,
      imageUrl: place.coverImageUrl,
      meta: `${place.followerCount} takipçi${place.city ? ` · ${place.city}` : ""}`,
    };
  }
}

/** Bir yerleşim adını hem şehir/ilçe hem il alanında, eski ve yeni yazımlarıyla ("Istanbul" / "İstanbul") arar. */
function localityFilter(name: string) {
  return { OR: territoryNameVariants(name).flatMap((value) => [{ city: { equals: value, mode: "insensitive" as const } }, { region: { equals: value, mode: "insensitive" as const } }]) };
}

/** Sıralama sinyalleri yardımcı bilgidir; okunamazsa arama yine sonuç döndürür. */
async function safely<T>(run: () => Promise<T> | undefined, fallback: T): Promise<T> {
  try { return (await run()) ?? fallback; } catch { return fallback; }
}
