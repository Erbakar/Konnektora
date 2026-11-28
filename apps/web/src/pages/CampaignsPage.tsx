import { useQuery } from "@tanstack/react-query";
import { Building2, Check, Gift, Instagram, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { getCampaignProgress, getUserSession, type CampaignProgress } from "../lib/api";
import { CORPORATE_TIERS, INDIVIDUAL_TIERS, INSTAGRAM_ACCOUNT_URL, INSTAGRAM_CAMPAIGN_POST_URL, INSTAGRAM_TIER, type CampaignTierView } from "../lib/campaigns";
import { useLanguage } from "../lib/i18n";

/** 28/11 #31: Kampanyalar sayfası — 3 kampanya yan yana (mobilde alt alta); giriş yapan üyeye kendi ilerlemesi gösterilir. */
export function CampaignsPage() {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const user = getUserSession();
  const progress = useQuery({ queryKey: ["campaign-progress", user?.id], queryFn: getCampaignProgress, enabled: Boolean(user) });
  const data = progress.data;
  const earned = new Set(data?.rewards.map((reward) => reward.tier) ?? []);
  const inviteLink = <Link className="rich-text-link" to="/contacts">{t("Arkadaşlarını bul & davet et", "Find & invite your friends")}</Link>;
  const tierLine = (tier: CampaignTierView) => {
    const reward = t(`${tier.months} aylık ${tier.plan}`, `${tier.months}-month ${tier.plan}`);
    const condition = tier.minSignups
      ? t(`${tier.minSignups === 10 ? "10+" : tier.minSignups} üyelikle sonuçlanan davet veya ${tier.minInvites} geçerli eşsiz davet`, `${tier.minSignups === 10 ? "10+" : tier.minSignups} invitations that turn into sign-ups or ${tier.minInvites} valid unique invitations`)
      : t(`${tier.minInvites === 250 ? "250+" : tier.minInvites} eşsiz davet`, `${tier.minInvites === 250 ? "250+" : tier.minInvites} unique invitations`);
    return <li key={tier.key} className={earned.has(tier.key) ? "is-earned" : undefined}><Check size={16} aria-hidden="true"/><span><strong>{reward}</strong> · {condition}{earned.has(tier.key) ? <em> — {t("Kazandın!", "Earned!")}</em> : null}</span></li>;
  };
  return <div className="page campaigns-page">
    <header>
      <span className="eyebrow">Konnektora</span>
      <h1>{t("Kampanyalar", "Campaigns")}</h1>
      <p>{t("Konnektora’yı birlikte büyütelim! Sevdiklerini topluluğa davet et, hediye paketlerin keyfini çıkar.", "Let’s grow Konnektora together! Invite the people you love and enjoy gift plans.")}</p>
    </header>
    {user && data && !data.phoneVerified ? <p className="campaigns-notice" role="status"><ShieldCheck size={18} aria-hidden="true"/><span>{t("Hediyelerinin hesabına tanımlanabilmesi için telefon numaranı SMS ile doğrulaman gerekiyor.", "Verify your phone number by SMS so gifts can be added to your account.")} <Link className="rich-text-link" to="/settings/account">{t("Telefonunu doğrula", "Verify your phone")}</Link></span></p> : null}
    <section className="campaigns-grid" aria-label={t("Kampanyalar", "Campaigns")}>
      <CampaignPanel icon={<Gift size={26}/>} title={t("Bireysel paket hediye fırsatı", "Individual plan gift")} progress={data?.accountType === "individual" ? data : undefined} language={language}>
        <p>{t("Arkadaşların Konnektora’da seni bekliyor! ", "Your friends are waiting for you on Konnektora! ")}{inviteLink}{t(" sayfasından ya da etkinlik ve mekân sayfalarındaki “Etkinliğe davet” ve “Mekâna davet” bölümlerinden bağlantılarını e-posta adresi veya telefon numarasıyla Konnektora’ya davet et; Premium ya da Platinum ayrıcalıkları hediyemiz olsun.", " page, or the “Invite to event” and “Invite to place” sections on event and place pages, invite your contacts to Konnektora by email or phone — Premium or Platinum perks are on us.")}</p>
        <ul>{INDIVIDUAL_TIERS.map(tierLine)}</ul>
      </CampaignPanel>
      <CampaignPanel icon={<Building2 size={26}/>} title={t("Kurumsal paket hediye fırsatı", "Business plan gift")} progress={data?.accountType === "corporate" ? data : undefined} language={language}>
        <p>{t("Markanı topluluğunla buluştur! ", "Bring your brand together with your community! ")}{inviteLink}{t(" sayfasından ya da “Etkinliğe davet” ve “Mekâna davet” bölümlerinden geçerli bağlantılarını e-posta adresi veya telefon numarasıyla Konnektora’ya davet eden kurumsal üyelerimize Pro ve Venue paketleri hediye.", " page, or the “Invite to event” and “Invite to place” sections, invite your valid contacts to Konnektora by email or phone and receive Pro and Venue plans as a gift.")}</p>
        <ul>{CORPORATE_TIERS.map(tierLine)}</ul>
      </CampaignPanel>
      <CampaignPanel icon={<Instagram size={26}/>} title={t("Instagram hesabımızı takip et", "Follow us on Instagram")} language={language}>
        <p><a className="rich-text-link" href={INSTAGRAM_ACCOUNT_URL} rel="noreferrer" target="_blank">{t("Instagram hesabımızı", "Follow our Instagram account")}</a>{t(" takip et, ", ", repost ")}<a className="rich-text-link" href={INSTAGRAM_CAMPAIGN_POST_URL} rel="noreferrer" target="_blank">{t("bu gönderiyi", "this post")}</a>{t(" yeniden paylaş ve gönderilerimizden birinin altına yorum olarak en az 5 arkadaşını etiketle. Ekran görüntülerini ve Konnektora kullanıcı adını Instagram’dan bize gönder; 1 aylık Premium hediyen hesabına tanımlansın!", " and tag at least 5 friends in a comment under any of our posts. Send us the screenshots and your Konnektora username on Instagram, and a 1-month Premium plan is yours!")}</p>
        <p>{t("Dilersen gönderimizi yeniden paylaşmak yerine kendi gönderini ya da hikâyeni de paylaşabilirsin.", "Prefer not to repost? You can share your own post or story instead.")}</p>
        <ul><li className={earned.has(INSTAGRAM_TIER) ? "is-earned" : undefined}><Check size={16} aria-hidden="true"/><span><strong>{t("1 aylık Premium", "1-month Premium")}</strong> · {t("bireysel üyeler için", "for individual members")}{earned.has(INSTAGRAM_TIER) ? <em> — {t("Kazandın!", "Earned!")}</em> : null}</span></li></ul>
      </CampaignPanel>
    </section>
    <section className="campaigns-terms" aria-label={t("Kampanya koşulları", "Campaign terms")}>
      <h2>{t("Kampanya koşulları", "Campaign terms")}</h2>
      <ul>
        <li>{t("Geçerli davet; henüz Konnektora üyesi olmayan birine, geçerli bir e-posta adresi veya ülke kodlu telefon numarasıyla gönderilen davettir. Aynı kişiye gönderilen davetler bir kez sayılır.", "A valid invitation is sent to someone who is not yet a Konnektora member, using a valid email address or a phone number with country code. Repeated invitations to the same person count once.")}</li>
        <li>{t("“+” gibi takma ad içeren e-posta adresleri (ör. ad+1@ornek.com) ve aynı adresin farklı yazımları davet sayısına eklenmez.", "Email aliases such as name+1@example.com and different spellings of the same address are not counted.")}</li>
        <li>{t("Üyelikle sonuçlanan davet; davet ettiğin kişinin üye olup telefon numarasını SMS ile doğrulamasıdır.", "An invitation turns into a sign-up when the person you invited joins and verifies their phone number by SMS.")}</li>
        <li>{t("Hediye paketin tanımlanması için telefon numaranı SMS ile doğrulamış olman gerekir. Her kampanya kademesinden bir kez yararlanabilirsin.", "Your phone number must be verified by SMS before a gift plan is added. Each campaign tier can be used once.")}</li>
        <li>{t("Paketin otomatik tanımlanır ve sana bildirim gelir; kullanımını ", "Your plan is added automatically and you are notified; follow your usage on the ")}<Link className="rich-text-link" to="/store">{t("Mağaza & Fiyatlar", "Store & Pricing")}</Link>{t(" sayfasından takip edebilirsin. Birden fazla hediye kazanırsan süreler art arda eklenir ve mevcut paketin hiçbir zaman düşürülmez.", " page. Multiple gifts are added back to back and your current plan is never downgraded.")}</li>
      </ul>
    </section>
  </div>;
}

function CampaignPanel({ icon, title, children, progress, language }: { icon: ReactNode; title: string; children: ReactNode; progress?: CampaignProgress; language: string }) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  return <article className="campaign-panel">
    <span className="campaign-panel-icon" aria-hidden="true">{icon}</span>
    <h2>{title}</h2>
    {children}
    {progress ? <p className="campaign-progress" role="status">{t("Senin ilerlemen", "Your progress")}: <strong>{progress.validInvites}</strong> {t("geçerli eşsiz davet", "valid unique invitations")}{progress.accountType === "individual" ? <> · <strong>{progress.signups}</strong> {t("üyelikle sonuçlanan davet", "sign-ups")}</> : null}</p> : null}
  </article>;
}
