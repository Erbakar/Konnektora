/**
 * 28/11 #31: Kampanyalar sayfası sabitleri. Eşikler API'deki apps/api/src/campaigns/campaign-rules.ts ile aynıdır.
 */
/** Resmî Instagram hesabı (alt bilgi sosyal medya bağlantısıyla aynı). */
export const INSTAGRAM_ACCOUNT_URL = "https://www.instagram.com/konnektora/";
/**
 * YAPILANDIRMA: Kampanya gönderisinin bağlantısı henüz belli değil. Yayından önce VITE_INSTAGRAM_CAMPAIGN_POST_URL ile
 * (ör. https://www.instagram.com/p/XXXX/) ayarlanmalı; ayarlanmadıysa hesap sayfası açılır.
 */
export const INSTAGRAM_CAMPAIGN_POST_URL = (import.meta.env.VITE_INSTAGRAM_CAMPAIGN_POST_URL as string | undefined)?.trim() || INSTAGRAM_ACCOUNT_URL;

export type CampaignTierView = { key: string; plan: string; months: number; minInvites?: number; minSignups?: number };
export const INDIVIDUAL_TIERS: CampaignTierView[] = [
  { key: "individual_premium", plan: "Premium", months: 1, minSignups: 5, minInvites: 25 },
  { key: "individual_platinum", plan: "Platinum", months: 1, minSignups: 10, minInvites: 50 },
];
export const CORPORATE_TIERS: CampaignTierView[] = [
  { key: "corporate_pro", plan: "Pro", months: 1, minInvites: 50 },
  { key: "corporate_venue", plan: "Venue", months: 1, minInvites: 100 },
  { key: "corporate_venue_3m", plan: "Venue", months: 3, minInvites: 250 },
];
export const INSTAGRAM_TIER = "instagram_premium";
export const CAMPAIGN_TIER_LABELS: Record<string, string> = {
  individual_premium: "Bireysel · 1 aylık Premium",
  individual_platinum: "Bireysel · 1 aylık Platinum",
  corporate_pro: "Kurumsal · 1 aylık Pro",
  corporate_venue: "Kurumsal · 1 aylık Venue",
  corporate_venue_3m: "Kurumsal · 3 aylık Venue",
  instagram_premium: "Instagram · 1 aylık Premium",
};
