import { UserCheck, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { useLanguage } from "../lib/i18n";

/**
 * 28/11 #32, #33: Giriş yapmış üye bir davet bağlantısını veya /onboarding sayfasını açtığında Akış'a yönlendirilir
 * ve bu "Zaten üyesiniz" lightbox'ı gösterilir.
 */
export const ALREADY_MEMBER_STATE = { alreadyMember: true } as const;

export function AlreadyMemberDialog() {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const location = useLocation();
  const navigate = useNavigate();
  if (!(location.state as { alreadyMember?: boolean } | null)?.alreadyMember) return null;
  const close = () => navigate(`${location.pathname}${location.search}${location.hash}`, { replace: true, state: null });
  return <div className="dialog-backdrop already-member-backdrop" onMouseDown={close} role="presentation">
    <section aria-describedby="already-member-description" aria-labelledby="already-member-title" aria-modal="true" className="content-dialog already-member-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog">
      <button aria-label={t("Kapat", "Close")} className="passport-close" onClick={close} type="button"><X size={20}/></button>
      <span className="already-member-icon" aria-hidden="true"><UserCheck size={26}/></span>
      <h2 id="already-member-title">{t("Zaten üyesiniz", "You are already a member")}</h2>
      <p id="already-member-description">{t("Konnektora hesabınızla zaten giriş yaptınız. Sizi akışınıza yönlendirdik; topluluğunuzdaki yenilikleri keşfetmeye devam edebilirsiniz.", "You are already signed in to your Konnektora account. We took you to your feed so you can keep discovering what’s new in your community.")}</p>
      <div className="already-member-actions"><button className="primary-action" onClick={close} type="button">{t("Tamam", "OK")}</button></div>
    </section>
  </div>;
}
