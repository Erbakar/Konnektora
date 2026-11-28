import { visibleEventWhere } from "../common/event-visibility";
import { compatibilityScores } from "../common/compatibility";
import { effectivePlan } from "../plans/plan-runtime";
import { consumeQuota } from "../common/usage-quota";
import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrivacyAudience } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { analyticsPrefix, checkinHeatmapMetrics, dailyCountMetrics, densityMetrics, periodInterestMetrics, spendByPayerTry, timeSeriesMetrics } from "../common/analytics-extras";
import { canUseAdvancedAnalytics } from "../common/analytics-access";
import { withWebsites } from "../common/profile-websites";

@Injectable()
export class PublicProfileService {
  constructor(private readonly prisma: PrismaService) {}

  async getByUsername(rawUsername: string, viewerId?: string, viewerRole?: string) {
    const username = rawUsername.trim();
    return this.getProfile({ username: { equals: username, mode: "insensitive" } }, viewerId, viewerRole);
  }

  async getById(id: string, viewerId?: string, viewerRole?: string, analyticsRequest?: string) {
    return this.getProfile({ id }, viewerId, viewerRole, analyticsRequest);
  }

  private async getProfile(identifier: { id: string } | { username: { equals: string; mode: "insensitive" } }, viewerId?: string, viewerRole?: string, analyticsRequest?: string) {
    const profile = await this.prisma.user.findFirst({
      where: { ...identifier, status: "active", role: { in: ["user", "curator", "admin", "super_admin"] } },
      select: {
        id: true, name: true, username: true, role: true, accountType: true, businessPlan: true, memberPlan: true, planGifts: true, website: true, extraWebsites: true, city: true, region: true, country: true, district: true, address: true, gender: true, birthDate: true, companyName: true, tradeName: true, companyType: true, businessCategory: true,
        followerCount: true, followingCount: true, createdAt: true, profileVerifiedAt: true,
        privacySettings: { select: { messageAudience: true, eventAudience: true, placeAudience: true, profileNameAudience: true, demographicsAudience: true, locationAudience: true, websiteAudience: true, businessAudience: true, addressAudience: true, tradeNameAudience: true } },
        interestTags: { where: { tag: { status: "active" } }, include: { tag: true }, orderBy: { createdAt: "desc" } }
      }
    });
    if (!profile) throw new NotFoundException("Kullanıcı profili bulunamadı.");
    let blockedByViewer = false;
    if (viewerId && viewerId !== profile.id) {
      const blocked = await this.prisma.userBlock.findFirst({ where: { targetType: "user", OR: [{ userId: viewerId, targetId: profile.id }, { userId: profile.id, targetId: viewerId }] }, select: { userId: true } });
      if (blocked?.userId === profile.id) throw new ForbiddenException("Bu kullanıcı profili görüntülenemiyor.");
      blockedByViewer = blocked?.userId === viewerId;
    }
    const relationship = await this.relationship(profile.id, viewerId);
    const privacy = profile.privacySettings ?? { messageAudience: "everybody" as const, eventAudience: "everybody" as const, placeAudience: "everybody" as const, profileNameAudience: "everybody" as const, demographicsAudience: "everybody" as const, locationAudience: "everybody" as const, websiteAudience: "everybody" as const, businessAudience: "everybody" as const, addressAudience: "everybody" as const, tradeNameAudience: "everybody" as const };
    if (analyticsRequest) {
      if (!/^[0-9a-f-]{36}$/i.test(analyticsRequest)) throw new ForbiddenException("Geçersiz istatistik oturumu.");
      if (!viewerId || viewerId !== profile.id && !["admin","super_admin","curator"].includes(viewerRole ?? "")) throw new ForbiddenException("Yalnız kendi profilinizin istatistiklerini görebilirsiniz.");
      if (viewerId === profile.id) await this.prisma.$transaction(tx => consumeQuota(tx, { ...profile, role: profile.role }, "profile", analyticsRequest));
    }
    const canViewStats = Boolean(analyticsRequest) || ["admin", "super_admin", "curator"].includes(viewerRole ?? "") || viewerId === profile.id && canUseAdvancedAnalytics({ ...profile, role: viewerRole ?? "user" });
    // 17/10 #14: gizli etkinlikler profil sayfasında yalnız görmeye yetkili izleyiciye listelenir.
    const visibleEvents = await visibleEventWhere(this.prisma, viewerId ? { id: viewerId, role: viewerRole ?? "user" } : null);
    const [media, ownInterests, events, places, profileViews, authoredComments, sentMessages, profileViewDetails, followerDetails, connectionDetails, ownedEventStats, scans, profileViewSources, profileSharesByChannel, profileActions] = await Promise.all([
      this.prisma.mediaFile.findMany({ where: { contentType: "user", contentId: profile.id, status: "active" }, select: { id: true, url: true, type: true, sortOrder: true, isProfilePicture: true, caption: true }, orderBy: { sortOrder: "asc" }, take: 50 }),
      viewerId ? this.prisma.userInterestTag.findMany({ where: { userId: viewerId }, select: { tagId: true, sentiment: true } }) : [],
      this.canView(privacy.eventAudience, relationship) ? this.prisma.event.findMany({ where: { status: "published", AND: [visibleEvents], OR: [{ createdById: profile.id }, { participants: { some: { userId: profile.id, status: { in: ["accepted", "attended"] } } } }] }, orderBy: { startsAt: "desc" }, take: 24, include: { _count: { select: { participants: { where: { status: { in: ["accepted", "attended"] } } } } } } }) : [],
      this.canView(privacy.placeAudience, relationship) ? this.prisma.place.findMany({ where: { status: "active", OR: [{ createdById: profile.id }, { members: { some: { userId: profile.id, status: "accepted" } } }] }, orderBy: { followerCount: "desc" }, take: 24 }) : [],
      canViewStats ? this.prisma.contentView.count({ where: { targetType: "user", targetId: profile.id, kind: "detail" } }) : 0,
      canViewStats ? this.prisma.contentComment.count({ where: { authorId: profile.id, status: "active" } }) : 0,
      canViewStats ? this.prisma.privateMessage.count({ where: { senderId: profile.id, status: "active" } }) : 0,
      canViewStats ? this.prisma.contentView.findMany({
        where: { targetType: "user", targetId: profile.id, kind: "detail" },
        select: {
          createdAt: true,
          userId: true,
          user: { select: { birthDate: true, gender: true, city: true, country: true, interestTags: { select: { tag: { select: { name: true } } }, take: 25 } } },
        },
        orderBy: { createdAt: "desc" },
        take: 20_000,
      }) : [],
      canViewStats ? this.prisma.userFollow.findMany({
        where: { followingId: profile.id },
        select: { createdAt: true, followerId: true, follower: { select: { birthDate: true, gender: true, city: true, country: true, preferredLanguage: true, interestTags: { select: { tag: { select: { name: true } } }, take: 25 } } } },
        take: 20_000,
      }) : [],
      canViewStats ? this.prisma.userFollow.findMany({
        where: { OR: [{ followingId: profile.id }, { followerId: profile.id }] },
        select: {
          followerId: true,
          followingId: true,
          follower: { select: { id: true, city: true, country: true } },
          following: { select: { id: true, city: true, country: true } },
        },
        take: 20_000,
      }) : [],
      canViewStats ? this.prisma.event.findMany({
        where: { createdById: profile.id },
        select: {
          id: true,
          title: true,
          startsAt: true,
          timezone: true,
          capacity: true,
          lineup: true,
          tags: { select: { tag: { select: { name: true, status: true } } } },
          participants: { where: { status: { in: ["accepted", "attended", "declined"] } }, select: { status: true, userId: true, checkedInAt: true } },
          ticketTypeRecords: { select: { soldCount: true, capacity: true } },
          payments: { where: { status: "succeeded" }, select: { grossAmount: true, platformFee: true, netAmount: true } },
          ticketRefunds: { select: { amount: true } },
        },
        take: 2_000,
      }) : [],
      canViewStats ? this.prisma.memberScan.count({ where: { memberId: profile.id } }) : 0,
      canViewStats ? this.prisma.contentView.groupBy({ by: ["source"], where: { targetType: "user", targetId: profile.id, kind: "detail" }, _count: { _all: true } }) : [],
      canViewStats ? this.prisma.contentShare.groupBy({ by: ["channel"], where: { targetType: "user", targetId: profile.id }, _count: { _all: true } }) : [],
      canViewStats ? this.prisma.contentAction.groupBy({ by: ["action"], where: { targetType: "user", targetId: profile.id }, _count: { _all: true } }) : [],
    ]);
    const ownTagSentiments = new Map(ownInterests.map((item) => [item.tagId, item.sentiment]));
    const commentGroups = profile.interestTags.length ? await this.prisma.contentComment.groupBy({ by: ["targetId"], where: { targetType: "tag", targetId: { in: profile.interestTags.map((item) => item.tagId) }, authorId: profile.id, status: "active" }, _count: { _all: true }, _max: { updatedAt: true } }) : [];
    const commentsByTag = new Map(commentGroups.map((item) => [item.targetId, item]));
    const interests = profile.interestTags.map((item) => { const comments = commentsByTag.get(item.tagId); return { tag: item.tag, sentiment: item.sentiment, common: ownTagSentiments.get(item.tagId) === item.sentiment, commentCount: comments?._count._all ?? 0, lastActivityAt: (comments?._max.updatedAt ?? item.createdAt).toISOString() }; }).sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime());
    // 28/11 #27: profile eklenmemiş ama üyenin gönderi yazdığı etiketler de "Etiketler" widget'ında (duygu ikonu olmadan) listelenir.
    const postedTags = await this.postedOnlyTags(profile.id, profile.interestTags.map((item) => item.tagId));
    const mutualism = viewerId && viewerId !== profile.id ? await this.buildMutualism({ viewerId, profile, interests, events, places }) : undefined;
    const now = new Date();
    const day = 86_400_000;
    const profileViewsLast7d = profileViewDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 7 * day).length;
    const profileViewsLast30d = profileViewDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 30 * day).length;
    const profileViewsLast90d = profileViewDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 90 * day).length;
    const visitorCountryCounts = profileDistribution(profileViewDetails.map((item) => item.user?.country || "belirtilmedi"), 10);
    const visitorAgeCounts = profileDistribution(profileViewDetails.map((item) => profileAgeBucket(item.user?.birthDate ?? null)));
    const visitorGenderCounts = profileDistribution(profileViewDetails.map((item) => item.user?.gender || "belirtilmedi"));
    const visitorInterestCounts = profileDistribution(profileViewDetails.flatMap((item) => item.user?.interestTags.map((interest) => interest.tag.name) ?? []), 12);
    const followerCountryCounts = profileDistribution(followerDetails.map((item) => item.follower.country || "belirtilmedi"), 10);
    const followerCityCounts = profileDistribution(followerDetails.map((item) => item.follower.city || "belirtilmedi"), 10);
    const followerAgeCounts = profileDistribution(followerDetails.map((item) => profileAgeBucket(item.follower.birthDate)));
    const followerGenderCounts = profileDistribution(followerDetails.map((item) => item.follower.gender || "belirtilmedi"));
    const followerInterestCounts = profileDistribution(followerDetails.flatMap((item) => item.follower.interestTags.map((interest) => interest.tag.name)), 12);
    const followerLanguageCounts = profileDistribution(followerDetails.map((item) => item.follower.preferredLanguage || "belirtilmedi"));
    const averageFollowDurationDays = followerDetails.length ? Math.round(followerDetails.reduce((sum, item) => sum + (now.getTime() - item.createdAt.getTime()) / day, 0) / followerDetails.length * 10) / 10 : 0;
    const followersLast7d = followerDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 7 * day).length;
    const followersLast30d = followerDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 30 * day).length;
    const followersLast90d = followerDetails.filter((item) => now.getTime() - item.createdAt.getTime() <= 90 * day).length;
    // 17/11 #85: postlarına aldığı yorum ve beğeniler ile yorumlarına aldığı beğeniler; #113: etiketlerin kazandırdığı TL.
    const yearAgo = new Date(now.getTime() - 366 * day);
    const [postComments, postLikes, ownComments, ownedEventPayments] = canViewStats ? await Promise.all([
      this.prisma.postComment.findMany({ where: { post: { authorId: profile.id }, authorId: { not: profile.id }, status: "active", createdAt: { gte: yearAgo } }, select: { createdAt: true }, take: 100_000 }),
      this.prisma.postLike.findMany({ where: { post: { authorId: profile.id }, userId: { not: profile.id }, createdAt: { gte: yearAgo } }, select: { createdAt: true }, take: 100_000 }),
      this.prisma.contentComment.findMany({ where: { authorId: profile.id, status: "active" }, select: { id: true }, orderBy: { createdAt: "desc" }, take: 20_000 }),
      this.prisma.paymentTransaction.findMany({ where: { event: { createdById: profile.id }, status: { in: ["succeeded", "partially_refunded"] } }, select: { payerId: true, grossAmount: true, refundedAmount: true, currency: true }, take: 100_000 }),
    ]) : [[], [], [], []];
    const commentLikes = ownComments.length ? await this.prisma.contentReaction.findMany({ where: { targetType: { in: ["tag_comment", "event_comment", "place_comment"] }, targetId: { in: ownComments.map((item) => item.id) }, reaction: "like", userId: { not: profile.id }, createdAt: { gte: yearAgo } }, select: { createdAt: true }, take: 100_000 }) : [];
    const spendByUser = await spendByPayerTry(ownedEventPayments);
    const ownedAttendeeIds = ownedEventStats.flatMap((event) => event.participants.filter((participant) => participant.status !== "declined").map((participant) => participant.userId));
    const ownedProgramTags = ownedEventStats.flatMap((event) => [...(Array.isArray(event.lineup) ? (event.lineup as Array<{ title?: string } | null>).map((item) => item?.title?.trim() ?? "") : []), ...(event.tags ?? []).filter((item) => item.tag.status === "active").map((item) => item.tag.name)]);
    // 07/11 #89: takipçi / ziyaretçi ilgi alanları, son 1 hafta–6 ay. 17/11 #113: etkinlik katılımcıları ve etkinlik programı/etiketleri.
    const [followerPeriodInterests, visitorPeriodInterests, eventAttendeeInterests, eventProgramInterests] = canViewStats ? await Promise.all([
      periodInterestMetrics(this.prisma, "followerInterest", followerDetails.map((item) => item.followerId), { spendByUser }),
      periodInterestMetrics(this.prisma, "visitorInterest", profileViewDetails.map((item) => item.userId).filter((id) => id !== profile.id), { spendByUser }),
      periodInterestMetrics(this.prisma, "eventAttendeeInterest", ownedAttendeeIds, { spendByUser }),
      periodInterestMetrics(this.prisma, "eventProgramInterest", ownedAttendeeIds, { spendByUser, fixedTags: ownedProgramTags, limit: 10 }),
    ]) : [{}, {}, {}, {}];
    // 17/11 #108: kurucusu olduğu etkinliklerden son 1/3/12 ayın en popüler 10'u (katılımcı sayısı ve bilet kapasitesi).
    const popularEvents: Record<string, number> = {};
    for (const [label, days] of [["1m", 31], ["3m", 92], ["12m", 365]] as const) {
      const inPeriod = ownedEventStats.filter((event) => event.startsAt.getTime() >= now.getTime() - days * day && event.startsAt.getTime() <= now.getTime()).map((event) => ({
        title: event.title,
        attendees: event.participants.filter((participant) => participant.status !== "declined").length,
        capacity: event.ticketTypeRecords.reduce((sum, ticket) => sum + ticket.capacity, 0) || event.capacity || 0,
      }));
      Object.assign(popularEvents, analyticsPrefix(`popularAttendees${label}`, Object.fromEntries([...inPeriod].filter((event) => event.attendees > 0).sort((a, b) => b.attendees - a.attendees).slice(0, 10).map((event) => [event.title, event.attendees]))));
      Object.assign(popularEvents, analyticsPrefix(`popularCapacity${label}`, Object.fromEntries([...inPeriod].filter((event) => event.capacity > 0).sort((a, b) => b.capacity - a.capacity).slice(0, 10).map((event) => [event.title, event.capacity]))));
    }
    const eventAccepted = ownedEventStats.reduce((sum, event) => sum + event.participants.filter((participant) => ["accepted", "attended"].includes(participant.status)).length, 0);
    const eventAttended = ownedEventStats.reduce((sum, event) => sum + event.participants.filter((participant) => participant.status === "attended").length, 0);
    const eventDeclined = ownedEventStats.reduce((sum, event) => sum + event.participants.filter((participant) => participant.status === "declined").length, 0);
    const ticketsSold = ownedEventStats.reduce((sum, event) => sum + event.ticketTypeRecords.reduce((ticketSum, ticket) => ticketSum + ticket.soldCount, 0), 0);
    const ticketCapacity = ownedEventStats.reduce((sum, event) => sum + event.ticketTypeRecords.reduce((ticketSum, ticket) => ticketSum + ticket.capacity, 0), 0);
    const ticketRevenue = ownedEventStats.reduce((sum, event) => sum + event.payments.reduce((paymentSum, payment) => paymentSum + Number(payment.grossAmount), 0), 0);
    const platformFees = ownedEventStats.reduce((sum, event) => sum + event.payments.reduce((paymentSum, payment) => paymentSum + Number(payment.platformFee), 0), 0);
    const organizerRevenue = ownedEventStats.reduce((sum, event) => sum + event.payments.reduce((paymentSum, payment) => paymentSum + Number(payment.netAmount), 0), 0);
    const refundAmount = ownedEventStats.reduce((sum, event) => sum + event.ticketRefunds.reduce((refundSum, refund) => refundSum + Number(refund.amount), 0), 0);
    const ownedEventIds = ownedEventStats.map((event: any) => event.id).filter(Boolean);
    const [searchImpressions, searchClicks, ownedEventViews, ownedEventShares, ownedEventRatings] = canViewStats ? await Promise.all([
      this.prisma.contentView.count({ where: { targetType: "user", targetId: profile.id, kind: "impression", source: "app_search" } }),
      this.prisma.contentView.count({ where: { targetType: "user", targetId: profile.id, kind: "detail", source: "app_search" } }),
      ownedEventIds.length ? this.prisma.contentView.count({ where: { targetType: "event", targetId: { in: ownedEventIds }, kind: "detail" } }) : 0,
      ownedEventIds.length ? this.prisma.contentShare.count({ where: { targetType: "event", targetId: { in: ownedEventIds } } }) : 0,
      ownedEventIds.length ? this.prisma.contentReaction.findMany({ where: { targetType: "event", targetId: { in: ownedEventIds }, reaction: { startsWith: "rating_" } }, select: { reaction: true }, take: 50_000 }) : [],
    ]) : [0, 0, 0, 0, []];
    const eventRatingValues = ownedEventRatings.map((item) => Number(item.reaction.slice("rating_".length))).filter((value) => Number.isInteger(value) && value >= 1 && value <= 5);
    const networkPeople = new Map<string, { city: string | null; country: string | null }>();
    for (const connection of connectionDetails) {
      const other = connection.followerId === profile.id ? connection.following : connection.follower;
      if (other.id !== profile.id) networkPeople.set(other.id, { city: other.city, country: other.country });
    }
    const networkCityCounts = profileDistribution([...networkPeople.values()].map((person) => person.city || "belirtilmedi"), 10);
    const networkCountryCounts = profileDistribution([...networkPeople.values()].map((person) => person.country || "belirtilmedi"), 10);
    const actionCount = (action: string) => profileActions.find((item) => item.action === action)?._count._all ?? 0;
    const profileStats = canViewStats ? {
      followers: profile.followerCount,
      following: profile.followingCount,
      interests: interests.length,
      events: events.length,
      places: places.length,
      media: media.length,
      profileViews,
      shares: profileSharesByChannel.reduce((sum, item) => sum + item._count._all, 0),
      profileViewsLast7d,
      profileViewsLast30d,
      profileViewsLast90d,
      searchImpressions,
      searchClickRate: searchImpressions > 0 ? Math.round(searchClicks / searchImpressions * 100) : 0,
      websiteClicks: actionCount("website_click"),
      locationViews: actionCount("location_view"),
      comments: authoredComments,
      messages: sentMessages,
      memberScans: scans,
      // 26/11 #121: bu üye için bildirimlerini açmış kullanıcı sayısı.
      notificationSubscribers: await this.prisma.contentNotificationSubscription.count({ where: { targetType: "user", targetId: profile.id, enabled: true } }),
      averageEventsPerMonth: Math.round(events.length / Math.max(1, (Date.now() - profile.createdAt.getTime()) / 2_629_800_000) * 10) / 10,
      averageFollowDurationDays,
      followersLast7d,
      followersLast30d,
      followersLast90d,
      ownedEventViews,
      ownedEventShares,
      eventAccepted,
      eventAttended,
      eventDeclined,
      eventAttendanceRate: eventAccepted > 0 ? Math.round(eventAttended / eventAccepted * 100) : 0,
      eventCancellationRate: eventAccepted + eventDeclined > 0 ? Math.round(eventDeclined / (eventAccepted + eventDeclined) * 100) : 0,
      eventOccupancyRate: ticketCapacity > 0 ? Math.round(ticketsSold / ticketCapacity * 100) : 0,
      averageEventRating: eventRatingValues.length ? Math.round(eventRatingValues.reduce((sum, value) => sum + value, 0) / eventRatingValues.length * 10) / 10 : 0,
      ownedEvents: ownedEventStats.length,
      ticketsSold,
      ticketRevenue: Math.round(ticketRevenue * 100) / 100,
      platformFees: Math.round(platformFees * 100) / 100,
      organizerRevenue: Math.round(organizerRevenue * 100) / 100,
      refundAmount: Math.round(refundAmount * 100) / 100,
      averageTicketPrice: ticketsSold > 0 ? Math.round(ticketRevenue / ticketsSold * 100) / 100 : 0,
      taxAmount: 0,
      totalConnections: networkPeople.size,
      profileConversionRate: profileViews > 0 ? Math.round(profile.followerCount / profileViews * 100) : 0,
      ...profilePrefix("visitorCountry", visitorCountryCounts),
      ...profilePrefix("visitorAge", visitorAgeCounts),
      ...profilePrefix("visitorGender", visitorGenderCounts),
      ...profilePrefix("visitorInterest", visitorInterestCounts),
      ...profilePrefix("followerCountry", followerCountryCounts),
      ...profilePrefix("followerCity", followerCityCounts),
      ...profilePrefix("followerAge", followerAgeCounts),
      ...profilePrefix("followerGender", followerGenderCounts),
      ...profilePrefix("followerInterest", followerInterestCounts),
      ...profilePrefix("followerLanguage", followerLanguageCounts),
      ...profilePrefix("networkCity", networkCityCounts),
      ...profilePrefix("networkCountry", networkCountryCounts),
      ...profilePrefix("source", Object.fromEntries(profileViewSources.map((item) => [item.source || "direct", item._count._all]))),
      ...profilePrefix("shareChannel", Object.fromEntries(profileSharesByChannel.map((item) => [item.channel, item._count._all]))),
      ...followerPeriodInterests,
      ...visitorPeriodInterests,
      ...eventAttendeeInterests,
      ...eventProgramInterests,
      ...popularEvents,
      // 17/11 #85: dönem sekmelerine göre zaman serileri.
      ...timeSeriesMetrics({ views: profileViewDetails.map((item) => item.createdAt), followers: followerDetails.map((item) => item.createdAt), postEngagement: [...postComments, ...postLikes].map((item) => item.createdAt), commentLikes: commentLikes.map((item) => item.createdAt) }, now),
      // 17/11 #107: günlük görüntülenme çizgisi.
      ...dailyCountMetrics("viewsDay", profileViewDetails.map((item) => item.createdAt), now),
      // 17/11 #109: kurucusu olduğu etkinliklerin yoğunluğu (satılan bilet / katılımcı) ve check-in gün × saat dağılımı.
      ...densityMetrics(ownedEventStats.map((event) => ({ startsAt: event.startsAt, timezone: event.timezone, weight: event.ticketTypeRecords.reduce((sum, ticket) => sum + ticket.soldCount, 0) || event.participants.filter((participant) => participant.status !== "declined").length }))),
      ...checkinHeatmapMetrics(ownedEventStats.flatMap((event) => event.participants.map((participant) => ({ at: participant.checkedInAt, timezone: event.timezone })))),
    } : undefined;
    return {
      id: profile.id, name: this.canView(privacy.profileNameAudience ?? "everybody", relationship) ? profile.name : profile.username ?? "Konnektora üyesi", username: profile.username ?? profile.id,
      accountType: profile.accountType === "corporate" ? "corporate" as const : "individual" as const,
      systemRole: profile.role,
      plan: effectivePlan(profile).key === "free" ? null : effectivePlan(profile).key,
      website: this.canView(privacy.websiteAudience ?? "everybody", relationship) ? profile.website : null,
      // 28/11 #54: tüm web siteleri aynı "Web sitesi görünürlüğü" ayarına tabidir.
      websites: this.canView(privacy.websiteAudience ?? "everybody", relationship) ? withWebsites(profile).websites : [],
      city: this.canView(privacy.locationAudience ?? "everybody", relationship) ? profile.city : null,
      region: this.canView(privacy.locationAudience ?? "everybody", relationship) ? profile.region : null,
      // 07/11 #45: şehir gizli olsa da ülke bilgisi her zaman gösterilir.
      country: profile.country,
      district: this.canView(privacy.addressAudience ?? "everybody", relationship) ? profile.district : null,
      address: this.canView(privacy.addressAudience ?? "everybody", relationship) ? profile.address : null,
      gender: this.canView(privacy.demographicsAudience ?? "everybody", relationship) ? profile.gender : null,
      birthDate: this.canView(privacy.demographicsAudience ?? "everybody", relationship) ? profile.birthDate : null,
      companyName: this.canView(privacy.businessAudience ?? "everybody", relationship) ? profile.companyName : null,
      tradeName: this.canView(privacy.tradeNameAudience ?? "everybody", relationship) ? profile.tradeName : null,
      companyType: this.canView(privacy.businessAudience ?? "everybody", relationship) ? profile.companyType : null,
      businessCategory: this.canView(privacy.businessAudience ?? "everybody", relationship) ? profile.businessCategory : null,
      followerCount: profile.followerCount, followingCount: profile.followingCount, memberSince: profile.createdAt, verified: Boolean(profile.profileVerifiedAt),
      media, interests, postedTags, commonInterestCount: interests.filter((item) => item.common).length, mutualism,
      relationship: { isSelf: viewerId === profile.id, following: relationship.viewerFollowsOwner, blockedByViewer, canMessage: !blockedByViewer && viewerId !== undefined && viewerId !== profile.id && this.canView(privacy.messageAudience, relationship) },
      stats: profileStats,
      events: events.map((event) => ({ kind: "event" as const, visibility: event.visibility, id: event.id, title: event.title, subtitle: event.summary, href: `/events/${event.slug}`, imageUrl: event.coverImageUrl, meta: `${event.locationName ?? event.city ?? "Online"} · ${event.startsAt.toISOString()}`, latitude: event.latitude == null ? null : Number(event.latitude), longitude: event.longitude == null ? null : Number(event.longitude), attendeeCount: event._count.participants, startsAt: event.startsAt, endsAt: event.endsAt, organizer: event.createdById === profile.id })),
      places: places.map((place) => ({ kind: "place" as const, visibility: place.visibility, id: place.id, title: place.name, subtitle: place.description, href: `/places/${place.slug}`, imageUrl: place.coverImageUrl, meta: `${place.followerCount} members${place.city ? ` · ${place.city}` : ""}`, latitude: place.latitude == null ? null : Number(place.latitude), longitude: place.longitude == null ? null : Number(place.longitude), organizer: place.createdById === profile.id }))
    };
  }

  /** 28/11 #27: üyenin etiket sayfalarında gönderi (yanıt değil) yazdığı ama profiline eklemediği etkin etiketler. */
  private async postedOnlyTags(userId: string, interestTagIds: string[]) {
    const groups = await this.prisma.contentComment.groupBy({
      by: ["targetId"],
      where: { targetType: "tag", authorId: userId, status: "active", parentId: null, ...(interestTagIds.length ? { targetId: { notIn: interestTagIds } } : {}) },
      _count: { _all: true },
      _max: { updatedAt: true },
    });
    if (!groups.length) return [];
    const tags = await this.prisma.tag.findMany({ where: { id: { in: groups.map((item) => item.targetId) }, status: "active" } });
    const byId = new Map(tags.map((tag) => [tag.id, tag]));
    return groups
      .filter((item) => byId.has(item.targetId))
      .map((item) => ({ tag: byId.get(item.targetId)!, commentCount: item._count._all, lastActivityAt: (item._max.updatedAt ?? new Date(0)).toISOString() }))
      .sort((a, b) => new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime())
      .slice(0, 50);
  }

  private async buildMutualism(input: {
    viewerId: string;
    profile: { id: string; city: string | null; country: string | null; accountType: string };
    interests: Array<{ tag: any; sentiment: string; common: boolean; commentCount?: number; lastActivityAt?: string }>;
    events: Array<any>;
    places: Array<any>;
  }) {
    const { viewerId, profile, interests, events, places } = input;
    const [sharedEventRows, sharedPlaceRows, reactionRows, commentRows, viewerProfile] = await Promise.all([
      events.length ? this.prisma.event.findMany({ where: { id: { in: events.map((item) => item.id) }, OR: [{ createdById: viewerId }, { participants: { some: { userId: viewerId, status: { in: ["accepted", "attended"] } } } }] }, select: { id: true } }) : [],
      places.length ? this.prisma.place.findMany({ where: { id: { in: places.map((item) => item.id) }, OR: [{ createdById: viewerId }, { members: { some: { userId: viewerId, status: "accepted" } } }] }, select: { id: true } }) : [],
      this.prisma.contentReaction.findMany({ where: { userId: { in: [viewerId, profile.id] } }, select: { userId: true, targetType: true, targetId: true }, take: 20_000 }),
      this.prisma.contentComment.findMany({ where: { authorId: { in: [viewerId, profile.id] }, status: "active" }, select: { authorId: true, targetType: true, targetId: true }, take: 20_000 }),
      this.prisma.user.findUnique({ where: { id: viewerId }, select: { city: true, country: true } }),
    ]);
    const sharedEventIds = new Set(sharedEventRows.map((item) => item.id));
    const sharedPlaceIds = new Set(sharedPlaceRows.map((item) => item.id));
    const people: never[] = [];
    const intersectTargets = (rows: Array<{ userId?: string; authorId?: string | null; targetType: string; targetId: string }>, userKey: "userId" | "authorId") => {
      const groups = new Map<string, Set<string>>();
      for (const row of rows) {
        const actorId = row[userKey];
        if (!actorId) continue;
        const key = `${row.targetType}:${row.targetId}`;
        const actors = groups.get(key) ?? new Set<string>();
        actors.add(actorId);
        groups.set(key, actors);
      }
      return [...groups.values()].filter((actors) => actors.size === 2).length;
    };
    const sharedReactionCount = intersectTargets(reactionRows, "userId");
    const sharedCommentTargetCount = intersectTargets(commentRows, "authorId");
    const sameSentimentTags = interests.filter((item) => item.common);
    const sharedEvents = events.filter((item) => sharedEventIds.has(item.id));
    const sharedPlaces = places.filter((item) => sharedPlaceIds.has(item.id));
    const eventItems = sharedEvents.map((event) => ({ kind: "event" as const, visibility: event.visibility, id: event.id, title: event.title, subtitle: event.summary, href: `/events/${event.slug}`, imageUrl: event.coverImageUrl, meta: `${event.locationName ?? event.city ?? "Online"} · ${event.startsAt.toISOString()}`, latitude: event.latitude == null ? null : Number(event.latitude), longitude: event.longitude == null ? null : Number(event.longitude), attendeeCount: event._count.participants, startsAt: event.startsAt, endsAt: event.endsAt, organizer: event.createdById === profile.id }));
    const placeItems = sharedPlaces.map((place) => ({ kind: "place" as const, visibility: place.visibility, id: place.id, title: place.name, subtitle: place.description, href: `/places/${place.slug}`, imageUrl: place.coverImageUrl, meta: `${place.followerCount} members${place.city ? ` · ${place.city}` : ""}`, latitude: place.latitude == null ? null : Number(place.latitude), longitude: place.longitude == null ? null : Number(place.longitude), organizer: place.createdById === profile.id }));
    const sameLocation = Boolean(viewerProfile && ((viewerProfile.city && profile.city && viewerProfile.city.localeCompare(profile.city, undefined, { sensitivity: "accent" }) === 0) || (viewerProfile.country && profile.country && viewerProfile.country.localeCompare(profile.country, undefined, { sensitivity: "accent" }) === 0)));
    const { overall, friendship, networking, eventPartner, travel, business } = compatibilityScores({ tags: sameSentimentTags.length, events: sharedEvents.length, places: sharedPlaces.length, reactions: sharedReactionCount, comments: sharedCommentTargetCount, sameLocation, corporate: profile.accountType === "corporate" });
    const total = sameSentimentTags.length + sharedEvents.length + sharedPlaces.length + sharedReactionCount + sharedCommentTargetCount;
    const strongest = [["arkadaşlık", friendship], ["networking", networking], ["etkinlik partnerliği", eventPartner], ["seyahat", travel], ["iş", business]].sort((a, b) => Number(b[1]) - Number(a[1]))[0]!;
    const explanation = total ? `${total} doğrulanmış ortak sinyal bulundu. En güçlü uyum alanı ${strongest[0]} (%${strongest[1]}); skor ortak ilgi duyguları, etkinlikler, mekânlar ve içerik etkileşimlerinden hesaplandı.` : "Henüz doğrulanmış ortak bir sinyal bulunamadı. Yeni etkinlik ve ilgi alanı etkileşimleri oluştukça analiz güncellenecek.";
    const actions = [
      sharedEvents[0] ? `${sharedEvents[0].title} etkinliği hakkında sohbet başlatın.` : null,
      sameSentimentTags[0] ? `${sameSentimentTags[0].tag.name} ortak ilgi alanından bir sohbet açın.` : null,
      sharedPlaces[0] ? `${sharedPlaces[0].name} mekânındaki gelecek etkinliklere birlikte göz atın.` : null,
    ].filter((item): item is string => Boolean(item));
    return { total, hiddenCount: 0, sameSentimentTags, events: eventItems, places: placeItems, people, sharedReactionCount, sharedCommentTargetCount, scores: { overall, friendship, networking, eventPartner, travel, business }, explanation, actions };
  }

  private async relationship(ownerId: string, viewerId?: string) {
    if (!viewerId || ownerId === viewerId) return { viewerFollowsOwner: ownerId === viewerId, ownerFollowsViewer: ownerId === viewerId, inNetwork: ownerId === viewerId };
    const direct = await this.prisma.userFollow.findMany({ where: { OR: [{ followerId: viewerId, followingId: ownerId }, { followerId: ownerId, followingId: viewerId }] }, select: { followerId: true, followingId: true } });
    const viewerFollowsOwner = direct.some((item) => item.followerId === viewerId);
    const ownerFollowsViewer = direct.some((item) => item.followerId === ownerId);
    let inNetwork = false;
    if (!inNetwork) {
      const ownerFollowing = await this.prisma.userFollow.findMany({ where: { followerId: ownerId }, select: { followingId: true } });
      if (ownerFollowing.length) inNetwork = Boolean(await this.prisma.userFollow.findFirst({ where: { followerId: { in: ownerFollowing.map((item) => item.followingId) }, followingId: viewerId }, select: { followerId: true } }));
    }
    return { viewerFollowsOwner, ownerFollowsViewer, inNetwork };
  }

  private canView(audience: PrivacyAudience, relationship: { ownerFollowsViewer: boolean; inNetwork: boolean }) { return audience === "everybody" || audience === "following" && relationship.ownerFollowsViewer || audience === "network" && relationship.inNetwork; }
}

function profileAgeBucket(birthDate: Date | null) {
  if (!birthDate) return "belirtilmedi";
  const now = new Date();
  let age = now.getFullYear() - birthDate.getFullYear();
  if (now.getMonth() < birthDate.getMonth() || now.getMonth() === birthDate.getMonth() && now.getDate() < birthDate.getDate()) age -= 1;
  if (age < 25) return "18_24";
  if (age < 35) return "25_34";
  if (age < 45) return "35_44";
  return "45_plus";
}

function profileDistribution(values: string[], limit = 100) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort((left, right) => right[1] - left[1]).slice(0, limit));
}

function profilePrefix(prefix: string, values: Record<string, number>) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [`${prefix}_${profileMetricKey(key)}`, value]));
}

function profileMetricKey(value: string) {
  return value.toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "belirtilmedi";
}
