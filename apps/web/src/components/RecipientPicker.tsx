import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { resolveMediaUrl, searchDiscovery } from "../lib/api";

export type RecipientOption = { id: string; name: string; username?: string | null; avatarUrl?: string | null };

/**
 * Postane "Yeni mesaj" alıcı alanı (23/11 #62.1). 28/11 #43: Paylaş penceresinin "Özel mesaj gönder" sekmesi de
 * aynı alanı kullanır: kullanıcı adı / ad soyad araması, 2 karakterden sonra üye sonuçları, odakta takip edilenler.
 */
export function RecipientPicker({ language, suggestions, onSelect, excludeIds = [], autoFocus = true, inputId }: {
  language: "tr" | "en";
  suggestions: RecipientOption[];
  onSelect: (recipient: RecipientOption) => void;
  excludeIds?: string[];
  autoFocus?: boolean;
  inputId?: string;
}) {
  const t = (tr: string, en: string) => (language === "tr" ? tr : en);
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const results = useQuery({
    queryKey: ["message-recipient-search", query],
    queryFn: () => searchDiscovery(query),
    enabled: query.trim().length >= 2,
  });
  const users = (results.data?.items ?? []).filter((item) => item.kind === "user" && !excludeIds.includes(item.id));
  const pick = (recipient: RecipientOption) => { setQuery(""); onSelect(recipient); };
  return (
    <>
      <label className="new-conversation-field">
        {t("Kime", "To")}
        <input
          autoFocus={autoFocus}
          id={inputId}
          value={query}
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 150)}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("Kullanıcı adı veya ad soyad yazarak seç", "Type a username or full name to select")}
        />
      </label>
      {query.trim().length >= 2 ? (
        <div className="message-search-results">
          {users.map((item) => (
            <button className="message-user-result" key={item.id} onClick={() => pick({ id: item.id, name: item.title, username: item.title.startsWith("@") ? item.title.slice(1) : null, avatarUrl: item.imageUrl ?? null })} type="button">
              <span className="message-result-avatar">
                {item.imageUrl ? <img alt="" src={resolveMediaUrl(item.imageUrl)} /> : item.title[0]}
              </span>
              <span><strong>{item.title}</strong><small>{item.subtitle}</small></span>
            </button>
          ))}
          {!results.isLoading && !users.length ? <small>{t("Kullanıcı bulunamadı.", "No member found.")}</small> : null}
        </div>
      ) : focused || !query ? (
        <div className="message-search-results">
          <small>{t("Takip ettiklerin", "People you follow")}</small>
          {suggestions.filter((member) => !excludeIds.includes(member.id)).slice(0, 8).map((member) => (
            <button className="message-user-result" key={member.id} onClick={() => pick(member)} type="button">
              <span className="message-result-avatar">
                {member.avatarUrl ? <img alt="" src={resolveMediaUrl(member.avatarUrl)} /> : member.name[0]}
              </span>
              <span><strong>{member.username ? `@${member.username}` : member.name}</strong></span>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
