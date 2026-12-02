import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AlreadyMemberDialog } from "../components/AlreadyMemberDialog";
import { SiteFooter } from "../components/SiteFooter";
import { LanguageProvider } from "../lib/i18n";
import { AcceptInvitePage } from "../pages/AuthTokenPage";
import { CampaignsPage } from "../pages/CampaignsPage";
import { OnboardingPage } from "../pages/OnboardingPage";
import { StorePage } from "../pages/StorePage";

const api = vi.hoisted(() => ({
  getUserSession: vi.fn(),
  updateUserSession: vi.fn(),
  getCampaignProgress: vi.fn(),
  getPlanCatalog: vi.fn(),
  getMembership: vi.fn(),
  listMyEvents: vi.fn(),
  getOnboardingStatus: vi.fn(),
  getMyProfile: vi.fn(),
  getDiscoveryFeed: vi.fn(),
  listProfileMedia: vi.fn(),
  listTags: vi.fn(),
  getProfileAffinities: vi.fn(),
  listMemberSuggestions: vi.fn(),
}));
vi.mock("../lib/api", async () => ({ ...(await vi.importActual<typeof import("../lib/api")>("../lib/api")), ...api }));

const member = { id: "11111111-1111-4111-8111-111111111111", name: "Ada", email: "ada@example.com", role: "user", status: "active", accountType: "individual", onboardingCompleted: true };
function renderAt(path: string, routes: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><LanguageProvider><MemoryRouter initialEntries={[path]}><AlreadyMemberDialog /><Routes>{routes}<Route path="/feed" element={<h1>Akış</h1>} /></Routes></MemoryRouter></LanguageProvider></QueryClientProvider>);
}

beforeEach(() => {
  api.getUserSession.mockReturnValue(null);
  api.getPlanCatalog.mockResolvedValue({ revision: 1, plans: { individual: {}, corporate: {}, researcher: {} } });
  api.getDiscoveryFeed.mockResolvedValue({ popularMembers: [], newMembers: [], localEvents: [], trendingTags: [], popularPlaces: [], activeUserCount: 0, scope: "local", location: "", city: "", country: "TR", activities: [] });
  api.getMyProfile.mockResolvedValue({ id: member.id, name: "Ada", username: "ada", accountType: "individual", updatedAt: "2026-11-28T00:00:00.000Z" });
  for (const fn of [api.listProfileMedia, api.listTags, api.getProfileAffinities, api.listMemberSuggestions]) fn.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("28/11 #31 #46 footer", () => {
  it("adds Kampanyalar under Konnektora and Üyeler + Arama at the bottom of Keşfet", () => {
    renderAt("/", <Route path="/" element={<SiteFooter />} />);
    const konnektora = document.getElementById("footer-konnektora-links")!;
    expect(within(konnektora).getByRole("link", { name: "Kampanyalar" })).toHaveAttribute("href", "/kampanyalar");
    const discover = [...document.getElementById("footer-discover-links")!.querySelectorAll("a")];
    expect(discover.slice(-2).map((link) => [link.textContent, link.getAttribute("href")])).toEqual([["Üyeler", "/community"], ["Arama", "/search"]]);
  });
});

describe("28/11 #31 campaigns page", () => {
  it("shows three campaigns with the required links for guests", () => {
    renderAt("/kampanyalar", <Route path="/kampanyalar" element={<CampaignsPage />} />);
    expect(screen.getByRole("heading", { level: 1, name: "Kampanyalar" })).toBeInTheDocument();
    for (const title of ["Bireysel paket hediye fırsatı", "Kurumsal paket hediye fırsatı", "Instagram hesabımızı takip et"]) expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Arkadaşlarını bul & davet et" })[0]).toHaveAttribute("href", "/contacts");
    expect(screen.getByRole("link", { name: "Instagram hesabımızı" })).toHaveAttribute("href", "https://www.instagram.com/konnektora/");
    expect(screen.getByRole("link", { name: "bu gönderiyi" })).toHaveAttribute("target", "_blank");
    expect(screen.getByText(/250\+ eşsiz davet/)).toBeInTheDocument();
    expect(api.getCampaignProgress).not.toHaveBeenCalled();
  });

  it("shows a member's progress, earned tiers and the SMS verification requirement", async () => {
    api.getUserSession.mockReturnValue(member);
    api.getCampaignProgress.mockResolvedValue({ accountType: "individual", phoneVerified: false, validInvites: 26, signups: 2, rewards: [{ tier: "individual_premium", plan: "premium", months: 1, expiresAt: "2026-12-29T00:00:00.000Z", createdAt: "2026-11-28T00:00:00.000Z" }] });
    renderAt("/kampanyalar", <Route path="/kampanyalar" element={<CampaignsPage />} />);
    expect(await screen.findByRole("link", { name: "Telefonunu doğrula" })).toHaveAttribute("href", "/settings/account");
    expect(screen.getByText("Kazandın!", { exact: false })).toBeInTheDocument();
    expect(screen.getAllByRole("status").some((node) => node.textContent?.includes("26") && node.textContent.includes("geçerli eşsiz davet"))).toBe(true);
  });
});

describe("28/11 #31 store campaigns box", () => {
  it("shows the green Kampanyalar window with a Bak CTA", async () => {
    renderAt("/store", <Route path="/store" element={<StorePage />} />);
    const box = screen.getByRole("complementary", { name: "Kampanyalar" });
    expect(within(box).getByText("Hediye Konnektora paketleri için kampanyalar sayfamızdaki duyuruları takip edin.")).toBeInTheDocument();
    expect(within(box).getByRole("link", { name: "Bak" })).toHaveAttribute("href", "/kampanyalar");
  });
});

describe("28/11 #32 #33 already a member", () => {
  it("redirects a signed-in member opening an invite link to the feed with the lightbox", async () => {
    api.getUserSession.mockReturnValue(member);
    renderAt("/accept-invite?token=abc", <Route path="/accept-invite" element={<AcceptInvitePage />} />);
    expect(await screen.findByRole("heading", { name: "Akış" })).toBeInTheDocument();
    const dialog = screen.getByRole("dialog", { name: "Zaten üyesiniz" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Tamam" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("keeps the accept-invite form for guests", () => {
    renderAt("/accept-invite?token=abc", <Route path="/accept-invite" element={<AcceptInvitePage />} />);
    expect(screen.getByRole("heading", { name: "Daveti kabul et" })).toBeInTheDocument();
  });

  it("redirects a registered member visiting /onboarding (also with ?ref=) to the feed", async () => {
    api.getUserSession.mockReturnValue(member);
    api.getOnboardingStatus.mockResolvedValue({ completed: true, completedAt: "2026-11-01T00:00:00.000Z", progress: 100, currentStep: null, steps: [] });
    renderAt(`/onboarding?ref=${member.id}`, <Route path="/onboarding" element={<OnboardingPage />} />);
    expect(await screen.findByRole("heading", { name: "Akış" })).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Zaten üyesiniz" })).toBeInTheDocument();
  });

  it("uses the server status when the stored session is stale and syncs it", async () => {
    api.getUserSession.mockReturnValue({ ...member, onboardingCompleted: false });
    api.getOnboardingStatus.mockResolvedValue({ completed: true, completedAt: "2026-11-01T00:00:00.000Z", progress: 100, currentStep: null, steps: [] });
    renderAt("/onboarding", <Route path="/onboarding" element={<OnboardingPage />} />);
    expect(await screen.findByRole("dialog", { name: "Zaten üyesiniz" })).toBeInTheDocument();
    expect(api.updateUserSession).toHaveBeenCalledWith(expect.objectContaining({ onboardingCompleted: true }));
  });

  it("keeps onboarding working for members who still need to finish it", async () => {
    api.getUserSession.mockReturnValue({ ...member, onboardingCompleted: false });
    api.getOnboardingStatus.mockResolvedValue({ completed: false, completedAt: null, progress: 40, currentStep: { key: "personal_info", label: "Temel bilgiler", completed: false }, steps: [] });
    renderAt("/onboarding", <Route path="/onboarding" element={<OnboardingPage />} />);
    expect(await screen.findByRole("heading", { name: "Profilini birlikte hazırlayalım" })).toBeInTheDocument();
    await waitFor(() => expect(api.getOnboardingStatus).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog", { name: "Zaten üyesiniz" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Akış" })).not.toBeInTheDocument();
  });

  it("shows the onboarding form to guests", () => {
    renderAt("/onboarding", <Route path="/onboarding" element={<OnboardingPage />} />);
    expect(screen.getByRole("heading", { name: "Profilini birlikte hazırlayalım" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
