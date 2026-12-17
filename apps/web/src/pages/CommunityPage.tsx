import { FollowStar, MemberCompatibility, MemberSignalsProvider } from "../components/MemberSignals";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MemberCard } from "@konnektora/shared";
import { Cake, CalendarCheck, HeartHandshake, Mail, MapPin, MoreVertical, Sparkles, UserRound, Users } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { GuestListAction } from "../components/GuestListAction";
import { GuestListHub } from "../components/GuestListHub";
import { UserIdentityLink, userProfilePath } from "../components/UserIdentityLink";
import { followUser, getUserSession, listBirthdayMembers, listFollowing, listGuestLists, listCommonInterestMembers, listMemberSuggestions, listNewMembers, unfollowUser } from "../lib/api";
import { birthdayHeading, localIsoDate } from "../lib/profileDisplay";
import { useGuestListEntitlement } from "../lib/useGuestListEntitlement";
import { useLanguage } from "../lib/i18n";
import { memberLocationLabel } from "../lib/formats";
import "../styles/nov28-g7.css";

type DirectoryTab = "new" | "popular" | "following" | "guests" | "mutual" | "birthday";
const directoryTabs: DirectoryTab[] = ["new", "popular", "following", "guests", "mutual", "birthday"];

export function CommunityPage() {
  const { language } = useLanguage();
  const tr = language === "tr";
  const client = useQueryClient();
  const user = getUserSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("scope") as DirectoryTab | null;
  const tab: DirectoryTab = requestedTab && directoryTabs.includes(requestedTab) ? requestedTab : "new";
  const setTab = (value: DirectoryTab) => { const next = new URLSearchParams(searchParams); next.set("scope", value); setSearchParams(next); };
  const suggestions = useQuery({ queryKey: ["member-suggestions", user?.id], queryFn: listMemberSuggestions, enabled: Boolean(user) });
  const newMembers = useQuery({ queryKey: ["new-members", user?.id], queryFn: listNewMembers, enabled: Boolean(user) });
  const following = useQuery({ queryKey: ["following", user?.id], queryFn: listFollowing, enabled: Boolean(user) });
  const commonInterests = useQuery({ queryKey: ["member-suggestions", "common-interests", user?.id], queryFn: listCommonInterestMembers, enabled: Boolean(user && tab === "mutual") });
  const today = localIsoDate();
  const birthdays = useQuery({ queryKey: ["member-birthdays", user?.id, today], queryFn: () => listBirthdayMembers(today), enabled: Boolean(user && tab === "birthday") });
  const { canUseGuestLists } = useGuestListEntitlement();
  const accessibleLists = useQuery({ queryKey: ["guest-lists"], queryFn: listGuestLists, enabled: Boolean(user), retry: false });
  const canViewGuestLists = canUseGuestLists || Boolean(accessibleLists.data?.length);
  const birthdayDay = birthdays.data?.todayMembers.length ? "today" : birthdays.data?.tomorrowMembers.length ? "tomorrow" : null;
  const members: MemberCard[] = tab === "new"
    ? newMembers.data ?? []
    : tab === "following"
      ? following.data ?? []
      : tab === "mutual"
        ? commonInterests.data ?? []
        : tab === "birthday"
          ? (birthdayDay === "today" ? birthdays.data?.todayMembers : birthdayDay === "tomorrow" ? birthdays.data?.tomorrowMembers : []) ?? []
          : [...(suggestions.data ?? [])].sort((a, b) => b.followerCount - a.followerCount);
  const pending = tab === "birthday" ? birthdays.isLoading : (tab === "new" && newMembers.isLoading) || (tab === "mutual" && commonInterests.isLoading) || suggestions.isLoading || following.isLoading;
  const toggle = useMutation({
    mutationFn: (member: MemberCard) => member.following ? unfollowUser(member.id) : followUser(member.id),
    onSuccess: async () => { await Promise.all([client.invalidateQueries({ queryKey: ["following"] }), client.invalidateQueries({ queryKey: ["member-suggestions"] }),client.invalidateQueries({ queryKey: ["new-members"] }), client.invalidateQueries({ queryKey: ["member-birthdays"] })]); },
  });

  // 28/11 #61: mobilde yatay kaydırılan sekme satırında seçili sekme görünür alana kaydırılır.
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabsRef.current;
    const active = row?.querySelector<HTMLElement>("button.active");
    if (!row || !active || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = Math.max(0, active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2);
  }, [tab]);

  if (!user) return <div className="page"><section className="feed-state"><h1>{tr ? "Topluluk" : "Community"}</h1><strong>{tr ? "Topluluğu görmek için giriş yap." : "Log in to view the community."}</strong><Link className="primary-action" to="/login">{tr ? "Giriş yap" : "Log in"}</Link></section></div>;
  const tabButton = (value: DirectoryTab, icon: ReactNode, label: string) => <button aria-pressed={tab === value} className={tab === value ? "active" : ""} onClick={() => setTab(value)} type="button">{icon} {label}</button>;
  const memberList = <MemberSignalsProvider ids={members.map(member=>member.id)}><section className="community-grid">{members.map((member) => <article className="community-card" key={member.id}>
      <UserIdentityLink user={member} avatarClassName="post-avatar" showName={false}/>
      <div className="community-card-body"><div className="member-name-line"><FollowStar id={member.id}/><Link to={userProfilePath(member)}><strong>{member.username ? `@${member.username}` : member.name}</strong></Link></div>{tab === "new" && member.createdAt ? <span>{new Intl.RelativeTimeFormat(tr ? "tr" : "en", { numeric: "auto" }).format(Math.ceil((new Date(member.createdAt).getTime() - Date.now()) / 86_400_000), "day")} {tr ? "katıldı" : "joined"}</span> : null}{member.birthDate || member.gender === "female" || member.gender === "male" ? <span>{/* 09/08 #99, 07/11 #44: gizlilik izin veriyorsa yaş ve cinsiyet */}{[member.birthDate ? `${memberAge(member.birthDate)} ${tr ? "yaşında" : "years old"}` : null, member.gender === "female" ? (tr ? "Kadın" : "Female") : member.gender === "male" ? (tr ? "Erkek" : "Male") : null].filter(Boolean).join(", ")}</span> : null}<span><MapPin size={14}/>{memberLocationLabel(member.city, member.country, tr ? "tr" : "en")}</span><span className="community-card-followers">{member.followerCount} {tr ? "takipçi" : "followers"}</span><MemberCompatibility id={member.id} commonTagCount={member.commonTagCount}/></div>
      <div className="community-card-actions">{member.id!==user.id?<><button className={member.following ? "secondary-action" : "primary-action"} disabled={toggle.isPending} onClick={() => toggle.mutate(member)}>{member.following ? (tr ? "Takipte" : "Following") : (tr ? "Takip et" : "Follow")}</button><GuestListAction canUse={canUseGuestLists} target={{ id: member.id, name: member.name, username: member.username, avatarUrl: member.avatarUrl, accountType: member.accountType }}/><details className="action-menu"><summary aria-label={tr ? "Kullanıcı aksiyonları" : "User actions"}><MoreVertical size={18}/></summary><div><Link to={`/messages?peer=${member.id}`}><Mail size={17}/> {tr ? "Mesaj gönder" : "Send message"}</Link></div></details></>:null}</div>
    </article>)}</section></MemberSignalsProvider>;
  return <div className="page community-page">
    <header className="feed-heading"><div><span className="eyebrow">{tr ? "Konnektora topluluğu" : "Konnektora community"}</span><h1>{tr ? "İnsanlar" : "People"}</h1><p>{tr ? "Yeni üyeleri keşfet, takip ettiklerini ve kişisel Guest List'lerini tek yerde yönet." : "Discover new members and manage people you follow and your personal Guest Lists in one place."}</p></div></header>
    {/* 28/11 #61: sekme sırası; "Guest lists" herkese görünür; mobilde soldan sağa kaydırılan tek satır. */}
    <div className="feed-tabs community-tabs" ref={tabsRef} role="tablist">
      {tabButton("following", <UserRound size={17}/>, tr ? "Takip ettiklerim" : "Following")}
      {tabButton("guests", <CalendarCheck size={17}/>, "Guest lists")}
      {tabButton("mutual", <HeartHandshake size={17}/>, tr ? "En uyumlularım" : "Most compatible")}
      {tabButton("popular", <Users size={17}/>, tr ? "Popüler" : "Popular")}
      {tabButton("birthday", <Cake size={17}/>, tr ? "Doğum günü" : "Birthdays")}
      {tabButton("new", <Sparkles size={17}/>, tr ? "Yeni üyeler" : "New members")}
    </div>
    {tab === "guests"
      ? canViewGuestLists || accessibleLists.isLoading
        ? <GuestListHub/>
        : <div className="feed-state"><strong>{tr ? "Guest List erişimi için uygun paket veya paylaşılmış bir liste gerekli." : "An eligible plan or a shared list is required."}</strong><Link className="primary-action" to="/store">{tr ? "Paketleri incele" : "View plans"}</Link></div>
      : pending ? <div className="feed-state">{tr ? "Kişiler yükleniyor…" : "Loading people…"}</div>
      : tab === "birthday"
        ? birthdays.isError
          ? <div className="feed-state"><strong>{tr ? "Doğum günleri şu anda yüklenemedi." : "Birthdays could not be loaded right now."}</strong></div>
          : birthdayDay
            ? <><h2 className="community-birthday-heading">{birthdayHeading(birthdayDay === "today" ? birthdays.data!.today : birthdays.data!.tomorrow, language)} ({birthdayDay === "today" ? (tr ? "Bugün" : "Today") : (tr ? "Yarın" : "Tomorrow")})</h2>{memberList}</>
            : <><div className="feed-state"><strong>{tr ? "Ne bugün, ne de yarın için görebileceğiniz bir doğum günü bulunmamaktadır." : "There are no birthdays you can see for today or tomorrow."}</strong></div></>
      : members.length ? memberList : <div className="feed-state"><strong>{tr ? "Bu listede kullanıcı bulunmuyor." : "No members in this list."}</strong></div>}
  </div>;
}

function memberAge(value: string | Date) {
  const birth = new Date(value);
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  if (now.getMonth() < birth.getMonth() || now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate()) age -= 1;
  return Math.max(0, age);
}
