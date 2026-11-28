import { useMutation, useQuery } from "@tanstack/react-query";
import { Send, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { getUserSession, listFollowing, resolveMediaUrl, sharePrivateMessage } from "../lib/api";
import { RecipientPicker, type RecipientOption } from "./RecipientPicker";

/**
 * 28/11 #43.3: "Paylaş" penceresinin "Özel mesaj gönder" sekmesi. Alıcı alanı Postane "Yeni mesaj" alanıyla aynıdır;
 * gönderim sürerken düğme "Gönderiliyor…" olur, başarıda form temizlenir ve başarı metni gösterilir.
 */
export function ShareMessageForm({ targetType, targetId, language, onShared }: { targetType: string; targetId: string; language: "tr" | "en"; onShared?: () => void }) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const user = getUserSession();
  const [recipient, setRecipient] = useState<RecipientOption | null>(null);
  const [body, setBody] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const following = useQuery({ queryKey: ["following", user?.id], queryFn: listFollowing, enabled: Boolean(user) });
  const send = useMutation({
    mutationFn: () => sharePrivateMessage(recipient!.id, { body: body.trim(), sharedType: targetType, sharedId: targetId }),
    onSuccess: () => {
      setSentTo(recipient!.id);
      setRecipient(null);
      setBody("");
      onShared?.();
    },
  });
  if (!user) return <p className="share-message-login">{t("Özel mesajla paylaşmak için ", "To share in a private message, ")}<Link to="/login">{t("giriş yap", "log in")}</Link>.</p>;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!recipient || send.isPending) return;
    setSentTo(null);
    send.mutate();
  };
  return (
    <form className="share-message-form" onSubmit={submit}>
      {recipient ? (
        <div className="new-conversation-field">
          {t("Kime", "To")}
          <span className="share-message-recipient">
            <span className="message-result-avatar">{recipient.avatarUrl ? <img alt="" src={resolveMediaUrl(recipient.avatarUrl)} /> : (recipient.username ?? recipient.name)[0]}</span>
            <strong>{recipient.username ? `@${recipient.username}` : recipient.name}</strong>
            <button aria-label={t("Alıcıyı değiştir", "Change recipient")} disabled={send.isPending} onClick={() => setRecipient(null)} title={t("Alıcıyı değiştir", "Change recipient")} type="button"><X size={15} /></button>
          </span>
        </div>
      ) : (
        <RecipientPicker
          autoFocus={false}
          excludeIds={[user.id]}
          language={language}
          onSelect={(next) => { setRecipient(next); setSentTo(null); send.reset(); }}
          suggestions={(following.data ?? []).map((item) => ({ id: item.id, name: item.name, username: item.username, avatarUrl: item.avatarUrl ?? null }))}
        />
      )}
      <label className="new-conversation-field share-message-body">
        {t("Mesaj", "Message")}
        <textarea maxLength={5000} onChange={(event) => setBody(event.target.value)} placeholder={t("Buraya paylaşımınıza özel bir mesaj yazabilirsiniz...", "You can write a personal message for your share here...")} rows={3} value={body} />
      </label>
      <button className="primary-action" disabled={!recipient || send.isPending} type="submit">
        <Send size={17} />
        {send.isPending ? t("Gönderiliyor…", "Sending…") : t("Gönder", "Send")}
      </button>
      {sentTo ? <p className="form-success" role="status">{t("İçerik paylaşıldı. İletinize ", "Content shared. You can find your message on the ")}<Link to={`/messages?peer=${sentTo}`}>{t("mesajlarım", "my messages")}</Link>{t(" sayfasından erişebilirsiniz.", " page.")}</p> : null}
      {send.isError ? <p className="form-error" role="alert">{send.error instanceof Error && send.error.message ? send.error.message : t("İçerik paylaşılamadı. Lütfen yeniden deneyin.", "The content could not be shared. Please try again.")}</p> : null}
    </form>
  );
}
