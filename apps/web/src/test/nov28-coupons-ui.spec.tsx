import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { LanguageProvider } from "../lib/i18n";
import { AccountPage } from "../pages/AccountPage";
import { EventCouponStats } from "../components/EventCouponStats";
import { TicketCouponField } from "../components/TicketCouponField";
import { couponRowsFromRecords, couponRowsToInputs, emptyCouponRow, formatCouponCode } from "../lib/coupons";
import type { EventCoupon } from "../lib/api";

const apiMocks = vi.hoisted(() => ({
  getMembership: vi.fn(),
  getMyProfile: vi.fn(),
  getNotificationPreferences: vi.fn(),
  getPrivacySettings: vi.fn(),
  getProfileAffinities: vi.fn(),
  getTicketSalesEligibility: vi.fn(),
  getUserSession: vi.fn(),
  listBlocks: vi.fn(),
  listEventCoupons: vi.fn(),
  listEventParticipants: vi.fn(),
  listFollowing: vi.fn(),
  listGuestLists: vi.fn(),
  listMemberSuggestions: vi.fn(),
  listMyEvents: vi.fn(),
  listMyNotifications: vi.fn(),
  listMyPlaces: vi.fn(),
  listProfileMedia: vi.fn(),
  listProfileTagSuggestions: vi.fn(),
  listSocialAccounts: vi.fn(),
  listTags: vi.fn(),
  quoteTicketCoupon: vi.fn(),
}));

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, ...apiMocks };
});
vi.mock("../components/PushNotificationControl", () => ({ PushNotificationControl: () => <div /> }));
vi.mock("../components/ProfileVerificationPanel", () => ({ ProfileVerificationPanel: () => <div /> }));

function providers(children: ReactNode, initialEntry = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>
  );
}

const coupon: EventCoupon = { id: "coupon-1", name: "Yılbaşı", code: "YILBASI", description: null, status: "active", discountType: "percent", discountPercent: 20, discountAmount: null, currency: null, totalUsageLimit: 50, perUserTicketLimit: null, minPurchaseAmount: null, minTicketCount: null, validFrom: "2026-12-01T09:00:00.000Z", validUntil: "2026-12-31T21:00:00.000Z", usageCount: 3, orders: 3, ticketsSold: 5, discountTotal: 100, revenue: 400 };

beforeEach(() => {
  apiMocks.getUserSession.mockReturnValue({ id: "owner-1", name: "Sahip", username: "owner", role: "user", accountType: "corporate", status: "active" });
  apiMocks.getMembership.mockResolvedValue({ business: { plan: "starter" } });
  apiMocks.getMyProfile.mockResolvedValue({ city: "İstanbul", country: "Türkiye", accountType: "corporate" });
  apiMocks.getNotificationPreferences.mockResolvedValue([]);
  apiMocks.getPrivacySettings.mockResolvedValue({});
  apiMocks.getProfileAffinities.mockResolvedValue([]);
  apiMocks.getTicketSalesEligibility.mockResolvedValue({ eligible: true });
  apiMocks.listBlocks.mockResolvedValue([]);
  apiMocks.listEventCoupons.mockResolvedValue({ coupons: [coupon], summary: { orders: 3, ticketsSold: 5, subtotal: 500, discountTotal: 100, discountPercent: 20, revenue: 400, currency: "TRY", currencies: ["TRY"] } });
  apiMocks.listEventParticipants.mockResolvedValue([]);
  apiMocks.listFollowing.mockResolvedValue([]);
  apiMocks.listGuestLists.mockResolvedValue([]);
  apiMocks.listMemberSuggestions.mockResolvedValue([]);
  apiMocks.listMyEvents.mockResolvedValue([]);
  apiMocks.listMyNotifications.mockResolvedValue([]);
  apiMocks.listMyPlaces.mockResolvedValue([]);
  apiMocks.listProfileMedia.mockResolvedValue([]);
  apiMocks.listProfileTagSuggestions.mockResolvedValue([]);
  apiMocks.listSocialAccounts.mockResolvedValue([]);
  apiMocks.listTags.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("28/11 #41 kupon yardımcıları", () => {
  it("kodu büyük harfe çevirir, Türkçe karakterleri eşler ve A-Z0-9 dışını siler", () => {
    expect(formatCouponCode("yılbaşı 2026!")).toBe("YILBASI2026");
    expect(formatCouponCode("öğrenci-çğ")).toBe("OGRENCICG");
  });

  it("kopyalamada geçerlilik tarihlerini ve kimliği boş bırakır", () => {
    const [copied] = couponRowsFromRecords([coupon], "copy");
    expect(copied).toEqual(expect.objectContaining({ id: undefined, code: "YILBASI", validFrom: "", validUntil: "", discountPercent: "20", totalUsageLimit: "50" }));
    const [edited] = couponRowsFromRecords([coupon], "edit");
    expect(edited!.id).toBe("coupon-1");
    expect(edited!.validFrom).not.toBe("");
  });

  it("boş kupon formunu yok sayar, eksik alanları ve tekrarlanan kodu bildirir", () => {
    expect(couponRowsToInputs([emptyCouponRow()])).toEqual({ inputs: [] });
    expect(couponRowsToInputs([{ ...emptyCouponRow(), name: "Yaz", code: "YZ", discountPercent: "10" }]).error).toContain("en az 3 karakter");
    expect(couponRowsToInputs([{ ...emptyCouponRow(), name: "Yaz", code: "YAZ", discountType: "fixed", discountAmount: "" }]).error).toContain("sabit indirim tutarını");
    const row = { ...emptyCouponRow(), name: "Yaz", code: "YAZ", discountPercent: "10" };
    expect(couponRowsToInputs([row, { ...row, key: "2" }]).error).toContain("birden fazla");
    expect(couponRowsToInputs([{ ...row, totalUsageLimit: "5" }]).inputs[0]).toEqual(expect.objectContaining({ code: "YAZ", discountType: "percent", discountPercent: 10, totalUsageLimit: 5, discountAmount: undefined }));
  });
});

describe("28/11 etkinlik formu: #39 #59 #41", () => {
  const event = { id: "event-1", slug: "konser", title: "Konser", description: "Açıklama metni", startsAt: "2027-01-15T18:00:00.000Z", endsAt: null, format: "offline", timezone: "Europe/Istanbul", visibility: "open", city: "İstanbul", country: "Türkiye", tags: [], lineup: [], ticketTypes: [{ name: "Genel", price: 100, currency: "TRY", salesPlatform: "konnektora", capacity: 100, status: "active" }] };

  it("Konnektora online satış bileti varsa Adım 7 kupon formunu gösterir ve kayıtlı kuponları doldurur", async () => {
    apiMocks.listMyEvents.mockResolvedValue([event]);
    render(providers(<Routes><Route path="/events/create" element={<AccountPage eventCreator />} /></Routes>, "/events/create?edit=event-1"));
    expect(await screen.findByRole("heading", { name: "Etkinliği düzenle" }, { timeout: 5000 })).toBeVisible();
    await userEvent.click(await screen.findByRole("button", { name: "Adım 7" }));
    const step = document.querySelector<HTMLElement>('[data-event-step="7"]')!;
    expect(within(step).getByRole("heading", { name: /Adım 7: Promosyonlar & İndirimler/ })).toHaveTextContent("(opsiyonel)");
    const first = await within(step).findByRole("group", { name: "Kupon 1" });
    await waitFor(() => expect(within(first).getByRole("textbox", { name: /Kupon kodu/ })).toHaveValue("YILBASI"));
    expect(within(first).getByRole("spinbutton", { name: "Yüzdelik indirim (%)" })).toHaveValue(20);
    expect(within(first).getByLabelText("Toplam kullanım limiti (opsiyonel)")).toHaveValue(50);

    await userEvent.click(within(step).getByRole("button", { name: "Yeni bir kupon tanımla" }));
    const second = within(step).getByRole("group", { name: "Kupon 2" });
    const code = within(second).getByRole("textbox", { name: /Kupon kodu/ });
    await userEvent.type(code, "öğrenci");
    expect(code).toHaveValue("OGRENCI");
    await userEvent.selectOptions(within(second).getByRole("combobox", { name: "İndirim türü" }), "fixed");
    expect(within(second).queryByRole("spinbutton", { name: "Yüzdelik indirim (%)" })).not.toBeInTheDocument();
    expect(within(second).getByRole("spinbutton", { name: "Sabit tutar indirimi" })).toBeInTheDocument();
    expect(within(second).getByRole("combobox", { name: /Para birimi/ })).toHaveValue("TRY");
    expect(within(step).getByRole("button", { name: "Etkinliği güncelle" })).toBeInTheDocument();
  }, 15000);

  it("Adım 6'da zorunlu olmayan bilet alanlarına (opsiyonel) yazar; Adım 3 başlığı dosya seçicinin üstündedir", async () => {
    apiMocks.listMyEvents.mockResolvedValue([event]);
    render(providers(<Routes><Route path="/events/create" element={<AccountPage eventCreator />} /></Routes>, "/events/create?edit=event-1"));
    await screen.findByRole("heading", { name: "Etkinliği düzenle" }, { timeout: 5000 });
    const tickets = document.querySelector<HTMLElement>('[data-event-step="6"]')!;
    for (const label of ["Açıklama (opsiyonel)", "Kontenjan (opsiyonel)", "Kişi başına maksimum bilet (opsiyonel)", "Gate açılışı (opsiyonel)", "Gate kapanışı (opsiyonel)"]) {
      expect(within(tickets).getByLabelText(label)).toBeInTheDocument();
    }
    expect(within(tickets).getByLabelText("Bilet adı")).toBeInTheDocument();
    const media = document.querySelector<HTMLElement>('[data-event-step="3"]')!;
    const heading = within(media).getByRole("heading", { hidden: true, name: "Adım 3: Etkinlik medyası" });
    const picker = media.querySelector('input[type="file"]')!;
    expect(heading.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(media).not.toHaveTextContent("Etkinlik fotoğraf ve videoları");
    expect(media).not.toHaveTextContent("Event photos and videos");
  }, 15000);

  it("#40: form hata mesajı gösterildiğinde mesaja kaydırır", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    apiMocks.listMyEvents.mockResolvedValue([event]);
    render(providers(<Routes><Route path="/events/create" element={<AccountPage eventCreator />} /></Routes>, "/events/create?edit=event-1"));
    await screen.findByRole("heading", { name: "Etkinliği düzenle" }, { timeout: 5000 });
    await userEvent.click(await screen.findByRole("button", { name: "Adım 7" }));
    const step = document.querySelector<HTMLElement>('[data-event-step="7"]')!;
    await waitFor(() => expect(within(step).getByRole("textbox", { name: /Kupon kodu/ })).toHaveValue("YILBASI"));
    await userEvent.click(within(step).getByRole("button", { name: "Yeni bir kupon tanımla" }));
    const second = within(step).getByRole("group", { name: "Kupon 2" });
    await userEvent.type(within(second).getByRole("textbox", { name: "Kupon adı" }), "Tekrar");
    await userEvent.type(within(second).getByRole("textbox", { name: /Kupon kodu/ }), "YILBASI");
    await userEvent.type(within(second).getByRole("spinbutton", { name: "Yüzdelik indirim (%)" }), "10");
    await userEvent.click(within(step).getByRole("button", { name: "Etkinliği güncelle" }));
    const alert = await screen.findByText(/kupon kodu birden fazla kuponda kullanılamaz/);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(alert.closest(".service-feedback"));
  }, 15000);

  it("Konnektora online satış bileti yoksa Adım 7 gösterilmez", async () => {
    apiMocks.listMyEvents.mockResolvedValue([{ ...event, ticketTypes: [{ ...event.ticketTypes[0], salesPlatform: "door" }] }]);
    render(providers(<Routes><Route path="/events/create" element={<AccountPage eventCreator />} /></Routes>, "/events/create?edit=event-1"));
    await screen.findByRole("heading", { name: "Etkinliği düzenle" }, { timeout: 5000 });
    expect(screen.getByRole("button", { name: "Adım 6" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Adım 7" })).not.toBeInTheDocument();
    expect(apiMocks.listEventCoupons).not.toHaveBeenCalled();
  });
});

describe("28/11 #41 checkout kupon alanı", () => {
  it("Uygula ile sunucudan indirim hesabını alır; 0,00 toplamda kart gerekmediğini söyler", async () => {
    apiMocks.quoteTicketCoupon.mockResolvedValue({ couponId: "c", code: "YILBASI", name: "Yılbaşı", discountType: "free_ticket", subtotal: 200, discount: 200, total: 0, currency: "TRY" });
    const onChange = vi.fn();
    render(providers(<TicketCouponField onChange={onChange} tickets={[{ id: "type-1", quantity: 2 }]} />));
    await userEvent.type(screen.getByRole("textbox", { name: "İndirim kupon kodu" }), "yılbaşı");
    await userEvent.click(screen.getByRole("button", { name: "Uygula" }));
    expect(apiMocks.quoteTicketCoupon).toHaveBeenCalledWith("type-1", "YILBASI", 2);
    expect(await screen.findByText(/kart bilgisi gerekmeden/)).toBeInTheDocument();
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith("YILBASI"));
    expect(screen.getByRole("button", { name: "Kaldır" })).toBeInTheDocument();
  });

  it("sunucunun kupon hata mesajını gösterir ve kodu satın almaya göndermez", async () => {
    const { ApiHttpError } = await vi.importActual<typeof import("../lib/api")>("../lib/api");
    apiMocks.quoteTicketCoupon.mockRejectedValue(new ApiHttpError(400, "Kuponun kullanım süresi dolmuş."));
    const onChange = vi.fn();
    render(providers(<TicketCouponField onChange={onChange} tickets={[{ id: "type-1", quantity: 1 }]} />));
    await userEvent.type(screen.getByRole("textbox", { name: "İndirim kupon kodu" }), "ESKI");
    await userEvent.click(screen.getByRole("button", { name: "Uygula" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Kuponun kullanım süresi dolmuş.");
    expect(onChange).not.toHaveBeenCalledWith("ESKI");
  });

  it("bilet adedi seçilmeden kuponu uygulatmaz", async () => {
    render(providers(<TicketCouponField onChange={vi.fn()} tickets={[{ id: "type-1", quantity: 0 }]} />));
    await userEvent.type(screen.getByRole("textbox", { name: "İndirim kupon kodu" }), "YAZ");
    await userEvent.click(screen.getByRole("button", { name: "Uygula" }));
    expect(screen.getByRole("alert")).toHaveTextContent("önce bilet adedini seç");
    expect(apiMocks.quoteTicketCoupon).not.toHaveBeenCalled();
  });
});

describe("28/11 #41 istatistik Promosyon & İndirim penceresi", () => {
  it("kupon kullanımı tablosunu ve toplamları gösterir", async () => {
    render(providers(<EventCouponStats eventId="event-1" />));
    expect(await screen.findByRole("heading", { name: "Promosyon & İndirim" })).toBeInTheDocument();
    const table = await screen.findByRole("table");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Kupon adı", "Kupon kodu", "İndirim türü ve miktarı", "Kaç siparişte uygulandı"]);
    const row = within(table).getAllByRole("row")[1]!;
    expect(row).toHaveTextContent("Yılbaşı");
    expect(row).toHaveTextContent("YILBASI");
    expect(row).toHaveTextContent("Yüzdelik indirim · %20");
    expect(row).toHaveTextContent("3");
    expect(screen.getByText("Kuponla satılan bilet").nextSibling).toHaveTextContent("5");
    expect(screen.getByText("Toplam indirim").nextSibling).toHaveTextContent("%20");
    expect(screen.getByText("Toplam ciro").nextSibling).toHaveTextContent("400");
  });
});
