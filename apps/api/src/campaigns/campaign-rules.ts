import { createHash } from "crypto";
import { defaultPlanCatalog } from "../plans/plan-catalog";

/**
 * 28/11 #31: Kampanya kuralları (saf fonksiyonlar; birim testleri campaign-rules.spec.ts).
 * - Davetler yalnız geçerli ve eşsiz e-posta/telefonlar için sayılır; "a+b@x.com" gibi takma adlar ve
 *   Gmail nokta varyasyonları kabul edilmez/aynı kişi sayılır.
 * - Her kullanıcı her kampanya kademesinden bir kez yararlanır.
 */
export type CampaignKey = "individual" | "corporate" | "instagram";
export type CampaignTier = {
  key: string;
  campaign: CampaignKey;
  audience: "individual" | "corporate";
  plan: string;
  months: number;
  minInvites?: number;
  minSignups?: number;
  manual?: boolean;
};

export const CAMPAIGN_TIERS: CampaignTier[] = [
  { key: "individual_premium", campaign: "individual", audience: "individual", plan: "premium", months: 1, minSignups: 5, minInvites: 25 },
  { key: "individual_platinum", campaign: "individual", audience: "individual", plan: "platinum", months: 1, minSignups: 10, minInvites: 50 },
  { key: "corporate_pro", campaign: "corporate", audience: "corporate", plan: "pro", months: 1, minInvites: 50 },
  { key: "corporate_venue", campaign: "corporate", audience: "corporate", plan: "venue", months: 1, minInvites: 100 },
  { key: "corporate_venue_3m", campaign: "corporate", audience: "corporate", plan: "venue", months: 3, minInvites: 250 },
  { key: "instagram_premium", campaign: "instagram", audience: "individual", plan: "premium", months: 1, manual: true },
];
export const INSTAGRAM_TIER = "instagram_premium";
/** Paket dönemi 31 gündür (Mağaza & Fiyatlar ve Backoffice hediye paketleriyle aynı). */
export const CAMPAIGN_MONTH_DAYS = 31;

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);
const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

/** Geçerli kampanya e-postası veya null. "+" ve benzeri takma ad/alt adres kullanımları reddedilir. */
export function normalizeCampaignEmail(raw?: string | null) {
  const value = raw?.trim().toLowerCase();
  if (!value) return null;
  const at = value.lastIndexOf("@");
  if (at <= 0 || value.indexOf("@") !== at) return null;
  let local = value.slice(0, at);
  let domain = value.slice(at + 1);
  if (!LOCAL_PART.test(local) || local.includes("..") || !DOMAIN.test(domain)) return null;
  if (domain.endsWith(".local") || domain === "invite.konnektora.local") return null;
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replace(/\./g, "");
    domain = "gmail.com";
  }
  return `${local}@${domain}`;
}

/** Ülke kodlu E.164 telefon (+905321234567) veya null. */
export function normalizeCampaignPhone(raw?: string | null) {
  const value = raw?.trim().replace(/[\s().-]/g, "").replace(/^00/, "+");
  if (!value) return null;
  return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function campaignRecipientKey(contact: { email?: string | null; phone?: string | null }) {
  const phone = normalizeCampaignPhone(contact.phone);
  if (phone) return { key: digest(`phone:${phone}`), channel: "sms" as const };
  const email = normalizeCampaignEmail(contact.email);
  if (email) return { key: digest(`email:${email}`), channel: "email" as const };
  return null;
}
/** Bir üyenin kendi iletişim bilgilerine karşılık gelen anahtarlar (kendini davet etme ve kayıt eşleştirmesi için). */
export function campaignKeysForUser(user: { email?: string | null; phone?: string | null }) {
  const keys: string[] = [];
  const email = normalizeCampaignEmail(user.email);
  if (email) keys.push(digest(`email:${email}`));
  const phone = normalizeCampaignPhone(user.phone);
  if (phone) keys.push(digest(`phone:${phone}`));
  return keys;
}
export const campaignLinkKey = (userId: string) => digest(`user:${userId}`);

export type CampaignStats = { validInvites: number; signups: number };
export const campaignAudience = (accountType?: string | null) => (accountType === "corporate" ? "corporate" : "individual");

export function tierQualified(tier: CampaignTier, stats: CampaignStats) {
  if (tier.manual) return false;
  return Boolean((tier.minInvites && stats.validInvites >= tier.minInvites) || (tier.minSignups && stats.signups >= tier.minSignups));
}

/** Henüz alınmamış ve eşiği aşılmış otomatik kademeler (hesap türüne göre). */
export function dueCampaignTiers(stats: CampaignStats, accountType: string | null | undefined, granted: Iterable<string>) {
  const done = new Set(granted);
  const audience = campaignAudience(accountType);
  return CAMPAIGN_TIERS.filter((tier) => tier.audience === audience && !tier.manual && !done.has(tier.key) && tierQualified(tier, stats));
}

const planRank = (audience: string, plan?: string | null) => (plan ? Object.keys(defaultPlanCatalog[audience] ?? {}).indexOf(plan) : -1);

/**
 * Hediye paketini mevcut duruma ekler: süre, etkin hediyenin bitişinden (yoksa şimdiden) itibaren eklenir;
 * paket, hediye / etkin hediye / ücretli paket arasında en üst olanıdır (kimsenin paketi düşürülmez).
 */
export function mergeCampaignGift(input: { planGifts: unknown; audience: string; plan: string; months: number; paidPlan?: string | null; now?: number }) {
  const now = input.now ?? Date.now();
  const gifts = { ...((input.planGifts as Record<string, { plan: string; expiresAt: string }> | null) ?? {}) };
  const current = gifts[input.audience];
  const active = current && new Date(current.expiresAt).getTime() > now ? current : null;
  const start = active ? new Date(active.expiresAt).getTime() : now;
  const candidates = [input.plan, active?.plan, input.paidPlan].filter((plan): plan is string => Boolean(plan) && planRank(input.audience, plan) >= 0);
  const plan = candidates.reduce((best, plan) => (planRank(input.audience, plan) > planRank(input.audience, best) ? plan : best), input.plan);
  const gift = { plan, expiresAt: new Date(start + input.months * CAMPAIGN_MONTH_DAYS * 86_400_000).toISOString() };
  gifts[input.audience] = gift;
  return { gifts, gift };
}

export function campaignRewardMessage(planName: string, months: number) {
  return `Tebrikler! ${months} ay süresi boyunca geçerli “${planName}” paketi hediye olarak hesabınıza tanımlanmıştır. Kullanımınızı “Mağaza & Fiyatlar” sayfasından takip edebilirsiniz.`;
}
