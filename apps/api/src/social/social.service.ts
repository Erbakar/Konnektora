import { audienceAllows, audienceForViewer, privacyContext, visibleLocation } from "../common/privacy-context";
import { assessInvitees } from "../common/invite-assessment";
import { targetVisible } from "../notifications/activity-events";
import { memberCompatibility } from "../common/compatibility";
import { publicName } from "../common/public-name";
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { MEMBER_ROLES } from "../common/member-roles";

const memberSelect = {
  id: true,
  name: true,
  username: true,
  accountType: true,
  companyName: true,
  city: true,
  country: true,
  followerCount: true,
  gender: true,
  birthDate: true,
  createdAt: true,
  uploadedMedia: {
    where: { contentType: "user", status: "active", isProfilePicture: true },
    select: { url: true },
    orderBy: { sortOrder: "asc" },
    take: 1,
  },
  privacySettings: { select: { profileNameAudience: true, demographicsAudience: true, locationAudience: true, addressAudience: true } },
  interestTags: { select: { tagId: true } }
} as const;

/** 28/11 #61: istemcinin gönderdiği yerel tarih (YYYY-MM-DD); yoksa İstanbul saatine göre bugün. */
export function birthdayBaseDate(raw?: string, now = new Date()) {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const parsed = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isFinite(parsed.getTime()) && Math.abs(parsed.getTime() - now.getTime()) < 3 * 86_400_000) return parsed;
  }
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  return new Date(`${local}T00:00:00.000Z`);
}

const isoDay = (value: Date) => value.toISOString().slice(0, 10);

@Injectable()
export class SocialService {
  constructor(private readonly prisma: PrismaService) {}

  async inviteAssessment(userId: string, kind: "event" | "place", targetId: string, ids: string[]) { if (!await targetVisible(this.prisma,kind,targetId,userId)) throw new NotFoundException("Davet hedefi bulunamadı."); return assessInvitees(this.prisma,userId,kind,targetId,ids); }

  compatibility(userId: string, ids: string[]) { return memberCompatibility(this.prisma, userId, ids); }

  async suggestions(userId: string) {
    const [viewer, follows, ownBlocks, blockedBy] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { interestTags: { select: { tagId: true } } } }),
      this.prisma.userFollow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
      this.prisma.userBlock.findMany({ where: { userId, targetType: "user" }, select: { targetId: true } }),
      this.prisma.userBlock.findMany({ where: { targetType: "user", targetId: userId }, select: { userId: true } })
    ]);
    if (!viewer) throw new NotFoundException("Kullanıcı bulunamadı.");
    const followingIds = new Set(follows.map((follow) => follow.followingId));
    const excluded = [userId, ...followingIds, ...ownBlocks.map((block) => block.targetId), ...blockedBy.map((block) => block.userId)];
    const ownTags = new Set(viewer.interestTags.map((item) => item.tagId));
    const candidates = await this.prisma.user.findMany({
      where: { id: { notIn: excluded }, status: "active", role: { in: MEMBER_ROLES } },
      select: memberSelect,
      orderBy: { followerCount: "desc" },
      take: 100
    });
    return candidates
      .map((user) => this.toMemberCard(user, ownTags, false))
      .sort((first, second) => second.commonTagCount - first.commonTagCount || second.followerCount - first.followerCount)
      .slice(0, 20);
  }

  async commonInterests(userId: string) {
    const [ownTags, follows, ownBlocks, blockedBy] = await Promise.all([
      this.prisma.userInterestTag.findMany({ where: { userId }, select: { tagId: true } }),
      this.prisma.userFollow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
      this.prisma.userBlock.findMany({ where: { userId, targetType: "user" }, select: { targetId: true } }),
      this.prisma.userBlock.findMany({ where: { targetType: "user", targetId: userId }, select: { userId: true } }),
    ]);
    const tagIds = ownTags.map((item) => item.tagId);
    if (!tagIds.length) return [];
    const excluded = [userId, ...ownBlocks.map((block) => block.targetId), ...blockedBy.map((block) => block.userId)];
    const counts = await this.prisma.userInterestTag.groupBy({
      by: ["userId"],
      where: { tagId: { in: tagIds }, userId: { notIn: excluded }, user: { status: "active", role: { in: MEMBER_ROLES } } },
      _count: { _all: true },
      orderBy: { _count: { userId: "desc" } },
      take: 500,
    });
    if (!counts.length) return [];
    const users = await this.prisma.user.findMany({ where: { id: { in: counts.map((row) => row.userId) } }, select: memberSelect });
    const followingIds = new Set(follows.map((item) => item.followingId));
    const own = new Set(tagIds);
    const byId = new Map(users.map((user) => [user.id, user]));
    return counts
      .map((row) => byId.get(row.userId))
      .filter((user): user is NonNullable<typeof user> => Boolean(user))
      .map((user) => this.toMemberCard(user, own, followingIds.has(user.id)))
      .sort((first, second) => second.commonTagCount - first.commonTagCount || second.followerCount - first.followerCount);
  }

  async listFollowing(userId: string) {
    const ownTags = new Set(
      (await this.prisma.userInterestTag.findMany({ where: { userId }, select: { tagId: true } })).map((item) => item.tagId)
    );
    const follows = await this.prisma.userFollow.findMany({
      where: { followerId: userId },
      include: { following: { select: memberSelect } },
      orderBy: { createdAt: "desc" }
    });
    return follows.map((follow) => this.toMemberCard(follow.following, ownTags, true));
  }

  async newMembers(userId: string) {
    const [ownTags, follows, ownBlocks, blockedBy] = await Promise.all([
      this.prisma.userInterestTag.findMany({ where: { userId }, select: { tagId: true } }),
      this.prisma.userFollow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
      this.prisma.userBlock.findMany({ where: { userId, targetType: "user" }, select: { targetId: true } }),
      this.prisma.userBlock.findMany({ where: { targetType: "user", targetId: userId }, select: { userId: true } }),
    ]);
    const followingIds = new Set(follows.map((item) => item.followingId));
    const excludedIds = [...ownBlocks.map((item) => item.targetId), ...blockedBy.map((item) => item.userId)];
    const members = await this.prisma.user.findMany({
      where: { status: "active", role: { in: MEMBER_ROLES }, ...(excludedIds.length ? { id: { notIn: excludedIds } } : {}) },
      select: memberSelect,
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const ownTagIds = new Set(ownTags.map((item) => item.tagId));
    return members.map((member) => this.toMemberCard(member, ownTagIds, followingIds.has(member.id)));
  }

  async follow(userId: string, targetUserId: string) {
    if (userId === targetUserId) throw new BadRequestException("Kullanıcı kendisini takip edemez.");
    const [target, existing, blocked] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: targetUserId, status: "active", role: { in: MEMBER_ROLES } }, select: { id: true } }),
      this.prisma.userFollow.findUnique({ where: { followerId_followingId: { followerId: userId, followingId: targetUserId } } }),
      this.prisma.userBlock.findFirst({
        where: {
          targetType: "user",
          OR: [
            { userId, targetId: targetUserId },
            { userId: targetUserId, targetId: userId }
          ]
        },
        select: { userId: true }
      })
    ]);
    if (!target) throw new NotFoundException("Takip edilecek kullanıcı bulunamadı.");
    if (blocked) throw new ForbiddenException("Engellenmiş kullanıcılar takip edilemez.");
    if (existing) return { ok: true as const, following: true };

    await this.prisma.$transaction([
      this.prisma.userFollow.create({ data: { followerId: userId, followingId: targetUserId } }),
      this.prisma.user.update({ where: { id: userId }, data: { followingCount: { increment: 1 } } }),
      this.prisma.user.update({ where: { id: targetUserId }, data: { followerCount: { increment: 1 } } })
    ]);
    return { ok: true as const, following: true };
  }

  async unfollow(userId: string, targetUserId: string) {
    const deleted = await this.prisma.userFollow.deleteMany({ where: { followerId: userId, followingId: targetUserId } });
    if (deleted.count > 0) {
      await this.prisma.$transaction([
        this.prisma.user.updateMany({ where: { id: userId, followingCount: { gt: 0 } }, data: { followingCount: { decrement: 1 } } }),
        this.prisma.user.updateMany({ where: { id: targetUserId, followerCount: { gt: 0 } }, data: { followerCount: { decrement: 1 } } })
      ]);
    }
    return { ok: true as const, following: false };
  }

  /**
   * 28/11 #61: "Doğum günü" sekmesi. Ziyaretçinin yerel tarihine göre bugün doğanlar; yoksa yarın doğanlar.
   * Yalnız doğum tarihi kayıtlı ve "Yaş ve cinsiyet görünürlüğü" ziyaretçiyi kapsayan üyeler listelenir.
   * Sıralama: 1) takip edilenler, 2) ziyaretçinin herhangi bir Guest List'inde olanlar, 3) diğerleri.
   */
  async birthdays(userId: string, rawDate?: string) {
    const today = birthdayBaseDate(rawDate);
    const tomorrow = new Date(today.getTime() + 86_400_000);
    const [ownTags, follows, guestListMembers, context] = await Promise.all([
      this.prisma.userInterestTag.findMany({ where: { userId }, select: { tagId: true } }),
      this.prisma.userFollow.findMany({ where: { followerId: userId }, select: { followingId: true } }),
      this.prisma.guestListMember.findMany({ where: { guestList: { ownerId: userId } }, select: { userId: true } }),
      audienceForViewer(this.prisma, userId),
    ]);
    const followingIds = new Set(follows.map((item) => item.followingId));
    const guestIds = new Set(guestListMembers.map((item) => item.userId));
    const ownTagIds = new Set(ownTags.map((item) => item.tagId));
    const load = async (day: Date) => {
      const ids = await this.birthdayUserIds(day);
      const candidates = ids.filter((id) => id !== userId);
      if (!candidates.length) return [];
      const members = await this.prisma.user.findMany({
        where: { id: { in: candidates }, status: "active", role: { in: MEMBER_ROLES }, accountType: "individual", birthDate: { not: null } },
        select: memberSelect,
        take: 1000,
      });
      const rank = (id: string) => (followingIds.has(id) ? 0 : guestIds.has(id) ? 1 : 2);
      return members
        .filter((member) => audienceAllows(member.id, member.privacySettings?.demographicsAudience ?? "everybody", context))
        .sort((a, b) => rank(a.id) - rank(b.id) || b.followerCount - a.followerCount || (a.username ?? a.name).localeCompare(b.username ?? b.name, "tr"))
        .map((member) => ({ ...privacyContext.run(context, () => this.toMemberCard(member, ownTagIds, followingIds.has(member.id))), birthDate: member.birthDate, gender: member.gender ?? null }));
    };
    const todayMembers = await load(today);
    const tomorrowMembers = todayMembers.length ? [] : await load(tomorrow);
    return { today: isoDay(today), tomorrow: isoDay(tomorrow), todayMembers, tomorrowMembers };
  }

  /** Ay/gün eşleşmesi (29 Şubat doğumlular artık yıl olmayan yıllarda 28 Şubat'ta listelenir). */
  private async birthdayUserIds(day: Date) {
    const month = day.getUTCMonth() + 1;
    const date = day.getUTCDate();
    const year = day.getUTCFullYear();
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    const includeLeapDay = month === 2 && date === 28 && !leap;
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM users
      WHERE birth_date IS NOT NULL AND status = 'active'
        AND ((EXTRACT(MONTH FROM birth_date) = ${month} AND EXTRACT(DAY FROM birth_date) = ${date})
          OR (${includeLeapDay} AND EXTRACT(MONTH FROM birth_date) = 2 AND EXTRACT(DAY FROM birth_date) = 29))
      LIMIT 5000`;
    return rows.map((row) => row.id);
  }

  private toMemberCard(user: { id: string; name: string; username: string | null; accountType: string; city: string | null; country: string | null; followerCount: number; gender?: string | null; birthDate?: Date | null; createdAt?: Date; uploadedMedia?: Array<{ url: string }>; companyName?: string | null; privacySettings?: { profileNameAudience?: string; demographicsAudience: string; locationAudience?: string; addressAudience?: string } | null; interestTags: { tagId: string }[] }, ownTags: Set<string>, following: boolean) {
    return {
      id: user.id,
      name: publicName(user),
      username: user.username,
      avatarUrl: user.uploadedMedia?.[0]?.url ?? null,
      accountType: user.accountType === "corporate" ? "corporate" as const : "individual" as const,
      ...visibleLocation(user),
      followerCount: user.followerCount,
      commonTagCount: user.interestTags.filter((item) => ownTags.has(item.tagId)).length,
      following,
      gender: user.privacySettings?.demographicsAudience === "everybody" ? user.gender ?? null : null,
      birthDate: user.privacySettings?.demographicsAudience === "everybody" ? user.birthDate ?? null : null,
      createdAt: user.createdAt,
    };
  }
}
