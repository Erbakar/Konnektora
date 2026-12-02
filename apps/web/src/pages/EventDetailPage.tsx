import { ticketWindowText } from "../lib/ticket-window";
import { FollowStar } from "../components/MemberSignals";
import type { Event as KonnektoraEvent } from "@konnektora/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  BarChart3,
  Bell,
  CalendarDays,
  CreditCard,
  ExternalLink,
  Flag,
  MapPin,
  MoreVertical,
  Pencil,
  Copy,
  Share2,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { RichText } from "../components/RichText";
import { ContentMediaGallery } from "../components/ContentMediaGallery";
import { ContentComments } from "../components/ContentComments";
import { EventCard } from "../components/EventCard";
import { LocationMap } from "../components/LocationMap";
import { CalendarDialog, NotificationDialog, ShareDialog } from "../components/ContentDialogs";
import { ReportDialog } from "../components/ReportDialog";
import { formatEventDateRange, formatTimeZoneOffset, localizeCityName, localizeCountryName } from "../lib/formats";
import { getServiceErrorMessage, getServiceErrorPresentation } from "../lib/serviceErrors";
import { eventInviteOnlyAccess } from "../lib/inviteOnlyAccess";
import { NotFoundPage } from "./NotFoundPage";
import {
  archiveMyEvent,
  createBlock,
  getContentNotification,
  getEvent,
  getMyProfile,
  getUserSession,
  listEventTicketTypes,
  listEventParticipants,
  listEventRelatedUsers,
  listFollowing,
  listEvents,
  leaveEvent,
  purchaseEventTickets,
  requestEventAttendance,
  recordContentView,
  resolveMediaUrl,
  setContentNotification,
  recordContentAction,
} from "../lib/api";
import { useLanguage } from "../lib/i18n";
import { useInviteLinkRef } from "../lib/useInviteLinkRef";
import { entityDocumentTitle, useDocumentTitle } from "../lib/useDocumentTitle";
import { eventInstagramCaption, eventPostInstagramCaption } from "../lib/shareCaptions";
import { DistanceLabel } from "../components/DistanceLabel";
import { LiveStreamBar } from "../components/LiveStreamBar";
import { eventDistanceCoordinates } from "../lib/eventLocation";
import { liveStreamBarWindow } from "../lib/liveStreamBar";
import { viewerLocalStartNotice } from "../lib/viewerTimeZone";
import "../styles/nov28-events-places.css";
// 28/11 #41: checkout kupon kodu alanı.
import { TicketCouponField } from "../components/TicketCouponField";

export function EventDetailPage() {
  const { language } = useLanguage();
  const locale = language === "tr" ? "tr-TR" : "en-GB";
  const { slug = "" } = useParams();
  const user = getUserSession();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [reportOpen, setReportOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [moreInfoOpen, setMoreInfoOpen] = useState(false);
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  const [ticketPickerOpen, setTicketPickerOpen] = useState(false);
  const [actionNotice, setActionNotice] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);
  const [ticketQuantities, setTicketQuantities] = useState<
    Record<string, number>
  >({});
  const [ticketCouponCode, setTicketCouponCode] = useState<string | undefined>();
  const { data: event, error: eventError, isError: eventIsError, isLoading, refetch: refetchEvent } = useQuery({
    queryKey: ["event", slug],
    queryFn: () => getEvent(slug),
    enabled: Boolean(slug),
    retry: false,
    // 28/11 #50: canlı yayın bandı penceresinde (ve 2 saat öncesinden) canlı URL sayfa yenilenmeden yansısın.
    refetchInterval: (query) => {
      const liveWindow = query.state.data ? liveStreamBarWindow(query.state.data) : null;
      const now = Date.now();
      return liveWindow && now >= liveWindow.opensAt - 2 * 60 * 60 * 1000 && now < liveWindow.closesAt ? 30_000 : false;
    },
  });
  // 28/11 #29: ayarlardaki konumun zaman dilimi etkinliğinkinden farklıysa yerel başlangıç saati gösterilir.
  const viewerProfileQuery = useQuery({ queryKey: ["my-profile", user?.id, "event-local-time"], queryFn: getMyProfile, enabled: Boolean(user), staleTime: 5 * 60_000 });
  useInviteLinkRef("event", event?.id, slug);
  // 28/11 #49: etkinlik detayında "%Etkinlik adı% | Konnektora".
  useDocumentTitle(entityDocumentTitle(event?.title));
  const canManage = Boolean(event && user && (event.createdById === user.id || ["accepted", "attended", "not_attending"].includes(event.viewerParticipation?.status ?? "") && ["organizer", "manager"].includes(event.viewerParticipation!.role) || ["admin", "super_admin", "curator"].includes(user.role)));
  const ticketTypesQuery = useQuery({
    queryKey: ["event-ticket-types", event?.id],
    queryFn: () => listEventTicketTypes(event!.id),
    enabled: Boolean(event),
  });
  const participantsQuery = useQuery({
    queryKey: ["event-participants-preview", event?.id],
    queryFn: () => listEventParticipants(event!.id, "user"),
    enabled: canManage,
    retry: false,
  });
  const relatedUsersQuery = useQuery({ queryKey: ["event", event?.id, "related-users"], queryFn: () => listEventRelatedUsers(event!.id), enabled: Boolean(event) });
  const followingQuery = useQuery({ queryKey: ["following", user?.id], queryFn: listFollowing, enabled: Boolean(user) });
  const recommendationsQuery = useQuery({ queryKey: ["event-recommendations", event?.id], queryFn: () => listEvents(new URLSearchParams({ pageSize: "20" })), enabled: Boolean(event) });
  const notificationQuery = useQuery({
    queryKey: ["content-notification", "event", event?.id],
    queryFn: () => getContentNotification("event", event!.id),
    enabled: Boolean(user && event),
  });
  const notificationMutation = useMutation({
    mutationFn: () =>
      setContentNotification(
        "event",
        event!.id,
        !notificationQuery.data?.enabled,
      ),
    onSuccess: (result) => {
      queryClient.setQueryData(
        ["content-notification", "event", event?.id],
        result,
      );
      setNotificationOpen(false);
    },
  });
  const ticketPurchase = useMutation({
    mutationFn: ({ id, quantity }: { id: string; quantity: number }) =>
      purchaseEventTickets(id, quantity, ticketTypesQuery.data?.find((item) => item.id === id)?.salesPlatform === "konnektora" ? ticketCouponCode : undefined),
    onSuccess: (_result, variables) => {
      setTicketPickerOpen(false);
      void ticketTypesQuery.refetch();
      const ticket = ticketTypesQuery.data?.find((item) => item.id === variables.id);
      setActionNotice({
        kind: "success",
        message:
          ticket?.salesPlatform === "door"
            ? language === "tr"
              ? "Bilet ayrıldı. Ödemeyi kapıda yapabilirsin."
              : "Your ticket is reserved. You can pay at the door."
            : language === "tr"
              ? "Bilet satın alındı. Biletlerim sayfasından görüntüleyebilirsin."
              : "Your ticket was purchased. You can view it under My tickets.",
      });
    },
  });
  const attendMutation = useMutation({
    mutationFn: requestEventAttendance,
    onSuccess: async (participation) => {
      await queryClient.cancelQueries({ queryKey: ["event", slug] });
      queryClient.setQueryData<KonnektoraEvent>(["event", slug], (previous) => {
        if (!previous) return previous;
        const counted = ["accepted", "attended"].includes(previous.viewerParticipation?.status ?? "");
        const nowCounted = ["accepted", "attended"].includes(participation.status);
        return { ...previous, viewerParticipation: { role: participation.role, status: participation.status }, attendeeCount: Math.max(0, (previous.attendeeCount ?? 0) + Number(nowCounted) - Number(counted)) };
      });
      leaveMutation.reset();
      refreshAttendance();
    },
  });
  const leaveMutation = useMutation({
    mutationFn: leaveEvent,
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: ["event", slug] });
      queryClient.setQueryData<KonnektoraEvent>(["event", slug], (previous) => previous ? { ...previous, viewerParticipation: previous.viewerParticipation && ["organizer", "manager"].includes(previous.viewerParticipation.role) ? { ...previous.viewerParticipation, status: "not_attending" } : null, attendeeCount: Math.max(0, (previous.attendeeCount ?? 0) - Number(["accepted", "attended"].includes(previous.viewerParticipation?.status ?? ""))) } : previous);
      attendMutation.reset();
      refreshAttendance();
    },
  });
  function refreshAttendance() {
    void queryClient.invalidateQueries({ queryKey: ["event", slug] });
    void queryClient.invalidateQueries({ queryKey: ["event", event?.id, "related-users"] });
    void queryClient.invalidateQueries({ queryKey: ["interaction-stats", "event", event?.id] });
    void queryClient.invalidateQueries({ queryKey: ["event-participants-preview", event?.id] });
  }
  const blockMutation = useMutation({
    mutationFn: () => createBlock("event", event!.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["events"] });
      void queryClient.invalidateQueries({ queryKey: ["blocks"] });
      navigate("/events");
    },
  });
  const archiveMutation = useMutation({ mutationFn: () => archiveMyEvent(event!.id), onSuccess: () => navigate("/events") });

  useEffect(() => {
    if (event?.id) void recordContentView("event", event.id);
  }, [event?.id]);

  if (isLoading) {
    return <section className="page">{language === "tr" ? "Etkinlik yükleniyor..." : "Loading event..."}</section>;
  }

  if (eventIsError) {
    const presentation = getServiceErrorPresentation(
      eventError,
      language === "tr" ? "Etkinlik bilgileri şu anda yüklenemedi. Lütfen tekrar dene." : "The event could not be loaded. Please try again.",
    );
    if (presentation.kind === "not-found") {
      return <NotFoundPage kind="event" />;
    }
    return (
      <section className="page not-found-page" role="alert">
        <p className="eyebrow">{language === "tr" ? "Etkinlik yüklenemedi" : "Event unavailable"}</p>
        <h1>{presentation.title}</h1>
        <p>{presentation.message}</p>
        <button className="primary-action" onClick={() => void refetchEvent()} type="button">
          {language === "tr" ? "Tekrar dene" : "Try again"}
        </button>
      </section>
    );
  }

  if (!event) {
    return <NotFoundPage kind="event" />;
  }
  const eventTagIds = new Set(event.tags.map((tag) => tag.id));
  const distanceCoordinates = eventDistanceCoordinates(event);
  const viewerLocalStart = viewerLocalStartNotice({ eventTimeZone: event.timezone, startsAt: event.startsAt, viewer: viewerProfileQuery.data, language });
  const eventCutoff = event.endsAt
    ? new Date(event.endsAt).getTime() + 12 * 60 * 60 * 1000
    : new Date(event.startsAt).getTime() + 24 * 60 * 60 * 1000;
  const inviteAllowed = canManage || event.viewerParticipation?.status === "accepted" || event.viewerParticipation?.status === "attended" || event.viewerParticipation?.status === "invited";
  const canLeave = Boolean(event.viewerParticipation) && ["accepted", "attended", "requested"].includes(event.viewerParticipation!.status);
  // 26/11 #102: "Sadece davetli" etkinliğe davet edilmemiş kullanıcıda katılım ve davet butonları pasif.
  const inviteOnlyLocked = Boolean(user) && !canLeave && eventInviteOnlyAccess(event, user?.id) === "locked";
  const invitedPreviewCount = canManage
    ? participantsQuery.data?.filter((item) => item.status === "invited").length ?? 0
    : (relatedUsersQuery.data ?? []).filter((item) => item.status === "invited").length;
  const recommendedEvents = (recommendationsQuery.data?.items ?? []).filter((item) => item.id !== event.id).map((item) => ({ item, score: item.tags.filter((tag) => eventTagIds.has(tag.id)).length * 5 + Number(item.organizerName === event.organizerName) * 3 + Number(Boolean(item.city && item.city === event.city)) * 2 + Math.min(item.attendeeCount ?? 0, 100) / 100 })).sort((a, b) => b.score - a.score).map(({ item }) => item).slice(0, 8);

  return (
    <article className="page detail-page">
      <ContentMediaGallery targetType="event" targetId={event.id} canManage={canManage} coverImageUrl={event.coverImageUrl} coverAlt={event.title} />
      <p className="eyebrow">
        {event.format === "online" ? language === "tr" ? "ÇEVRİM İÇİ" : "ONLINE" : event.format === "hybrid" ? language === "tr" ? "FİZİKSEL & ONLINE" /* 28/11 #51 */ : "IN PERSON & ONLINE" : language === "tr" ? "YÜZ YÜZE" : "IN PERSON"} {language === "tr" ? "ETKİNLİK" : "EVENT"} – {event.visibility === "open" ? language === "tr" ? "HERKESE AÇIK" : "OPEN TO EVERYONE" : event.visibility === "approval_required" ? language === "tr" ? "ONAY GEREKLİ" : "APPROVAL REQUIRED" : event.visibility === "hidden" ? language === "tr" ? "GİZLİ: SADECE DAVETLİLER GÖREBİLİR" : "HIDDEN: ONLY INVITEES CAN SEE IT" : language === "tr" ? "SADECE DAVETLİ" : "INVITE ONLY"}
      </p>
      <h1><a href={`/events/${event.slug}`}>{event.title}</a></h1>
      <div className="detail-meta">
        <span>
          <CalendarDays size={16} />
          {formatEventDateRange(event.startsAt, event.endsAt, { withDuration: true, locale })}
        </span>
        <span>
          <MapPin size={16} />
          {/* 09/08 #21: hibrit etkinlikte "Online & mekân, şehir" */}
          {event.format === "hybrid" ? "Online & " : null}
          {event.format === "online" ? (language === "tr" ? "Çevrim içi" : "Online") : event.place ? <Link to={`/places/${event.place.slug}`}>{event.place.name} · {[event.place.address, localizeCityName(event.place.city, language), localizeCountryName(event.place.country, language)].filter(Boolean).join(", ")}</Link> : [event.locationName, event.locationAddress, localizeCityName(event.city, language), localizeCountryName(event.country, language)].filter(Boolean).join(", ") || (language === "tr" ? "Konum belirtilmedi" : "Location not specified")}
        </span>
        {/* 28/11 #37: uzaklık adresten sonra, kurucudan önce; yeri belirtilmemiş/çevrim içi etkinlikte gösterilmez. */}
        {distanceCoordinates ? <DistanceLabel latitude={distanceCoordinates.latitude} longitude={distanceCoordinates.longitude}/> : null}
        <span>
          <ShieldCheck size={16} />
          {event.createdById ? <><FollowStar id={event.createdById}/><Link to={`/users/id/${event.createdById}`}>{event.organizerName || (language === "tr" ? "Konnektora topluluğu" : "Konnektora community")}</Link></> : event.organizerName || (language === "tr" ? "Konnektora topluluğu" : "Konnektora community")}
        </span>
      </div>
      <button className="detail-more-link" onClick={() => setMoreInfoOpen(true)} type="button">{language === "tr" ? "Etkinlik ve mekân hakkında daha fazla bilgi" : "More about the event and place"}</button>
      <div className="tag-row">
        {event.tags.map((tag) => (
          <Link key={tag.id} to={`/tags/${tag.slug}`}>#{tag.name}</Link>
        ))}
      </div>
      <div className="detail-actions event-primary-actions">
        {user ? (
          <button
            className="primary-action"
            disabled={inviteOnlyLocked || attendMutation.isPending || leaveMutation.isPending}
            title={inviteOnlyLocked ? language === "tr" ? "Bu etkinliğe yalnız davet edilen kullanıcılar katılabilir." : "Only invited people can join this event." : undefined}
            onClick={() => canLeave ? leaveMutation.mutate(event.id) : attendMutation.mutate(event.id)}
            type="button"
          >
            <Users size={18} />
            {leaveMutation.isPending
              ? language === "tr" ? "Ayrılıyor" : "Leaving"
              : canLeave
                ? event.viewerParticipation?.status === "requested"
                  ? language === "tr" ? "Katılım isteğini geri çek" : "Withdraw request"
                  : language === "tr" ? "Etkinlikten ayrıl" : "Leave event"
              : attendMutation.isPending
                ? language === "tr" ? "Gönderiliyor" : "Sending"
                : inviteOnlyLocked
                  ? language === "tr" ? "Sadece davetliler" : "Invitees only"
                : event.visibility === "invite_only" || event.visibility === "hidden"
                  ? language === "tr" ? "Daveti kabul et" : "Accept invitation"
                  : event.visibility === "approval_required"
                    ? language === "tr" ? "Katılım isteği gönder" : "Request to join"
                    : language === "tr" ? "Katıl" : "Join"}
          </button>
        ) : !user ? (
          <Link className="primary-action" to="/login">
            <Users size={18} />
            {language === "tr" ? "Katılmak için giriş yap" : "Log in to join"}
          </Link>
        ) : null}
        {user ? <button className="secondary-action" disabled={inviteOnlyLocked && !canManage} onClick={() => {
          if (Date.now() > eventCutoff) {
            setActionNotice({ kind: "error", message: language === "tr" ? "Bitmiş bir etkinliğe başkasını davet edemezsiniz. Bunda bir sorun olduğunu düşünüyorsanız Etkinlik Düzenle sayfasındaki etkinlik bitiş zamanını güncelleyerek tekrar deneyin." : "You cannot invite someone to an event that has ended. If this is incorrect, update the event end time and try again." });
            return;
          }
          if (!inviteAllowed) {
            setActionNotice({ kind: "error", message: language === "tr" ? "Sadece katılımcılar ve davetliler davet edebilir." : "Only attendees and invited people can send invitations." });
            return;
          }
          navigate(`/events/${event.slug}/invites`);
        }} type="button"><UserPlus size={18}/>{language === "tr" ? "Davet et" : "Invite"}</button> : <Link className="secondary-action" to={`/login?next=${encodeURIComponent(`/events/${event.slug}/invites`)}`}><UserPlus size={18}/>{language === "tr" ? "Davet et" : "Invite"}</Link>}
        <button className="secondary-action" onClick={() => setShareOpen(true)}><Share2 size={18}/>{language === "tr" ? "Paylaş" : "Share"}</button>
        <details className="detail-action-menu">
          <summary aria-label={language === "tr" ? "Etkinlik işlemleri" : "Event actions"}><MoreVertical size={20}/></summary>
          <div>
            {user ? <button aria-pressed={notificationQuery.data?.enabled} disabled={notificationMutation.isPending} onClick={() => setNotificationOpen(true)}><Bell size={18}/>{notificationQuery.data?.enabled ? language === "tr" ? "Açık bildirimleri kapat" : "Turn off active notifications" : language === "tr" ? "Bildirimleri aç" : "Turn on notifications" /* 27/08 #136 */}</button> : null}
            <button onClick={() => setCalendarOpen(true)}><CalendarDays size={18}/>{language === "tr" ? "Takvimime ekle" : "Add to calendar"}</button>
            {ticketTypesQuery.data?.length ? <button onClick={() => setTicketPickerOpen(true)}><CreditCard size={18}/>{language === "tr" ? "Biletleri gör" : "View tickets"}</button> : null}
            {/* 07/11 #51: "Bilet al" kaldırıldı; bilet "Biletleri gör" penceresinden seçilip alınır. */}
            {/* 07/11 #51: Etkileşim istatistikleri, Check-in kontrolünün üstünde */}
            <Link to={user ? `/stats/event/${event.id}?${new URLSearchParams({ name: event.title, back: `/events/${event.slug}` })}` : `/login?next=${encodeURIComponent(`/stats/event/${event.id}?${new URLSearchParams({ name: event.title, back: `/events/${event.slug}` })}`)}`}><BarChart3 size={18}/>{language === "tr" ? "Etkileşim istatistikleri" : "Interaction analytics"}</Link>
            {canManage ? <button onClick={() => {
              if (Date.now() > eventCutoff) {
                setActionNotice({ kind: "error", message: language === "tr" ? "Bitmiş bir etkinlik için check-in kontrolü yapamazsınız. Bunda bir sorun olduğunu düşünüyorsanız Etkinlik Düzenle sayfasındaki etkinlik bitiş zamanını güncelleyerek tekrar deneyin." : "You cannot run check-in for an event that has ended. Update the event end time if this is incorrect." });
                return;
              }
              navigate(`/events/${event.slug}/invites#check-in`);
            }} type="button"><UserCheck size={18}/>{language === "tr" ? "Check-in kontrolü" : "Check-in control"}</button> : null}
            {canManage ? <Link to={`/events/create?copy=${event.id}`}><Copy size={18}/>{language === "tr" ? "Etkinliği kopyala" : "Copy event"}</Link> : null}
            {canManage ? <Link to={`/events/create?edit=${event.id}`}><Pencil size={18}/>{language === "tr" ? "Etkinliği düzenle" : "Edit event"}</Link> : null}
            {canManage ? <button disabled={archiveMutation.isPending} onClick={() => window.confirm(language === "tr" ? "Etkinlik silinsin mi? Satılmış tüm biletler otomatik olarak iade edilecek ve bu işlem geri alınamayacaktır." : "Delete this event? All sold tickets will be refunded automatically and this action cannot be undone.") && archiveMutation.mutate()}><Trash2 size={18}/>{language === "tr" ? "Etkinliği sil" : "Delete event"}</button> : null}
            {user && !canManage ? <button onClick={() => setReportOpen((current) => !current)}><Flag size={18}/>{language === "tr" ? "Etkinliği rapor et" : "Report event"}</button> : null}
            {user && !canManage ? <button disabled={blockMutation.isPending} onClick={() => blockMutation.mutate()}><Ban size={18}/>{language === "tr" ? "Etkinliği engelle" : "Block event"}</button> : null}
          </div>
        </details>
      </div>
      {actionNotice ? (
        <div
          className={actionNotice.kind === "error" ? "form-error detail-action-notice" : "form-success detail-action-notice"}
          role={actionNotice.kind === "error" ? "alert" : "status"}
        >
          <span>{actionNotice.message}</span>
          <button aria-label={language === "tr" ? "Mesajı kapat" : "Dismiss message"} onClick={() => setActionNotice(null)} type="button">×</button>
        </div>
      ) : null}
      {ticketPickerOpen ? (
        <div
          className="emotion-modal ticket-picker-dialog"
          role="dialog"
          aria-modal="true"
          aria-label={language === "tr" ? "Biletler" : "Tickets"}
        >
          <div>
            <button
              aria-label={language === "tr" ? "Kapat" : "Close"}
              onClick={() => setTicketPickerOpen(false)}
            >
              ×
            </button>
            <h2>{language === "tr" ? "Biletler" : "Tickets"}</h2>
            <p>{language === "tr" ? "Satın aldığın biletlere Biletlerim sayfasından erişebilirsin." : "You can access purchased tickets from My tickets."}</p>
            <div className="admin-list">
              {ticketTypesQuery.data?.map((type) => {
                const quantity = ticketQuantities[type.id] ?? 0;
                const isOnlineSale = type.salesPlatform === "konnektora";
                const unavailable =
                  type.status !== "active" || (isOnlineSale && type.remaining <= 0);
                return (
                  <article className="admin-list-row" key={type.id}>
                    <div>
                      <strong>{type.name}</strong>
                      <span>{type.description}</span>
                      <span>
                        {type.price
                          ? new Intl.NumberFormat(language === "tr" ? "tr-TR" : "en-GB", {
                              style: "currency",
                              currency: type.currency,
                            }).format(type.price)
                          : language === "tr" ? "Ücretsiz" : "Free"}{" "}
                        {isOnlineSale ? <>· {type.remaining} {language === "tr" ? "kaldı" : "remaining"}</> : null}
                      </span>
                      {ticketWindowText(type.saleStartsAt, type.saleEndsAt, "sale", language) ? <small>{ticketWindowText(type.saleStartsAt, type.saleEndsAt, "sale", language)}</small> : null}
                      {ticketWindowText(type.gateOpensAt, type.gateClosesAt, "gate", language) ? <small>{ticketWindowText(type.gateOpensAt, type.gateClosesAt, "gate", language)}</small> : null}
                    </div>
                    <div className="row-actions">
                      {isOnlineSale ? <>
                      <button
                        disabled={quantity <= 0}
                        onClick={() =>
                          setTicketQuantities((values) => ({
                            ...values,
                            [type.id]: Math.max(0, quantity - 1),
                          }))
                        }
                      >
                        −
                      </button>
                      <strong>{quantity}</strong>
                      <button
                        disabled={
                          unavailable ||
                          quantity >= Math.min(20, type.remaining, type.perUserLimit ?? 20)
                        }
                        onClick={() =>
                          setTicketQuantities((values) => ({
                            ...values,
                            [type.id]: quantity + 1,
                          }))
                        }
                      >
                        +
                      </button>
                      </> : null}
                      {type.salesPlatform !== "door" ? <button
                        className="primary-action"
                        disabled={unavailable || (isOnlineSale ? quantity < 1 || ticketPurchase.isPending : !type.externalSalesUrl)}
                        onClick={() => { if (isOnlineSale) ticketPurchase.mutate({ id: type.id, quantity }); else if (type.externalSalesUrl) window.open(type.externalSalesUrl, "_blank", "noopener,noreferrer"); }}
                      >
                        {unavailable ? language === "tr" ? "Tükendi" : "Sold out" : type.salesPlatform === "external" ? language === "tr" ? "Satış sayfasına git" : "Go to sales page" : language === "tr" ? "Satın al" : "Buy"}
                      </button> : null}
                    </div>
                  </article>
                );
              })}
            </div>
            {ticketTypesQuery.data?.some((type) => type.salesPlatform === "konnektora") ? <TicketCouponField onChange={setTicketCouponCode} tickets={ticketTypesQuery.data.filter((type) => type.salesPlatform === "konnektora").map((type) => ({ id: type.id, quantity: ticketQuantities[type.id] ?? 0 }))}/> : null}
            {ticketPurchase.isError ? (
              <p className="form-error">{getServiceErrorMessage(ticketPurchase.error, language === "tr" ? "Bilet satın alınamadı. Stok ve satış zamanını kontrol et." : "The ticket could not be purchased. Check availability and sale times.")}</p>
            ) : null}
          </div>
        </div>
      ) : null}
      <ReportDialog onClose={() => setReportOpen(false)} open={reportOpen} targetId={event.id} targetType="event"/>
      {attendMutation.data ? (
        <p className="form-success">
          {attendMutation.data.status === "accepted"
            ? language === "tr" ? "Katılımın onaylandı." : "Your attendance is confirmed."
            : language === "tr" ? "Katılım talebin organizatöre gönderildi." : "Your attendance request was sent to the organiser."}
        </p>
      ) : null}
      {leaveMutation.isError ? <p className="form-error" role="alert">{getServiceErrorMessage(leaveMutation.error, language === "tr" ? "Etkinlikten ayrılamadın. Tekrar dene." : "Could not leave the event. Try again.")}</p> : null}
      {attendMutation.isError ? (
        <p className="form-error">
          {getServiceErrorMessage(attendMutation.error, event.visibility === "invite_only" || event.visibility === "hidden" ? language === "tr" ? "Bu etkinliğe katılmak için organizatör daveti gerekiyor." : "You need an organiser invitation to join this event." : language === "tr" ? "Katılım talebi gönderilemedi. Lütfen tekrar dene." : "The attendance request could not be sent. Please try again.")}
        </p>
      ) : null}
      <section className="admin-form event-attendee-preview">
        <h2>{language === "tr" ? "Katılımcılar" : "Attendees"}</h2>
        <span className="attendee-avatar-stack">{(relatedUsersQuery.data ?? []).filter(item => !item.isProvisional && ["accepted", "attended"].includes(item.status ?? "")).slice(0, 8).map((participant) => <Link key={participant.id} title={participant.name} to={`/users/id/${participant.id}`}>{participant.avatarUrl ? <img alt="" src={resolveMediaUrl(participant.avatarUrl)}/> : participant.name?.[0] ?? "?"}</Link>)}</span>
        <strong className="related-count-links"><Link to={`/events/${event.slug}/users?filter=attendees`}>{event.attendeeCount ?? relatedUsersQuery.data?.length ?? 0} {language === "tr" ? "katılımcı" : (event.attendeeCount ?? relatedUsersQuery.data?.length ?? 0) === 1 ? "attendee" : "attendees"}</Link>{canManage && event.visibility === "approval_required" ? <><span>·</span><Link to={`/events/${event.slug}/users?filter=pending`}>{participantsQuery.data?.filter((item) => item.status === "requested").length ?? 0} {language === "tr" ? "bekleyen" : "pending"}</Link></> : null}<span>·</span><Link to={`/events/${event.slug}/users?filter=invited`}>{invitedPreviewCount} {language === "tr" ? "davetli" : "invited"}</Link><span>·</span><Link to={`/events/${event.slug}/users?filter=following`}>{(relatedUsersQuery.data ?? []).filter((participant) => (followingQuery.data ?? []).some((item) => item.id === participant.id)).length} {language === "tr" ? "takip ettiğin kişi" : "people you follow"}</Link></strong>
      </section>
      <section className="detail-copy" id="more-info">
        <RichText text={!overviewExpanded && event.description.length > 650 ? `${event.description.slice(0, 650).trim()}…` : event.description} />
        {event.description.length > 650 ? <button className="text-action" onClick={() => setOverviewExpanded((expanded) => !expanded)} type="button">{overviewExpanded ? language === "tr" ? "Daha az göster" : "Show less" : language === "tr" ? "Devamını göster" : "Show more"}</button> : null}
      </section>
      {moreInfoOpen ? <div className="dialog-backdrop" role="presentation" onMouseDown={() => setMoreInfoOpen(false)}><section aria-modal="true" aria-labelledby="event-more-title" className="content-dialog event-more-dialog" onMouseDown={(event) => event.stopPropagation()} role="dialog"><div className="section-header"><div><p className="eyebrow">{language === "tr" ? "Etkinlik ve mekân" : "Event and place"}</p><h2 id="event-more-title">{event.title}</h2></div><button onClick={() => setMoreInfoOpen(false)} type="button">{language === "tr" ? "Kapat" : "Close"}</button></div>{event.format !== "online" && event.latitude != null && event.longitude != null ? <LocationMap items={[{ id: event.id, title: event.place?.name ?? event.locationName ?? event.title, latitude: event.latitude, longitude: event.longitude, location: [event.place?.address || event.locationAddress, localizeCityName(event.city ?? event.place?.city, language), localizeCountryName(event.country ?? event.place?.country, language)].filter(Boolean).join(", ") }]} /> : null}<dl className="event-more-facts"><div><dt>{language === "tr" ? "Zaman" : "Time"}</dt><dd>{formatEventDateRange(event.startsAt, event.endsAt, { withDuration: true, locale })} ({formatTimeZoneOffset(event.timezone, event.startsAt)}){viewerLocalStart ? <small className="event-viewer-local-start">{viewerLocalStart}</small> : null}</dd></div><div><dt>Format</dt><dd>{event.format === "online" ? language === "tr" ? "Çevrim içi" : "Online" : event.format === "hybrid" ? language === "tr" ? "Fiziksel & online" : "In person & online" : language === "tr" ? "Yüz yüze" : "In person"}</dd></div><div><dt>{language === "tr" ? "Katılım" : "Access"}</dt><dd>{event.visibility === "open" ? language === "tr" ? "Herkese açık" : "Open to everyone" : event.visibility === "approval_required" ? language === "tr" ? "Onay gerekli" : "Approval required" : event.visibility === "hidden" ? language === "tr" ? "Gizli - sadece davetliler görebilir" : "Hidden - only invitees can see it" : language === "tr" ? "Sadece davetli" : "Invite only"}</dd></div>{event.format !== "online" ? <><div><dt>{language === "tr" ? "Etkinlik yeri" : "Event location"}</dt><dd>{event.place ? <Link to={`/places/${event.place.slug}`}>{event.place.name}</Link> : event.locationName || (language === "tr" ? "Konum adı belirtilmedi" : "Location name not provided")}</dd></div><div><dt>{language === "tr" ? "Adres" : "Address"}</dt><dd>{[event.place?.address || event.locationAddress, localizeCityName(event.city ?? event.place?.city, language), localizeCountryName(event.country ?? event.place?.country, language)].filter(Boolean).join(", ") || (event.latitude != null && event.longitude != null ? `${event.latitude}, ${event.longitude}` : language === "tr" ? "Adres belirtilmedi" : "Address not provided")}</dd></div></> : null}{event.format !== "offline" ? <div><dt>{language === "tr" ? "Canlı etkinlik bağlantısı" : "Live event URL"}</dt><dd>{event.liveUrl ? <a href={event.liveUrl} rel="noreferrer" target="_blank">{event.liveUrl}<ExternalLink size={14}/></a> : language === "tr" ? "Henüz belirtilmedi." /* 28/11 #30 */ : "Not specified yet."}</dd></div> : null}</dl></section></div> : null}
      {ticketTypesQuery.data?.length ? (
        <section className="admin-form event-ticket-summary" id="tickets">
          <h2>{language === "tr" ? "Biletler" : "Tickets"}</h2>
          <p>
            {Math.min(...ticketTypesQuery.data.map((item) => item.price)) ===
            Math.max(...ticketTypesQuery.data.map((item) => item.price))
              ? `${language === "tr" ? "Bilet" : "Ticket"}: ${new Intl.NumberFormat(language === "tr" ? "tr-TR" : "en-GB", { style: "currency", currency: ticketTypesQuery.data[0]!.currency }).format(ticketTypesQuery.data[0]!.price)}`
              : `${language === "tr" ? "Bilet" : "Ticket"}: ${[...new Set(ticketTypesQuery.data.map(item => item.currency))].map(currency => { const prices = ticketTypesQuery.data!.filter(item => item.currency === currency).map(item => item.price); const format = (price: number) => new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code" }).format(price).replace("TRY", "TL"); return `${format(Math.min(...prices))} – ${format(Math.max(...prices))}`; }).join(" · ")}`}
          </p>
          <button
            className="primary-action"
            onClick={() => setTicketPickerOpen(true)}
          >
            {language === "tr" ? "Biletleri gör" : "View tickets"}
          </button>
        </section>
      ) : null}
      {/* 28/11 #50: Biletler ile Program arasında canlı yayın bandı. */}
      <LiveStreamBar event={event} />
      {event.timeline ? (
        <section className="admin-form">
          <h2>{language === "tr" ? "Genel bakış" : "Overview"}</h2>
          <p>
            <RichText text={event.timeline} />
          </p>
          {event.liveUrl ? (
            <a
              className="primary-action"
              href={event.liveUrl}
              rel="noreferrer"
              target="_blank"
            >
              {language === "tr" ? "Canlı yayına katıl" : "Join live stream"} <ExternalLink size={18} />
            </a>
          ) : null}
        </section>
      ) : null}
      {event.lineup?.length ? (
        <section className="admin-form event-program">
          <h2>{language === "tr" ? "Program" : "Programme"}</h2>
          <div className="admin-list">
            {event.lineup.map((item, index) =>
              item.type === "heading" ? (
                <h3 className="program-heading" key={`${item.title}-${index}`}>
                  {item.title}
                </h3>
              ) : item.type === "subheading" ? (
                <h4
                  className="program-subheading"
                  key={`${item.title}-${index}`}
                >
                  {item.title}
                </h4>
              ) : (
                <article
                  className={`admin-list-row program-${item.type ?? "session"}`}
                  key={`${item.startsAt ?? item.title}-${index}`}
                  onClickCapture={() => { if (item.type !== "break") void recordContentAction("event", event.id, `lineup_${index}`).catch(() => undefined); /* 07/11 #73 */ }}
                >
                  <div>
                    <strong>
                      {item.type === "break" ? (
                        <>☕ <RichText text={item.title} /></>
                      ) : event.tags.find((tag) => tag.name.toLocaleLowerCase("tr-TR") === item.title.toLocaleLowerCase("tr-TR")) ? (
                        <Link to={`/tags/${event.tags.find((tag) => tag.name.toLocaleLowerCase("tr-TR") === item.title.toLocaleLowerCase("tr-TR"))!.slug}`}>#{item.title}</Link>
                      ) : (
                        <RichText text={item.title} />
                      )}
                      {item.startsAt ? <time>{new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.startsAt))}</time> : null}
                    </strong>
                    {item.description ? (
                      <span>
                        <RichText text={item.description} />
                      </span>
                    ) : null}
                  </div>
                </article>
              ),
            )}
          </div>
        </section>
      ) : null}
      {event.externalRegistrationUrl ? (
        <a
          className="primary-action"
          href={event.externalRegistrationUrl}
          rel="noreferrer"
          target="_blank"
        >
          {language === "tr" ? "Kayıt sayfası" : "Registration page"}
          <ExternalLink size={18} />
        </a>
      ) : null}
      <ContentComments
        shareContext={{ title: event.title, location: event.place?.name ?? event.locationName ?? event.city ?? "", date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: event.timezone }).format(new Date(event.startsAt)), tags: event.tags.slice().sort((a, b) => b.usageCount - a.usageCount).map(tag => tag.name), icon: "🎪", instagramCaption: (post) => eventPostInstagramCaption({ ...post, eventTitle: event.title, venue: event.place?.name ?? event.locationName, city: event.place?.city ?? event.city, startsAt: event.startsAt, timezone: event.timezone }, language) }}
        targetId={event.id}
        targetType="event"
        title={language === "tr" ? "Etkinlik yorumları" : "Event posts and comments"}
        organizerId={event.createdById}
        canManage={canManage}
      />
      {recommendedEvents.length ? <section className="admin-form event-recommendations"><div className="section-header compact"><div><h2>{language === "tr" ? "İlginizi çekebilecek diğer etkinlikler" : "Other events you may like"}</h2><p>{language === "tr" ? "Ortak ilgi alanları, konum, organizatör ve popülerliğe göre seçildi." : "Selected by shared interests, location, organiser and popularity."}</p></div></div><div className="event-grid recommendation-carousel">{recommendedEvents.map((item) => <EventCard event={item} key={item.id}/>)}</div></section> : null}
      {calendarOpen ? <CalendarDialog event={{ title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, location: [event.locationName, event.locationAddress, event.city, event.country].filter(Boolean).join(", "), description: event.description, url: new URL(`/events/${event.slug}`, window.location.origin).toString(), timezone: event.timezone }} onClose={() => setCalendarOpen(false)}/> : null}
      <NotificationDialog
        calendar={{ title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, location: [event.locationName, event.locationAddress, event.city, event.country].filter(Boolean).join(", "), description: event.description, url: new URL(`/events/${event.slug}`, window.location.origin).toString() }}
        open={notificationOpen}
        onClose={() => setNotificationOpen(false)}
        enabled={Boolean(notificationQuery.data?.enabled)}
        pending={notificationMutation.isPending}
        onConfirm={() => notificationMutation.mutate()}
        title={event.title}
      />
      <ShareDialog
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        targetId={event.id}
        targetType="event"
        title={event.title}
        text={[`🎪 ${event.title}`, `📍 ${event.place?.name ?? event.locationName ?? event.city ?? ""}`, `📅 ${new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: event.timezone }).format(new Date(event.startsAt))}`, event.tags.slice().sort((a, b) => b.usageCount - a.usageCount).slice(0, 4).map((tag) => `#${tag.name}`).join(" "), "🌎 Konnektora →"].filter(Boolean).join("\n")}
        instagramText={eventInstagramCaption({ title: event.title, venue: event.place?.name ?? event.locationName ?? event.city, startsAt: event.startsAt, timezone: event.timezone, tags: event.tags.slice().sort((a, b) => b.usageCount - a.usageCount).map((tag) => tag.name) }, language)}
        instagramImageUrl={event.coverImageUrl ? resolveMediaUrl(event.coverImageUrl) : null}
        storyDetails={{
          startsAt: event.startsAt,
          endsAt: event.endsAt,
          timezone: event.timezone,
          venue: event.place?.name ?? event.locationName,
          address: event.place?.address ?? event.locationAddress,
          city: event.place?.city ?? event.city,
        }}
        url={new URL(`/events/${event.slug}`, window.location.origin).toString()}
      />
    </article>
  );
}
