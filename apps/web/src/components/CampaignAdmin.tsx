import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { findCuratorCandidates, grantInstagramCampaign, listCampaignRewards } from "../lib/api";
import { CAMPAIGN_TIER_LABELS } from "../lib/campaigns";
import { ServiceFeedback } from "./ServiceFeedback";

/** 28/11 #31: Instagram kampanyası elle doğrulanır; Backoffice her bireysel üyeye bir kez 1 aylık Premium tanımlar. */
export function CampaignAdmin() {
  const client = useQueryClient();
  const [query, setQuery] = useState("");
  const [userId, setUserId] = useState("");
  const [note, setNote] = useState("");
  const users = useQuery({ queryKey: ["campaign-users", query], queryFn: () => findCuratorCandidates(query), enabled: query.trim().length >= 2 });
  const rewards = useQuery({ queryKey: ["campaign-rewards"], queryFn: listCampaignRewards });
  const grant = useMutation({
    mutationFn: () => grantInstagramCampaign(userId, note.trim() || undefined),
    onSuccess: async () => { setNote(""); await client.invalidateQueries({ queryKey: ["campaign-rewards"] }); await client.invalidateQueries({ queryKey: ["plan-history"] }); },
  });
  return <section className="finance-panel campaign-admin">
    <h2>Kampanyalar</h2>
    <p>Bireysel ve kurumsal davet kampanyalarının hediyeleri, eşik aşıldığında ve üyenin telefonu SMS ile doğrulandığında otomatik tanımlanır. Instagram kampanyasını (takip, paylaşım ve 5 arkadaş etiketi) ekran görüntülerini kontrol ettikten sonra buradan tanımlayın; her üye bir kez yararlanabilir.</p>
    <form onSubmit={(event) => { event.preventDefault(); if (userId) grant.mutate(); }}>
      <label>Üye ara<input value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label>Üye<select required value={userId} onChange={(event) => setUserId(event.target.value)}><option value="">Seçin</option>{users.data?.map((user) => <option key={user.id} value={user.id}>{user.name} · @{user.username}</option>)}</select></label>
      <label>Not<input maxLength={500} placeholder="Instagram gönderisi / kontrol notu" value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <button disabled={grant.isPending || !userId}>Instagram kampanyası: 1 aylık Premium tanımla</button>
      {grant.isSuccess ? <p role="status">Premium hediyesi tanımlandı ve üyeye bildirim gönderildi.</p> : null}
    </form>
    {grant.error || users.error || rewards.error ? <ServiceFeedback error={grant.error || users.error || rewards.error} title="Kampanya işlemi tamamlanamadı" /> : null}
    <details><summary>Son 100 kampanya hediyesi</summary>{rewards.data?.length ? rewards.data.map((row) => <p key={row.id}>{new Date(row.createdAt).toLocaleString("tr-TR")} · {CAMPAIGN_TIER_LABELS[row.tier] ?? row.tier} · {row.userId}{row.grantedById ? " · Backoffice" : " · otomatik"}</p>) : <p>Henüz kampanya hediyesi yok.</p>}</details>
  </section>;
}
