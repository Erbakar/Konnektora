import { FollowStar } from "../components/MemberSignals";
import { MediaViewer } from "../components/MediaAlbum";
import { VideoPlayOverlay } from "../components/VideoPlayOverlay";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck,
  Building2,
  Briefcase,
  FileText,
  Ban,
  CalendarDays,
  BarChart3,
  Bell,
  Flag,
  Globe2,
  Heart,
  Mail,
  MapPin,
  MessageCircle,
  MoreVertical,
  Settings,
  Share2,
  Tag,
  ThumbsDown,
  UserCheck,
  Plus,
  UserPlus,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { userProfilePath } from "../components/UserIdentityLink";
import { profileDocumentTitle, useDocumentTitle } from "../lib/useDocumentTitle";
import { DiscoveryCard } from "../components/DiscoveryCard";
import { NotificationDialog, ShareDialog } from "../components/ContentDialogs";
import { GuestListAction } from "../components/GuestListAction";
import { ReportDialog } from "../components/ReportDialog";
import {
  createBlock,
  createUserTag,
  createProfileTagSuggestion,
  decideProfileTagSuggestion,
  followUser,
  getPublicProfile,
  getPublicProfileById,
  recordContentAction,
  recordContentView,
  getContentNotification,
  getUserSession,
  listProfileTagSuggestions,
  removeBlock,
  setContentNotification,
  unfollowUser,
  resolveMediaUrl,
  getProfileAffinities,
  listTags,
  updateProfileAffinities,
  uploadProfileMedia,
  makeProfilePicture,
  deleteProfileMedia,
} from "../lib/api";
import { businessLabel, companyTypes } from "../lib/businessLabels";
import { ThinkingIcon } from "../components/ThinkingIcon";
import { getServiceErrorMessage } from "../lib/serviceErrors";
import { useLanguage } from "../lib/i18n";
import { profileInstagramCaption } from "../lib/shareCaptions";
import { useGuestListEntitlement } from "../lib/useGuestListEntitlement";
import { defaultEventTab } from "../lib/defaultEventTab";
import { displayWebsite } from "../lib/formats";
import { isBirthdayToday, mergeProfileTags } from "../lib/profileDisplay";
import "../styles/nov28-g7.css";
import { useMediaUrlIndex } from "../lib/mediaUrl";

function ageFrom(value: string | Date) {
  const birth = new Date(value);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  if (
    today.getMonth() < birth.getMonth() ||
    (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())
  )
    age -= 1;
  return Math.max(0, age);
}

function publicUsername(username: string | null | undefined) {
  return username &&
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      username,
    )
    ? username
    : null;
}

function SentimentIcon({ sentiment }: { sentiment: "like" | "ok" | "dislike" }) {
  const Icon = sentiment === "like" ? Heart : sentiment === "dislike" ? ThumbsDown : ThinkingIcon;
  return <Icon aria-hidden={true} data-sentiment-icon={sentiment} size={17} />;
}

export function PublicProfilePage() {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => language === "tr" ? tr : en;
  const { username = "", userId = "" } = useParams();
  const location = useLocation();
  const user = getUserSession();
  const queryClient = useQueryClient();
  const [reportOpen, setReportOpen] = useState(false);
  const [reportMediaId, setReportMediaId] = useState<string | null>(null);
  const [privacyNotice, setPrivacyNotice] = useState(false);
  const [birthdayNotice, setBirthdayNotice] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [selectedTagId, setSelectedTagId] = useState("");
  const [tagName, setTagName] = useState("");
  const [addedTagCount, setAddedTagCount] = useState(0);
  const [addedTagNames, setAddedTagNames] = useState<string[]>([]);
  const [selectedSentiment, setSelectedSentiment] = useState<
    "like" | "ok" | "dislike"
  >("like");
  const [chosenProfileEventTab, setProfileEventTab] = useState<
    "future" | "past" | "organizer" | null
  >(null);
  const [profilePlaceTab, setProfilePlaceTab] = useState<"all" | "organizer">(
    "all",
  );
  const profileQuery = useQuery({
    queryKey: ["public-profile", username || userId, user?.id],
    queryFn: () =>
      userId ? getPublicProfileById(userId) : getPublicProfile(username),
    enabled: Boolean(username || userId),
  });
  const profile = profileQuery.data;
  // 15/12 #5: açık medya adres çubuğunda (?media=<id>) tutulur.
  const [galleryIndex, setGalleryIndex] = useMediaUrlIndex(profile?.media);
  useEffect(() => {
    if (profile?.id) void recordContentView("user", profile.id);
  }, [profile?.id]);
  // 26/11 #120: başka bir profile geçince sekme seçimi sıfırlanır; varsayılan yeniden hesaplanır.
  useEffect(() => { setProfileEventTab(null); }, [username, userId]);

  useEffect(() => {
    if (profile?.id && (profile.city || profile.country || profile.address || profile.district)) void recordContentAction("user", profile.id, "location_view");
  }, [profile?.address, profile?.city, profile?.country, profile?.district, profile?.id]);
  const notification = useQuery({
    queryKey: ["content-notification", "user", profile?.id],
    queryFn: () => getContentNotification("user", profile!.id),
    enabled: Boolean(user && profile && !profile.relationship.isSelf),
  });
  const { canUseGuestLists } = useGuestListEntitlement();
  const allTags = useQuery({
    queryKey: ["tags", "profile-dialog"],
    queryFn: () => listTags(),
    enabled: tagDialogOpen,
  });
  const ownAffinities = useQuery({
    queryKey: ["profile-affinities", user?.id, "profile-dialog"],
    queryFn: getProfileAffinities,
    enabled: Boolean(user && profile?.relationship.isSelf && tagDialogOpen),
  });
  const tagSuggestions = useQuery({
    queryKey: ["profile-tag-suggestions", user?.id],
    queryFn: listProfileTagSuggestions,
    enabled: Boolean(user),
  });
  const notificationMutation = useMutation({
    mutationFn: () =>
      setContentNotification("user", profile!.id, !notification.data?.enabled),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ["content-notification", "user", profile?.id],
      });
      setNotificationOpen(false);
    },
  });
  const addTagMutation = useMutation({
    mutationFn: async () => {
      let tagId = selectedTagId;
      if (!tagId) {
        const existing = allTags.data?.find(
          (tag) =>
            tag.name.toLocaleLowerCase("tr-TR") ===
            tagName.trim().toLocaleLowerCase("tr-TR"),
        );
        tagId =
          existing?.id ?? (await createUserTag({ name: tagName.trim() })).id;
      }
      if (profile!.relationship.isSelf)
        return updateProfileAffinities([
          ...(ownAffinities.data ?? [])
            .filter((item) => item.tag.id !== tagId)
            .map((item) => ({ tagId: item.tag.id, sentiment: item.sentiment })),
          { tagId, sentiment: selectedSentiment },
        ]);
      // 23/11 #67: profile zaten yapışık etiket için doğru mesaj.
      if (profile!.interests.some((interest) => interest.tag.id === tagId)) throw new Error(t("Bu etiket zaten profile yapışık.", "This tag is already on the profile."));
      return createProfileTagSuggestion(profile!.id, {
        tagId,
        sentiment: selectedSentiment,
      });
    },
    onSuccess: async () => {
      const addedName = tagName.trim();
      setSelectedTagId("");
      setTagName("");
      setAddedTagCount((count) => count + 1);
      if (addedName) setAddedTagNames((names) => [...new Set([...names, addedName])]);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["public-profile"] }),
        queryClient.invalidateQueries({ queryKey: ["profile-affinities"] }),
        queryClient.invalidateQueries({
          queryKey: ["profile-tag-suggestions"],
        }),
        queryClient.invalidateQueries({ queryKey: ["tags"] }),
      ]);
    },
  });
  const decideTagMutation = useMutation({
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: "accept" | "decline" | "cancel";
    }) => decideProfileTagSuggestion(id, action),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["profile-tag-suggestions"],
        }),
        queryClient.invalidateQueries({ queryKey: ["public-profile"] }),
      ]);
    },
  });
  const followMutation = useMutation({
    mutationFn: () =>
      profile?.relationship.following
        ? unfollowUser(profile.id)
        : followUser(profile!.id),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["public-profile"] }), queryClient.invalidateQueries({ queryKey: ["following"] }), queryClient.invalidateQueries({ queryKey: ["member-compatibility"] })]);
    },
  });
  const blockMutation = useMutation({
    mutationFn: () => profile!.relationship.blockedByViewer
      ? removeBlock("user", profile!.id)
      : createBlock("user", profile!.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["public-profile"] });
    },
  });
  // 28/11 #49: "İsim Soyisim (@kullanıcı) | Konnektora", ad gizliyse "@kullanıcı | Konnektora", kurumsalda marka adı.
  useDocumentTitle(profile ? profileDocumentTitle(profile) : null);
  // 28/11 #56: eski "/users/id/<id>" adresi kullanıcı adı varsa dostça "/users/<kullanıcı adı>" adresine yönlenir.
  if (userId && profile && publicUsername(profile.username))
    return <Navigate replace to={`${userProfilePath(profile)}${location.search}${location.hash}`}/>;
  if (profileQuery.isLoading)
    return (
      <section className="page route-loading" role="status">
        {t("Profil yükleniyor…", "Loading profile…")}
      </section>
    );
  if (!profile)
    return (
      <section className="page empty-state">
        <h1>{t("Profil bulunamadı", "Profile not found")}</h1>
        <p>{t("Bu kullanıcı mevcut değil, aktif değil veya görüntülenemiyor.", "This user does not exist, is inactive or cannot be viewed.")}</p>
        <Link className="primary-action" to="/search">
          {t("Aramaya dön", "Back to search")}
        </Link>
      </section>
    );
  // 26/11 #120: "Güncel" boş ama "Geçmiş" doluysa açılışta "Geçmiş" sekmesi seçili gelir.
  const profileEventTab = chosenProfileEventTab ?? defaultEventTab(profile.events, (item) => isProfileEventFinished(item) === true);
  const profilePhoto =
    profile.media.find(
      (item) => item.isProfilePicture && item.type === "image",
    ) ?? profile.media.find((item) => item.type === "image");
  const profilePhotoIndex = profilePhoto
    ? profile.media.findIndex((item) => item.id === profilePhoto.id)
    : profile.media.length
      ? 0
      : null;
  const addedTagNameSet = new Set(addedTagNames.map((name) => name.toLocaleLowerCase("tr-TR")));
  const relevantCategoryIds = new Set([
    ...profile.interests.map((interest) => interest.tag.categoryId),
    ...(allTags.data ?? [])
      .filter((tag) => addedTagNameSet.has(tag.name.toLocaleLowerCase("tr-TR")))
      .map((tag) => tag.categoryId),
  ].filter(Boolean));
  const smartTagSuggestions = (allTags.data ?? [])
    .filter((tag) => !profile.interests.some((interest) => interest.tag.id === tag.id))
    .filter((tag) => !addedTagNameSet.has(tag.name.toLocaleLowerCase("tr-TR")))
    .filter((tag) => !(tagSuggestions.data ?? []).some((suggestion) => suggestion.targetUserId === profile.id && suggestion.tagId === tag.id))
    .sort((a, b) => {
      const categoryDifference = Number(relevantCategoryIds.has(b.categoryId)) - Number(relevantCategoryIds.has(a.categoryId));
      return categoryDifference || b.usageCount - a.usageCount || a.name.localeCompare(b.name, language);
    })
    .slice(0, 12);

  return (
    <section className="page public-profile-page">
      <header className="public-profile-hero">
        <button
          aria-label={t("Medya galerisini aç", "Open media gallery")}
          className="public-profile-avatar"
          onClick={() => setGalleryIndex(profilePhotoIndex)}
          type="button"
        >
          {profilePhoto ? (
            <img
              alt={t(`${profile.name} profil fotoğrafı`, `${profile.name} profile picture`)}
              src={resolveMediaUrl(profilePhoto.url)}
            />
          ) : (
            profile.name.slice(0, 1).toUpperCase()
          )}
        </button>
        {profile.media.length > 1 ? (
          <div className="profile-media-thumbnails">
            {profile.media
              .filter((item) => item.id !== profilePhoto?.id)
              .slice(0, 3)
              .map((media, index, shown) => (
                <button
                  key={media.id}
                  onClick={() =>
                    setGalleryIndex(
                      profile.media.findIndex((item) => item.id === media.id),
                    )
                  }
                  type="button"
                >
                  {media.type === "video" ? (
                    <><video muted preload="metadata" src={resolveMediaUrl(media.url)} /><VideoPlayOverlay label={t("Video", "Video")} /></>
                  ) : (
                    <img alt="" src={resolveMediaUrl(media.url)} />
                  )}{" "}
                  {index === shown.length - 1 &&
                  profile.media.length - 1 > shown.length ? (
                    <span>+{profile.media.length - 1 - shown.length}</span>
                  ) : null}
                </button>
              ))}
          </div>
        ) : null}
        <div className="public-profile-heading">
          <span className="eyebrow">
            {/* 23/11 #11: aktif küratörlerde "Resmi şehir küratörü" */}
            {profile.systemRole === "curator"
              ? t("RESMİ ŞEHİR KÜRATÖRÜ", "OFFICIAL CITY CURATOR")
              : profile.accountType === "corporate"
              ? t("Kurumsal üye", "Business member")
              : t("Konnektora üyesi", "Konnektora member")}
          </span>
          <h1 className="member-name-line">
            <FollowStar id={profile.id} ariaLabel={t("Profil takip yıldızı", "Profile follow star")}/>
            <span className="profile-heading-name">{publicUsername(profile.username) ? `@${publicUsername(profile.username)}` : profile.name}</span>
            {profile.verified ? (
              <BadgeCheck
                aria-label={t("Doğrulanmış profil", "Verified profile")}
                className="verified-badge"
                size={25}
              />
            ) : null}
          </h1>
          {profile.accountType === "corporate" && profile.companyName ? (
            // Kurumsal üyede işletme adı, kişisel ad gizli olsa da kullanıcı adının altında gösterilir (07/11 #28).
            <small className="profile-business-name">{profile.companyName}</small>
          ) : publicUsername(profile.username) ? (
            <small>{profile.name !== profile.username ? profile.name : null}</small>
          ) : (
            <strong>{profile.name}</strong>
          )}
          <div className="profile-metrics">
            <button
              aria-expanded={privacyNotice}
              className={privacyNotice ? "tooltip-open" : undefined}
              data-tooltip={t("Kimin kimi takip ettiğini kimse göremez.", "Nobody can see who follows whom.")}
              onBlur={() => setPrivacyNotice(false)}
              onClick={() => setPrivacyNotice((open) => !open)}
              title={t("Kimin kimi takip ettiğini kimse göremez.", "Nobody can see who follows whom.")}
              type="button"
            >
              <b>{profile.followerCount}</b> {t("takipçi", "followers")}
            </button>
            {profile.relationship.isSelf ? (
              <Link to="/community?scope=following">
                <b>{profile.followingCount}</b> {t("takip", "following")}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="public-profile-actions">
          {profile.relationship.isSelf ? (
            <Link className="primary-action" to="/settings">
              {t("Profili düzenle", "Edit profile")}
            </Link>
          ) : user ? (
            <>
              {!profile.relationship.blockedByViewer ? <button
                className={
                  profile.relationship.following
                    ? "secondary-action"
                    : "primary-action"
                }
                disabled={followMutation.isPending}
                onClick={() => followMutation.mutate()}
                type="button"
              >
                {profile.relationship.following ? (
                  <UserCheck size={18} />
                ) : (
                  <UserPlus size={18} />
                )}
                {profile.relationship.following ? t("Takipte", "Following") : t("Takip et", "Follow")}
              </button> : null}
              {profile.relationship.canMessage ? (
                <Link
                  className="secondary-action"
                  to={`/messages?peer=${profile.id}`}
                >
                  <Mail size={18} /> {t("Mesaj", "Message")}
                </Link>
              ) : null}
              <details className="action-menu profile-actions-menu">
                <summary aria-label={t("Profil aksiyonları", "Profile actions")} role="button">
                  <MoreVertical size={20} />
                </summary>
                <div>
                  <button onClick={() => setShareOpen(true)} type="button">
                    <Share2 size={18} /> {t("Paylaş", "Share")}
                  </button>
                  {!profile.relationship.blockedByViewer ? <button onClick={() => setNotificationOpen(true)} type="button">
                    <Bell size={18} />
                    {notification.data?.enabled
                      ? t("Bildirimleri kapat", "Turn off notifications")
                      : t("Bildirim ayarla", "Set a notification")}
                  </button> : null}
                  <Link to={`/stats/user/${profile.id}?${new URLSearchParams({ name: publicUsername(profile.username) ? profile.username! : profile.name, back: publicUsername(profile.username) ? `/users/${encodeURIComponent(profile.username!)}` : `/users/id/${profile.id}` })}`}>
                    <BarChart3 size={18} />
                    {t("Etkileşim istatistikleri", "Interaction statistics")}
                  </Link>
                  {!profile.relationship.blockedByViewer ? <GuestListAction canUse={canUseGuestLists} className="" target={{ id: profile.id, name: profile.name, username: profile.username, avatarUrl: profile.media[0]?.url ?? null, accountType: profile.accountType, role: profile.systemRole, plan: profile.plan }}/> : null}
                  <button
                    onClick={() => setReportOpen((open) => !open)}
                    type="button"
                  >
                    <Flag size={18} /> {t("Kullanıcıyı raporla", "Report user")}
                  </button>
                  <button
                    className="danger"
                    disabled={blockMutation.isPending}
                    onClick={() => blockMutation.mutate()}
                    type="button"
                  >
                    <Ban size={18} /> {profile.relationship.blockedByViewer
                      ? t("Engeli kaldır", "Unblock user")
                      : t("Kullanıcıyı engelle", "Block user")}
                  </button>
                </div>
              </details>
            </>
          ) : (
            <Link className="primary-action" to="/login">
              {t("Takip etmek için giriş yap", "Log in to follow")}
            </Link>
          )}
          {profile.relationship.isSelf ? (
            <details className="action-menu profile-actions-menu">
              <summary aria-label={t("Profil ayarları", "Profile settings")} role="button">
                <MoreVertical size={20} />
              </summary>
              <div>
                <Link to={`/stats/user/${profile.id}?${new URLSearchParams({ name: publicUsername(profile.username) ? profile.username! : profile.name, back: publicUsername(profile.username) ? `/users/${encodeURIComponent(profile.username!)}` : `/users/id/${profile.id}` })}`}>
                  <BarChart3 size={18}/> {t("Etkileşim istatistikleri", "Interaction statistics")}
                </Link>
                <Link to="/settings">
                  <Settings size={18} /> {t("Ayarlar", "Settings")}
                </Link>
                <button onClick={() => setShareOpen(true)} type="button">
                  <Share2 size={18} /> {t("Paylaş", "Share")}
                </button>
              </div>
            </details>
          ) : null}
        </div>
        <div className="profile-sidebar-facts" aria-label={t("Profil bilgileri", "Profile information")}>
          {profile.accountType === "individual" && (profile.birthDate || profile.gender === "female" || profile.gender === "male") ? (
            /* 07/11 #44: yaşın ardından (yetki varsa) cinsiyet; "Belirtmek istemiyorum" seçilmişse gösterilmez. */
            <span className="profile-demographics">{/* 28/11 #62: ziyaretçi yaşı görebiliyorsa ve bugün doğum günüyse 🎂 + siyah tooltip. */}{isBirthdayToday(profile.birthDate) ? <button aria-expanded={birthdayNotice} aria-label={t("Bugün doğum günü.", "It's their birthday today.")} className={`profile-birthday${birthdayNotice ? " tooltip-open" : ""}`} data-tooltip={t("Bugün doğum günü.", "It's their birthday today.")} onBlur={() => setBirthdayNotice(false)} onClick={() => setBirthdayNotice((open) => !open)} type="button">🎂</button> : null}{[profile.birthDate ? t(`${ageFrom(profile.birthDate)} yaşında`, `${ageFrom(profile.birthDate)} years old`) : null, profile.gender === "female" ? t("Kadın", "Female") : profile.gender === "male" ? t("Erkek", "Male") : null].filter(Boolean).join(", ")}</span>
          ) : null}
          {(profile.accountType === "individual" || (!profile.address && !profile.district)) && (profile.city || profile.country) ? (
            <span>
              <MapPin size={15} />{" "}
              {[profile.city, profile.region, profile.country].filter(Boolean).filter((value,index,all)=>all.indexOf(value)===index).join(", ")}
            </span>
          ) : null}
          {profile.accountType === "corporate" ? (
            <>
              {profile.tradeName ? (
                <span>
                  <FileText aria-label={t("Ticari unvan", "Registered name")} size={16}/> {profile.tradeName}
                </span>
              ) : null}
              {profile.companyType ? (
                <span>
                  <Building2 aria-label={t("Şirket türü", "Company type")} size={16}/> {businessLabel(profile.companyType, language, companyTypes)}
                </span>
              ) : null}
              {profile.businessCategory ? (
                <span>
                  <Briefcase aria-label={t("Kategori", "Category")} size={16}/> {businessLabel(profile.businessCategory, language)}
                </span>
              ) : null}
              {profile.address || profile.district ? (
                <span>
                  <strong>{t("Adres:", "Address:")}</strong>{" "}
                  {[
                    profile.address,
                    profile.district,
                    profile.city,
                    profile.country,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              ) : null}
            </>
          ) : null}
          {/* 28/11 #53 #54: 1–4 web sitesi, her birinin solunda dünya ikonu; görünen adres kısaltılır, href aynen kalır. */}
          {(profile.websites?.length ? profile.websites : profile.website ? [profile.website] : []).map((website) => (
            <a className="profile-website-link" href={website} key={website} onClick={() => void recordContentAction("user", profile.id, "website_click")} rel="noreferrer" target="_blank" title={website}>
              <Globe2 aria-hidden={true} size={16} /> <span>{displayWebsite(website)}</span>
            </a>
          ))}
        </div>
      </header>
      <ReportDialog open={Boolean(reportMediaId)} onClose={() => setReportMediaId(null)} targetType="media" targetId={reportMediaId ?? ""}/>
      <NotificationDialog
        open={notificationOpen}
        onClose={() => setNotificationOpen(false)}
        enabled={Boolean(notification.data?.enabled)}
        pending={notificationMutation.isPending}
        onConfirm={() => notificationMutation.mutate()}
        title={profile.name}
      />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        targetId={profile.id}
        targetType="user"
        title={profile.name}
        text={[`🤡 ${publicUsername(profile.username) ? `@${profile.username}` : profile.name}`, [profile.city, profile.country].filter(Boolean).join(" · "), profile.interests.filter((interest) => interest.sentiment === "like").slice(0, 10).map((interest) => `#${interest.tag.name}`).join(" "), `✨ ${profile.followerCount} ${t("üye takip ediyor", "members follow")}`, t("Seni bağlayan ortak noktaları bul.", "Find what connects you."), t("🌎 Konnektora’da profili gör →", "🌎 View page on Konnektora →")].filter(Boolean).join("\n")}
        instagramText={profileInstagramCaption({ displayName: publicUsername(profile.username) ? `@${profile.username}` : profile.name, city: profile.city, country: profile.country, likedTags: profile.interests.filter((interest) => interest.sentiment === "like").map((interest) => interest.tag.name), followerCount: profile.followerCount }, language)}
        instagramImageUrl={profilePhoto ? resolveMediaUrl(profilePhoto.url) : null}
        url={new URL(publicUsername(profile.username) ? `/users/${encodeURIComponent(profile.username!)}` : `/users/id/${profile.id}`, window.location.origin).toString()}
      />
      {galleryIndex != null ? <MediaViewer alt={`${profile.name} profil medyası`} items={profile.media} index={galleryIndex} onChange={setGalleryIndex} onClose={() => setGalleryIndex(null)} actions={{
        kind: "profile",
        canManage: profile.relationship.isSelf,
        target: { type: "user", id: profile.id },
        onChanged: () => queryClient.invalidateQueries({ queryKey: ["public-profile"] }),
        avatarMediaId: profilePhoto?.id ?? null,
        onUpload: async (files) => { for (const file of files) await uploadProfileMedia(file); await queryClient.invalidateQueries({ queryKey: ["public-profile"] }); },
        onMakeAvatar: async (mediaId) => { await makeProfilePicture(mediaId); await queryClient.invalidateQueries({ queryKey: ["public-profile"] }); setGalleryIndex(0); },
        onDelete: async (mediaId) => { await deleteProfileMedia(mediaId); setGalleryIndex((current) => current == null || profile.media.length <= 1 ? null : Math.max(0, Math.min(current, profile.media.length - 2))); await queryClient.invalidateQueries({ queryKey: ["public-profile"] }); },
      }}/> : null}
      <div className="public-profile-content">
      {!profile.relationship.isSelf && profile.mutualism ? (
        <Link
          className="mutualism-bar"
          to={userId ? `/users/id/${profile.id}/mutualism` : `/users/${profile.username}/mutualism`}
        >
          <strong>{profile.mutualism.total > 0
            ? <><span className="mutualism-line">{t(`${profile.mutualism.total} ortak`, `You have ${profile.mutualism.total} things`)}</span>{" "}<span className="mutualism-line">{t("noktanız var", "in common")}</span></>
            : t("Eşleşen sonuç bulunamadı.", "No matching shared signal was found.")}</strong>
          <span className="mutualism-link-label"><svg className="mutualism-attention" aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="8" cy="12" r="6"/><circle cx="16" cy="12" r="6"/></svg><span className="mutualism-link-text"><span className="mutualism-line">{t("Mutualizm", "View mutualism")}</span>{" "}<span className="mutualism-line">{t("analizini gör →", "analysis →")}</span></span></span>
        </Link>
      ) : null}
      <ReportDialog onClose={() => setReportOpen(false)} open={reportOpen} targetId={profile.id} targetType="user"/>
      <section className="identity-panel" id="interests">
        <div className="section-header compact">
          {/* 28/11 #26: başlık "Etiketler"; solunda ana navigasyondaki etiket ikonu. */}
          <h2 className="profile-tags-heading"><Tag aria-hidden={true} size={20}/>{t("Etiketler", "Tags")}</h2>
          {user && !profile.relationship.blockedByViewer ? (
            <button
              className="text-action"
              onClick={() => {
                setSelectedTagId("");
                setTagName("");
                setSelectedSentiment("like");
                setAddedTagCount(0);
                setAddedTagNames([]);
                addTagMutation.reset();
                setTagDialogOpen(true);
              }}
              type="button"
            >
              +{" "}
              {profile.relationship.isSelf
                ? t("Kendine etiket ekle", "Add a tag to yourself")
                : profile.gender === "female"
                  ? t("Ona etiket ekle", "Add a tag to her")
                  : profile.gender === "male"
                    ? t("Ona etiket ekle", "Add a tag to him")
                    : t("Ona etiket ekle", "Add a tag to them")}
            </button>
          ) : (
            <span>{profile.interests.length} {t("etiket", "tags")}</span>
          )}
        </div>
        <div className="profile-interest-list">
          {(tagSuggestions.data ?? [])
            .filter((item) => item.targetUserId === profile.id)
            .map((item) => (
              <article
                className="profile-interest profile-interest-pending"
                key={item.id}
              >
                <span>
                  <b
                    className={`interest-sentiment interest-sentiment-${item.sentiment}`}
                  >
                    <SentimentIcon sentiment={item.sentiment} />
                  </b>{" "}
                  <Link to={`/tags/${item.tag.slug}`}>{item.tag.name}</Link>
                </span>
                <small>
                  <FollowStar id={item.suggestedBy.id}/><Link to={userProfilePath(item.suggestedBy)}>
                    @{item.suggestedBy.username ?? item.suggestedBy.name}
                  </Link>{" "}
                  {t("ekledi · Onay bekliyor", "added · Pending approval")}
                </small>
                {profile.relationship.isSelf &&
                item.targetUserId === profile.id ? (
                  <div className="row-actions">
                    <button
                      disabled={decideTagMutation.isPending}
                      onClick={() =>
                        decideTagMutation.mutate({
                          id: item.id,
                          action: "accept",
                        })
                      }
                    >
                      {t("Onayla", "Approve")}
                    </button>
                    <button
                      disabled={decideTagMutation.isPending}
                      onClick={() =>
                        decideTagMutation.mutate({
                          id: item.id,
                          action: "decline",
                        })
                      }
                    >
                      {t("Reddet", "Decline")}
                    </button>
                  </div>
                ) : item.suggestedById === user?.id ? (
                  <button
                    disabled={decideTagMutation.isPending}
                    onClick={() =>
                      decideTagMutation.mutate({
                        id: item.id,
                        action: "cancel",
                      })
                    }
                  >
                    {t("Vazgeç", "Cancel")}
                  </button>
                ) : null}
              </article>
            ))}
          {mergeProfileTags(profile.interests, profile.postedTags ?? []).map((interest) => (
            <Link
              className={`profile-interest${interest.sentiment ? "" : " profile-interest-posted"}`}
              key={interest.tag.id}
              to={`/tags/${interest.tag.slug}${interest.commentCount ? `?authorId=${profile.id}&author=${encodeURIComponent(profile.username ?? profile.name)}` : ""}`}
            >
              <span>
                {/* 28/11 #27: profile eklenmemiş, yalnız gönderi yazılmış etiketlerde duygu ikonu gösterilmez. */}
                {interest.sentiment ? <><b
                  className={`interest-sentiment interest-sentiment-${interest.sentiment}`}
                >
                  <SentimentIcon sentiment={interest.sentiment} />
                </b>{" "}</> : null}
                {interest.tag.name}
              </span>
              {interest.commentCount ? (
                <small><MessageCircle size={13} /> {interest.commentCount} {t("gönderi", "posts")}</small>
              ) : null}
            </Link>
          ))}
          {!profile.interests.length && !profile.postedTags?.length ? (
            <p className="form-help">{t("Henüz herkese açık ilgi alanı yok.", "There are no public interests yet.")}</p>
          ) : null}
        </div>
      </section>
      {tagDialogOpen ? (
        <div
          className="dialog-backdrop"
          role="presentation"
          onMouseDown={() => setTagDialogOpen(false)}
        >
          <form
            aria-labelledby="add-profile-tag-title"
            aria-modal="true"
            className="content-dialog add-profile-tag-dialog"
            onMouseDown={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              if (selectedTagId || tagName.trim()) addTagMutation.mutate();
            }}
            role="dialog"
          >
            <div className="section-header">
              <div>
                <h2 id="add-profile-tag-title">{t("Profile etiket ekle", "Add a Tag to Profile")}</h2>
                <p className="eyebrow">{t("Adım 1: Bir etiket seç veya yaz", "Step 1: Select or write a tag")}</p>
              </div>
              {/* 07/11 #63: "Kapat" butonu yerine standart sağ üst kapat ikonu */}
              <button aria-label={t("Kapat", "Close")} className="dialog-close-icon" onClick={() => setTagDialogOpen(false)} type="button">
                <X size={20}/>
              </button>
            </div>
            <p>
              {addedTagCount === 0
                ? profile.relationship.isSelf
                  ? t("Sevdiğiniz kahve, müzik grubu, film; hatta sevmediğiniz alerjinize kadar her şey birer etiket olabilir.", "A coffee, band or film you love—even an allergy you dislike—can become a tag.")
                  : t("Onun sevdiği kahve çeşidi veya müzik grubu veya sizi anlatan bir şarkı; bir film repliği; hatta sevmediği veya kararsız kaldığı bir konuya dair bize onu anlatan bir etiket tanımla.", "Their favourite coffee or band, a song about the two of you, a film quote, or even something they dislike or feel undecided about: define a tag that tells us about them.")
                : addedTagCount === 1
                  ? t("Sevdiğimiz bir kitap, şarkı adı, özlü söz, unutamadığınız bir tarih… Hadi ama yaratıcı olun.", "Try a favourite book, song, quote or an unforgettable date. Be creative.")
                  : addedTagCount === 2
                    ? t("Herkes sevdiklerinden söz edebilir. Size tamamen uzak, eleştirel, hatta karanlık bir taraf?", "Everyone can talk about what they love. What about something distant, critical or even dark?")
                    : t("Profil için yeni etiket kategorileri ve yaratıcı öneriler keşfedin.", "Discover new tag categories and creative ideas for the profile.")}
            </p>
            {addedTagCount >= 3 ? (
              <section
                aria-label={t("Akıllı etiket önerileri", "Smart tag suggestions")}
                className="profile-tag-smart-suggestions"
              >
                <strong>
                  {t("Profil sinyallerine göre önerilen kategoriler", "Categories suggested from profile signals")}
                </strong>
                <div className="profile-tag-row">
                  {smartTagSuggestions.map((tag) => (
                      <button
                        className="ghost-action"
                        key={tag.id}
                        onClick={() => {
                          setSelectedTagId(tag.id);
                          setTagName(tag.name);
                        }}
                        type="button"
                      >
                        {tag.name}
                      </button>
                    ))}
                </div>
              </section>
            ) : null}
            <label>
              {t("Etiket", "Tag")}
              <input
                aria-label={t("Etiket", "Tag")}
                list="profile-tag-options"
                onChange={(event) => {
                  const value = event.target.value;
                  setTagName(value);
                  setSelectedTagId(
                    allTags.data?.find(
                      (tag) =>
                        tag.name.toLocaleLowerCase("tr-TR") ===
                        value.trim().toLocaleLowerCase("tr-TR"),
                    )?.id ?? "",
                  );
                }}
                placeholder={t("Mevcut veya yeni bir etiket gir…", "Enter an existing or new tag…")}
                required
                value={tagName}
              />
              <datalist id="profile-tag-options">
                {allTags.data?.map((tag) => (
                  <option key={tag.id} value={tag.name} />
                ))}
              </datalist>
            </label>
            {selectedTagId || tagName.trim() ? (
              <fieldset>
                <legend>{t("Adım 2: Bu etiket için hissedilen duyguyu seç", "Step 2: Choose a felt emotion for this tag")}</legend>
                {(
                  [
                    // 07/11 #61, #62: kendi profilinde "Kararsızım", başkasının profilinde 3. tekil şahıs.
                    ["like", profile.relationship.isSelf ? t("Beğeniyorum", "Like") : t("Beğeniyor", "Likes")],
                    ["ok", profile.relationship.isSelf ? t("Kararsızım", "Undecided") : t("Kararsız", "Undecided")],
                    ["dislike", profile.relationship.isSelf ? t("Beğenmiyorum", "Dislike") : t("Beğenmiyor", "Dislikes")],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value}>
                    <input
                      checked={selectedSentiment === value}
                      onChange={() => setSelectedSentiment(value)}
                      type="radio"
                    />{" "}
                    {label}
                  </label>
                ))}
              </fieldset>
            ) : null}
            <button
              className="primary-action"
              disabled={
                !(selectedTagId || tagName.trim()) || addTagMutation.isPending
              }
            >
              {t("Profile ekle", "Add to profile")}
            </button>
            {!profile.relationship.isSelf ? (
              <p className="form-help">
                {t("Kullanıcının onayı için bildirimler sayfasında sunulacaktır.", "It will be presented to the user for approval on their notification page.")}
              </p>
            ) : null}
            {addTagMutation.isSuccess ? (
              <p className="form-success">
                {profile.relationship.isSelf
                  ? t("Etiket eklendi.", "Tag added.")
                  : t("Etiket onaya gönderildi.", "Tag sent for approval.")}{" "}
                {t("Başka bir etiket seçebilirsiniz.", "You can choose another tag.")}
              </p>
            ) : null}
            {addTagMutation.isError ? (
              <p className="form-error">{getServiceErrorMessage(addTagMutation.error, t("Etiket profile eklenemedi.", "The tag could not be added to the profile."))}</p>
            ) : null}
          </form>
        </div>
      ) : null}
      <section className="profile-content-section">
        <div className="section-header">
          <h2>
            <CalendarDays size={22} /> {t("Etkinlikler", "Events")}
          </h2>
          <span>{profile.events.length}</span>
        </div>
        <nav
          className="discovery-tabs compact-tabs"
          aria-label={t("Profil etkinlikleri", "Profile events")}
        >
          <button
            className={profileEventTab === "future" ? "active" : ""}
            onClick={() => setProfileEventTab("future")}
            type="button"
          >
            {t("Güncel", "Current")}
          </button>
          <button
            className={profileEventTab === "past" ? "active" : ""}
            onClick={() => setProfileEventTab("past")}
            type="button"
          >
            {t("Geçmiş", "Past")}
          </button>
          <button
            className={profileEventTab === "organizer" ? "active" : ""}
            onClick={() => setProfileEventTab("organizer")}
            type="button"
          >
            {t("Organizatör", "Organiser")}
          </button>
          {/* 07/11 #64: kendi profilinde masaüstünde sekme çubuğunun en sağında bağlantı */}
          {profile.relationship.isSelf ? <Link className="profile-tab-create-link" to="/events/create"><Plus size={15}/>{t("etkinlik oluştur", "create event")}</Link> : null}
        </nav>
        <div className="discovery-results">
          {profile.events
            .filter((item) => {
              if (profileEventTab === "organizer") return item.organizer;
              const finished = isProfileEventFinished(item);
              if (finished == null) return true;
              return profileEventTab === "future" ? !finished : finished;
            })
            .sort((a, b) => (profileEventTab === "past" ? -1 : 1) * (new Date(a.startsAt ?? a.meta?.split(" · ").at(-1) ?? 0).getTime() - new Date(b.startsAt ?? b.meta?.split(" · ").at(-1) ?? 0).getTime()))
            .map((item) => (
              <DiscoveryCard hideSubtitle item={item} key={item.id} standard />
            ))}
        </div>
        {!profile.events.length ? (
          <p className="form-help">{t("Görüntülenebilir etkinlik yok.", "There are no visible events.")}</p>
        ) : null}
      </section>
      <section className="profile-content-section">
        <div className="section-header">
          <h2>
            <MapPin size={22} /> {t("Mekânlar", "Places")}
          </h2>
          <span>{profile.places.length}</span>
        </div>
        <nav
          className="discovery-tabs compact-tabs"
          aria-label={t("Profil mekânları", "Profile places")}
        >
          <button
            className={profilePlaceTab === "all" ? "active" : ""}
            onClick={() => setProfilePlaceTab("all")}
            type="button"
          >
            {t("Tümü", "All")}
          </button>
          <button
            className={profilePlaceTab === "organizer" ? "active" : ""}
            onClick={() => setProfilePlaceTab("organizer")}
            type="button"
          >
            {t("Organizatör", "Organiser")}
          </button>
          {/* 07/11 #65 */}
          {profile.relationship.isSelf ? <Link className="profile-tab-create-link" to="/places?create=1"><Plus size={15}/>{t("mekân oluştur", "create place")}</Link> : null}
        </nav>
        <div className="discovery-results">
          {profile.places
            .filter((item) => profilePlaceTab === "all" || item.organizer)
            .sort((a, b) => (profileEventTab === "past" ? -1 : 1) * (new Date(a.startsAt ?? a.meta?.split(" · ").at(-1) ?? 0).getTime() - new Date(b.startsAt ?? b.meta?.split(" · ").at(-1) ?? 0).getTime()))
            .map((item) => (
              <DiscoveryCard hideSubtitle item={item} key={item.id} standard />
            ))}
        </div>
        {!profile.places.length ? (
          <p className="form-help">{t("Görüntülenebilir mekân yok.", "There are no visible places.")}</p>
        ) : null}
      </section>
      </div>
    </section>
  );
}

/** Profil etkinlik kartının bitip bitmediği; tarih bilinmiyorsa null (her iki sekmede de görünür). */
function isProfileEventFinished(item: { endsAt?: string | Date | null; startsAt?: string | Date | null; meta?: string | null }) {
  const date = item.endsAt ?? (item.startsAt ? new Date(new Date(item.startsAt).getTime() + 24 * 60 * 60_000).toISOString() : item.meta?.split(" · ").at(-1));
  if (!date) return null;
  return new Date(date) < new Date();
}
