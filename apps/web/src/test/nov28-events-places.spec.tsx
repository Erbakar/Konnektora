import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../lib/i18n";
import { LocationPicker } from "../components/LocationPicker";
import { LiveStreamBar } from "../components/LiveStreamBar";
import { eventDistanceCoordinates } from "../lib/eventLocation";
import { formatLiveClock, liveStreamBarState, liveStreamBarText, liveStreamBarWindow } from "../lib/liveStreamBar";
import { viewerCityName, viewerLocalStartNotice, viewerTimeZone } from "../lib/viewerTimeZone";

const mapMocks = vi.hoisted(() => {
  const map = { fitBounds: vi.fn(), on: vi.fn(), remove: vi.fn(), setView: vi.fn(), getZoom: vi.fn(() => 14), invalidateSize: vi.fn() };
  map.setView.mockReturnValue(map);
  const marker = { addTo: vi.fn(), bindPopup: vi.fn(), getLatLng: vi.fn(), on: vi.fn(), setLatLng: vi.fn() };
  marker.addTo.mockReturnValue(marker);
  return { map, marker, tileLayer: vi.fn(() => ({ addTo: vi.fn() })) };
});
vi.mock("leaflet", () => ({
  default: { divIcon: vi.fn(() => ({})), map: vi.fn(() => mapMocks.map), marker: vi.fn(() => mapMocks.marker), tileLayer: mapMocks.tileLayer },
}));

const START = new Date("2026-12-01T18:00:00.000Z").getTime();
const at = (offsetSeconds: number) => START + offsetSeconds * 1000;
const online = { format: "online", startsAt: new Date(START).toISOString(), endsAt: null, liveUrl: "https://live.example.com/room" };
const noUrl = { ...online, liveUrl: null };

describe("28/11 #50 canlı yayın bandı durumu", () => {
  it("yalnız çevrim içi ve hibrit etkinliklerde, başlangıçtan 30 dk önce açılır; bitiş yoksa 8 saat sonra kapanır", () => {
    expect(liveStreamBarWindow({ ...online, format: "offline" })).toBeNull();
    expect(liveStreamBarState({ ...online, format: "offline" }, at(0))).toBeNull();
    expect(liveStreamBarState(online, at(-30 * 60 - 1))).toBeNull();
    expect(liveStreamBarState(online, at(-30 * 60))?.variant).toBe("A");
    expect(liveStreamBarState({ ...online, format: "hybrid" }, at(-10 * 60))?.variant).toBe("A");
    expect(liveStreamBarState(online, at(8 * 3600 - 1))?.variant).toBe("F");
    expect(liveStreamBarState(online, at(8 * 3600))).toBeNull();
  });

  it("bitiş zamanı varsa bant bitişte kapanır", () => {
    const withEnd = { ...online, endsAt: new Date(at(2 * 3600)).toISOString() };
    expect(liveStreamBarState(withEnd, at(2 * 3600 - 1))?.variant).toBe("F");
    expect(liveStreamBarState(withEnd, at(2 * 3600))).toBeNull();
  });

  it("A–F metinlerini canlı URL'nin olup olmamasına ve zamana göre seçer", () => {
    expect(liveStreamBarState(online, at(-61))?.variant).toBe("A");
    expect(liveStreamBarState(online, at(-60))?.variant).toBe("C");
    expect(liveStreamBarState(online, at(60))?.variant).toBe("C");
    expect(liveStreamBarState(online, at(61))?.variant).toBe("F");
    expect(liveStreamBarState(noUrl, at(-5))?.variant).toBe("B");
    expect(liveStreamBarState(noUrl, at(30))?.variant).toBe("D");
    expect(liveStreamBarState(noUrl, at(4 * 60 + 59))?.variant).toBe("D");
    expect(liveStreamBarState(noUrl, at(5 * 60))?.variant).toBe("E");
  });

  it("geri ve ileri sayımı dakika:saniye olarak yazar", () => {
    expect(formatLiveClock(0)).toBe("00:00");
    expect(formatLiveClock(7505)).toBe("02:05:05");
    expect(formatLiveClock(3599)).toBe("59:59");
    expect(formatLiveClock(3600 + 5 * 60 + 50)).toBe("01:05:50");
    const before = liveStreamBarState(online, at(-(12 * 60 + 5)))!;
    expect(liveStreamBarText(before, "tr")).toBe("Etkinlik 12:05 sonra online yayında.");
    expect(liveStreamBarText(liveStreamBarState(noUrl, at(-90))!, "tr")).toBe("Etkinlik 01:30 sonra online yayında; ama henüz canlı url adresi tanımlanmadı.");
    expect(liveStreamBarText(liveStreamBarState(online, at(0))!, "tr")).toBe("Etkinlik başlıyor.");
    expect(liveStreamBarText(liveStreamBarState(noUrl, at(120))!, "tr")).toBe("Etkinliğin canlı url adresinin tanımlanması bekleniyor..");
    expect(liveStreamBarText(liveStreamBarState(noUrl, at(6 * 60 + 7))!, "tr")).toBe("Etkinlik 06:07 önce başladı; ama henüz canlı url adresi tanımlanmadı.");
    expect(liveStreamBarText(liveStreamBarState(online, at(3 * 60))!, "tr")).toBe("Etkinlik 03:00 önce başladı.");
  });
});

describe("28/11 #50 LiveStreamBar bileşeni", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { cleanup(); vi.useRealTimers(); document.title = ""; });

  it("sayacı saniyede bir günceller, 'Canlı izle' yalnız URL varsa görünür ve başlarken sekme başlığını değiştirip geri yükler", () => {
    vi.setSystemTime(at(-65));
    document.title = "Demo Gecesi · Etkinlikler · Konnektora";
    render(<LanguageProvider><LiveStreamBar event={online}/></LanguageProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("Etkinlik 01:05 sonra online yayında.");
    expect(screen.getByRole("link", { name: /Canlı izle/ })).toHaveAttribute("href", online.liveUrl);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole("status")).toHaveTextContent("Etkinlik 01:04 sonra online yayında.");
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByRole("status")).toHaveTextContent("Etkinlik başlıyor.");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(document.title).toBe("Etkinlik başlıyor");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(document.title).toBe("Demo Gecesi · Etkinlikler · Konnektora");
    act(() => { vi.advanceTimersByTime(2000); });
    expect(document.title).toBe("Etkinlik başlıyor");
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(screen.getByRole("status")).toHaveTextContent(/önce başladı\./);
    expect(document.title).toBe("Demo Gecesi · Etkinlikler · Konnektora");
  });

  it("canlı URL yoksa 'Canlı izle' butonu gösterilmez; yüz yüze etkinlikte bant yoktur", () => {
    vi.setSystemTime(at(-120));
    const { unmount } = render(<LanguageProvider><LiveStreamBar event={noUrl}/></LanguageProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("henüz canlı url adresi tanımlanmadı");
    expect(screen.queryByRole("link", { name: /Canlı izle/ })).not.toBeInTheDocument();
    unmount();
    render(<LanguageProvider><LiveStreamBar event={{ ...online, format: "offline" }}/></LanguageProvider>);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});

describe("28/11 #29 kullanıcının şehrine göre başlangıç saati", () => {
  it("ayarlardaki konumdan zaman dilimini ve şehir adını bulur", () => {
    expect(viewerTimeZone({ country: "Türkiye", region: "İzmir", city: "Konak" })).toBe("Europe/Istanbul");
    expect(viewerTimeZone({ country: "Almanya", city: "Berlin" })).toBe("Europe/Berlin");
    expect(viewerTimeZone({ country: "Amerika Birleşik Devletleri", region: "California", city: "San Francisco" })).toBe("America/Los_Angeles");
    expect(viewerTimeZone({ country: "Amerika Birleşik Devletleri", city: "Bilinmeyen" })).toBeNull();
    expect(viewerCityName({ country: "Türkiye", region: "İzmir", city: "Konak" })).toBe("İzmir");
    expect(viewerCityName({ country: "Almanya", region: "Berlin", city: "Berlin" })).toBe("Berlin");
  });

  it("zaman dilimleri farklıysa notu yazar, aynıysa göstermez", () => {
    const startsAt = "2026-12-01T18:00:00.000Z";
    expect(viewerLocalStartNotice({ eventTimeZone: "Europe/Istanbul", startsAt, viewer: { country: "Almanya", city: "Berlin" }, language: "tr" }))
      .toBe("Etkinlik Berlin saatiyle 1 Aralık 2026 19:00 zamanında başlayacaktır.");
    expect(viewerLocalStartNotice({ eventTimeZone: "Europe/Istanbul", startsAt, viewer: { country: "Türkiye", region: "Ankara", city: "Çankaya" }, language: "tr" })).toBeNull();
    expect(viewerLocalStartNotice({ eventTimeZone: "Europe/Istanbul", startsAt, viewer: null, language: "tr" })).toBeNull();
  });
});

describe("28/11 #34 yeri belirtilmemiş etkinliklerde uzaklık", () => {
  it("çevrim içi veya yeri belirtilmemiş etkinliklerde uzaklık koordinatı vermez", () => {
    const base = { latitude: 41.0082, longitude: 28.9784 };
    expect(eventDistanceCoordinates({ ...base, format: "offline" })).toBeNull();
    expect(eventDistanceCoordinates({ ...base, format: "online", locationAddress: "Kadıköy" })).toBeNull();
    expect(eventDistanceCoordinates({ format: "offline", locationAddress: "Kadıköy", latitude: null, longitude: null })).toBeNull();
    expect(eventDistanceCoordinates({ ...base, format: "offline", locationAddress: "Kadıköy" })).toEqual(base);
    expect(eventDistanceCoordinates({ ...base, format: "hybrid", place: { id: "p1" } })).toEqual(base);
  });

  it("konum seçici, kullanıcı konum seçmedikçe varsayılan harita merkezini koordinat olarak göndermez", () => {
    const { container, unmount } = render(<LanguageProvider><LocationPicker addressName="address"/></LanguageProvider>);
    expect(container.querySelector<HTMLInputElement>('input[name="latitude"]')).toHaveValue("");
    expect(container.querySelector<HTMLInputElement>('input[name="longitude"]')).toHaveValue("");
    unmount();
    const edit = render(<LanguageProvider><LocationPicker addressName="address" defaultLatitude={40.99} defaultLongitude={29.02}/></LanguageProvider>);
    expect(edit.container.querySelector<HTMLInputElement>('input[name="latitude"]')).toHaveValue("40.99");
  });
});
