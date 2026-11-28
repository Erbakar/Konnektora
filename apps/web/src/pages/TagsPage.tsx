import { hasPostMedia, totalPostMedia } from "../lib/postMedia";
import { MediaPicker } from "../components/MediaPicker";
import { useIsMobile } from "../lib/useIsMobile";
import { CountryCityFields } from "../components/CountryCityFields";
import { FollowStar } from "../components/MemberSignals";
import { MediaAlbum } from "../components/MediaAlbum";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  UserMinus,
  UserPlus,
  BarChart3,
  ImagePlus,
  Edit3,
  Flag,
  Hash,
  Heart,
  LoaderCircle,
  Mail,
  MessageCircle,
  MoreVertical,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
  ThumbsDown,
} from "lucide-react";
import { FormEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { RichText } from "../components/RichText";
import { ContentComments } from "../components/ContentComments";
import { usePostAnchorScroll } from "../lib/postAnchor";
import { userProfilePath } from "../components/UserIdentityLink";
import { NotificationDialog, ShareDialog } from "../components/ContentDialogs";
import { ReportDialog } from "../components/ReportDialog";
import { ComposerTips } from "../components/ComposerTips";
import { DraftLeaveGuard } from "../components/DraftLeaveGuard";
import { useComposerDraft } from "../lib/composerDrafts";
import { focusComposer, usePostEditor } from "../lib/postEdit";
import { EmbeddedMedia } from "../components/EmbeddedMedia";
import { GuestListAction } from "../components/GuestListAction";
import { formatPostDateTime } from "../lib/formats";
import type { ReportTargetType, TagSentiment } from "@konnektora/shared";
import { TagNotFound } from "../components/TagNotFound";
import {
  createTagComment,
  createUserTag,
  deleteTagComment,
  followUser,
  getContentNotification,
  getProfileAffinities,
  getUserSession,
  likeTagComment,
  listFollowing,
  listEvents,
  listTagComments,
  listTagRelatedUsers,
  listTags,
  recordContentView,
  resolveMediaUrl,
  setContentNotification,
  unfollowUser,
  updateProfileAffinities,
  updateTagComment,
  uploadTagCommentMediaWithProgress,
  deleteContentMedia,
} from "../lib/api";
import { ThinkingIcon } from "../components/ThinkingIcon";
import { useLanguage } from "../lib/i18n";
import { tagInstagramCaption, tagPostInstagramCaption } from "../lib/shareCaptions";
import { useGuestListEntitlement } from "../lib/useGuestListEntitlement";
import { entityDocumentTitle, useDocumentTitle } from "../lib/useDocumentTitle";

export function TagsPage() {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => language === "tr" ? tr : en;
  const [searchParams, setSearchParams] = useSearchParams();
  const authorFilter = searchParams.get("author")?.replace(/^@/, "").toLocaleLowerCase("tr") ?? "";
  const authorIdFilter = searchParams.get("authorId") ?? "";
  const { slug } = useParams();
  const navigate = useNavigate();
  const user = getUserSession();
  const { canUseGuestLists } = useGuestListEntitlement();
  const client = useQueryClient();
  const [query, setQuery] = useState(() => searchParams.get("create") ?? "");
  const [directoryFilters, setDirectoryFilters] = useState({
    createdFrom: "",
    createdTo: "",
    country: "",
    city: "",
  });
  const [directoryTab, setDirectoryTab] = useState<
    "popular" | "for_you" | "following" | "new"
  >("popular");
  const [commentQuery, setCommentQuery] = useState("");
  const [postTab, setPostTab] = useState<
    "all" | "popular" | "following" | "media"
  >("all");
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharedPost, setSharedPost] = useState<{ id: string; body: string; author: string; likes: number } | null>(null);
  const [selectedTagMedia, setSelectedTagMedia] = useState<File[]>([]);
  // 26/11 #63 test dönüşü: yayın sürerken eklenen medyalar da sıraya girer; yüzde her dosyanın kendi küçük resminde.
  const selectedTagMediaRef = useRef<File[]>(selectedTagMedia);
  selectedTagMediaRef.current = selectedTagMedia;
  const tagMediaInputId = useId();
  const [tagUploadProgress, setTagUploadProgress] = useState<ReadonlyMap<File, number>>(new Map());
  // 17/10 #23: ilgi alanı gönderi taslağı kullanıcıya ve ilgi alanına özel saklanır.
  const [postDraft, setPostDraft, clearPostDraft] = useComposerDraft(user?.id, "tag", slug);
  const [reportTarget, setReportTarget] = useState<{ type: ReportTargetType; id: string } | null>(null);
  const tags = useQuery({
    queryKey: ["tags", slug ? "detail" : directoryFilters],
    queryFn: () => {
      const params = new URLSearchParams();
      if (!slug) {
        Object.entries(directoryFilters).forEach(([key, value]) => {
          if (value) params.set(key, value);
        });
      }
      return listTags(params);
    },
  });
  const tag = tags.data?.find((item) => item.slug === slug);
  // 28/11 #49: etiket detayında "%Etiket adı% | Konnektora".
  useDocumentTitle(slug ? entityDocumentTitle(tag?.name) : null);
  const affinities = useQuery({
    queryKey: ["profile-affinities", user?.id],
    queryFn: getProfileAffinities,
    enabled: Boolean(user),
  });
  const comments = useQuery({
    queryKey: ["tag-comments", tag?.id, user?.id],
    queryFn: () => listTagComments(tag!.id),
    enabled: Boolean(tag),
  });
  // 28/11 #14: "#post-<id>" çapası ilgili gönderiye kaydırır ve gönderiyi kısa süre vurgular.
  usePostAnchorScroll(Boolean(comments.data));
  const relatedUsers = useQuery({ queryKey: ["tag", tag?.id, "related-users"], queryFn: () => listTagRelatedUsers(tag!.id), enabled: Boolean(tag) });
  const relatedEvents = useQuery({ queryKey: ["tag", tag?.id, "future-events"], queryFn: () => listEvents(new URLSearchParams({ tag: tag!.slug, dateFrom: new Date().toISOString().slice(0, 10), pageSize: "1" })), enabled: Boolean(tag) });
  const following = useQuery({
    queryKey: ["following", user?.id],
    queryFn: listFollowing,
    enabled: Boolean(user),
  });
  const notificationQuery = useQuery({
    queryKey: ["content-notification", "tag", tag?.id],
    queryFn: () => getContentNotification("tag", tag!.id),
    enabled: Boolean(user && tag),
  });
  const notificationMutation = useMutation({
    mutationFn: () =>
      setContentNotification("tag", tag!.id, !notificationQuery.data?.enabled),
    onSuccess: (result) => {
      client.setQueryData(["content-notification", "tag", tag?.id], result);
      setNotificationOpen(false);
    },
  });
  const sentiment = affinities.data?.find(
    (item) => item.tag.id === tag?.id,
  )?.sentiment;
  const save = useMutation({
    mutationFn: (next: TagSentiment) =>
      updateProfileAffinities([
        ...(affinities.data ?? [])
          .filter((item) => item.tag.id !== tag?.id)
          .map((item) => ({ tagId: item.tag.id, sentiment: item.sentiment })),
        ...(sentiment === next ? [] : [{ tagId: tag!.id, sentiment: next }]),
      ]),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["profile-affinities"] }),
        client.invalidateQueries({ queryKey: ["tag", tag?.id, "related-users"] }),
        client.invalidateQueries({ queryKey: ["tags"] }),
      ]);
    },
  });
  const pendingUpload = useRef<{ tagId: string; id: string; body: string; uploaded: Set<File> } | null>(null);
  const post = useMutation({
    mutationFn: async ({ body }: { body: string; files: File[] }) => {
      let draft = pendingUpload.current?.tagId === tag!.id ? pendingUpload.current : null;
      if (!draft) {
        const created = await createTagComment(tag!.id, body);
        draft = { tagId: tag!.id, id: created.id, body, uploaded: new Set() };
        pendingUpload.current = draft;
      } else if (draft.body !== body) {
        await updateTagComment(draft.id, body);
        draft.body = body;
      }
      // 23/11 #63 — 26/11 test dönüşü: kuyruk her adımda güncel seçimden okunur (yeniden denemede ve yayın
      // sürerken eklenen dosyalar dahil); yüklenenler 100 olarak işaretlenir ve yüzdeleri kaybolur.
      const uploaded = draft.uploaded;
      setTagUploadProgress(new Map([...uploaded].map((file) => [file, 100])));
      for (let file = selectedTagMediaRef.current.find((item) => !uploaded.has(item)); file; file = selectedTagMediaRef.current.find((item) => !uploaded.has(item))) {
        const current = file;
        await uploadTagCommentMediaWithProgress(draft.id, current, (percent) => setTagUploadProgress((map) => new Map(map).set(current, percent)));
        uploaded.add(current);
        setTagUploadProgress((map) => new Map(map).set(current, 100));
      }
      pendingUpload.current = null;
      return uploaded;
    },
    onSettled: () => setTagUploadProgress(new Map()),
    onSuccess: (uploaded) => {
      void client.invalidateQueries({ queryKey: ["tag-comments", tag?.id] });
      void client.invalidateQueries({ queryKey: ["tag-stats", tag?.id] });
      setSelectedTagMedia((current) => current.filter((file) => !uploaded.has(file)));
      window.setTimeout(() => document.querySelector(".tag-post-card")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    },
  });
  const like = useMutation({
    mutationFn: likeTagComment,
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: ["tag-comments", tag?.id] }),
  });
  // 23/11 #73: silme onayı tarayıcı penceresi yerine Etkinlik Detay'daki gibi uygulama içi pencere.
  const [deletePostId, setDeletePostId] = useState<string | null>(null);
  const isMobile = useIsMobile();
  // 28/11 #4: ana gönderi "Düzenle" ile ana gönderi kutusunda düzenlenir (metin ve medyalar).
  const composerRef = useRef<HTMLFormElement>(null);
  const editor = usePostEditor({
    updateBody: (id, body) => updateTagComment(id, body),
    deleteMedia: (id, mediaId) => deleteContentMedia("tag_comment", id, mediaId),
    uploadMedia: (id, file, onProgress) => uploadTagCommentMediaWithProgress(id, file, onProgress),
    onSaved: async (id) => {
      await client.invalidateQueries({ queryKey: ["tag-comments", tag?.id] });
      void client.invalidateQueries({ queryKey: ["tag-stats", tag?.id] });
      window.requestAnimationFrame(() => document.getElementById(`post-${id}`)?.scrollIntoView?.({ behavior: "smooth", block: "center" }));
    },
  });
  const editing = editor.target;
  const remove = useMutation({
    mutationFn: (id: string) => deleteTagComment(tag!.id, id),
    onSuccess: () =>
      void client.invalidateQueries({ queryKey: ["tag-comments", tag?.id] }),
  });
  const follow = useMutation({
    mutationFn: ({ id, active }: { id: string; active: boolean }) =>
      active ? unfollowUser(id) : followUser(id),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["following"] }),
  });
  const create = useMutation({
    mutationFn: () => createUserTag({ name: query.trim() }),
    onSuccess: (created) => {
      setQuery("");
      void client.invalidateQueries({ queryKey: ["tags"] });
      navigate(`/tags/${created.slug}`);
    },
  });
  const visibleTags = useMemo(
    () =>
      [...(tags.data ?? [])]
        .filter((item) =>
          item.name
            .toLocaleLowerCase("tr")
            .includes(query.toLocaleLowerCase("tr")),
        )
        .sort((a, b) =>
          directoryTab === "new"
            ? a.usageCount - b.usageCount
            : directoryTab === "following" || directoryTab === "for_you"
              ? Number(
                  affinities.data?.some((entry) => entry.tag.id === b.id),
                ) -
                  Number(
                    affinities.data?.some((entry) => entry.tag.id === a.id),
                  ) || b.usageCount - a.usageCount
              : b.usageCount - a.usageCount,
        ),
    [tags.data, query, directoryTab, affinities.data],
  );
  const followingIds = new Set(
    (following.data ?? []).map((member) => member.id),
  );
  const filteredAuthor = (comments.data ?? []).find((item) => authorIdFilter ? item.author?.id === authorIdFilter : authorFilter && item.author?.username?.toLocaleLowerCase("tr") === authorFilter)?.author;
  const authorNotice = filteredAuthor ? <div className="filter-notice"><span>{t(`${filteredAuthor.username ? `@${filteredAuthor.username}` : filteredAuthor.name} gönderileri filtreleniyor.`, `Filtering posts by ${filteredAuthor.username ? `@${filteredAuthor.username}` : filteredAuthor.name}.`)}</span><button onClick={() => { const next = new URLSearchParams(searchParams); next.delete("author"); next.delete("authorId"); setSearchParams(next); }} type="button">{t("Diğer tüm gönderileri de göster", "Show all other posts too")}</button></div> : null;
  const visibleComments = [...(comments.data ?? [])]
    .filter((comment) => {
      const matches =
        !commentQuery ||
        `${comment.body} ${comment.author?.name ?? ""} ${comment.author?.username ?? ""}`
          .toLocaleLowerCase("tr")
          .includes(commentQuery.toLocaleLowerCase("tr"));
      if (!matches) return false;
      if (authorIdFilter && (comments.data ?? []).some((item) => item.author?.id === authorIdFilter) && comment.author?.id !== authorIdFilter) return false;
      if (!authorIdFilter && authorFilter && (comments.data ?? []).some((item) => item.author?.username?.toLocaleLowerCase("tr") === authorFilter) && comment.author?.username?.toLocaleLowerCase("tr") !== authorFilter) return false;
      if (postTab === "following")
        return Boolean(comment.author && followingIds.has(comment.author.id));
      if (postTab === "media") return hasPostMedia(comment);
      return true;
    })
    .sort((a, b) =>
      postTab === "popular"
        ? b.likeCount - a.likeCount
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  useEffect(() => {
    if (tag?.id) void recordContentView("tag", tag.id);
  }, [tag?.id]);

  if (!slug)
    return (
      <section className="page tags-directory">
        <div className="section-header">
          <div>
            <p className="eyebrow">{t("Keşfet", "Discover")}</p>
            <h1>{t("İlgi alanları", "Interests")}</h1>
            <p className="lead">
              {t("Toplulukları konu başlıklarına göre keşfet, ilgilendiklerini profiline ekle ve sohbete katıl.", "Discover communities by topic, add your interests to your profile and join the conversation.")}
            </p>
          </div>
        </div>
        <label className="tag-search">
          <Search size={18} />
          <input
            aria-label={t("İlgi alanı ara", "Search interests")}
            placeholder={t("İlgi alanı ara veya oluştur…", "Search or create an interest…")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <details className="collapsed-filter-panel">
          <summary><SlidersHorizontal size={17}/> {t("Filtrele", "Filter")}</summary>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              setDirectoryFilters({
                createdFrom: String(form.get("createdFrom") || ""),
                createdTo: String(form.get("createdTo") || ""),
                country: String(form.get("country") || "").trim(),
                city: String(form.get("city") || "").trim(),
              });
            }}
          >
            <label>{t("Oluşturulma tarihi — Başlangıç", "Created — From")}<input defaultValue={directoryFilters.createdFrom} name="createdFrom" type="date"/></label>
            <label>{t("Oluşturulma tarihi — Bitiş", "Created — To")}<input defaultValue={directoryFilters.createdTo} name="createdTo" type="date"/></label>
            {/* 23/11 #2: Ülke ve Şehir açılır listeden seçilir. */}
            <CountryCityFields cityDropdown countryLabel={t("Oluşturulduğu ülke", "Country created")} cityLabel={t("Oluşturulduğu şehir", "City created")} defaultCountry={directoryFilters.country} defaultCity={directoryFilters.city}/>
            <div className="row-actions">
              <button className="primary-action" type="submit">{t("Uygula", "Apply")}</button>
              <button className="secondary-action" onClick={(event) => { event.currentTarget.form?.reset(); setDirectoryFilters({ createdFrom: "", createdTo: "", country: "", city: "" }); }} type="button">{t("Temizle", "Clear")}</button>
            </div>
          </form>
        </details>
        <div className="feed-tabs" role="tablist">
          {(["popular", "for_you", "following", "new"] as const).map(
            (value) => (
              <button
                className={directoryTab === value ? "active" : ""}
                key={value}
                onClick={() => setDirectoryTab(value)}
              >
                {value === "popular"
                  ? t("Popüler", "Popular")
                  : value === "for_you"
                    ? t("Sana özel", "For you")
                    : value === "following"
                      ? t("Takip ettiklerin", "Following")
                      : t("Yeni", "New")}
              </button>
            ),
          )}
        </div>
        {tags.isLoading ? (
          <div className="empty-state">
            <LoaderCircle className="spin" size={34} />
            <p>{t("İlgi alanları yükleniyor…", "Loading interests…")}</p>
          </div>
        ) : null}
        {tags.isError ? (
          <div className="empty-state">
            <Hash size={38} />
            <h2>{t("İlgi alanları yüklenemedi", "Interests could not be loaded")}</h2>
            <p>{t("Bağlantını kontrol edip yeniden deneyebilirsin.", "Check your connection and try again.")}</p>
            <button
              className="secondary-action"
              onClick={() => void tags.refetch()}
            >
              <RefreshCw size={17} />
              {t("Yeniden dene", "Try again")}
            </button>
          </div>
        ) : null}
        {visibleTags.length ? (
          <div className="tag-directory-grid">
            {visibleTags.map((item) => (
              <Link
                className="tag-directory-card"
                key={item.id}
                to={`/tags/${item.slug}`}
              >
                <Hash size={16} />
                <strong>{item.name}</strong>
              </Link>
            ))}
          </div>
        ) : null}
        {!tags.isLoading && !tags.isError && !visibleTags.length ? (
          <div className="empty-state">
            <Hash size={38} />
            <h2>{t("Sonuç bulunamadı", "No results found")}</h2>
            <p>
              {user
                ? t("Bu adla yeni bir ilgi alanı oluşturabilirsin.", "You can create a new interest with this name.")
                : t("Yeni ilgi alanı oluşturmak için giriş yap.", "Log in to create a new interest.")}
            </p>
            {user && query.trim().length >= 2 ? <button className="primary-action" disabled={create.isPending} onClick={() => create.mutate()} type="button">{create.isPending ? t("Oluşturuluyor…", "Creating…") : t(`“${query.trim()}” ilgi alanını oluştur`, `Create “${query.trim()}” interest`)}</button> : null}
          </div>
        ) : null}
      </section>
    );
  if (!tag && !tags.isLoading)
    return <TagNotFound language={language} slug={slug} tags={tags.data ?? []} />;
  if (!tag) return <section className="page empty-state">{t("Yükleniyor…", "Loading…")}</section>;
  return (
    <section className="page">
      <Link className="back-link" to="/tags">
        ← {t("İlgi alanları", "Interests")}
      </Link>
      <div className="section-header tag-detail-header">
        <div>
          <p className="eyebrow">{t("İlgi alanı", "Interest")}</p>
          <h1><Link to={`/tags/${tag.slug}`}>#{tag.name}</Link></h1>
        </div>
        <div className="row-actions">
          <button
            className="secondary-action"
            aria-pressed={notificationQuery.data?.enabled}
            disabled={!user || notificationMutation.isPending}
            onClick={() => setNotificationOpen(true)}
          >
            <Bell size={17} />
            {notificationQuery.data?.enabled
              ? t("Bildirim açık", "Notifications on")
              : t("Bildirim kapalı", "Notifications off")}
          </button>
          <button
            className="secondary-action"
            onClick={() => setShareOpen(true)}
          >
            <Share2 size={17} />
            {t("Paylaş", "Share")}
          </button>
          <details className="detail-action-menu"><summary aria-label={t("Etiket işlemleri", "Tag actions")}><MoreVertical size={20}/></summary><div>
            <Link to={user ? `/stats/tag/${tag.id}?${new URLSearchParams({ name: tag.name, back: `/tags/${tag.slug}` })}` : `/login?next=${encodeURIComponent(`/stats/tag/${tag.id}?${new URLSearchParams({ name: tag.name, back: `/tags/${tag.slug}` })}`)}`}><BarChart3 size={17}/>{t("Etkileşim istatistikleri", "Engagement statistics")}</Link>
            {user ? <button onClick={() => setReportTarget({ type: "tag", id: tag.id })}><Flag size={17}/>{t("Etiketi rapor et", "Report tag")}</button> : null}
          </div></details>
        </div>
      </div>
      <section className="admin-form tag-sentiment-panel">
        <h2>{t("Profilime ekle", "Add to my profile")}</h2>
        <p className="form-help">{t("Bu başlığın size ne düşündürdüğünü ve ne hissettirdiğini seçin.", "Choose how this topic makes you think and feel.")}</p>
        <div className="row-actions tag-sentiment-actions">
          {(["like", "ok", "dislike"] as TagSentiment[]).map((value) => (
            <button
              className={
                sentiment === value ? "primary-action" : "secondary-action"
              }
              disabled={!user || save.isPending}
              key={value}
              onClick={() => save.mutate(value)}
            >
              {value === "like" ? <><Heart size={17}/> {t("Beğeniyorum", "Like")}</> : value === "ok" ? <><ThinkingIcon size={17}/> {t("Kararsızım", "Neutral")}</> : <><ThumbsDown size={17}/> {t("Beğenmiyorum", "Dislike")}</>}
            </button>
          ))}
        </div>
        {!user ? (
          <p className="form-help">{t("Etiketi profiline eklemek için giriş yap.", "Log in to add the tag to your profile.")}</p>
        ) : null}
      </section>
      <section className="admin-form tag-related-users-preview">
        <h2>{t("Profiline ekleyen kişiler", "People who added it to their profile")}</h2>
        <div><span className="attendee-avatar-stack">{(relatedUsers.data ?? []).slice(0, 8).map((member) => <Link key={member.id} title={t(`${member.name} profilini aç`, `Open ${member.name}'s profile`)} to={userProfilePath(member)}>{member.avatarUrl ? <img alt="" src={resolveMediaUrl(member.avatarUrl)}/> : member.name[0]}</Link>)}</span><Link to={`/tags/${tag.slug}/users`}><strong>{t(`${relatedUsers.data?.length ?? tag.usageCount} kullanıcının tümünü göster`, `Show all ${relatedUsers.data?.length ?? tag.usageCount} users`)}</strong></Link></div>
      </section>
      {relatedEvents.data?.total ? <Link className="tag-related-events-notice" to={`/events?tag=${encodeURIComponent(tag.slug)}`}>{t(`${relatedEvents.data.total} ilişkili güncel etkinlik bulundu.`, `${relatedEvents.data.total} related upcoming events found.`)}</Link> : null}
      <section className="admin-form" id="tag-posts">

        <div className="section-header compact">
          <h2>
            <MessageCircle size={18} /> {t("Bu etiketteki gönderiler", "Posts for this tag")}
          </h2>
          <span>{t(`${comments.data?.length ?? 0} sonuç`, `${comments.data?.length ?? 0} results`)}</span>
        </div>
        <details className="collapsed-filter-panel tag-detail-filters">
          <summary><SlidersHorizontal size={17}/> {t("Gönderilerde ara & filtrele", "Search & filter posts")}</summary>
          <div className="feed-tabs">
          {(["all", "popular", "following", "media"] as const).map(
            (value) => (
              <button
                className={postTab === value ? "active" : ""}
                key={value}
                onClick={() => setPostTab(value)}
                type="button"
              >
                {value === "all"
                  ? t("Tümü", "All")
                  : value === "popular"
                    ? t("Popüler", "Popular")
                    : value === "following"
                      ? t(`Takip ettiklerim (${(comments.data ?? []).filter((comment) => comment.author && followingIds.has(comment.author.id)).length})`, `Following (${(comments.data ?? []).filter((comment) => comment.author && followingIds.has(comment.author.id)).length})`)
                      : t(`Medya (${totalPostMedia(comments.data ?? [])})`, `Media (${totalPostMedia(comments.data ?? [])})`)}
              </button>
            ),
          )}
          <label className="tag-tab-search"><Search size={16}/><input aria-label={t("Gönderilerde ara", "Search posts")} placeholder={t("Ara…", "Search…")} value={commentQuery} onChange={(event) => setCommentQuery(event.target.value)}/></label>
          </div>
        </details>
        {user ? (
          <form
            className={`tag-post-composer${editing ? " is-editing" : ""}`}
            ref={composerRef}
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              if (editing) { if (!editor.isEmpty) editor.save.mutate(); return; }
              const form = event.currentTarget;
              const input = form.elements.namedItem(
                "body",
              ) as HTMLTextAreaElement;
              if (input.value.trim() || selectedTagMedia.length)
                post.mutate(
                  { body: input.value.trim(), files: selectedTagMedia },
                  { onSuccess: () => { form.reset(); clearPostDraft(); } },
                );
            }}
          >
            {editing ? <div className="post-edit-banner" role="status"><strong><Edit3 size={16}/>{t("Gönderiyi düzenle", "Edit post")}</strong><button className="post-edit-cancel" disabled={editor.saving} onClick={() => editor.cancel()} type="button">{t("Vazgeç", "Cancel")}</button></div> : null}
            <textarea
              aria-label={editing ? t("Gönderiyi düzenle", "Edit post") : undefined}
              name="body"
              minLength={editing ? undefined : 1}
              maxLength={editing ? 1000 : 2000}
              value={editing ? editor.body : postDraft}
              onChange={(event) => (editing ? editor.setBody : setPostDraft)(event.target.value)}
              placeholder={(comments.data?.length ?? 0) === 0 ? t(`#${tag.name} hakkında ilk yorumu yazan sen ol…`, `Be the first to post about #${tag.name}…`) : t(`#${tag.name} hakkında bir şey yaz…`, `Write something about #${tag.name}…`)}
            />
            <div>
              <button className="primary-action" disabled={editing ? editor.isEmpty || editor.saving : post.isPending}>
                {/* 26/11 #104: yükleme sürdükçe "Yayınlanıyor…" — 28/11 #4: düzenlemede "Kaydet" */}
                {editing ? editor.saving ? t("Kaydediliyor…", "Saving…") : t("Kaydet", "Save") : post.isPending ? t("Yayınlanıyor…", "Publishing…") : t("Yayınla", "Publish")}
              </button>
              {/* 26/11 #63: düğme ortak medya seçicinin dosya girişini açar (tek denetim, aynı uyarılar). */}
              <label className="secondary-action tag-composer-media" htmlFor={tagMediaInputId}>
                <ImagePlus aria-label={t("Resim/video ekle", "Add image/video")} size={20}/>
                <span aria-hidden="true" className="composer-media-label">{t("Resim / video ekle", "Add photo / video")}</span>
              </label>
              <ComposerTips/>
              <DraftLeaveGuard active={Boolean(postDraft.trim()) && !post.isPending} kind="post" onDiscard={clearPostDraft} />
              <MediaPicker existing={editing ? editor.keptMedia : undefined} files={editing ? editor.files : selectedTagMedia} inputId={tagMediaInputId} language={language} max={50} onChange={editing ? editor.setFiles : setSelectedTagMedia} onRemoveExisting={editing ? editor.removeKept : undefined} progress={editing ? editor.progress : tagUploadProgress} uploading={editing ? editor.saving : post.isPending}/>
            </div>
          </form>
        ) : null}
        {editor.save.isError ? <p className="form-error" role="alert">{editor.save.error instanceof Error && editor.save.error.message ? `${editor.save.error.message} ` : ""}{t("Değişiklikler kaydedilemedi. Yeniden Kaydet'e basarak kalan adımları tamamlayabilirsiniz.", "Changes could not be saved. Press Save again to finish the remaining steps.")}</p> : null}
        {post.isError ? <p className="form-error" role="alert">{post.error instanceof Error && post.error.message ? `${post.error.message} ` : ""}{t("Yayın tamamlanamadı. Kalan dosyalar için yeniden yayınlayın; gönderiniz çoğaltılmaz.", "Publishing could not finish. Publish again to retry remaining files without duplicating your post.")}</p> : null}
        {authorNotice}
        <div className="tag-post-list">
          {visibleComments.map((comment) => (
            <article className="tag-post-card" id={`post-${comment.id}`} key={comment.id}>
              <header>
                {comment.author ? <Link className="post-avatar" aria-label={t(`${comment.author.name} profilini aç`, `Open ${comment.author.name}'s profile`)} to={userProfilePath(comment.author)}>
                  {comment.author?.avatarUrl ? (
                    <img
                      alt=""
                      src={resolveMediaUrl(comment.author.avatarUrl)}
                    />
                  ) : (
                    (comment.author?.name ?? "K")
                      .trim()
                      .charAt(0)
                      .toLocaleUpperCase("tr-TR")
                  )}
                </Link> : <span className="post-avatar" aria-hidden="true">K</span>}
                <strong className="member-name-line">
                  {comment.author ? <FollowStar id={comment.author.id}/> : null}{comment.author ? (
                    <Link to={userProfilePath(comment.author)}>
                      {comment.author.username
                        ? `@${comment.author.username}`
                        : comment.author.name}
                    </Link>
                  ) : (
                    t("Konnektora üyesi", "Konnektora member")
                  )}
                </strong>
                <time>
                  <Link to={`/tags/${tag.slug}#post-${comment.id}`}>{formatPostDateTime(comment.createdAt, language)}</Link>
                </time>
              </header>
              <p className="post-copy">
                <RichText hideEmbeddableUrls text={comment.body} />
              </p>
              <EmbeddedMedia report={{ commentId: comment.id }} text={comment.body}/>
              {comment.media?.length ? <MediaAlbum items={comment.media} owner={{ contentType: "tag_comment", contentId: comment.id, ownerId: comment.author?.id, queryKeys: [["tag-comments"]] }}/> : null}
              <footer>
                <button
                  className={comment.liked ? "active" : ""}
                  disabled={!user || like.isPending}
                  onClick={() => like.mutate(comment.id)}
                >
                  <Heart
                    size={17}
                    fill={comment.liked ? "currentColor" : "none"}
                  />
                  {comment.likeCount}
                </button>
                <button
                  onClick={() =>
                    setCommentPostId((current) =>
                      current === comment.id ? null : comment.id,
                    )
                  }
                >
                  <MessageCircle size={17} />
                  {comment.replyCount ? t(`${comment.replyCount} yorum`, `${comment.replyCount} comments`) : t("Yorum yap", "Comment")}
                </button>
                <button
                  className="post-share-inline"
                  onClick={() => setSharedPost({ id: comment.id, body: comment.body, author: comment.author?.username ? `@${comment.author.username}` : comment.author?.name ?? t("Üye", "Member"), likes: comment.likeCount })}
                >
                  <Share2 size={17} />
                  {t("Paylaş", "Share")}
                </button>
                {user && comment.author ? (
                  <details className="detail-action-menu post-action-menu">
                    <summary aria-label={t("Gönderi işlemleri", "Post actions")}><MoreVertical size={19}/></summary>
                    <div>
                    {/* 23/11 #55: mobilde Paylaş menünün en üstünde */}
                    {isMobile ? <button className="menu-share-mobile" onClick={() => setSharedPost({ id: comment.id, body: comment.body, author: comment.author?.username ? `@${comment.author.username}` : comment.author?.name ?? t("Üye", "Member"), likes: comment.likeCount })} type="button"><Share2 size={17}/>{t("Paylaş", "Share")}</button> : null}
                    {comment.author.id !== user.id ? (
                      <>
                        <Link to={`/messages?peer=${comment.author.id}`}><Mail size={17}/>{t("Mesaj gönder", "Send message")}</Link>
                        <button disabled={follow.isPending} onClick={() => follow.mutate({ id: comment.author!.id, active: followingIds.has(comment.author!.id) })} type="button">
                          {followingIds.has(comment.author.id) ? <UserMinus size={17}/> : <UserPlus size={17}/>}
                          {followingIds.has(comment.author.id) ? t("Takibi bırak", "Unfollow") : t("Takip et", "Follow")}
                        </button>
                        <GuestListAction
                          canUse={canUseGuestLists}
                          className=""
                          target={{
                            id: comment.author.id,
                            name: comment.author.name,
                            username: comment.author.username,
                            avatarUrl: comment.author.avatarUrl,
                          }}
                        />
                        <button onClick={() => setReportTarget({ type: "tag_comment", id: comment.id })} type="button"><Flag size={17}/>{t("Rapor et", "Report")}</button>
                      </>
                    ) : (
                      <>
                    <button
                      disabled={editor.saving}
                      onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); editor.start(comment); focusComposer(composerRef.current); }}
                    >
                      <Edit3 size={17} />
                      {t("Düzenle", "Edit")}
                    </button>
                    <button
                      disabled={remove.isPending}
                      onClick={() => setDeletePostId(comment.id)}
                    >
                      <Trash2 size={17} />
                      {t("Sil", "Delete")}
                    </button>
                      </>
                    )}
                    </div>
                  </details>
                ) : null}
              </footer>
              {commentPostId === comment.id ? (
                <ContentComments
                  targetType="tag_comment"
                  targetId={comment.id}
                  title={t("Gönderi yorumları", "Post comments")}
                  onClose={() => setCommentPostId(null)}
                />
              ) : null}
            </article>
          ))}
        </div>
      </section>
      {authorNotice}
      {deletePostId ? (
        <div className="emotion-modal" role="presentation" onMouseDown={() => setDeletePostId(null)}>
          <section aria-labelledby="delete-tag-post-title" aria-modal="true" className="content-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog">
            <h2 id="delete-tag-post-title">{t("Gönderiyi sil", "Delete post")}</h2>
            <p>{t("Bu gönderi kalıcı olarak silinecek. Devam etmek istiyor musunuz?", "This post will be permanently deleted. Do you want to continue?")}</p>
            <div className="dialog-actions">
              <button disabled={remove.isPending} onClick={() => setDeletePostId(null)} type="button">{t("Vazgeç", "Cancel")}</button>
              <button className="danger-action" disabled={remove.isPending} onClick={() => remove.mutate(deletePostId, { onSuccess: () => setDeletePostId(null) })} type="button">{t("Gönderiyi sil", "Delete post")}</button>
            </div>
          </section>
        </div>
      ) : null}
      <ShareDialog open={Boolean(sharedPost)} onClose={() => setSharedPost(null)} targetType="post" targetId={sharedPost?.id ?? ""} title={`#${tag.name}`} text={sharedPost ? `${sharedPost.author} ${t("paylaştı", "shared a post in")} #${tag.name}
“${sharedPost.body}”

✨ ${sharedPost.likes} ${t("kişi bu gönderiyi beğendi.", "people like this post.")}

🌎 ${t("Konnektora’da gönderiyi gör →", "See this post on Konnektora →")}` : ""} instagramText={sharedPost ? tagPostInstagramCaption({ author: sharedPost.author, body: sharedPost.body, tagName: tag.name, likeCount: sharedPost.likes }, language) : undefined} url={new URL(`/tags/${tag.slug}#post-${sharedPost?.id ?? ""}`, window.location.origin).toString()}/>
      <NotificationDialog
        open={notificationOpen}
        onClose={() => setNotificationOpen(false)}
        enabled={Boolean(notificationQuery.data?.enabled)}
        pending={notificationMutation.isPending}
        onConfirm={() => notificationMutation.mutate()}
        title={`#${tag.name}`}
      />
      <ReportDialog onClose={() => setReportTarget(null)} open={Boolean(reportTarget)} targetId={reportTarget?.id ?? tag.id} targetType={reportTarget?.type ?? "tag"}/>
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        targetId={tag.id}
        targetType="tag"
        title={`#${tag.name}`}
        text={`#${tag.name}
✨ ${tag.usageCount} ${t("üye bu etiketi profiline ekledi.", "members added this tag into their profile.")}

${t("Bu ilgi alanına bağlı etkinlikleri, mekânları ve insanları keşfet.", "Discover events, places & people connected to this interest.")}

🌎 Konnektora →`}
        instagramText={tagInstagramCaption({ name: tag.name, memberCount: tag.usageCount }, language)}
        url={new URL(`/tags/${tag.slug}`, window.location.origin).toString()}
      />
    </section>
  );
}
