import { PressKitPage } from "./pages/PressKitPage";
import { LegalPage, CookiePreferencesPage } from "./pages/LegalPage";
import { WalletPage } from "./pages/WalletPage";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { lazy as reactLazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  createBrowserRouter,
  isRouteErrorResponse,
  Navigate,
  RouterProvider,
  useRouteError,
} from "react-router-dom";
import { AppLayout } from "./components/AppLayout";
import { ServiceFeedback } from "./components/ServiceFeedback";
import { ApiHttpError, getUserSession, USER_SESSION_CHANGED_EVENT } from "./lib/api";
import { publicSiteHref } from "./lib/domains";
import { LanguageProvider, useLanguage } from "./lib/i18n";
import "./styles.css";
import "./styles/nov17-backoffice.css";
import "./styles/nov17-share.css";
import "./styles/nov17-composer.css";
import "./styles/nov17-stats.css";
import "./styles/nov17-events.css";
import "./styles/nov18-mobile.css";
import "./styles/nov19.css";
import "./styles/nov23.css";
import "./styles/nov26-places.css";
import "./styles/nov26-media.css";
import "./styles/nov28-search.css";
import "./styles/dec15.css";
import { TopLoadingStrip } from "./components/TopLoadingBar";

const chunkReloadKey = "konnektora:chunk-reload";
const chunkLoadErrorPattern =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i;

const lazy: typeof reactLazy = (loader) =>
  reactLazy(async () => {
    try {
      const module = await loader();
      sessionStorage.removeItem(chunkReloadKey);
      return module;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const reloadMarker = `${window.location.pathname}${window.location.search}`;

      if (
        chunkLoadErrorPattern.test(message) &&
        sessionStorage.getItem(chunkReloadKey) !== reloadMarker
      ) {
        sessionStorage.setItem(chunkReloadKey, reloadMarker);
        window.location.reload();
        return await new Promise<never>(() => undefined);
      }

      throw error;
    }
  });

function RouteErrorPage() {
  const { language } = useLanguage();
  const t = (tr: string, en: string) => language === "tr" ? tr : en;
  const error = useRouteError();
  const serviceError = isRouteErrorResponse(error)
    ? { message: error.statusText, status: error.status }
    : error;

  return (
    <main className="route-error-page" role="alert">
      <div className="loading-mark" aria-hidden="true" />
      <span className="eyebrow">{t("Bağlantı yenilenemedi", "The connection could not be refreshed")}</span>
      <h1>{t("Sayfayı yeniden yükleyelim.", "Let's reload the page.")}</h1>
      <ServiceFeedback
        error={serviceError}
        fallback={t("Sayfa yüklenirken beklenmeyen bir sorun oluştu. Yeniden deneyebilirsin.", "An unexpected problem occurred while loading the page. You can try again.")}
        onRetry={() => window.location.reload()}
      />
      <div className="row-actions">
        <a className="secondary-action" href={publicSiteHref()}>
          {t("Ana sayfaya dön", "Back to home")}
        </a>
      </div>
    </main>
  );
}

function LoadingScreen() {
  const { language } = useLanguage();
  return <><TopLoadingStrip/><div className="page route-loading app-loading-screen" role="status"><div className="loading-mark" aria-hidden="true"/><strong>{language === "tr" ? "Sayfa yükleniyor…" : "Loading page…"}</strong><span>{language === "tr" ? "İçerik hazırlanıyor" : "Preparing content"}</span></div></>;
}

const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((module) => ({
    default: module.AccountPage,
  })),
);
const AdminDashboardPage = lazy(() =>
  import("./pages/AdminDashboardPage").then((module) => ({
    default: module.AdminDashboardPage,
  })),
);
const AcceptInvitePage = lazy(() =>
  import("./pages/AuthTokenPage").then((module) => ({
    default: module.AcceptInvitePage,
  })),
);
const ResetPasswordPage = lazy(() =>
  import("./pages/AuthTokenPage").then((module) => ({
    default: module.ResetPasswordPage,
  })),
);
const VerifyEmailPage = lazy(() =>
  import("./pages/AuthTokenPage").then((module) => ({
    default: module.VerifyEmailPage,
  })),
);
const ContactPage = lazy(() =>
  import("./pages/ContactPage").then((module) => ({
    default: module.ContactPage,
  })),
);
const HelpCenterPage = lazy(() =>
  import("./pages/HelpCenterPage").then((module) => ({
    default: module.HelpCenterPage,
  })),
);
const ContactsPage = lazy(() =>
  import("./pages/ContactsPage").then((module) => ({
    default: module.ContactsPage,
  })),
);
const EventDetailPage = lazy(() =>
  import("./pages/EventDetailPage").then((module) => ({
    default: module.EventDetailPage,
  })),
);
const EventsPage = lazy(() =>
  import("./pages/EventsPage").then((module) => ({
    default: module.EventsPage,
  })),
);
const HomePage = lazy(() =>
  import("./pages/HomePage").then((module) => ({ default: module.HomePage })),
);
const FeedPage = lazy(() =>
  import("./pages/FeedPage").then((module) => ({ default: module.FeedPage })),
);
const CommunityPage = lazy(() =>
  import("./pages/CommunityPage").then((module) => ({
    default: module.CommunityPage,
  })),
);
const GuestListDetailPage = lazy(() =>
  import("./components/GuestListHub").then((module) => ({
    default: module.GuestListDetailPage,
  })),
);
const BusinessLandingPage = lazy(() =>
  import("./pages/BusinessLandingPage").then((module) => ({
    default: module.BusinessLandingPage,
  })),
);
const CuratorSettingsPage = lazy(() =>
  import("./pages/CuratorSettingsPage").then((module) => ({ default: module.CuratorSettingsPage })),
);
const StorePage = lazy(() =>
  import("./pages/StorePage").then((module) => ({ default: module.StorePage })),
);
const CampaignsPage = lazy(() =>
  import("./pages/CampaignsPage").then((module) => ({ default: module.CampaignsPage })),
);
const CuratorsPage = lazy(() =>
  import("./pages/CuratorsPage").then((module) => ({
    default: module.CuratorsPage,
  })),
);
const CorporateKycPage = lazy(() =>
  import("./pages/CorporateKycPage").then((module) => ({
    default: module.CorporateKycPage,
  })),
);
const MobileAppPage = lazy(() =>
  import("./pages/MobileAppPage").then((module) => ({
    default: module.MobileAppPage,
  })),
);
const MessagesPage = lazy(() =>
  import("./pages/MessagesPage").then((module) => ({
    default: module.MessagesPage,
  })),
);
const IdentityPage = lazy(() =>
  import("./pages/IdentityPage").then((module) => ({
    default: module.IdentityPage,
  })),
);
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((module) => ({
    default: module.SearchPage,
  })),
);
const PublicProfilePage = lazy(() =>
  import("./pages/PublicProfilePage").then((module) => ({
    default: module.PublicProfilePage,
  })),
);
const MutualismPage = lazy(() =>
  import("./pages/MutualismPage").then((module) => ({
    default: module.MutualismPage,
  })),
);
const OnboardingPage = lazy(() =>
  import("./pages/OnboardingPage").then((module) => ({
    default: module.OnboardingPage,
  })),
);
const NotificationsPage = lazy(() =>
  import("./pages/NotificationsPage").then((module) => ({
    default: module.NotificationsPage,
  })),
);
const TicketsPage = lazy(() =>
  import("./pages/TicketsPage").then((module) => ({
    default: module.TicketsPage,
  })),
);
const TagsPage = lazy(() =>
  import("./pages/TagsPage").then((module) => ({ default: module.TagsPage })),
);
const PlacesPage = lazy(() =>
  import("./pages/PlacesPage").then((module) => ({
    default: module.PlacesPage,
  })),
);
const PlaceDetailPage = lazy(() =>
  import("./pages/PlaceDetailPage").then((module) => ({
    default: module.PlaceDetailPage,
  })),
);
const EventInviteManagementPage = lazy(() =>
  import("./pages/InviteManagementPage").then((module) => ({
    default: module.EventInviteManagementPage,
  })),
);
const PlaceInviteManagementPage = lazy(() =>
  import("./pages/InviteManagementPage").then((module) => ({
    default: module.PlaceInviteManagementPage,
  })),
);
const RelatedUsersPage = lazy(() =>
  import("./pages/RelatedUsersPage").then((module) => ({
    default: module.RelatedUsersPage,
  })),
);
const PolicyPage = lazy(() =>
  import("./pages/PolicyPage").then((module) => ({
    default: module.PolicyPage,
  })),
);
const DataDeletionPage = lazy(() =>
  import("./pages/DataDeletionPage").then((module) => ({ default: module.DataDeletionPage })),
);
const SettingsCenterPage = lazy(() =>
  import("./pages/SettingsCenterPage").then((module) => ({ default: module.SettingsCenterPage })),
);
const SettingsSectionPage = lazy(() =>
  import("./pages/SettingsCenterPage").then((module) => ({ default: module.SettingsSectionPage })),
);
const InteractionStatsPage = lazy(() =>
  import("./pages/InteractionStatsPage").then((module) => ({ default: module.InteractionStatsPage })),
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage").then((module) => ({ default: module.NotFoundPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiHttpError && error.status >= 400 && error.status < 500) {
          return false;
        }
        return failureCount < 2;
      },
    },
  },
});

let cachedSessionId = getUserSession()?.id;
window.addEventListener(USER_SESSION_CHANGED_EVENT, () => {
  const nextId = getUserSession()?.id;
  if (nextId !== cachedSessionId) {
    cachedSessionId = nextId;
    queryClient.clear();
  }
});

const router = createBrowserRouter([
  {
    path: "/mobile",
    element: <MobileAppPage />,
    errorElement: <RouteErrorPage />,
  },
  {
    path: "/",
    element: <AppLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      { path: "business", element: <BusinessLandingPage /> },
      { path: "kampanyalar", element: <CampaignsPage /> },
      { path: "for-business", element: <Navigate replace to="/business" /> },
      { path: "curators", element: <CuratorsPage /> },
      { path: "events", element: <EventsPage /> },
      { path: "events/:slug", element: <EventDetailPage /> },
      {
        path: "events/:slug/users",
        element: <RelatedUsersPage kind="event" />,
      },
      { path: "places", element: <PlacesPage /> },
      { path: "places/:slug", element: <PlaceDetailPage /> },
      { path: "places/:slug/edit", element: <PlaceDetailPage editPage /> },
      {
        path: "places/:slug/users",
        element: <RelatedUsersPage kind="place" />,
      },
      { path: "search", element: <SearchPage /> },
      { path: "users/:username", element: <PublicProfilePage /> },
      { path: "users/id/:userId", element: <PublicProfilePage /> },
      { path: "users/:username/mutualism", element: <MutualismPage /> },
      { path: "users/id/:userId/mutualism", element: <MutualismPage /> },
      { path: "tags", element: <TagsPage /> },
      { path: "tags/:slug", element: <TagsPage /> },
      { path: "tags/:slug/users", element: <RelatedUsersPage kind="tag" /> },
      { path: "stats/:targetType/:targetId", element: <InteractionStatsPage /> },
      { path: "contact", element: <ContactPage /> },
      { path: "press", element: <PressKitPage /> },
      { path: "help", element: <HelpCenterPage /> },
      { path: "help/faqs", element: <HelpCenterPage /> },
      { path: "help/faqs/:categorySlug", element: <HelpCenterPage /> },
      { path: "help/rules", element: <HelpCenterPage /> },
      { path: "help/faq/:faqId", element: <HelpCenterPage /> },
      { path: "help/search", element: <HelpCenterPage /> },
      {
        children: [
          { path: "feed", element: <FeedPage /> },
          { path: "community", element: <CommunityPage /> },
          { path: "community/guest-lists/:listId", element: <GuestListDetailPage /> },
          { path: "finance", element: <Navigate to="/settings/business" replace /> },
          { path: "settings/billing", element: <WalletPage billingOnly /> },
          { path: "wallet", element: <WalletPage /> },
          { path: "finance/kyc", element: <CorporateKycPage /> },
          { path: "store", element: <StorePage /> },
          { path: "messages", element: <MessagesPage /> },
          { path: "identity", element: <IdentityPage /> },
          { path: "onboarding", element: <OnboardingPage /> },
          { path: "notifications", element: <NotificationsPage /> },
          { path: "tickets", element: <TicketsPage /> },
          { path: "login", element: <AccountPage initialMode="login" /> },
          { path: "events/create", element: <AccountPage eventCreator /> },
          { path: "events/:slug/invites", element: <EventInviteManagementPage /> },
          { path: "places/:slug/invites", element: <PlaceInviteManagementPage /> },
          { path: "account", element: <Navigate replace to="/settings" /> },
          { path: "settings", element: <SettingsCenterPage /> },
          { path: "settings/profile-pictures", element: <SettingsSectionPage section="profile-pictures" /> },
          { path: "settings/profile", element: <SettingsSectionPage section="profile" /> },
          { path: "settings/account", element: <SettingsSectionPage section="account" /> },
          { path: "settings/notifications", element: <SettingsSectionPage section="notifications" /> },
          { path: "settings/privacy", element: <SettingsSectionPage section="privacy" /> },
          { path: "settings/business", element: <SettingsSectionPage section="business" /> },
          { path: "settings/curator", element: <CuratorSettingsPage /> },
          { path: "contacts", element: <ContactsPage /> },
          { path: "verify-email", element: <VerifyEmailPage /> },
          { path: "reset-password", element: <ResetPasswordPage /> },
          { path: "accept-invite", element: <AcceptInvitePage /> },
          { path: "admin", element: <AdminDashboardPage /> },
          // 17/10 #1: bu ekranlar artık backoffice yan menüsünün birer bölümü.
          { path: "admin/kyc", element: <Navigate replace to="/admin?section=kyc" /> },
          { path: "admin/notifications", element: <Navigate replace to="/admin?section=notification-deliveries" /> },
        ],
      },
      { path: "privacy", element: <PolicyPage type="privacy" /> },
      { path: "data-deletion", element: <DataDeletionPage /> },
      { path: "terms", element: <PolicyPage type="terms" /> },
      { path: "cookies", element: <LegalPage type="cookies" /> },
      { path: "kvkk", element: <LegalPage type="kvkk" /> },
      { path: "information", element: <LegalPage type="information" /> },
      { path: "distance-selling", element: <LegalPage type="distance-selling" /> },
      { path: "pre-information", element: <LegalPage type="pre-information" /> },
      { path: "cookie-preferences", element: <CookiePreferencesPage /> },
      { path: "about", element: <PolicyPage type="about" /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <Suspense
          fallback={<LoadingScreen />}
        >
          <RouterProvider router={router} />
        </Suspense>
      </QueryClientProvider>
    </LanguageProvider>
  </React.StrictMode>,
);
