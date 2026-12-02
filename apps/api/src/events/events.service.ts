import { audienceAllows } from "../common/privacy-context";
import { deriveEventSummary, resyncedEventSummary } from "./event-summary";
import { assessInvitees } from "../common/invite-assessment";
import { actorLabel, isUndiscoverable, notifyEntityCreated, notifyEntityChanges, notifyUserActivity, notifyMembershipInvite, recordActivity } from "../notifications/activity-events";
import { ticketSalesEligibility, ticketSalesRequirement } from "../common/ticket-sales-eligibility";
import { invitePhone, invitePhoneVariants } from "../common/invite-phone";
import { privacyContext, visibleLocation } from "../common/privacy-context";
import { dailyCountMetrics, periodInterestMetrics, socializationMetrics, spendByPayerTry } from "../common/analytics-extras";
import { consumeQuota, paidCorporateEvent, quotaLock } from "../common/usage-quota";
import { publicName } from "../common/public-name";
import { reverseStoredPayment } from "../finance/payment-ledger";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  EventParticipantRole,
  EventParticipantStatus,
  EventStatus,
  EventVisibility,
  OwnedTicketStatus,
  Prisma,
  ReportTargetType,
  TicketOrderStatus,
  User,
} from "@prisma/client";
import { hash } from "bcryptjs";
import { createHash, randomBytes, randomInt, randomUUID } from "crypto";
import { AuthService } from "../auth/auth.service";
import { toSlug } from "../common/slug";
import { isInvitationOnlyVisibility, visibleEventWhere } from "../common/event-visibility";
import { MailService } from "../mail/mail.service";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { canUseAdvancedAnalytics, canUseGuestListPlan } from "../common/analytics-access";
import { SmsService } from "../sms/sms.service";
import { recordCampaignInvites, safeCampaign } from "../campaigns/campaign-engine";
import {
  CreateEventDto,
  CheckInDecisionDto,
  EventQueryDto,
  InviteParticipantDto,
} from "./events.dto";

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mailService: MailService,
    private readonly authService: AuthService,
    private readonly notifications: NotificationsService,
    private readonly smsService: SmsService,
  ) {}

  async listPublicEvents(query: EventQueryDto, userId?: string) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 24;
    const where: Prisma.EventWhereInput = {
      status: "published",
      startsAt: query.dateFrom
        ? undefined
        : query.dateTo
          ? undefined
          : { gte: new Date(Date.now() - 1000 * 60 * 60 * 24) },
    };
    const andFilters: Prisma.EventWhereInput[] = [];
    // 06/08 #4: seçilen tarihte başlayanlar ve o tarihte hâlâ devam edenler listelenir.
    if (query.dateFrom) {
      const from = new Date(query.dateFrom);
      andFilters.push({ OR: [{ startsAt: { gte: from } }, { startsAt: { lt: from }, endsAt: { gte: from } }] });
    }
    // 17/10 #14: gizli etkinlikler yalnız ilgili kişilere, admin ve küratöre listelenir.
    const hiddenAccess = await visibleEventWhere(this.prisma, userId);
    if (Object.keys(hiddenAccess).length) andFilters.push(hiddenAccess);
    const nearInterestTagIds = new Set(
      query.scope === "near" && userId
        ? ((await this.prisma.userInterestTag.findMany({ where: { userId, sentiment: { in: ["like", "ok"] } }, select: { tagId: true }, take: 100 })) ?? []).map((item) => item.tagId)
        : [],
    );
    if (userId) {
      const blocks = await this.prisma.userBlock.findMany({
        where: { userId },
        select: { targetType: true, targetId: true },
      });
      const blocked = (type: "user" | "tag" | "event") =>
        blocks
          .filter((item) => item.targetType === type)
          .map((item) => item.targetId);
      where.NOT = [
        { id: { in: blocked("event") } },
        { createdById: { in: blocked("user") } },
        { tags: { some: { tagId: { in: blocked("tag") } } } },
      ];
    }

    if (query.dateTo) {
      where.startsAt = {
        ...(typeof where.startsAt === "object" ? where.startsAt : {}),
        lte: new Date(query.dateTo),
      };
    }

    if (query.q) {
      // 28/11 #44: arama; mekân adı, etkinlik etiketleri ve program (line-up) satırlarındaki etiket adlarıyla da eşleşir.
      const tagText = query.q.trim().replace(/^#+/, "") || query.q;
      const lineupEventIds = await this.lineupSearchEventIds(tagText);
      andFilters.push({
        OR: [
          { title: { contains: query.q, mode: "insensitive" } },
          { summary: { contains: query.q, mode: "insensitive" } },
          { description: { contains: query.q, mode: "insensitive" } },
          { organizerName: { contains: query.q, mode: "insensitive" } },
          { locationName: { contains: query.q, mode: "insensitive" } },
          { place: { is: { name: { contains: query.q, mode: "insensitive" } } } },
          { tags: { some: { tag: { name: { contains: tagText, mode: "insensitive" }, status: "active" } } } },
          ...(lineupEventIds.length ? [{ id: { in: lineupEventIds } }] : []),
        ],
      });
    }

    if (query.format) {
      where.format = query.format === "hybrid" ? "hybrid" : { in: [query.format, "hybrid"] };
    }

    if (query.tag) {
      where.tags = { some: { tag: { slug: query.tag, status: "active" } } };
    }

    // 17/10 #12-13: Türkiye adreslerinde il "region", ilçe "city" alanında tutulur; şehir filtresi ikisini de arar.
    const cityFilter: Prisma.EventWhereInput | null = query.city
      ? { OR: [{ city: { equals: query.city, mode: "insensitive" } }, { region: { equals: query.city, mode: "insensitive" } }] }
      : null;
    if (cityFilter) andFilters.push(cityFilter);

    if (query.country) {
      where.country = { equals: query.country, mode: "insensitive" };
    }

    if (query.scope === "mine") {
      andFilters.push({
        OR: [
          { createdById: userId ?? "" },
          { participants: { some: { userId: userId ?? "", status: { in: ["accepted", "attended"] } } } },
          { ownedTickets: { some: { ownerId: userId ?? "", status: { in: [OwnedTicketStatus.active, OwnedTicketStatus.used] } } } },
        ],
      });
    } else if (query.scope === "invited") {
      where.participants = { some: { userId: userId ?? "", status: "invited" } };
    } else if (query.scope === "individual") {
      where.createdBy = { accountType: "individual" };
      where.participants = { none: { role: { in: ["organizer", "manager"] }, user: { accountType: "corporate" } } };
    } else if (query.scope === "following") {
      where.createdBy = { followers: { some: { followerId: userId ?? "" } } };
    } else if (query.scope === "for_you") {
      where.tags = {
        some: {
          tag: {
            interestedUsers: {
              some: { userId: userId ?? "", sentiment: "like" },
            },
          },
        },
      };
    }

    if (andFilters.length) where.AND = andFilters;

    if (query.scope === "popular" && (query.city || query.country)) {
      const localCount = await this.prisma.event.count({ where });
      const dropCityFilter = () => {
        const remaining = andFilters.filter((filter) => filter !== cityFilter);
        if (remaining.length) where.AND = remaining;
        else delete where.AND;
      };
      if (!localCount && query.city) {
        dropCityFilter();
        if (query.country) where.country = { equals: query.country, mode: "insensitive" };
      }
      if (!await this.prisma.event.count({ where })) {
        dropCityFilter();
        delete where.country;
      }
    }

    if (query.scope === "individual") {
      const [total, viewer, candidates] = await Promise.all([
        this.prisma.event.count({ where }),
        userId
          ? this.prisma.user.findUnique({
              where: { id: userId },
              select: {
                city: true,
                country: true,
                interestTags: { select: { tagId: true } },
                following: { select: { followingId: true } },
              },
            })
          : Promise.resolve(null),
        this.prisma.event.findMany({
          where,
          orderBy: { startsAt: "asc" },
          take: 2000,
          include: {
            createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } },
            participants: {
              where: { status: { in: ["accepted", "attended", "invited"] } },
              select: { status: true, userId: true, user: { select: { followers: { where: { followerId: userId ?? "" }, select: { followerId: true }, take: 1 } } } },
            },
            _count: { select: { participants: { where: { status: { in: ["accepted", "attended"] } } } } },
          },
        }),
      ]);
      const interestTagIds = new Set(viewer?.interestTags.map((item) => item.tagId) ?? []);
      const followingIds = new Set(viewer?.following.map((item) => item.followingId) ?? []);
      const now = Date.now();
      const scored = candidates.map((event) => {
        const daysAway = Math.max(0, (event.startsAt.getTime() - now) / 86_400_000);
        const timeScore = Math.max(0, 45 - Math.min(daysAway, 45));
        const interestScore = event.tags.filter((item) => interestTagIds.has(item.tagId)).length * 24;
        const networkScore = Math.min(32, event.participants.filter((item) => item.status !== "invited" && followingIds.has(item.userId)).length * 8);
        const locationScore = viewer?.city && event.city?.localeCompare(viewer.city, undefined, { sensitivity: "accent" }) === 0
          ? 28
          : viewer?.country && event.country?.localeCompare(viewer.country, undefined, { sensitivity: "accent" }) === 0
            ? 12
            : 0;
        return { event, score: timeScore + interestScore + networkScore + locationScore };
      }).sort((left, right) => right.score - left.score || left.event.startsAt.getTime() - right.event.startsAt.getTime());
      const items = scored.slice((page - 1) * pageSize, page * pageSize).map(({ event }) => this.mapEvent(event));
      return { items, total, page, pageSize, hasNextPage: page * pageSize < total };
    }

    if (query.sort === "past" && !query.scope) {
      const rows = await this.prisma.event.findMany({ where, select: { id: true, startsAt: true, endsAt: true }, take: 5000 });
      const ordered = rows.sort((left, right) => (right.endsAt ?? right.startsAt).getTime() - (left.endsAt ?? left.startsAt).getTime() || right.startsAt.getTime() - left.startsAt.getTime());
      const pageIds = ordered.slice((page - 1) * pageSize, page * pageSize).map((row) => row.id);
      const pageEvents = await this.prisma.event.findMany({
        where: { id: { in: pageIds } },
        include: {
          createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } },
          participants: {
            where: { status: { in: ["accepted", "attended", "invited"] } },
            select: { status: true, userId: true, user: { select: { followers: { where: { followerId: userId ?? "" }, select: { followerId: true }, take: 1 } } } },
          },
          _count: { select: { participants: { where: { status: { in: ["accepted", "attended"] } } } } },
        },
      });
      const byId = new Map(pageEvents.map((event) => [event.id, event]));
      const items = pageIds.map((id) => byId.get(id)).filter((event): event is NonNullable<typeof event> => Boolean(event)).map(this.mapEvent);
      return { items, total: rows.length, page, pageSize, hasNextPage: page * pageSize < rows.length };
    }

    const orderBy: Prisma.EventOrderByWithRelationInput[] =
      query.scope === "popular"
        ? [{ participants: { _count: "desc" } }, { startsAt: "asc" }]
        : [{ startsAt: "asc" }];

    const [total, foundEvents] = await Promise.all([
      this.prisma.event.count({ where }),
      this.prisma.event.findMany({
        where,
        orderBy,
        skip: query.scope === "near" ? 0 : (page - 1) * pageSize,
        take: query.scope === "near" ? 200 : pageSize,
        include: {
          createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } },
          participants: {
            where: { status: { in: ["accepted", "attended", "invited"] } },
            select: { status: true, userId: true, user: { select: { followers: { where: { followerId: userId ?? "" }, select: { followerId: true }, take: 1 } } } },
          },
          _count: {
            select: {
              participants: {
                where: { status: { in: ["accepted", "attended"] } },
              },
            },
          },
        },
      }),
    ]);
    const events = query.scope === "near" && query.latitude != null && query.longitude != null
      ? [...foundEvents]
          .sort((left, right) => eventNearScore(right, nearInterestTagIds, query.latitude!, query.longitude!) - eventNearScore(left, nearInterestTagIds, query.latitude!, query.longitude!))
          .slice((page - 1) * pageSize, page * pageSize)
      : foundEvents;

    return {
      items: events.map(this.mapEvent),
      total,
      page,
      pageSize,
      hasNextPage: page * pageSize < total,
    };
  }

  async getPublicEvent(slug: string, userId?: string) {
    const publicCode = slug.match(/-(\d{6,})$/)?.[1];
    const blocks = userId
      ? await this.prisma.userBlock.findMany({
          where: { userId },
          select: { targetType: true, targetId: true },
        })
      : [];
    const blocked = (type: "user" | "tag" | "event") =>
      blocks
        .filter((item) => item.targetType === type)
        .map((item) => item.targetId);
    const event = await this.prisma.event.findFirst({
      where: {
        OR: [
          { slug },
          { legacySlugs: { has: slug } },
          ...(publicCode ? [{ slug: { endsWith: `-${publicCode}` } }] : []),
        ],
        status: "published",
        // 17/10 #14: gizli etkinliğin detayına yetkisi olmayanlar erişemez (404).
        AND: [await visibleEventWhere(this.prisma, userId)],
        NOT: [
          { id: { in: blocked("event") } },
          { createdById: { in: blocked("user") } },
          { tags: { some: { tagId: { in: blocked("tag") } } } },
        ],
      },
      include: {
        createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } },
        place: { select: { id: true, name: true, slug: true, address: true, city: true, country: true } },
        participants: userId ? { where: { userId }, select: { role: true, status: true }, take: 1 } : false,
        _count: {
          select: {
            participants: {
              where: { status: { in: ["accepted", "attended"] } },
            },
          },
        },
      },
    });

    if (!event) {
      throw new NotFoundException("Etkinlik bulunamadı.");
    }

    return this.mapEvent(event);
  }

  async listAdminEvents() {
    const events = await this.prisma.event.findMany({
      orderBy: { startsAt: "desc" },
      include: { createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } } },
    });

    return events.map(this.mapEvent);
  }

  async listManagedEvents(user: User) {
    const elevated = ["admin", "super_admin", "curator"].includes(user.role);
    const events = await this.prisma.event.findMany({
      where: elevated ? {} : {
        OR: [
          { createdById: user.id },
          {
            participants: {
              some: {
                userId: user.id,
                status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended, EventParticipantStatus.not_attending] },
                role: {
                  in: [
                    EventParticipantRole.organizer,
                    EventParticipantRole.manager,
                  ],
                },
              },
            },
          },
        ],
      },
      orderBy: { startsAt: "desc" },
      include: {
        createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } },
        ticketTypeRecords: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] },
        place: { select: { id: true, name: true, slug: true, address: true, city: true, country: true } },
      },
    });

    return events.map(this.mapEvent);
  }

  async getInteractionStats(eventId: string, actor?: User) {
    if (actor) {
      await this.ensureCanManageParticipants(eventId, actor, true);
      if (!canUseAdvancedAnalytics(actor)) {
        const paid = await this.prisma.event.findUnique({ where: { id: eventId }, select: { price: true, ticketTypes: true } });
        if (!paid || !paidCorporateEvent(actor, paid)) throw new ForbiddenException("Bu analiz için uygun paket veya ücretli kurumsal etkinlik gerekir.");
      }
    }
    const exists = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, startsAt: true, endsAt: true, lineup: true, tags: { select: { tag: { select: { name: true, status: true } } } } },
    });
    if (!exists) throw new NotFoundException("Etkinlik bulunamadı.");
    const [participants, participantDetails, comments, reactions, ratingRows, views, detailViews, viewSources, sharesByChannel, ticketOrders, orderDetails, refunds, ticketTypes, payments] = await Promise.all([
      this.prisma.eventParticipant.groupBy({
        by: ["status"],
        where: { eventId },
        _count: { _all: true },
      }),
      this.prisma.eventParticipant.findMany({
        where: { eventId, status: { in: ["accepted", "attended"] } },
        select: {
          createdAt: true,
          checkedInAt: true,
          userId: true,
          user: {
            select: {
              birthDate: true,
              gender: true,
              city: true,
              country: true,
              preferredLanguage: true,
              interestTags: { select: { tag: { select: { name: true } } } },
            },
          },
        },
      }),
      this.prisma.contentComment.count({
        where: { targetType: "event", targetId: eventId, status: "active" },
      }),
      this.prisma.contentReaction.count({
        where: { targetType: "event", targetId: eventId, NOT: { reaction: { startsWith: "rating_" } } },
      }),
      this.prisma.contentReaction.findMany({
        where: { targetType: "event", targetId: eventId, reaction: { startsWith: "rating_" } },
        select: { reaction: true },
        take: 50_000,
      }),
      this.prisma.contentView.count({
        where: { targetType: "event", targetId: eventId, kind: "impression" },
      }),
      this.prisma.contentView.count({ where: { targetType: "event", targetId: eventId, kind: "detail" } }),
      this.prisma.contentView.groupBy({ by: ["source"], where: { targetType: "event", targetId: eventId, kind: "detail" }, _count: { _all: true } }),
      this.prisma.contentShare.groupBy({ by: ["channel"], where: { targetType: "event", targetId: eventId }, _count: { _all: true } }),
      this.prisma.eventTicketOrder.aggregate({
        where: { eventId, status: "paid" },
        _sum: { quantity: true, totalAmount: true },
        _count: { _all: true },
      }),
      this.prisma.eventTicketOrder.findMany({
        where: { eventId, status: "paid" },
        select: { quantity: true, totalAmount: true, purchasedAt: true, createdAt: true, ticketType: { select: { name: true } } },
        take: 50_000,
      }),
      this.prisma.ticketRefund.aggregate({ where: { eventId }, _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.eventTicketType.findMany({ where: { eventId }, select: { id: true, name: true, capacity: true, soldCount: true, price: true, salesPlatform: true } }),
      this.prisma.paymentTransaction.aggregate({ where: { eventId, status: { in: ["succeeded", "partially_refunded", "refunded"] } }, _sum: { grossAmount: true, platformFee: true, netAmount: true, refundedAmount: true } }),
    ]);
    const count = (status: string) =>
      participants.find((item) => item.status === status)?._count._all ?? 0;
    const accepted = count("accepted");
    const attended = count("attended");
    const requested = count("requested");
    const invited = count("invited");
    const ticketCapacity = ticketTypes.reduce((sum, ticket) => sum + ticket.capacity, 0);
    const ticketSold = ticketTypes.reduce((sum, ticket) => sum + ticket.soldCount, 0);
    const now = new Date();
    const ageCounts = distributionCount(participantDetails.map((item) => ageBucket(item.user.birthDate, now)));
    const genderCounts = distributionCount(participantDetails.map((item) => item.user.gender || "belirtilmedi"));
    const countryCounts = distributionCount(participantDetails.map((item) => item.user.country || item.user.city || "belirtilmedi"), 9);
    const interestCounts = distributionCount(participantDetails.flatMap((item) => item.user.interestTags.map((interest) => interest.tag.name)), 100);
    const languageCounts = distributionCount(participantDetails.map((item) => item.user.preferredLanguage || "belirtilmedi"));
    const decisionBuckets = { "15_gun_once": 0, "7_gun_once": 0, "3_gun_once": 0, "etkinlik_gunu": 0 };
    for (const participant of participantDetails) {
      const days = (exists.startsAt.getTime() - participant.createdAt.getTime()) / 86_400_000;
      if (days >= 15) decisionBuckets["15_gun_once"] += 1;
      else if (days >= 7) decisionBuckets["7_gun_once"] += 1;
      else if (days >= 3) decisionBuckets["3_gun_once"] += 1;
      else decisionBuckets.etkinlik_gunu += 1;
    }
    const participantIds = participantDetails.map((item) => item.userId);
    const [eventScans, lineupActions, detailViewers, recentViews, eventPayments] = await Promise.all([
      participantIds.length ? this.prisma.memberScan.findMany({
        where: {
          createdAt: { gte: exists.startsAt, lte: exists.endsAt ?? new Date(exists.startsAt.getTime() + 86_400_000) },
          OR: [{ scannerId: { in: participantIds } }, { memberId: { in: participantIds } }],
        },
        select: { scannerId: true, memberId: true, method: true },
        take: 100_000,
      }) : [],
      this.prisma.contentAction.groupBy({ by: ["action"], where: { targetType: "event", targetId: eventId, action: { startsWith: "lineup_" } }, _count: { _all: true } }),
      this.prisma.contentView.findMany({ where: { targetType: "event", targetId: eventId, kind: "detail", userId: { not: null } }, select: { userId: true }, distinct: ["userId"], take: 20_000 }),
      // 17/11 #103: günlük görüntülenme çizgisi; #111: etiketlerin kazandırdığı TL.
      this.prisma.contentView.findMany({ where: { targetType: "event", targetId: eventId, kind: "detail", createdAt: { gte: new Date(now.getTime() - 31 * 86_400_000) } }, select: { createdAt: true }, take: 100_000 }),
      this.prisma.paymentTransaction.findMany({ where: { eventId, status: { in: ["succeeded", "partially_refunded"] } }, select: { payerId: true, grossAmount: true, refundedAmount: true, currency: true }, take: 100_000 }),
    ]);
    const socialConnections = eventScans.length;
    // 07/11 #73: line-up'ta en çok tıklananlar (ContentAction "lineup_<sıra>").
    const lineupItems = Array.isArray(exists.lineup) ? exists.lineup as Array<{ title?: string } | null> : [];
    const lineupClicks: Record<string, number> = {};
    for (const row of lineupActions) {
      const title = lineupItems[Number(row.action.slice("lineup_".length))]?.title?.trim();
      if (title) lineupClicks[title] = (lineupClicks[title] ?? 0) + row._count._all;
    }
    // 07/11 #75: bilet türüne göre kapasite doluluk oranı.
    const ticketTypeOccupancy = Object.fromEntries(ticketTypes.filter((ticket) => ticket.capacity > 0).map((ticket) => [ticket.name, Math.round(ticket.soldCount / ticket.capacity * 100)]));
    const spendByUser = await spendByPayerTry(eventPayments);
    const visitorIds = detailViewers.map((row) => row.userId);
    // 17/11 #111: "Etkinlik programı ve etiketlerini değerlendir" — line-up maddeleri ve etkinlik etiketleri.
    const programTags = [...lineupItems.map((item) => item?.title?.trim() ?? ""), ...(exists.tags ?? []).filter((item) => item.tag.status === "active").map((item) => item.tag.name)];
    const [attendeeInterests, visitorInterests, programInterests] = await Promise.all([
      periodInterestMetrics(this.prisma, "attendeeInterest", participantIds, { spendByUser }),
      periodInterestMetrics(this.prisma, "visitorInterest", visitorIds, { spendByUser }),
      periodInterestMetrics(this.prisma, "programInterest", [...participantIds, ...visitorIds], { spendByUser, fixedTags: programTags }),
    ]);
    // 17/11 #75: Konnektora'da satılmak üzere tanımlanan bilet türleri.
    const konnektoraTicketTypes = ticketTypes.filter((ticket) => ticket.salesPlatform === "konnektora");
    const acceptedTotal = accepted + attended;
    const shares = sharesByChannel.reduce((sum, item) => sum + item._count._all, 0);
    const ticketTypeSold = distributionSum(orderDetails.map((order) => [order.ticketType.name, order.quantity] as const));
    // 07/11 #75: sipariş kaydı olmayan (kapıda/harici) satışlar için bilet türünün satılan adedi esas alınır.
    for (const ticket of ticketTypes) if (ticket.soldCount > (ticketTypeSold[ticket.name] ?? 0)) ticketTypeSold[ticket.name] = ticket.soldCount;
    for (const ticket of konnektoraTicketTypes) ticketTypeSold[ticket.name] ??= 0;
    const ticketTypeRevenue = distributionSum(orderDetails.map((order) => [order.ticketType.name, Number(order.totalAmount)] as const));
    const ticketSaleDay = distributionCount(orderDetails.map((order) => (order.purchasedAt ?? order.createdAt).toISOString().slice(0, 10)));
    const ticketSaleHour = distributionCount(orderDetails.map((order) => hourBucket(order.purchasedAt ?? order.createdAt)));
    const ticketGroup = distributionCount(orderDetails.map((order) => order.quantity === 1 ? "tekli" : order.quantity === 2 ? "2_kisilik" : "3_plus"));
    const checkInHour = distributionCount(participantDetails.filter((item) => item.checkedInAt).map((item) => hourBucket(item.checkedInAt!)));
    const ratingValues = ratingRows.map((row) => Number(row.reaction.slice("rating_".length))).filter((value) => Number.isInteger(value) && value >= 1 && value <= 5);
    const averageRating = ratingValues.length ? Math.round(ratingValues.reduce((sum, value) => sum + value, 0) / ratingValues.length * 10) / 10 : 0;
    const declined = count("declined");
    return {
      accepted,
      attended,
      requested,
      invited,
      comments,
      reactions,
      views,
      shares,
      ticketsSold: ticketOrders._sum.quantity ?? ticketSold,
      ticketOrders: ticketOrders._count._all,
      ticketRevenue: Number(ticketOrders._sum.totalAmount ?? 0),
      refunds: refunds._count._all,
      refundAmount: Number(refunds._sum.amount ?? payments._sum.refundedAmount ?? 0),
      ticketCapacity,
      ticketsRemaining: Math.max(0, ticketCapacity - ticketSold),
      averageTicketPrice: ticketSold > 0 ? Math.round(Number(payments._sum.grossAmount ?? 0) / ticketSold * 100) / 100 : 0,
      platformCommission: Number(payments._sum.platformFee ?? 0),
      organizerRevenue: Number(payments._sum.netAmount ?? 0),
      rsvpRate: invited + requested > 0 ? Math.round((accepted + attended) / (invited + requested + accepted + attended) * 100) : 0,
      attendanceRate: accepted + attended > 0 ? Math.round(attended / (accepted + attended) * 100) : 0,
      cancellationRate: accepted + attended + declined > 0 ? Math.round(declined / (accepted + attended + declined) * 100) : 0,
      engagementRate: detailViews > 0 ? Math.round((comments + reactions) / detailViews * 100) : 0,
      detailViews,
      socialConnections,
      socialConnectionRate: attended > 0 ? Math.round(socialConnections / attended * 100) : 0,
      ticketConversionRate: detailViews > 0 ? Math.round((ticketOrders._sum.quantity ?? ticketSold) / detailViews * 100) : 0,
      averageConnectionsPerAttendee: attended > 0 ? Math.round(socialConnections / attended * 10) / 10 : 0,
      averageRating,
      ratingCount: ratingValues.length,
      ...prefixMetrics("source", Object.fromEntries(viewSources.map((item) => [item.source || "direct", item._count._all]))),
      ...prefixMetrics("shareChannel", Object.fromEntries(sharesByChannel.map((item) => [item.channel, item._count._all]))),
      ...prefixMetrics("age", ageCounts),
      ...prefixMetrics("gender", genderCounts),
      ...prefixMetrics("location", countryCounts),
      ...prefixMetrics("interest", interestCounts),
      ...prefixMetrics("language", languageCounts),
      ...prefixMetrics("decision", decisionBuckets),
      ...prefixMetrics("ticketTypeSold", ticketTypeSold),
      ...prefixMetrics("ticketTypeRevenue", ticketTypeRevenue),
      ...prefixMetrics("ticketSaleDay", ticketSaleDay),
      ...prefixMetrics("ticketSaleHour", ticketSaleHour),
      ...prefixMetrics("ticketGroup", ticketGroup),
      ...prefixMetrics("checkInHour", checkInHour),
      ...prefixMetrics("lineupClick", lineupClicks),
      ...prefixMetrics("ticketTypeOccupancy", ticketTypeOccupancy),
      ...socializationMetrics(eventScans, participantDetails.filter((item) => item.checkedInAt).map((item) => item.userId).concat(attended ? [] : participantIds)),
      ...attendeeInterests,
      ...visitorInterests,
      ...programInterests,
      ...prefixMetrics("ticketTypeKonnektora", Object.fromEntries(konnektoraTicketTypes.map((ticket) => [ticket.name, 1]))),
      ...dailyCountMetrics("viewsDay", recentViews.map((row) => row.createdAt), now),
      // 26/11 #121: bu etkinlik için bildirimlerini açmış kullanıcı sayısı.
      notificationSubscribers: await this.prisma.contentNotificationSubscription.count({ where: { targetType: "event", targetId: eventId, enabled: true } }),
      performanceScore: Math.min(100, Math.round(((detailViews ? acceptedTotal / detailViews : 0) * 40 + (acceptedTotal ? attended / acceptedTotal : 0) * 40 + (detailViews ? (comments + reactions) / detailViews : 0) * 20) * 100)),
    };
  }

  async createEvent(input: CreateEventDto, userId?: string) {
    await this.validateTicketPlatforms(input.ticketTypes, userId);
    const slug = await this.uniqueSlug(input.title);
    const tagIds = await this.resolveEventTagIds(input.tagIds ?? [], input.lineup, userId);

    const event = await this.prisma.$transaction(async (tx) => {
      const owner = userId ? await tx.user.findUniqueOrThrow({ where: { id: userId } }) : null;
      if (owner) await quotaLock(tx, `event-create:${owner.id}`);
      const created = await tx.event.create({
      data: {
        title: input.title,
        slug,
        summary: this.resolveSummary(input),
        description: input.description,
        status: input.status ?? EventStatus.published,
        startsAt: new Date(input.startsAt),
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        timezone:
          input.timezone ?? this.resolveTimezone(input.city, input.country),
        format: input.format,
        visibility: input.visibility ?? "open",
        place: input.placeId ? { connect: { id: input.placeId } } : undefined,
        locationName: input.locationName ?? null,
        locationAddress: input.locationAddress ?? null,
        city: input.city ?? null,
        postalCode: input.postalCode?.trim() || null,
        country: input.country ?? null,
        region: input.region ?? null,
        latitude: input.latitude,
        longitude: input.longitude,
        language: input.language ?? "en",
        organizerName: input.organizerName ?? null,
        externalRegistrationUrl: input.externalRegistrationUrl ?? null,
        liveUrl: input.liveUrl ?? null,
        timeline: input.timeline ?? null,
        lineup: input.lineup ?? [],
        ticketTypes: input.ticketTypes ?? [],
        ticketTypeRecords: input.ticketTypes?.length
          ? {
              create: input.ticketTypes.map((ticket, index) => ({
                name: ticket.name,
                description: ticket.description,
                capacity: ticket.capacity ?? 1,
                perUserLimit: ticket.perUserLimit ?? null,
                price: ticket.price,
                currency: ticket.currency,
                salesPlatform: ticket.salesPlatform ?? "door",
                externalSalesUrl: ticket.salesPlatform === "external" ? ticket.externalSalesUrl ?? null : null,
                saleStartsAt: ticket.saleStartsAt
                  ? new Date(ticket.saleStartsAt)
                  : null,
                saleEndsAt: ticket.saleEndsAt
                  ? new Date(ticket.saleEndsAt)
                  : null,
                gateOpensAt: ticket.gateOpensAt
                  ? new Date(ticket.gateOpensAt)
                  : null,
                gateClosesAt: ticket.gateClosesAt
                  ? new Date(ticket.gateClosesAt)
                  : null,
                status: ticket.status === "inactive" ? "inactive" : "active",
                sortOrder: index,
              })),
            }
          : undefined,
        coverImageUrl: input.coverImageUrl ?? null,
        capacity: input.capacity ?? null,
        price: input.price ?? 0,
        currency: input.currency ?? "TRY",
        createdBy: userId ? { connect: { id: userId } } : undefined,
        updatedBy: userId ? { connect: { id: userId } } : undefined,
        tags: {
          create: tagIds.map((tagId, sortOrder) => ({ tagId, sortOrder })),
        },
        participants: userId
          ? {
              create: {
                userId,
                role: EventParticipantRole.organizer,
                status: EventParticipantStatus.accepted,
              },
            }
          : undefined,
      },
      include: { createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } } },
    });

      if (owner && !paidCorporateEvent(owner, created)) await consumeQuota(tx, owner, "event", created.id);
      await notifyEntityCreated(tx as PrismaService, "event", created.id, userId);
      return created;
    });

    await this.refreshTagUsageCounts(tagIds);

    return this.mapEvent(event);
  }

  /**
   * 17/10 #29 — "Etkinliği kopyala": kaynak etkinlikten YENİ bir etkinlik oluşturur.
   * Katılımcılar, davetler ve satılmış biletler kopyalanmaz; kaynak etkinlik değişmez.
   * Yalnız kurucu, organizatör/yöneticiler, admin ve küratör kopyalayabilir.
   */
  async copyEvent(sourceId: string, input: CreateEventDto, user: User) {
    if (!(await this.canManageParticipants(sourceId, user, true))) throw new ForbiddenException("Bu etkinliği kopyalama yetkiniz yok.");
    const source = await this.prisma.event.findUnique({ where: { id: sourceId }, select: { id: true, coverImageUrl: true } });
    if (!source) throw new NotFoundException("Etkinlik bulunamadı.");
    const created = await this.createEvent(input, user.id);
    const media = await this.prisma.mediaFile.findMany({
      where: { contentType: ReportTargetType.event, contentId: sourceId, status: "active" },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { url: true, type: true },
    });
    if (media.length) {
      await this.prisma.mediaFile.createMany({
        data: media.map((item, sortOrder) => ({ url: item.url, type: item.type, contentType: ReportTargetType.event, contentId: created.id, uploadedById: user.id, sortOrder })),
      });
    }
    const coverImageUrl = created.coverImageUrl ?? source.coverImageUrl ?? media.find((item) => item.type === "image")?.url ?? null;
    if (coverImageUrl && coverImageUrl !== created.coverImageUrl) await this.prisma.event.update({ where: { id: created.id }, data: { coverImageUrl } });
    return { ...created, coverImageUrl };
  }

  async listMyTickets(userId: string) {
    const participants = await this.prisma.eventParticipant.findMany({
      where: {
        userId,
        status: {
          in: [
            EventParticipantStatus.accepted,
            EventParticipantStatus.attended,
          ],
        },
      },
      include: { event: { include: { createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } } } } },
      orderBy: { event: { startsAt: "asc" } },
    });
    return participants.map((item) => ({
      ...this.mapEvent(item.event),
      participationStatus: item.status,
      checkedInAt: item.checkedInAt?.toISOString() ?? null,
    }));
  }

  async searchParticipantContacts(eventId: string, query: string, user: User) {
    await this.ensureCanManageParticipants(eventId, user);
    const text = query.trim().toLocaleLowerCase("tr-TR");
    const digits = text.replace(/\D/g, "");
    if (text.length < 3 && digits.length < 4) return { userIds: [] as string[] };
    const rows = await this.prisma.eventParticipant.findMany({
      where: {
        eventId,
        user: {
          OR: [
            ...(text.length >= 3 ? [{ email: { contains: text, mode: "insensitive" as const } }] : []),
            ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
          ],
        },
      },
      select: { userId: true },
      take: 200,
    });
    return { userIds: rows.map((row) => row.userId) };
  }

  async listParticipants(eventId: string, user: User) {
    await this.ensureCanManageParticipants(eventId, user);

    const participants = await this.prisma.eventParticipant.findMany({
      where: { eventId },
      orderBy: [{ role: "desc" }, { status: "asc" }, { createdAt: "asc" }],
      include: {
        user: {
          select: {
            id: true,
            email: true,
            phone: true,
            name: true,
            privacySettings: { select: { profileNameAudience: true } },
            username: true,
            role: true,
            accountType: true,
            followerCount: true,
            status: true,
            _count: { select: { followers: { where: { follower: { eventParticipations: { some: { eventId, status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended] } } } } } } } },
            uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 },
            ownedTickets: { where: { eventId, status: { in: [OwnedTicketStatus.active, OwnedTicketStatus.used] } }, include: { ticketType: true } },
          },
        },
      },
    });
    const joinOrder = new Map([...participants].sort((a, b) => new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime()).map((participant, index) => [participant.userId, index + 1]));
    return participants.map((participant) => {
      const tickets = new Map<string, { id: string; name: string; description: string | null; quantity: number; unitPrice: number; currency: string; gateOpensAt: Date | null; gateClosesAt: Date | null }>();
      for (const ticket of participant.user.ownedTickets) {
        const current = tickets.get(ticket.ticketTypeId);
        if (current) current.quantity += 1;
        else tickets.set(ticket.ticketTypeId, { id: ticket.ticketTypeId, name: ticket.ticketType.name, description: ticket.ticketType.description, quantity: 1, unitPrice: Number(ticket.ticketType.price), currency: ticket.ticketType.currency, gateOpensAt: ticket.ticketType.gateOpensAt, gateClosesAt: ticket.ticketType.gateClosesAt });
      }
      const user = participant.user;
      return {
        ...participant,
        user: {
          id: user.id,
          email: user.email,
          phone: user.status === "invited" ? user.phone : null,
          name: publicName(user),
          username: user.username,
          role: user.role,
          accountType: user.accountType,
          followerCount: user.followerCount,
          relatedFollowerCount: user._count?.followers ?? 0,
          status: user.status,
          avatarUrl: user.uploadedMedia[0]?.url ?? null,
        },
        joinOrder: joinOrder.get(participant.userId),
        tickets: [...tickets.values()],
      };
    });
  }

  async listSentInvitations(eventId: string, inviterId: string) {
    const invitations = await this.prisma.eventInvitation.findMany({
      where: { eventId, inviterId },
      orderBy: { createdAt: "asc" },
      include: {
        invitee: {
          select: {
            id: true,
            name: true, status: true,
            privacySettings: { select: { profileNameAudience: true } },
            username: true,
            uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 },
          },
        },
      },
    });
    return invitations.map((invitation) => ({
      id: invitation.invitee.id,
      name: publicName(invitation.invitee),
      username: invitation.invitee.username,
      avatarUrl: invitation.invitee.uploadedMedia[0]?.url ?? null,
      invitedAt: invitation.createdAt,
    }));
  }

  async listInviteRecommendations(eventId: string, actor: User) {
    await this.ensureCanManageParticipants(eventId, actor, true);
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        status: true,
        startsAt: true,
        endsAt: true,
        city: true,
        country: true,
        tags: { select: { tagId: true } },
        participants: { select: { userId: true } },
        invitations: { select: { inviteeId: true } },
      },
    });
    if (!event || event.status !== EventStatus.published) {
      throw new NotFoundException("Etkinlik bulunamadı.");
    }
    const cutoff = event.endsAt
      ? event.endsAt.getTime() + 12 * 60 * 60 * 1000
      : event.startsAt.getTime() + 24 * 60 * 60 * 1000;
    if (Date.now() > cutoff) {
      throw new BadRequestException("Bitmiş bir etkinlik için davet önerisi oluşturulamaz.");
    }

    const [follows, guestLists, managedPastEvents, blocks] = await Promise.all([
      this.prisma.userFollow.findMany({
        where: { followerId: actor.id },
        select: { followingId: true },
      }),
      this.prisma.guestList.findMany({
        where: { ownerId: actor.id },
        select: { members: { select: { userId: true } } },
      }),
      this.prisma.event.findMany({
        where: {
          id: { not: eventId },
          status: { in: [EventStatus.published, EventStatus.archived] },
          endsAt: { lt: new Date() },
          OR: [
            { createdById: actor.id },
            {
              participants: {
                some: {
                  userId: actor.id,
                  status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended, EventParticipantStatus.not_attending] },
                  role: { in: [EventParticipantRole.organizer, EventParticipantRole.manager] },
                },
              },
            },
          ],
        },
        select: { id: true },
        take: 100,
      }),
      this.prisma.userBlock.findMany({
        where: {
          targetType: "user",
          OR: [{ userId: actor.id }, { targetId: actor.id }],
        },
        select: { userId: true, targetId: true },
      }),
    ]);
    const pastAttendees = managedPastEvents.length
      ? await this.prisma.eventParticipant.findMany({
          where: {
            eventId: { in: managedPastEvents.map((item) => item.id) },
            status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended] },
          },
          select: { userId: true },
          distinct: ["userId"],
          take: 500,
        })
      : [];
    const excludedIds = new Set([
      actor.id,
      ...event.participants.map((item) => item.userId),
      ...event.invitations.map((item) => item.inviteeId),
      ...blocks.flatMap((item) => [item.userId, item.targetId]),
    ]);
    const candidates = await this.prisma.user.findMany({
      where: {
        id: { notIn: [...excludedIds] },
        status: "active",
        username: { not: null },
      },
      select: {
        id: true,
        name: true,
            privacySettings: { select: { profileNameAudience: true } },
        username: true,
        city: true,
        country: true,
        followerCount: true,
        lastOnlineAt: true,
        profileVerifiedAt: true,
        interestTags: { select: { tagId: true, sentiment: true } },
        uploadedMedia: {
          where: { contentType: "user", status: "active", isProfilePicture: true },
          select: { url: true },
          take: 1,
        },
      },
      take: 500,
    });
    const eventTagIds = new Set(event.tags.map((item) => item.tagId));
    const followingIds = new Set(follows.map((item) => item.followingId));
    const guestListIds = new Set(guestLists.flatMap((list) => list.members.map((item) => item.userId)));
    const pastAttendeeIds = new Set(pastAttendees.map((item) => item.userId));
    const normalize = (value?: string | null) => value?.trim().toLocaleLowerCase("tr-TR") ?? "";
    const recentThreshold = Date.now() - 30 * 24 * 60 * 60 * 1000;

    const assessments = new Map((await assessInvitees(this.prisma,actor.id,"event",eventId,candidates.map(candidate=>candidate.id))).map(row=>[row.id,row]));
    return candidates
      .filter(candidate=>assessments.get(candidate.id)?.canInvite!==false)
      .map((candidate) => {
        const matchingInterests = candidate.interestTags.filter((item) => eventTagIds.has(item.tagId));
        const likedInterests = matchingInterests.filter((item) => item.sentiment === "like").length;
        const okayInterests = matchingInterests.filter((item) => item.sentiment === "ok").length;
        const assessment=assessments.get(candidate.id);
        const reasons: string[] = [...(assessment?.reasons??[])];
        let score = likedInterests * 12 + okayInterests * 5 + (assessment?.score??0);
        if (matchingInterests.length) reasons.push("shared_interests");
        if (event.city && normalize(candidate.city) === normalize(event.city)) {
          score += 8;
          reasons.push("same_city");
        } else if (event.country && normalize(candidate.country) === normalize(event.country)) {
          score += 3;
          reasons.push("same_country");
        }
        if (followingIds.has(candidate.id)) {
          score += 8;
          reasons.push("following");
        }
        if (pastAttendeeIds.has(candidate.id)) {
          score += 6;
          reasons.push("past_attendee");
        }
        if (guestListIds.has(candidate.id)) {
          score += 5;
          reasons.push("guest_list");
        }
        if (candidate.profileVerifiedAt) {
          score += 2;
          reasons.push("verified");
        }
        if (candidate.lastOnlineAt && candidate.lastOnlineAt.getTime() >= recentThreshold) {
          score += 2;
          reasons.push("active_recently");
        }
        score += Math.min(5, Math.floor(Math.log10(candidate.followerCount + 1) * 2));
        if (candidate.followerCount >= 10) reasons.push("popular");
        return {
          id: candidate.id,
          name: publicName(candidate),
          username: candidate.username,
          avatarUrl: candidate.uploadedMedia[0]?.url ?? null,
          score,
          sharedInterestCount: matchingInterests.length,
          reasons,
        };
      })
      .sort((left, right) =>
        right.score - left.score ||
        right.sharedInterestCount - left.sharedInterestCount ||
        (left.username ?? "").localeCompare(right.username ?? "", "tr"),
      )
      .slice(0, 50);
  }

  async listRelatedUsers(eventId: string, actor?: User) {
    const event = await this.prisma.event.findFirst({
      where: { id: eventId, status: "published", AND: [await visibleEventWhere(this.prisma, actor)] },
      select: {
        id: true,
        createdById: true,
        participants: actor ? { where: { userId: actor.id }, select: { role: true, status: true }, take: 1 } : false,
      },
    });
    if (!event) throw new NotFoundException("Etkinlik bulunamadı.");
    const viewerParticipant = event.participants?.[0];
    const canManage = Boolean(actor && (["admin", "super_admin", "curator"].includes(actor.role) || event.createdById === actor.id || ["accepted", "attended", "not_attending"].includes(viewerParticipant?.status ?? "") && ["organizer", "manager"].includes(viewerParticipant!.role)));
    const ownInvitedUserIds = actor && !canManage
      ? (await this.prisma.eventInvitation.findMany({
          where: { eventId, inviterId: actor.id },
          select: { inviteeId: true },
        })).map((invitation) => invitation.inviteeId)
      : [];
    const [participants, viewerInterests] = await Promise.all([this.prisma.eventParticipant.findMany({
      where: {
        eventId,
        ...(canManage
          ? { status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended, EventParticipantStatus.invited, EventParticipantStatus.requested, EventParticipantStatus.declined, EventParticipantStatus.banned] } }
          : ownInvitedUserIds.length
            ? {
                OR: [
                  { status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended] } },
                  { status: EventParticipantStatus.invited, userId: { in: ownInvitedUserIds } },
                ],
              }
            : { status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended] } }),
      },
      orderBy: [{ createdAt: "desc" }, { userId: "asc" }],
      take: 100,
      include: {
        user: {
          select: {
            id: true,
            name: true,
            username: true,
            city: true,
            country: true,
            gender: true,
            birthDate: true,
            status: true, profileVerifiedAt: true,
            uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 },
            accountType: true, companyName: true, privacySettings: { select: { profileNameAudience: true, demographicsAudience: true, locationAudience: true, addressAudience: true } },
            interestTags: { select: { tagId: true } },
          },
        },
      },
    }), actor ? this.prisma.userInterestTag.findMany({ where: { userId: actor.id }, select: { tagId: true } }) : []]);
    const viewerTagIds = new Set(viewerInterests.map((item) => item.tagId));
    return participants.map((participant) => ({
      id: participant.user.id,
      name: publicName(participant.user),
      isProvisional: participant.user.status === "invited",
      username: participant.user.username,
      ...visibleLocation(participant.user),
      gender: privacyContext.getStore()?.advancedFilters ? (actor?.id === participant.user.id || participant.user.privacySettings?.demographicsAudience === "everybody" ? participant.user.gender : null) : null,
      birthDate: privacyContext.getStore()?.advancedFilters ? (actor?.id === participant.user.id || participant.user.privacySettings?.demographicsAudience === "everybody" ? participant.user.birthDate : null) : null,
      profileVerifiedAt: participant.user.profileVerifiedAt,
      avatarUrl: participant.user.uploadedMedia?.[0]?.url ?? null,
      commonTagCount: (participant.user.interestTags ?? []).filter((item) => viewerTagIds.has(item.tagId)).length,
      relation: participant.user.id === event.createdById ? "creator" : participant.role,
      status: participant.status,
      checkedIn: Boolean(participant.checkedInAt),
    }));
  }

  async recordInviteLinkVisit(eventId: string, inviterId: string, visitor: User) {
    if (!/^[0-9a-f-]{36}$/i.test(inviterId) || inviterId === visitor.id) return { recorded: false };
    const [event, inviter, existing] = await Promise.all([
      this.prisma.event.findFirst({ where: { id: eventId, status: EventStatus.published }, select: { id: true, createdById: true, endsAt: true, startsAt: true } }),
      this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId: inviterId } }, select: { status: true } }),
      this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId: visitor.id } }, select: { status: true } }),
    ]);
    if (!event) return { recorded: false };
    // Bağlantıyı paylaşan etkinliğin kurucusu ya da etkinliğe katılan/davetli biri olmalı.
    if (event.createdById !== inviterId && !["accepted", "attended", "invited"].includes(inviter?.status ?? "")) return { recorded: false };
    await this.prisma.eventInvitation.upsert({ where: { eventId_inviterId_inviteeId: { eventId, inviterId, inviteeId: visitor.id } }, create: { eventId, inviterId, inviteeId: visitor.id }, update: {} });
    if (!existing) await this.prisma.eventParticipant.create({ data: { eventId, userId: visitor.id, status: EventParticipantStatus.invited, role: EventParticipantRole.attendee } }).catch(() => undefined);
    return { recorded: true };
  }

  async requestAttendance(eventId: string, userId: string) {
    const [event, existing] = await Promise.all([
      this.prisma.event.findUnique({ where: { id: eventId } }),
      this.prisma.eventParticipant.findUnique({
        where: { eventId_userId: { eventId, userId } },
      }),
    ]);

    if (!event || event.status !== EventStatus.published) {
      throw new NotFoundException("Etkinlik bulunamadı.");
    }

    if (
      isInvitationOnlyVisibility(event.visibility) &&
      existing?.status !== EventParticipantStatus.invited &&
      existing?.status !== EventParticipantStatus.accepted &&
      !(existing?.status === EventParticipantStatus.not_attending && ["organizer", "manager"].includes(existing.role)) && event.createdById !== userId
    ) {
      throw new ForbiddenException(
        "Bu etkinliğe yalnız davet edilen kullanıcılar katılabilir.",
      );
    }

    const status =
      event.visibility === "approval_required" && event.createdById !== userId && !(["organizer", "manager"].includes(existing?.role ?? "") && existing?.status === EventParticipantStatus.not_attending)
        ? EventParticipantStatus.requested
        : EventParticipantStatus.accepted;

    if (
      status === EventParticipantStatus.accepted &&
      existing?.status !== EventParticipantStatus.accepted &&
      event.capacity
    ) {
      const acceptedCount = await this.prisma.eventParticipant.count({
        where: {
          eventId,
          status: {
            in: [
              EventParticipantStatus.accepted,
              EventParticipantStatus.attended,
            ],
          },
        },
      });
      if (acceptedCount >= event.capacity)
        throw new ConflictException("Etkinlik kapasitesi doldu.");
    }

    const participation = await this.prisma.eventParticipant.upsert({
      where: { eventId_userId: { eventId, userId } },
      update: { status },
      create: {
        eventId,
        userId,
        status,
        role: EventParticipantRole.attendee,
      },
    });
    if (participation.status === "accepted" && existing?.status !== "accepted") await notifyUserActivity(this.prisma, userId, "event", eventId, "joined", `join:event:${eventId}:${userId}`);
    return participation;
  }

  async leaveEvent(eventId: string, userId: string) {
    const participant = await this.prisma.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId } },
    });
    if (!participant) throw new NotFoundException("Etkinlik katılımı bulunamadı.");
    if (
      participant.role === EventParticipantRole.organizer ||
      participant.role === EventParticipantRole.manager
    ) {
      if (["banned", "declined", "invited"].includes(participant.status)) throw new ForbiddenException("Bu katılım değiştirilemez.");
      await this.prisma.eventParticipant.update({ where: { id: participant.id }, data: { status: EventParticipantStatus.not_attending, checkedInAt: null } });
      return { left: true };
    }
    await this.prisma.eventParticipant.delete({ where: { id: participant.id } });
    return { left: true };
  }

  async issueCheckInTicket(eventId: string, userId: string) {
    const participant = await this.prisma.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId } },
      include: { event: { select: { id: true, title: true, status: true } } },
    });
    if (
      !participant ||
      participant.event.status !== EventStatus.published ||
      (participant.status !== EventParticipantStatus.accepted &&
        participant.status !== EventParticipantStatus.invited)
    ) {
      throw new NotFoundException("Aktif etkinlik bileti bulunamadı.");
    }

    const token = randomBytes(32).toString("hex");
    const issuedAt = new Date();
    await this.prisma.eventParticipant.update({
      where: { id: participant.id },
      data: {
        checkInTokenHash: this.hashCheckInToken(token),
        checkInTokenIssuedAt: issuedAt,
      },
    });
    return {
      eventId,
      eventTitle: participant.event.title,
      token,
      qrPayload: `konnektora://check-in?event=${encodeURIComponent(eventId)}&token=${token}`,
      issuedAt: issuedAt.toISOString(),
    };
  }

  async checkInWithTicket(eventId: string, token: string, actor: User) {
    await this.ensureCanManageParticipants(eventId, actor, true);
    await this.ensureEventCheckInOpen(eventId);
    const participant = await this.prisma.eventParticipant.findUnique({
      where: { checkInTokenHash: this.hashCheckInToken(token) },
    });
    if (!participant || participant.eventId !== eventId) {
      throw new NotFoundException("QR bilet geçersiz.");
    }
    if (participant.status === EventParticipantStatus.attended) {
      throw new ConflictException("Bu bilet daha önce kullanılmış.");
    }
    if (
      participant.status !== EventParticipantStatus.accepted &&
      participant.status !== EventParticipantStatus.invited
    ) {
      throw new NotFoundException("QR bilet check-in için uygun değil.");
    }
    const checkInOrder = await this.prisma.eventParticipant.count({ where: { eventId, checkedInAt: { not: null } } }) + 1;
    return this.prisma.eventParticipant.update({
      where: { id: participant.id },
      data: {
        status: EventParticipantStatus.attended,
        checkedInAt: new Date(),
        checkInDecisionAt: new Date(),
        checkInMethod: "qr",
        checkInOrder,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
          },
        },
      },
    });
  }

  async previewCheckInWithTicket(eventId: string, token: string, method: "qr" | "nfc", actor: User) {
    await this.ensureCanManageParticipants(eventId, actor, true);
    const participant = await this.prisma.eventParticipant.findUnique({
      where: { checkInTokenHash: this.hashCheckInToken(token) },
      select: { eventId: true, userId: true },
    });
    if (!participant || participant.eventId !== eventId) throw new NotFoundException("QR bilet geçersiz.");
    return this.getCheckInPassport(eventId, participant.userId, actor, method);
  }

  async getCheckInPassport(eventId: string, userId: string, actor: User, method: "manual" | "qr" | "nfc" = "manual") {
    await this.ensureCanManageParticipants(eventId, actor, true);
    await this.ensureEventCheckInOpen(eventId);
    const participant = await this.prisma.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId } },
      include: {
        event: { select: { id: true, title: true, placeId: true, place: { select: { id: true, name: true } } } },
        user: {
          select: {
            id: true, email: true, phone: true, name: true, username: true, role: true, status: true,
            accountType: true, companyName: true, memberPlan: true, businessPlan: true, followerCount: true, profileVerifiedAt: true,
            uploadedMedia: {
              where: { contentType: "user", status: "active" },
              orderBy: [{ isProfilePicture: "desc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
              select: { id: true, url: true, type: true, isProfilePicture: true },
              take: 12,
            },
            ownedTickets: {
              where: { eventId, status: { in: [OwnedTicketStatus.active, OwnedTicketStatus.used] } },
              include: { ticketType: true },
            },
          },
        },
      },
    });
    if (!participant) throw new NotFoundException("Katılımcı bulunamadı.");
    const [invitations, guestLists, relatedFollowerCount, relatedPlaceMember, relatedPlaceInvitations, ticketTransfers] = await Promise.all([
      this.prisma.eventInvitation.findMany({
        where: { eventId, inviteeId: userId },
        orderBy: { createdAt: "asc" },
        include: { inviter: { select: { username: true, name: true } } },
      }),
      this.prisma.guestList.findMany({
        where: {
          OR: [{ ownerId: actor.id }, { shares: { some: { userId: actor.id } } }],
          members: { some: { userId } },
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true, ownerId: true },
      }),
      this.prisma.userFollow.count({
        where: {
          followingId: userId,
          follower: { eventParticipations: { some: { eventId, status: { in: [EventParticipantStatus.accepted, EventParticipantStatus.attended] } } } },
        },
      }),
      participant.event.placeId ? this.prisma.placeMember.findUnique({ where: { placeId_userId: { placeId: participant.event.placeId, userId } } }) : Promise.resolve(null),
      participant.event.placeId ? this.prisma.placeInvitation.findMany({ where: { placeId: participant.event.placeId, inviteeId: userId }, include: { inviter: { select: { username: true, name: true } } }, orderBy: { createdAt: "asc" } }) : Promise.resolve([]),
      // 07/11 #92: bileti devreden kişi de "Davet eden" olarak gösterilir.
      this.prisma.ticketTransfer.findMany({ where: { toUserId: userId, ticket: { eventId } }, include: { fromUser: { select: { username: true, name: true } } }, orderBy: { createdAt: "asc" } }),
    ]);
    const tickets = new Map<string, { id: string; name: string; description: string | null; quantity: number; unitPrice: number; currency: string; gateOpensAt: Date | null; gateClosesAt: Date | null }>();
    for (const ticket of participant.user.ownedTickets) {
      const current = tickets.get(ticket.ticketTypeId);
      if (current) current.quantity += 1;
      else tickets.set(ticket.ticketTypeId, { id: ticket.ticketTypeId, name: ticket.ticketType.name, description: ticket.ticketType.description, quantity: 1, unitPrice: Number(ticket.ticketType.price), currency: ticket.ticketType.currency, gateOpensAt: ticket.ticketType.gateOpensAt, gateClosesAt: ticket.ticketType.gateClosesAt });
    }
    const media = participant.user.uploadedMedia.map(({ id, url, type }) => ({ id, url, type }));
    const avatarUrl = participant.user.uploadedMedia.find((item) => item.isProfilePicture)?.url ?? media[0]?.url ?? null;
    return {
      targetType: "event" as const,
      targetId: eventId,
      targetName: participant.event.title,
      user: { id: participant.user.id, email: participant.user.email, phone: participant.user.status === "invited" ? participant.user.phone : null, name: publicName(participant.user), username: participant.user.username, role: participant.user.role, status: participant.user.status, accountType: participant.user.accountType, avatarUrl, followerCount: participant.user.followerCount, plan: this.getPassportPlan(participant.user), profileVerifiedAt: participant.user.profileVerifiedAt, media },
      status: participant.status,
      role: participant.role,
      alreadyInside: participant.status === EventParticipantStatus.attended || Boolean(participant.checkedInAt),
      checkedInAt: participant.checkedInAt,
      checkInOrder: participant.checkInOrder,
      checkInMethod: participant.checkInMethod ?? method,
      invitedBy: [...new Set([...invitations.map((item) => item.inviter.username ? `@${item.inviter.username}` : item.inviter.name), ...ticketTransfers.map((item) => item.fromUser.username ? `@${item.fromUser.username}` : item.fromUser.name)])],
      relatedFollowerCount,
      guestLists: guestLists.map((list) => ({ id: list.id, name: list.name, access: list.ownerId === actor.id ? "owner" as const : "read" as const })),
      relatedPlace: participant.event.place && relatedPlaceMember ? { id: participant.event.place.id, name: participant.event.place.name, status: relatedPlaceMember.status, role: relatedPlaceMember.role, checkedInAt: relatedPlaceMember.checkedInAt, order: relatedPlaceMember.checkInOrder, invitedBy: relatedPlaceInvitations.map((item) => item.inviter.username ? `@${item.inviter.username}` : item.inviter.name) } : null,
      tickets: [...tickets.values()],
    };
  }

  private getPassportPlan(user: { role: string; accountType: string; memberPlan: string; businessPlan: string }) {
    if (["admin", "super_admin"].includes(user.role)) return "Admin";
    if (user.role === "curator") return "Küratör";
    if (user.accountType === "corporate") return user.businessPlan === "free" ? "Kurumsal Free" : `Kurumsal ${user.businessPlan}`;
    return user.memberPlan === "free" ? "Standart" : user.memberPlan;
  }

  async decideCheckInPassport(eventId: string, userId: string, input: CheckInDecisionDto, actor: User) {
    await this.ensureCanManageParticipants(eventId, actor, true);
    await this.ensureEventCheckInOpen(eventId);
    const participant = await this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId } }, include: { event: { select: { title: true } } } });
    if (!participant) throw new NotFoundException("Katılımcı bulunamadı.");
    if (input.decision === "admit" && participant.status === EventParticipantStatus.attended) throw new ConflictException("Kullanıcı zaten check-in içeride.");
    const refundableOrders = input.decision === "decline"
      ? await this.prisma.eventTicketOrder.findMany({
          where: {
            eventId,
            buyerId: userId,
            status: TicketOrderStatus.paid,
            payment: { isNot: null },
            tickets: {
              some: { ownerId: userId, status: OwnedTicketStatus.active },
              every: { ownerId: userId, status: OwnedTicketStatus.active },
            },
          },
          include: { payment: true },
        })
      : [];
    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const checkInOrder = input.decision === "admit" ? await tx.eventParticipant.count({ where: { eventId, checkedInAt: { not: null } } }) + 1 : null;
      const updated = await tx.eventParticipant.update({
        where: { eventId_userId: { eventId, userId } },
        data: input.decision === "admit"
          ? { status: EventParticipantStatus.attended, checkedInAt: now, checkInDecisionAt: now, checkInMethod: input.method, checkInOrder }
          : { status: EventParticipantStatus.declined, checkedInAt: null, checkInDecisionAt: now, checkInMethod: input.method, checkInOrder: null },
        include: { user: { select: { id: true, email: true, name: true, username: true, role: true, status: true } } },
      });
      let refundedAmount = 0;
      let refundedCurrency = "";
      for (const order of refundableOrders) {
        if (!order.payment) continue;
        const refundAmount = await reverseStoredPayment(tx, order.payment);
        if (refundAmount > 0) await tx.ticketRefund.create({ data: { eventId, userId, paymentId: order.payment.id, amount: refundAmount, currency: order.currency, provider: order.payment.provider, status: "refunded", reason: "Check-in kontrolünde giriş reddedildi." } });
        await tx.ownedEventTicket.updateMany({ where: { orderId: order.id }, data: { status: OwnedTicketStatus.refunded } });
        await tx.eventTicketType.update({ where: { id: order.ticketTypeId }, data: { soldCount: { decrement: order.quantity }, status: "active" } });
        await tx.eventTicketOrder.update({ where: { id: order.id }, data: { status: TicketOrderStatus.refunded } });
        refundedAmount += refundAmount;
        refundedCurrency = order.currency;
      }
      return { updated, refundedAmount, refundedCurrency };
    });
    await this.notifications.dispatch({
      userId,
      topic: "event_invite",
      type: input.decision === "admit" ? "event_check_in_admitted" : "event_check_in_declined",
      title: input.decision === "admit" ? "Etkinliğe girişin onaylandı" : "Etkinliğe girişin onaylanmadı",
      body: input.decision === "admit"
        ? `${participant.event.title}: Hoş geldin, iyi eğlenceler.`
        : result.refundedAmount > 0
          ? `${participant.event.title}: Üzgünüz, etkinliğe kabul edilmediniz. ${result.refundedAmount} ${result.refundedCurrency} bilet ücretiniz iade edildi.`
          : `${participant.event.title}: Üzgünüz, etkinliğe kabul edilmediniz.`,
      targetType: "event",
      targetId: eventId,
    });
    return result.updated;
  }

  async inviteParticipant(
    eventId: string,
    input: InviteParticipantDto,
    actor: User,
  ) {
    const canManage = await this.canManageParticipants(eventId, actor, true);
    if (!canManage && input.role && input.role !== EventParticipantRole.attendee) {
      throw new ForbiddenException("Yönetici rolü yalnız etkinlik yöneticileri tarafından atanabilir.");
    }
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        createdBy: true,
        price: true,
        ticketTypes: true,
        title: true,
        slug: true,
        startsAt: true,
        endsAt: true,
        status: true,
        participants: {
          where: { userId: actor.id },
          select: { status: true, role: true },
          take: 1,
        },
      },
    });

    if (!event || event.status !== EventStatus.published) {
      throw new NotFoundException("Etkinlik bulunamadı.");
    }
    // 23/11 #42, 26/11 #117: kurucu ("manager") davetini yalnız etkinliğin kurucuları, yönetici ("organizer") davetini
    // yalnız etkinliğin kurucu ve yöneticileri gönderebilir. Platform rolü (admin/küratör) bu yetkiyi tek başına vermez.
    const actorTeamRole = ["accepted", "attended", "not_attending"].includes(event.participants[0]?.status ?? "") ? event.participants[0]!.role : null;
    const actorIsEventFounder = event.createdBy?.id === actor.id || actorTeamRole === EventParticipantRole.manager;
    const actorIsEventTeam = actorIsEventFounder || actorTeamRole === EventParticipantRole.organizer;
    if (input.role === EventParticipantRole.manager && !actorIsEventFounder) {
      throw new ForbiddenException("Kurucu rolünü yalnız etkinlik kurucuları verebilir.");
    }
    if (input.role === EventParticipantRole.organizer && !actorIsEventTeam) {
      throw new ForbiddenException("Yönetici rolünü yalnız etkinlik kurucuları ve yöneticileri verebilir.");
    }
    const cutoff = event.endsAt
      ? event.endsAt.getTime() + 12 * 60 * 60 * 1000
      : event.startsAt.getTime() + 24 * 60 * 60 * 1000;
    if (Date.now() > cutoff) {
      throw new BadRequestException("Bitmiş bir etkinliğe başkasını davet edemezsiniz. Etkinlik Düzenle sayfasındaki etkinlik bitiş zamanını güncelleyerek tekrar deneyin.");
    }
    const actorStatus = event.participants[0]?.status;
    const invitationStatuses = new Set<EventParticipantStatus>([
      EventParticipantStatus.accepted,
      EventParticipantStatus.attended,
      EventParticipantStatus.invited,
    ]);
    if (!canManage && (!actorStatus || !invitationStatuses.has(actorStatus))) {
      throw new ForbiddenException("Sadece katılımcılar ve davetliler davet edebilir.");
    }

    const invitee = await this.resolveInvitee(input);
    const [invitePrivacy, inviteBlocks] = await Promise.all([
      this.prisma.privacySettings.findUnique({ where: { userId: invitee.id }, select: { eventInviteAudience: true } }),
      this.prisma.userBlock.findMany({ where: { targetType: "user", OR: [{ userId: invitee.id, targetId: actor.id }, { userId: actor.id, targetId: invitee.id }] }, select: { userId: true } }),
    ]);
    if (inviteBlocks.length) throw new ForbiddenException("Engellenen kullanıcıya etkinlik daveti gönderilemez.");
    const audience = invitePrivacy?.eventInviteAudience ?? "everybody";
    if (audience !== "everybody") {
      const direct = await this.prisma.userFollow.findMany({ where: { followerId: invitee.id }, select: { followingId: true } });
      const allowed = audience === "following" ? direct.some(row => row.followingId === actor.id)
        : audience === "network" && direct.length > 0 && Boolean(await this.prisma.userFollow.findFirst({ where: { followerId: { in: direct.map(row => row.followingId) }, followingId: actor.id }, select: { followerId: true } }));
      if (!allowed) throw new ForbiddenException("Kullanıcının etkinlik daveti gizlilik ayarı bu davete izin vermiyor.");
    }
    const participant = await this.prisma.$transaction(async (tx) => {
    await quotaLock(tx, `event-invite:${eventId}`);
    const existingParticipant = await tx.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId: invitee.id } },
      select: { status: true },
    });

    if (invitee.status === "active") {
      const existingInvitation = await tx.eventInvitation.findUnique({
        where: { eventId_inviterId_inviteeId: { eventId, inviterId: actor.id, inviteeId: invitee.id } },
        select: { id: true },
      });
      if (existingInvitation) throw new ConflictException("Bu kullanıcıyı bu etkinliğe daha önce davet ettiniz.");
      if (canManage && event.createdBy && !["admin", "super_admin", "curator"].includes(actor.role) && !paidCorporateEvent(event.createdBy, event)) await consumeQuota(tx, event.createdBy, "invite", invitee.id, eventId);
      await tx.eventInvitation.create({ data: { eventId, inviterId: actor.id, inviteeId: invitee.id } });
    }

    return tx.eventParticipant.upsert({
      where: { eventId_userId: { eventId, userId: invitee.id } },
      update: {
        status: existingParticipant && (existingParticipant.status === EventParticipantStatus.accepted || existingParticipant.status === EventParticipantStatus.attended)
          ? undefined
          : EventParticipantStatus.invited,
        role: canManage ? input.role ?? EventParticipantRole.attendee : EventParticipantRole.attendee,
      },
      create: {
        eventId,
        userId: invitee.id,
        status: EventParticipantStatus.invited,
        role: canManage ? input.role ?? EventParticipantRole.attendee : EventParticipantRole.attendee,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
          },
        },
      },
    });

    });

    const inviteRole = canManage ? input.role ?? EventParticipantRole.attendee : EventParticipantRole.attendee;
    const inviteType = inviteRole === "attendee" ? "event_invite" : "event_manager";
    await recordActivity(this.prisma, { userId: invitee.id, type: inviteType, title: inviteRole === "attendee" ? "Etkinliğe davet edildiniz" : "Etkinlik yöneticiliği daveti", body: `@${actor.username ?? actor.name} sizi etkinliğe davet etti.`, targetType: "event", targetId: eventId, key: `${inviteType}:${eventId}:${actor.id}`, context: { actorId: actor.id, groupKey: `${inviteType}:${eventId}` } });
    if (invitee.status === "invited" || (input.email || input.phone) && await isUndiscoverable(this.prisma, invitee.id)) await notifyMembershipInvite(this.prisma, actor, invitee, `event:${eventId}`, Boolean(input.email || input.phone));

    const acceptToken =
      invitee.status === "invited"
        ? await this.authService.createInviteAcceptToken(invitee.id)
        : undefined;

    // 28/11 #31: Kampanyalar — e-posta/telefonla henüz üye olmayan birine gönderilen davet sayılır.
    if(invitee.status === "invited" && (input.email || input.phone)) await safeCampaign(() => recordCampaignInvites(this.prisma, actor.id, [input.phone ? { phone: invitee.phone ?? input.phone } : { email: input.email }], "event"));
    if(invitee.status === "invited") {
      if(input.phone && invitee.phone)await this.smsService.sendContactInvite(invitee.phone,actorLabel(actor));
      else if(!invitee.email.endsWith("@invite.konnektora.local"))await this.mailService.sendContactInviteEmail({to:invitee.email,name:invitee.name,invitedByName:actorLabel(actor)});
    }
    if (input.phone && invitee.phone) {
      await this.smsService.sendEventInvite(
        invitee.phone,
        actor.username ? `@${actor.username}` : "Bir üye",
        event.title,
        event.slug,
        acceptToken,
      );
    } else if (!invitee.email.endsWith("@invite.konnektora.local")) {
      await this.mailService.sendEventInviteEmail({
        to: invitee.email,
        name: invitee.name,
        eventTitle: event.title,
        eventSlug: event.slug,
        invitedByName: actor.username ? `@${actor.username}` : "Bir üye",
        acceptToken,
      });
    }

    return participant;
  }

  async updateParticipant(
    eventId: string,
    userId: string,
    input: { status?: EventParticipantStatus; role?: EventParticipantRole },
    actor: User,
  ) {
    await this.ensureCanManageParticipants(eventId, actor);
    if (!input.status && !input.role) throw new BadRequestException("Katılımcı durumu veya rolü seçilmelidir.");
    const [participant, event] = await Promise.all([
      this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId } } }),
      this.prisma.event.findUnique({ where: { id: eventId }, select: { createdById: true } }),
    ]);

    if (!participant) {
      throw new NotFoundException("Katılımcı bulunamadı.");
    }

    if (event?.createdById === userId && (input.status === "banned" || input.status === "declined" || input.role && input.role !== "organizer")) throw new ForbiddenException("Etkinlik sahibi etkinlikten çıkarılamaz veya yasaklanamaz.");
    // 23/11 #17, #42: "manager" = etkinlik kurucusu. Kurucu rolünü ve kurucuları yalnız kurucular (etkinliği açan veya diğer kurucular) değiştirebilir.
    const actorParticipant = event?.createdById === actor.id || ["admin", "super_admin"].includes(actor.role) ? null : await this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId: actor.id } } });
    const actorIsFounder = event?.createdById === actor.id || ["admin", "super_admin"].includes(actor.role) || (actorParticipant?.role === EventParticipantRole.manager && ["accepted", "attended", "not_attending"].includes(actorParticipant.status));
    if (
      (input.role === EventParticipantRole.manager || participant.role === EventParticipantRole.manager) &&
      !actorIsFounder
    ) throw new ForbiddenException("Etkinlik kurucusu rolünü yalnızca etkinlik kurucuları değiştirebilir.");
    if (input.role && input.role !== participant.role && input.role !== EventParticipantRole.attendee) {
      const title = input.role === EventParticipantRole.manager ? "Etkinlik kuruculuğu" : "Etkinlik yöneticiliği daveti";
      await recordActivity(this.prisma, { userId, type: "event_manager", title, body: `@${actor.username ?? actor.name} sizi ${input.role === EventParticipantRole.manager ? "etkinliğin kurucuları arasına ekledi" : "etkinliğe yönetici yaptı"}.`, targetType: "event", targetId: eventId, key: `event_role:${eventId}:${input.role}:${Date.now()}`, context: { actorId: actor.id, groupKey: `event_manager:${eventId}` } });
    }
    return this.prisma.eventParticipant.update({
      where: { eventId_userId: { eventId, userId } },
      data: { ...(input.status ? { status: input.status } : {}), ...(input.role ? { role: input.role } : {}) },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
          },
        },
      },
    });
  }

  /** 26/11 #93: "Etkinliğe affet" kaydı tamamen siler; kullanıcı sıfır duruma döner ve dilerse yeniden başvurur. */
  async pardonParticipant(eventId: string, userId: string, actor: User) {
    await this.ensureCanManageParticipants(eventId, actor);
    const [participant, event] = await Promise.all([
      this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId } }, select: { status: true, role: true } }),
      this.prisma.event.findUnique({ where: { id: eventId }, select: { createdById: true } }),
    ]);
    if (!participant || participant.status !== EventParticipantStatus.banned) throw new NotFoundException("Yasaklı katılımcı bulunamadı.");
    if (participant.role === EventParticipantRole.manager && event?.createdById !== actor.id && !["admin", "super_admin"].includes(actor.role)) {
      const actorParticipant = await this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId: actor.id } }, select: { role: true, status: true } });
      if (!(actorParticipant?.role === EventParticipantRole.manager && ["accepted", "attended", "not_attending"].includes(actorParticipant.status)))
        throw new ForbiddenException("Etkinlik kurucusunu yalnız etkinlik kurucuları affedebilir.");
    }
    await this.prisma.eventParticipant.deleteMany({ where: { eventId, userId, status: EventParticipantStatus.banned } });
    return { pardoned: true };
  }

  async updateParticipantStatus(eventId: string, userId: string, status: EventParticipantStatus, actor: User) {
    return this.updateParticipant(eventId, userId, { status }, actor);
  }

  async checkInParticipant(eventId: string, userId: string, actor: User) {
    await this.ensureCanManageParticipants(eventId, actor);
    await this.ensureEventCheckInOpen(eventId);

    const participant = await this.prisma.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId } },
    });

    if (
      !participant ||
      (participant.status !== EventParticipantStatus.accepted &&
        participant.status !== EventParticipantStatus.invited)
    ) {
      throw new NotFoundException("Check-in için uygun katılımcı bulunamadı.");
    }

    const checkInOrder = await this.prisma.eventParticipant.count({ where: { eventId, checkedInAt: { not: null } } }) + 1;
    return this.prisma.eventParticipant.update({
      where: { eventId_userId: { eventId, userId } },
      data: {
        status: EventParticipantStatus.attended,
        checkedInAt: new Date(),
        checkInDecisionAt: new Date(),
        checkInMethod: "manual",
        checkInOrder,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            status: true,
          },
        },
      },
    });
  }

  async updateEvent(
    id: string,
    input: Partial<CreateEventDto>,
    userId?: string,
  ) {
    await this.validateTicketPlatforms(input.ticketTypes, userId, id);
    const previousTagIds = await this.getEventTagIds(id);
    const nextTagIds = input.tagIds || input.lineup
      ? await this.resolveEventTagIds(input.tagIds ?? previousTagIds, input.lineup, userId)
      : null;
    const data: Prisma.EventUpdateInput = {
      title: input.title,
      summary: input.summary
        ? this.resolveSummary(input as CreateEventDto)
        : undefined,
      description: input.description,
      status: input.status,
      startsAt: input.startsAt ? new Date(input.startsAt) : undefined,
      endsAt: input.endsAt === undefined ? undefined : input.endsAt ? new Date(input.endsAt) : null,
      timezone:
        input.timezone ??
        (input.city !== undefined || input.country !== undefined
          ? this.resolveTimezone(input.city, input.country)
          : undefined),
      format: input.format,
      visibility: input.visibility,
      place: input.placeId === undefined ? undefined : input.placeId ? { connect: { id: input.placeId } } : { disconnect: true },
      locationName: input.locationName,
      locationAddress: input.locationAddress,
      city: input.city,
      postalCode: input.postalCode,
      country: input.country,
      region: input.region,
      latitude: input.latitude,
      longitude: input.longitude,
      language: input.language,
      organizerName: input.organizerName,
      externalRegistrationUrl: input.externalRegistrationUrl,
      liveUrl: input.liveUrl,
      timeline: input.timeline,
      lineup: input.lineup,
      ticketTypes: input.ticketTypes,
      coverImageUrl: input.coverImageUrl,
      capacity: undefined,
      price: input.price,
      currency: input.currency,
      updatedBy: userId ? { connect: { id: userId } } : undefined,
    };

    // 28/11 #21: özet açıklamadan otomatik türetildiyse açıklama değiştiğinde özet de güncellenir (Akış kartları güncel kalır).
    if (!input.summary && input.description !== undefined) {
      const existing = await this.prisma.event.findUnique({ where: { id }, select: { title: true, summary: true, description: true } });
      const summary = existing ? resyncedEventSummary(existing, { title: input.title, description: input.description }) : undefined;
      if (summary) data.summary = summary;
    }

    if (input.title) {
      const current = await this.prisma.event.findUnique({
        where: { id },
        select: { slug: true, legacySlugs: true },
      });
      const nextSlug = await this.uniqueSlug(input.title, id);
      data.slug = nextSlug;
      if (current && current.slug !== nextSlug) {
        data.legacySlugs = {
          set: [...new Set([...(current.legacySlugs ?? []), current.slug])],
        };
      }
    }

    if (nextTagIds) {
      data.tags = {
        deleteMany: {},
        create: nextTagIds.map((tagId, sortOrder) => ({ tagId, sortOrder })),
      };
    }

    const event = await this.prisma.$transaction(async (tx) => {
      await quotaLock(tx, `event-edit:${id}`);
      const current = await tx.event.findUniqueOrThrow({ where: { id }, include: { createdBy: true } });
      if (current.createdBy && !paidCorporateEvent(current.createdBy, { price: input.price ?? current.price, ticketTypes: input.ticketTypes ?? current.ticketTypes })) await consumeQuota(tx, current.createdBy, "event", id);
      const updated = await tx.event.update({
      where: { id },
      data,
      include: { createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } } },
    });
      const snapshot = (row: typeof current | typeof updated) => ({ startsAt: row.startsAt.toISOString(), endsAt: row.endsAt?.toISOString() ?? null, timezone: row.timezone, placeId: row.placeId, locationName: row.locationName, locationAddress: row.locationAddress, country: row.country, region: row.region, city: row.city, postalCode: row.postalCode });
      const before={...snapshot(current), tagIds: previousTagIds}, after={...snapshot(updated), tagIds: nextTagIds ?? previousTagIds};
      if(JSON.stringify(before)!==JSON.stringify(after)) await tx.eventRevision.create({data:{eventId:id,actorId:userId,before,after}});
      await notifyEntityChanges(tx as PrismaService, "event", current, updated);
      return updated;
    });

    if (input.ticketTypes) await this.syncTicketTypes(id, input.ticketTypes);

    await this.refreshTagUsageCounts([
      ...previousTagIds,
      ...(nextTagIds ?? []),
    ]);

    return this.mapEvent(event);
  }

  private async resolveEventTagIds(
    explicitTagIds: string[],
    lineup?: CreateEventDto["lineup"],
    userId?: string,
  ) {
    const ids = new Set(explicitTagIds);
    const sessionTitles = [...new Set((lineup ?? [])
      .filter((item) => (item.type ?? "session") === "session")
      .map((item) => item.title.trim())
      .filter(Boolean))];
    for (const title of sessionTitles) {
      const slug = toSlug(title);
      if (!slug) continue;
      const existing = await this.prisma.tag.findUnique({
        where: { slug },
        select: { id: true, status: true },
      });
      if (existing?.status === "active") {
        ids.add(existing.id);
        continue;
      }
      if (!existing && userId) {
        const created = await this.prisma.tag.create({
          data: {
            name: title,
            slug,
            status: "active",
            createdById: userId,
            updatedById: userId,
          },
          select: { id: true },
        });
        ids.add(created.id);
      }
    }
    return [...ids];
  }

  private async syncTicketTypes(eventId: string, ticketTypes: NonNullable<CreateEventDto["ticketTypes"]>) {
    const existing = await this.prisma.eventTicketType.findMany({ where: { eventId }, orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    for (const [index, ticket] of ticketTypes.entries()) {
      const current = existing[index];
      const capacity = ticket.capacity ?? 1;
      if (current && capacity < current.soldCount) throw new BadRequestException(`${ticket.name}: ${current.soldCount} satılmış bilet olduğundan, minimum bilet kapasitesi bu rakam veya üzeri olmalıdır.`); // 27/08 #73
      const data = {
        name: ticket.name,
        description: ticket.description ?? null,
        capacity,
        perUserLimit: ticket.perUserLimit ?? null,
        price: ticket.price,
        currency: ticket.currency,
        salesPlatform: ticket.salesPlatform ?? "door",
        externalSalesUrl: ticket.salesPlatform === "external" ? ticket.externalSalesUrl ?? null : null,
        saleStartsAt: ticket.saleStartsAt ? new Date(ticket.saleStartsAt) : null,
        saleEndsAt: ticket.saleEndsAt ? new Date(ticket.saleEndsAt) : null,
        gateOpensAt: ticket.gateOpensAt ? new Date(ticket.gateOpensAt) : null,
        gateClosesAt: ticket.gateClosesAt ? new Date(ticket.gateClosesAt) : null,
        status: ticket.status === "inactive" ? "inactive" as const : "active" as const,
        sortOrder: index,
      };
      if (current) await this.prisma.eventTicketType.update({ where: { id: current.id }, data: { ...data, ...(data.status === "active" && (capacity > current.capacity || current.status !== "active") ? { availabilityChangedAt: new Date() } : {}) } });
      else await this.prisma.eventTicketType.create({ data: { eventId, ...data } });
    }
    if (existing.length > ticketTypes.length) await this.prisma.eventTicketType.updateMany({ where: { id: { in: existing.slice(ticketTypes.length).map((item) => item.id) } }, data: { status: "inactive" } });
  }

  ticketSalesEligibility(user: User) { return ticketSalesEligibility(this.prisma, user); }

  private async validateTicketPlatforms(ticketTypes?: CreateEventDto["ticketTypes"], userId?: string, existingEventId?: string) {
    if (!ticketTypes?.length) return;
    for (const ticket of ticketTypes) {
      if (ticket.salesPlatform !== "external") continue;
      try { new URL(ticket.externalSalesUrl ?? ""); }
      catch { throw new BadRequestException(`${ticket.name} için geçerli bir dış satış URL'si girin.`); }
    }
    let konnektoraTickets = ticketTypes.filter((ticket) => ticket.salesPlatform === "konnektora");
    // 23/11 #41: düzenlemede yalnız yeni eklenen veya fiyatı/para birimi değişen Konnektora biletleri uygunluk kontrolüne girer;
    // aksi hâlde katılım tipi gibi ilgisiz bir alanı değiştirmek bile "bilet satışı için KYB" hatasıyla engelleniyordu.
    if (existingEventId && konnektoraTickets.length) {
      const existing = await this.prisma.eventTicketType.findMany({ where: { eventId: existingEventId, salesPlatform: "konnektora" }, select: { name: true, price: true, currency: true } });
      const known = new Set(existing.map((ticket) => `${ticket.name}|${Number(ticket.price)}|${ticket.currency}`));
      konnektoraTickets = konnektoraTickets.filter((ticket) => !known.has(`${ticket.name}|${Number(ticket.price)}|${ticket.currency}`));
    }
    if (!konnektoraTickets.length) return;
    const owner = userId ? await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, accountType: true, role: true } }) : null;
    if (!owner || !(await ticketSalesEligibility(this.prisma, owner)).eligible) throw new BadRequestException(ticketSalesRequirement);
  }

  async updateManagedEvent(
    id: string,
    input: Partial<CreateEventDto>,
    user: User,
  ) {
    await this.ensureCanManageParticipants(id, user);
    const previous = input.visibility
      ? await this.prisma.event.findUnique({ where: { id }, select: { visibility: true } })
      : null;
    const event = await this.updateEvent(id, input, user.id);
    if (previous?.visibility === EventVisibility.approval_required && input.visibility === EventVisibility.open) {
      await this.prisma.eventParticipant.updateMany({
        where: { eventId: id, status: EventParticipantStatus.requested },
        data: { status: EventParticipantStatus.accepted },
      });
    }
    return event;
  }

  async archiveEvent(id: string, userId?: string) {
    const tagIds = await this.getEventTagIds(id);
    const orders = await this.prisma.eventTicketOrder.findMany({ where: { eventId: id, status: TicketOrderStatus.paid }, include: { payment: true } });
    const event = await this.prisma.$transaction(async (tx) => {
      for (const order of orders) {
        if (order.payment) {
          const refundAmount = await reverseStoredPayment(tx, order.payment);
          if (refundAmount > 0) await tx.ticketRefund.create({ data: { eventId: id, userId: order.buyerId, paymentId: order.payment.id, amount: refundAmount, currency: order.currency, provider: order.payment.provider, status: "refunded", reason: "Etkinlik organizatör tarafından iptal edildi." } });
        }
        await tx.ownedEventTicket.updateMany({ where: { orderId: order.id }, data: { status: OwnedTicketStatus.refunded } });
        await tx.eventTicketType.updateMany({ where: { id: order.ticketTypeId, soldCount: { gte: order.quantity } }, data: { soldCount: { decrement: order.quantity } } });
        await tx.eventTicketOrder.update({ where: { id: order.id }, data: { status: TicketOrderStatus.refunded } });
      }
      return tx.event.update({ where: { id }, data: { status: EventStatus.archived, updatedBy: userId ? { connect: { id: userId } } : undefined }, include: { createdBy: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: { select: { profileNameAudience: true } } } }, tags: { orderBy: { sortOrder: "asc" as const }, include: { tag: true } } } });
    });

    await this.refreshTagUsageCounts(tagIds);

    return this.mapEvent(event);
  }

  async archiveManagedEvent(id: string, user: User) {
    await this.ensureCanManageParticipants(id, user);
    return this.archiveEvent(id, user.id);
  }

  /** 28/11 #44: program (line-up) satır başlıklarında aranan metni (ör. bir etiket adı) içeren etkinlik kimlikleri. */
  private async lineupSearchEventIds(text: string): Promise<string[]> {
    const needle = text.trim();
    if (!needle) return [];
    const pattern = `%${needle.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
    try {
      const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT e.id FROM events e
        WHERE e.status = 'published' AND jsonb_typeof(e.lineup::jsonb) = 'array'
          AND EXISTS (SELECT 1 FROM jsonb_array_elements(e.lineup::jsonb) AS item WHERE item->>'title' ILIKE ${pattern})
        LIMIT 500`;
      return (rows ?? []).map((row) => row.id);
    } catch {
      return [];
    }
  }

  private mapEvent(event: any) {
    const participantSummary = Array.isArray(event.participants) && event.participants.some((participant: any) => participant.user !== undefined)
      ? event.participants
      : null;
    const mapped = {
      ...event,
      organizerName: event.createdBy ? publicName(event.createdBy) : event.organizerName,
      price: Number(event.price),
      startsAt: event.startsAt.toISOString(),
      endsAt: event.endsAt?.toISOString() ?? null,
      latitude: event.latitude == null ? null : Number(event.latitude),
      longitude: event.longitude == null ? null : Number(event.longitude),
      attendeeCount: participantSummary
        ? participantSummary.filter((participant: any) => participant.status === "accepted" || participant.status === "attended").length
        : event._count?.participants ?? 0,
      invitedCount: participantSummary?.filter((participant: any) => participant.status === "invited").length ?? 0,
      followingAttendeeCount: participantSummary?.filter((participant: any) => participant.user?.followers?.length).length ?? 0,
      viewerParticipation: participantSummary ? null : event.participants?.[0] ?? null,
      tags: event.tags.map((eventTag: { tag: unknown }) => eventTag.tag),
      ticketTypes: Array.isArray(event.ticketTypeRecords)
        ? event.ticketTypeRecords.map((ticket: any) => ({
            name: ticket.name,
            ...(ticket.description ? { description: ticket.description } : {}),
            price: Number(ticket.price),
            currency: ticket.currency,
            salesPlatform: ticket.salesPlatform,
            ...(ticket.externalSalesUrl ? { externalSalesUrl: ticket.externalSalesUrl } : {}),
            capacity: ticket.capacity,
            ...(ticket.perUserLimit ? { perUserLimit: ticket.perUserLimit } : {}),
            ...(ticket.saleStartsAt ? { saleStartsAt: ticket.saleStartsAt.toISOString() } : {}),
            ...(ticket.saleEndsAt ? { saleEndsAt: ticket.saleEndsAt.toISOString() } : {}),
            ...(ticket.gateOpensAt ? { gateOpensAt: ticket.gateOpensAt.toISOString() } : {}),
            ...(ticket.gateClosesAt ? { gateClosesAt: ticket.gateClosesAt.toISOString() } : {}),
            status: ticket.status,
          }))
        : event.ticketTypes,
    };
    delete mapped.createdBy;
    delete mapped.legacySlugs;
    delete mapped.participants;
    delete mapped._count;
    delete mapped.ticketTypeRecords;
    return mapped;
  }

  private hashCheckInToken(token: string) {
    return createHash("sha256").update(token).digest("hex");
  }

  private resolveSummary(
    input: Pick<CreateEventDto, "title" | "summary" | "description">,
  ) {
    const summary = input.summary?.trim();

    if (summary) {
      return summary;
    }

    return deriveEventSummary(input.title, input.description);
  }

  private resolveTimezone(city?: string | null, country?: string | null) {
    const location = `${city ?? ""} ${country ?? ""}`.toLowerCase();

    if (
      location.includes("istanbul") ||
      location.includes("turkey") ||
      location.includes("türkiye")
    ) {
      return "Europe/Istanbul";
    }

    return "UTC";
  }

  private async uniqueSlug(title: string, currentId?: string) {
    const base = toSlug(title) || "event";
    if (currentId) {
      const current = await this.prisma.event.findUnique({ where: { id: currentId }, select: { slug: true } });
      const publicCode = current?.slug.match(/-(\d{6,})$/)?.[1];
      if (publicCode) return `${base}-${publicCode}`;
    }
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const slug = `${base}-${randomInt(100000, 1000000)}`;
      const existing = await this.prisma.event.findFirst({ where: { slug, id: currentId ? { not: currentId } : undefined }, select: { id: true } });
      if (!existing) return slug;
    }
    return `${base}-${Date.now()}`;
  }

  private async getEventTagIds(eventId: string) {
    const eventTags = await this.prisma.eventTag.findMany({
      where: { eventId },
      select: { tagId: true },
    });

    return eventTags.map((eventTag) => eventTag.tagId);
  }

  private async refreshTagUsageCounts(tagIds: string[]) {
    const uniqueTagIds = [...new Set(tagIds)];

    await Promise.all(
      uniqueTagIds.map(async (tagId) => {
        const usageCount = await this.prisma.eventTag.count({
          where: {
            tagId,
            event: { status: { not: EventStatus.archived } },
          },
        });

        await this.prisma.tag.update({
          where: { id: tagId },
          data: { usageCount },
        });
      }),
    );
  }

  private async resolveInvitee(input: InviteParticipantDto) {
    if (input.userId) {
      const user = await this.prisma.user.findUnique({
        where: { id: input.userId },
      });

      if (!user) {
        throw new NotFoundException("Davet edilecek kullanıcı bulunamadı.");
      }

      return user;
    }

    if (input.username) {
      const username = input.username.trim().replace(/^@/, "").toLowerCase();
      const user = await this.prisma.user.findUnique({ where: { username } });
      if (!user)
        throw new NotFoundException("Davet edilecek kullanıcı adı bulunamadı.");
      return user;
    }

    if (input.phone) {
      const phone = invitePhone(input.phone);
      const user = await this.prisma.user.findFirst({ where: { phone: { in: invitePhoneVariants(phone) }, status: "active" } })
        ?? await this.prisma.user.findFirst({ where: { phone: { in: invitePhoneVariants(phone) } }, orderBy: { createdAt: "asc" } });
      if (user) return user;
      const digest = createHash("sha256").update(phone).digest("hex").slice(0, 20);
      return this.prisma.user.create({
        data: {
          email: `phone-${digest}@invite.konnektora.local`,
          phone,
          name: input.name?.trim() || phone,
          passwordHash: await hash(randomUUID(), 10),
          role: "user",
          status: "invited",
        },
      });
    }

    if (input.name && !input.email) {
      const user = await this.prisma.user.findFirst({
        where: { name: { equals: input.name.trim(), mode: "insensitive" }, status: "active" },
        orderBy: { followerCount: "desc" },
      });
      if (!user)
        throw new NotFoundException("Bu ad soyad ile davet edilebilecek kullanıcı bulunamadı.");
      return user;
    }

    if (!input.email) {
      throw new BadRequestException(
        "Davet için kullanıcı adı, ad soyad, userId, telefon veya email gerekli.",
      );
    }

    const email = input.email.toLowerCase().trim();
    const existing = await this.prisma.user.findUnique({ where: { email } });

    if (existing) {
      return existing;
    }

    return this.prisma.user.create({
      data: {
        email,
        name: input.name?.trim() || email.split("@")[0] || email,
        passwordHash: await hash(randomUUID(), 10),
        role: "user",
        status: "invited",
      },
    });
  }

  private guestIdentity<T extends { id: string; name: string; username: string | null; privacySettings?: { profileNameAudience?: string; locationAudience?: string; demographicsAudience?: string } | null; city?: string | null; country?: string | null; birthDate?: Date | null; gender?: string | null }>(user: T) {
    const { privacySettings, ...identity } = user;
    return { ...identity, name: publicName(user),
      city: audienceAllows(user.id, privacySettings?.locationAudience ?? "everybody") ? user.city : null,
      country: audienceAllows(user.id, privacySettings?.locationAudience ?? "everybody") ? user.country : null,
      birthDate: audienceAllows(user.id, privacySettings?.demographicsAudience ?? "everybody") ? user.birthDate : null,
      gender: audienceAllows(user.id, privacySettings?.demographicsAudience ?? "everybody") ? user.gender : null };
  }

  async listGuestLists(user: User) {
    const canOwnLists = await this.canUseGuestLists(user);
    if (!canOwnLists) {
      const sharedListCount = await this.prisma.guestListShare.count({ where: { userId: user.id } });
      if (!sharedListCount) throw new ForbiddenException("Özel Guest List özelliği uygun işletme paketi, devam eden ücretli bir etkinlik veya sizinle paylaşılmış bir liste gerektirir.");
    }
    const lists = await this.prisma.guestList.findMany({
      where: canOwnLists
        ? { OR: [{ ownerId: user.id }, { shares: { some: { userId: user.id } } }] }
        : { shares: { some: { userId: user.id } } },
      orderBy: { updatedAt: "desc" },
      include: {
        owner: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } },
        shares: {
          orderBy: { createdAt: "asc" },
          include: { user: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } } },
        },
        members: {
          orderBy: { createdAt: "desc" },
          include: { user: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, city: true, country: true, gender: true, birthDate: true, followerCount: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } } },
        },
      },
    });
    return lists.map((list) => ({ ...list, owner: list.owner ? this.guestIdentity(list.owner) : list.owner, members: list.members.map(member => ({...member, user: this.guestIdentity(member.user)})), shares: list.ownerId === user.id ? list.shares.map(share => ({...share, user: this.guestIdentity(share.user)})) : [], access: list.ownerId === user.id ? "owner" as const : "read" as const }));
  }

  async getGuestList(id: string, user: User) {
    const list = await this.prisma.guestList.findFirst({
      where: { id, OR: [{ ownerId: user.id }, { shares: { some: { userId: user.id } } }] },
      include: {
        owner: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } },
        shares: { orderBy: { createdAt: "asc" }, include: { user: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } } } },
        members: { orderBy: { createdAt: "desc" }, include: { user: { select: { id: true, name: true, username: true, companyName: true, accountType: true, privacySettings: true, city: true, country: true, gender: true, birthDate: true, followerCount: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } } } },
      },
    });
    if (!list) throw new NotFoundException("Guest list bulunamadı veya sizinle paylaşılmadı.");
    return { ...list, owner: list.owner ? this.guestIdentity(list.owner) : list.owner, members: list.members.map(member => ({...member, user: this.guestIdentity(member.user)})), shares: list.ownerId === user.id ? list.shares.map(share => ({...share, user: this.guestIdentity(share.user)})) : [], access: list.ownerId === user.id ? "owner" as const : "read" as const };
  }

  async createGuestList(name: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    const normalizedName = name.trim();
    if (normalizedName.length < 2) throw new BadRequestException("Guest List adı en az 2 karakter olmalıdır.");
    await this.ensureUniqueGuestListName(user.id, normalizedName);
    const list = await this.prisma.guestList.create({ data: { ownerId: user.id, name: normalizedName }, include: { owner: { select: { id: true, name: true, username: true, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, take: 1 } } }, members: true, shares: true } });
    return { ...list, access: "owner" as const };
  }

  async renameGuestList(id: string, name: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    const normalizedName = name.trim();
    if (normalizedName.length < 2) throw new BadRequestException("Guest List adı en az 2 karakter olmalıdır.");
    await this.ensureUniqueGuestListName(user.id, normalizedName, id);
    return this.prisma.guestList.update({ where: { id }, data: { name: normalizedName } });
  }

  async deleteGuestList(id: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    return this.prisma.guestList.delete({ where: { id } });
  }

  async addGuestListMember(id: string, memberId: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    const member = await this.prisma.user.findFirst({ where: { id: memberId, status: "active" }, select: { id: true } });
    if (!member) throw new NotFoundException("Guest list'e eklenecek kullanıcı bulunamadı.");
    return this.prisma.guestListMember.upsert({
      where: { guestListId_userId: { guestListId: id, userId: memberId } },
      create: { guestListId: id, userId: memberId },
      update: {},
    });
  }

  async removeGuestListMember(id: string, memberId: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    return this.prisma.guestListMember.deleteMany({ where: { guestListId: id, userId: memberId } });
  }

  async shareGuestList(id: string, sharedUserId: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    if (sharedUserId === user.id) throw new BadRequestException("Guest list sahibi listeyi kendisiyle paylaşamaz.");
    const sharedUser = await this.prisma.user.findFirst({ where: { id: sharedUserId, status: "active" }, select: { id: true } });
    if (!sharedUser) throw new NotFoundException("Paylaşılacak kullanıcı bulunamadı.");
    return this.prisma.guestListShare.upsert({
      where: { guestListId_userId: { guestListId: id, userId: sharedUserId } },
      create: { guestListId: id, userId: sharedUserId },
      update: {},
    });
  }

  async unshareGuestList(id: string, sharedUserId: string, user: User) {
    await this.ensureCanUseGuestLists(user);
    await this.ensureOwnGuestList(id, user);
    return this.prisma.guestListShare.deleteMany({ where: { guestListId: id, userId: sharedUserId } });
  }

  private async ensureOwnGuestList(id: string, user: User) {
    const list = await this.prisma.guestList.findUnique({ where: { id }, select: { ownerId: true } });
    if (!list) throw new NotFoundException("Guest list bulunamadı.");
    if (list.ownerId !== user.id) throw new ForbiddenException("Bu guest list'i yönetme yetkiniz yok.");
  }

  private async ensureUniqueGuestListName(ownerId: string, name: string, excludedId?: string) {
    const duplicate = await this.prisma.guestList.findFirst({
      where: { ownerId, name: { equals: name, mode: "insensitive" }, ...(excludedId ? { id: { not: excludedId } } : {}) },
      select: { id: true },
    });
    if (duplicate) throw new ConflictException("Aynı isimde başka bir Guest List zaten var.");
  }

  private async ensureCanUseGuestLists(user: User) {
    if (await this.canUseGuestLists(user)) return;
    throw new ForbiddenException("Özel Guest List özelliği uygun işletme paketi veya devam eden ücretli bir etkinlik gerektirir.");
  }

  private async canUseGuestLists(user: User) {
    if (canUseGuestListPlan(user)) return true;
    const paidManagedEvent = await this.prisma.event.findFirst({
      where: {
        status: "published",
        OR: [
          { createdById: user.id },
          { participants: { some: { userId: user.id, status: { in: ["accepted", "attended", "not_attending"] }, role: { in: ["organizer", "manager"] } } } },
        ],
        AND: [
          { OR: [{ endsAt: { gte: new Date() } }, { endsAt: null, startsAt: { gte: new Date() } }] },
          { OR: [{ price: { gt: 0 } }, { ticketTypeRecords: { some: { price: { gt: 0 }, status: "active" } } }] },
        ],
      },
      select: { id: true },
    });
    return Boolean(paidManagedEvent);
  }

  private async ensureCanManageParticipants(eventId: string, user: User, allowCurator = false) {
    if (!await this.canManageParticipants(eventId, user, allowCurator)) throw new ForbiddenException("Bu etkinliğin katılımcılarını yönetme yetkiniz yok.");
  }

  private async ensureEventCheckInOpen(eventId: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { startsAt: true, endsAt: true } });
    if (!event) throw new NotFoundException("Etkinlik bulunamadı.");
    const cutoff = event.endsAt
      ? event.endsAt.getTime() + 12 * 60 * 60 * 1000
      : event.startsAt.getTime() + 24 * 60 * 60 * 1000;
    if (Date.now() > cutoff) throw new BadRequestException("Bitmiş bir etkinlik için check-in kontrolü yapamazsınız. Etkinlik Düzenle sayfasındaki etkinlik bitiş zamanını güncelleyerek tekrar deneyin.");
  }

  private async canManageParticipants(eventId: string, user: User, allowCurator = false) {
    if (["admin", "super_admin"].includes(user.role) || allowCurator && user.role === "curator") return true;
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { createdById: true } });
    if (!event) throw new NotFoundException("Etkinlik bulunamadı.");
    if (event.createdById === user.id) return true;
    const participant = await this.prisma.eventParticipant.findUnique({ where: { eventId_userId: { eventId, userId: user.id } }, select: { role: true, status: true } });
    return Boolean(participant && ["accepted", "attended", "not_attending"].includes(participant.status)) && (participant!.role === EventParticipantRole.organizer || participant!.role === EventParticipantRole.manager);
  }
}

function ageBucket(birthDate: Date | null, now = new Date()) {
  if (!birthDate) return "belirtilmedi";
  let age = now.getFullYear() - birthDate.getFullYear();
  if (now.getMonth() < birthDate.getMonth() || now.getMonth() === birthDate.getMonth() && now.getDate() < birthDate.getDate()) age -= 1;
  if (age < 25) return "18_24";
  if (age < 35) return "25_34";
  if (age < 45) return "35_44";
  return "45_plus";
}

function distributionCount(values: string[], limit = 100) {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort((left, right) => right[1] - left[1]).slice(0, limit));
}

function distributionSum(values: ReadonlyArray<readonly [string, number]>, limit = 100) {
  const totals = new Map<string, number>();
  for (const [key, value] of values) totals.set(key, (totals.get(key) ?? 0) + value);
  return Object.fromEntries([...totals.entries()].sort((left, right) => right[1] - left[1]).slice(0, limit));
}

function hourBucket(value: Date) {
  const hour = value.getHours();
  return hour < 6 ? "00_06" : hour < 12 ? "06_12" : hour < 18 ? "12_18" : "18_24";
}

function prefixMetrics(prefix: string, values: Record<string, number>) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [`${prefix}_${metricKey(key)}`, value]));
}

function metricKey(value: string) {
  return value.toLocaleLowerCase("tr-TR").replace(/ı/g, "i").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "belirtilmedi";
}

function eventDistance(event: { latitude: unknown; longitude: unknown }, latitude: number, longitude: number) {
  if (event.latitude == null || event.longitude == null) return Number.POSITIVE_INFINITY;
  const toRadians = (value: number) => value * Math.PI / 180;
  const lat = Number(event.latitude);
  const lon = Number(event.longitude);
  const a = Math.sin(toRadians(lat - latitude) / 2) ** 2 + Math.cos(toRadians(latitude)) * Math.cos(toRadians(lat)) * Math.sin(toRadians(lon - longitude) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function eventNearScore(event: any, interestTagIds: Set<string>, latitude: number, longitude: number) {
  const distance = eventDistance(event, latitude, longitude);
  const proximity = Number.isFinite(distance) ? Math.max(0, 80 - distance) : 0;
  const commonInterests = (event.tags ?? []).filter((item: any) => interestTagIds.has(item.tagId ?? item.tag?.id)).length;
  const followedAttendees = (event.participants ?? []).filter((item: any) => item.status !== "invited" && item.user?.followers?.length).length;
  const attendeeCount = Number(event._count?.participants ?? 0);
  const hoursAway = Math.max(0, (new Date(event.startsAt).getTime() - Date.now()) / 3_600_000);
  const timing = Math.max(0, 18 - Math.min(hoursAway / 6, 18));
  return proximity + commonInterests * 24 + followedAttendees * 12 + Math.min(attendeeCount, 50) * 0.4 + timing;
}
