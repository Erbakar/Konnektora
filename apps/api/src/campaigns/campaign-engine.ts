import { BadRequestException, ConflictException, Logger, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { quotaLock } from "../common/usage-quota";
import { recordActivity } from "../notifications/activity-events";
import { defaultPlanCatalog } from "../plans/plan-catalog";
import {
  CAMPAIGN_TIERS,
  campaignAudience,
  campaignKeysForUser,
  campaignLinkKey,
  campaignRecipientKey,
  campaignRewardMessage,
  CampaignStats,
  dueCampaignTiers,
  mergeCampaignGift,
  normalizeCampaignPhone,
} from "./campaign-rules";

/**
 * 28/11 #31: Kampanya motoru. Davet/kayıt/telefon doğrulama akışlarından çağrılır; hata olursa ana akışı bozmaz.
 * "SMS entegrasyonu": hediye yalnız telefonu SMS ile doğrulanmış üyelere verilir ve yalnız telefonunu SMS ile
 * doğrulamış davetliler "üyelikle sonuçlanan davet" sayılır.
 */
type DB = PrismaService;
const logger = new Logger("Campaigns");
const QUALIFYING_STATUSES = ["active", "pending"];

export async function safeCampaign(task: () => Promise<unknown>) {
  try { await task(); } catch (error) { logger.warn(`Kampanya işlemi atlandı: ${error instanceof Error ? error.message : String(error)}`); }
}

export type CampaignInviteInput = { email?: string | null; phone?: string | null };

/** Henüz üye olmayan kişilere gönderilen davetleri kaydeder; geçersiz, takma adlı ve tekrarlanan iletişim bilgileri sayılmaz. */
export async function recordCampaignInvites(db: DB, inviterId: string, contacts: CampaignInviteInput[], source: "contacts" | "event" | "place") {
  if (!contacts.length) return 0;
  const inviter = await db.user.findUnique({ where: { id: inviterId }, select: { email: true, phone: true } });
  if (!inviter) return 0;
  const own = new Set(campaignKeysForUser(inviter));
  // Zaten üye olan kişiler (davetle oluşturulmuş "invited" yer tutucular hariç) davet sayılmaz.
  const emails = contacts.map((contact) => contact.email?.trim().toLowerCase()).filter((value): value is string => Boolean(value));
  const phones = contacts.map((contact) => normalizeCampaignPhone(contact.phone)).filter((value): value is string => Boolean(value));
  const members = emails.length || phones.length ? await db.user.findMany({ where: { status: { not: "invited" }, OR: [...(emails.length ? [{ email: { in: emails } }] : []), ...(phones.length ? [{ phone: { in: phones.flatMap((phone) => [phone, phone.slice(1), `00${phone.slice(1)}`]) } }] : [])] }, select: { email: true, phone: true } }) : [];
  for (const member of members) for (const key of campaignKeysForUser(member)) own.add(key);
  const rows = new Map<string, { inviterId: string; recipientKey: string; channel: string; source: string }>();
  for (const contact of contacts) {
    const recipient = campaignRecipientKey(contact);
    if (!recipient || own.has(recipient.key)) continue;
    rows.set(recipient.key, { inviterId, recipientKey: recipient.key, channel: recipient.channel, source });
  }
  if (!rows.size) return 0;
  const result = await db.campaignInvite.createMany({ data: [...rows.values()], skipDuplicates: true });
  if (result.count) await evaluateCampaignRewards(db, inviterId);
  return result.count;
}

/** Kayıt veya telefon doğrulaması sonrası: bu kişiye gönderilmiş davetleri "üyelikle sonuçlandı" olarak işaretler. */
export async function syncCampaignSignup(db: DB, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, email: true, phone: true, phoneVerified: true, invitedById: true } });
  if (!user) return;
  const keys = campaignKeysForUser({ email: user.email, phone: user.phoneVerified ? user.phone : null });
  const now = new Date();
  if (keys.length) await db.campaignInvite.updateMany({ where: { recipientKey: { in: keys }, signedUpUserId: null, inviterId: { not: userId } }, data: { signedUpUserId: userId, signedUpAt: now } });
  // "Davet bağlantısını kopyala" (?ref=) ile gelen üye, bağlantı sahibinin davetiyle üye olmuş sayılır.
  if (user.invitedById && user.invitedById !== userId) {
    const linked = await db.campaignInvite.findFirst({ where: { inviterId: user.invitedById, signedUpUserId: userId }, select: { id: true } });
    if (!linked) await db.campaignInvite.createMany({ data: [{ inviterId: user.invitedById, recipientKey: campaignLinkKey(userId), channel: "link", source: "link", signedUpUserId: userId, signedUpAt: now }], skipDuplicates: true });
  }
  const inviters = await db.campaignInvite.findMany({ where: { signedUpUserId: userId }, select: { inviterId: true }, distinct: ["inviterId"] });
  for (const { inviterId } of inviters) await evaluateCampaignRewards(db, inviterId);
  await evaluateCampaignRewards(db, userId);
}

export async function campaignStats(db: DB, userId: string): Promise<CampaignStats> {
  const [validInvites, signedUp] = await Promise.all([
    db.campaignInvite.count({ where: { inviterId: userId } }),
    db.campaignInvite.findMany({ where: { inviterId: userId, signedUpUserId: { not: null } }, select: { signedUpUserId: true }, distinct: ["signedUpUserId"] }),
  ]);
  const ids = signedUp.map((row) => row.signedUpUserId!).filter((id) => id !== userId);
  const signups = ids.length ? await db.user.count({ where: { id: { in: ids }, phoneVerified: true, status: { in: QUALIFYING_STATUSES as never } } }) : 0;
  return { validInvites, signups };
}

/** Eşiği aşılmış ve daha önce alınmamış kademeleri verir. Tekrar çağrılması güvenlidir (idempotent). */
export async function evaluateCampaignRewards(db: DB, userId: string) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, accountType: true, phoneVerified: true, status: true } });
  if (!user || !user.phoneVerified || !QUALIFYING_STATUSES.includes(user.status)) return [];
  const [stats, granted] = await Promise.all([campaignStats(db, userId), db.campaignReward.findMany({ where: { userId }, select: { tier: true } })]);
  const due = dueCampaignTiers(stats, user.accountType, granted.map((row) => row.tier));
  const rewards = [];
  for (const tier of due) {
    const reward = await grantCampaignReward(db, userId, tier.key, {});
    if (reward) rewards.push(reward);
  }
  return rewards;
}

/** Hediye paketini mevcut paket/hediye sistemiyle (users.plan_gifts) tanımlar ve kullanıcıya bildirim gönderir. */
export async function grantCampaignReward(db: DB, userId: string, tierKey: string, options: { actorId?: string; note?: string; strict?: boolean }) {
  const tier = CAMPAIGN_TIERS.find((item) => item.key === tierKey);
  if (!tier) throw new BadRequestException("Geçersiz kampanya.");
  const reward = await db.$transaction(async (tx) => {
    await quotaLock(tx, `campaign-reward:${userId}`);
    const existing = await tx.campaignReward.findUnique({ where: { userId_tier: { userId, tier: tier.key } }, select: { id: true } });
    if (existing) {
      if (options.strict) throw new ConflictException("Bu kullanıcı bu kampanyadan daha önce yararlandı.");
      return null;
    }
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, status: true, accountType: true, memberPlan: true, businessPlan: true, planGifts: true } });
    if (!user || !QUALIFYING_STATUSES.includes(user.status)) throw new NotFoundException("Aktif kullanıcı bulunamadı.");
    if (campaignAudience(user.accountType) !== tier.audience) throw new BadRequestException(tier.audience === "individual" ? "Bu kampanya yalnız bireysel üyeler içindir." : "Bu kampanya yalnız kurumsal üyeler içindir.");
    const { gifts, gift } = mergeCampaignGift({ planGifts: user.planGifts, audience: tier.audience, plan: tier.plan, months: tier.months, paidPlan: tier.audience === "corporate" ? user.businessPlan : user.memberPlan });
    await tx.user.update({ where: { id: userId }, data: { planGifts: gifts as Prisma.InputJsonValue } });
    const saved = await tx.campaignReward.create({ data: { userId, tier: tier.key, audience: tier.audience, plan: tier.plan, months: tier.months, expiresAt: new Date(gift.expiresAt), grantedById: options.actorId ?? null, note: options.note?.trim() || null } });
    await tx.planAudit.create({ data: { actorId: options.actorId ?? userId, userId, action: "campaign_gift", data: { tier: tier.key, audience: tier.audience, before: user.planGifts, after: gifts, reason: options.note?.trim() || `Kampanya: ${tier.key}` } as Prisma.InputJsonValue } });
    return saved;
  });
  if (!reward) return null;
  const planName = defaultPlanCatalog[tier.audience]?.[tier.plan]?.name ?? tier.plan;
  await recordActivity(db, { userId, type: "campaign_reward", title: "Kampanya hediyeniz tanımlandı", body: campaignRewardMessage(planName, tier.months), targetType: "campaign", targetId: tier.key, key: `campaign:${tier.key}`, context: { targetUrl: "/store", targetLabel: "Mağaza & Fiyatlar" } });
  return reward;
}

export async function campaignProgress(db: DB, userId: string) {
  await evaluateCampaignRewards(db, userId);
  const [user, stats, rewards] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { accountType: true, phoneVerified: true } }),
    campaignStats(db, userId),
    db.campaignReward.findMany({ where: { userId }, orderBy: { createdAt: "asc" }, select: { tier: true, plan: true, months: true, expiresAt: true, createdAt: true } }),
  ]);
  return { accountType: campaignAudience(user?.accountType), phoneVerified: Boolean(user?.phoneVerified), ...stats, rewards };
}
