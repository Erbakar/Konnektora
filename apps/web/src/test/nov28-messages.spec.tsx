import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShareDialog } from "../components/ContentDialogs";
import { SharedContentCard, sharedContentTitle, truncateSharedPost } from "../components/SharedContentCard";
import { privateMessagePreferenceAfterDevicePush } from "../lib/api";
import { LanguageProvider } from "../lib/i18n";
import {
  formatRecorderTime,
  formatVoiceClock,
  formatVoiceSpeed,
  levelFromTimeDomain,
  nextVoiceSpeed,
  pickRecorderMimeType,
  seekRatio,
  summarizePeaks,
  voiceClockLabel,
  voiceFileName,
} from "../lib/voiceMessage";
import { MessagesPage, messagePreview, messageSearchTitle } from "../pages/MessagesPage";

const apiMocks = vi.hoisted(() => ({
  getPublicProfileById: vi.fn(),
  getTyping: vi.fn(),
  getUserSession: vi.fn(),
  listConversationMessages: vi.fn(),
  listConversations: vi.fn(),
  listMemberSuggestions: vi.fn(),
  markConversationRead: vi.fn(),
  listFollowing: vi.fn(),
  getMessagingPermission: vi.fn(),
  listBlocks: vi.fn(),
  searchPrivateMessages: vi.fn(),
  searchDiscovery: vi.fn(),
  editPrivateMessageWithMedia: vi.fn(),
  deletePrivateMessage: vi.fn(),
  transcribeVoiceMessage: vi.fn(),
  sharePrivateMessage: vi.fn(),
  recordContentShare: vi.fn(),
  sendTyping: vi.fn(),
}));

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, ...apiMocks };
});

const now = new Date().toISOString();
const conversation = {
  peer: { id: "peer-1", name: "Deniz", username: "deniz", status: "active", avatarUrl: null },
  lastMessage: { id: "last-1", senderId: "peer-1", recipientId: "member-1", body: "Merhaba", status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
  unreadCount: 0,
  preference: { pinned: false, muted: false, archived: false },
};

function renderWithProviders(node: ReactNode, path = "/messages") {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><LanguageProvider><MemoryRouter initialEntries={[path]}>{node}</MemoryRouter></LanguageProvider></QueryClientProvider>);
}

beforeEach(() => {
  window.localStorage.clear();
  apiMocks.getUserSession.mockReturnValue({ id: "member-1", name: "Ada", username: "ada", role: "user", status: "active", onboardingCompleted: true });
  apiMocks.listConversations.mockResolvedValue({ items: [conversation], totalUnread: 0 });
  apiMocks.listMemberSuggestions.mockResolvedValue([]);
  apiMocks.listFollowing.mockResolvedValue([{ id: "peer-2", name: "Ece", username: "ece", avatarUrl: null, accountType: "individual", followerCount: 1, commonTagCount: 0, following: true }]);
  apiMocks.listConversationMessages.mockResolvedValue({ items: [], page: 1, pageSize: 50, total: 0, hasNextPage: false });
  apiMocks.getTyping.mockResolvedValue({ typing: false });
  apiMocks.getPublicProfileById.mockResolvedValue(null);
  apiMocks.markConversationRead.mockResolvedValue({ updated: 0 });
  apiMocks.getMessagingPermission.mockResolvedValue({ canMessage: true, reason: null });
  apiMocks.listBlocks.mockResolvedValue([]);
  apiMocks.searchDiscovery.mockResolvedValue({ query: "", total: 0, items: [] });
  apiMocks.recordContentShare.mockResolvedValue({});
  apiMocks.sendTyping.mockResolvedValue({ ok: true });
  Object.defineProperty(URL, "createObjectURL", { configurable: true, value: vi.fn(() => "blob:preview") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("28/11 #15 sesli mesaj yardımcıları", () => {
  it("kayıt süresini Dakika:Saniye:Salise, mesaj süresini Dakika:Saniye gösterir", () => {
    expect(formatRecorderTime(0)).toBe("00:00:00");
    expect(formatRecorderTime(65_429)).toBe("01:05:42");
    expect(formatRecorderTime(600_000)).toBe("10:00:00");
    expect(formatVoiceClock(42)).toBe("0:42");
    expect(formatVoiceClock(41.2)).toBe("0:42");
    expect(formatVoiceClock(600)).toBe("10:00");
    // Dururken toplam süre, çalarken 0:00'a doğru geri sayım.
    expect(voiceClockLabel(42, 10, false)).toBe("0:42");
    expect(voiceClockLabel(42, 10, true)).toBe("0:32");
    expect(voiceClockLabel(42, 42, true)).toBe("0:00");
  });

  it("hız 1x → 1,5x → 2x döngüsündedir", () => {
    expect(nextVoiceSpeed(1)).toBe(1.5);
    expect(nextVoiceSpeed(1.5)).toBe(2);
    expect(nextVoiceSpeed(2)).toBe(1);
    expect(formatVoiceSpeed(1.5, "tr")).toBe("1,5x");
    expect(formatVoiceSpeed(1.5, "en")).toBe("1.5x");
    expect(formatVoiceSpeed(2)).toBe("2x");
  });

  it("dalga formunu sabit çubuk sayısına indirger, tıklanan noktanın oranını hesaplar", () => {
    const peaks = summarizePeaks([0.1, 0.2, 0.4, 0.8, 0.2, 0.1], 3);
    expect(peaks).toEqual([0.25, 1, 0.25]);
    expect(summarizePeaks([], 4)).toEqual([0, 0, 0, 0]);
    expect(seekRatio(150, { left: 100, width: 200 })).toBe(0.25);
    expect(seekRatio(50, { left: 100, width: 200 })).toBe(0);
    expect(seekRatio(400, { left: 100, width: 200 })).toBe(1);
    expect(levelFromTimeDomain([128, 128, 128])).toBe(0);
    expect(levelFromTimeDomain([255, 0, 255, 0])).toBe(1);
  });

  it("tarayıcının desteklediği kayıt biçimini seçer ve dosya adını üretir", () => {
    expect(pickRecorderMimeType((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(pickRecorderMimeType(() => false)).toBe("");
    expect(voiceFileName("audio/webm;codecs=opus")).toEqual({ type: "audio/webm", name: "sesli-mesaj.webm" });
    expect(voiceFileName("audio/mp4")).toEqual({ type: "audio/mp4", name: "sesli-mesaj.m4a" });
  });
});

describe("28/11 #18 #19 #42 yardımcıları", () => {
  it("arama sonucu başlığı '@kullanıcı adı (Ad Soyad / Marka)' biçimindedir", () => {
    expect(messageSearchTitle({ username: "ayse", name: "Ayşe Yılmaz" })).toBe("@ayse (Ayşe Yılmaz)");
    expect(messageSearchTitle({ username: "kahveci", name: "Ayşe Kahve" })).toBe("@kahveci (Ayşe Kahve)");
    // Ad soyad gizliyse sunucu kullanıcı adını döndürür; parantez gösterilmez.
    expect(messageSearchTitle({ username: "gizli", name: "gizli" })).toBe("@gizli");
    expect(messageSearchTitle({ username: null, name: "Deniz" })).toBe("Deniz");
  });

  it("sesli ve paylaşılan mesajları konuşma kartında anlaşılır gösterir", () => {
    expect(messagePreview({ body: "", attachmentUrl: "/uploads/a.webm", attachmentType: "audio/webm", sharedContentId: null }, "tr")).toBe("🎤 Sesli mesaj");
    expect(messagePreview({ body: "", attachmentUrl: null, attachmentType: null, sharedContentId: "e1" }, "tr")).toBe("↪ Bir içerik paylaştı");
    expect(messagePreview({ body: "Selam", attachmentUrl: "/uploads/a.jpg", attachmentType: "image/jpeg", sharedContentId: null }, "tr")).toBe("📎 Selam");
  });

  it("'Özel mesaj' bildirimi yalnız 'Kapalı' iken 'Yalnız push' yapılır", () => {
    expect(privateMessagePreferenceAfterDevicePush([{ topic: "private_message", channel: "none" }])).toEqual({ topic: "private_message", channel: "push" });
    expect(privateMessagePreferenceAfterDevicePush([{ topic: "private_message", channel: "email" }])).toBeNull();
    expect(privateMessagePreferenceAfterDevicePush([{ topic: "private_message", channel: "both" }])).toBeNull();
    expect(privateMessagePreferenceAfterDevicePush([])).toBeNull();
  });
});

describe("28/11 Postane", () => {
  it("#19 arama sonuçlarında kişinin kullanıcı adı ve adını gösterir", async () => {
    apiMocks.searchPrivateMessages.mockResolvedValue([{ id: "m1", senderId: "peer-3", recipientId: "member-1", body: "Görüşürüz", status: "active", readAt: null, createdAt: now, updatedAt: now, matchedBy: "peer", peer: { id: "peer-3", name: "Ayşe Yılmaz", username: "ayse", status: "active", avatarUrl: null } }]);
    renderWithProviders(<MessagesPage />);
    fireEvent.change(screen.getByPlaceholderText("Mesajlarda ara…"), { target: { value: "ayşe" } });
    expect(await screen.findByText("@ayse (Ayşe Yılmaz)")).toBeVisible();
    expect(apiMocks.searchPrivateMessages).toHaveBeenCalledWith("ayşe");
  });

  it("#5 düzenle: yazma kutusuna kaydırır, metni doldurur, medyaları önizleme gibi listeler ve kaldırılanı kaydeder", async () => {
    apiMocks.listConversationMessages.mockResolvedValue({ items: [
      { id: "own-0", senderId: "member-1", recipientId: "peer-1", body: "Merhaba dünya", status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
      { id: "own-1", senderId: "member-1", recipientId: "peer-1", body: "", attachmentUrl: "/uploads/a.jpg", attachmentType: "image/jpeg", attachmentName: "a.jpg", status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
      { id: "own-2", senderId: "member-1", recipientId: "peer-1", body: "", attachmentUrl: "/uploads/b.mp4", attachmentType: "video/mp4", attachmentName: "b.mp4", status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
    ], page: 1, pageSize: 50, total: 2, hasNextPage: false });
    apiMocks.editPrivateMessageWithMedia.mockResolvedValue({ id: "own-1", senderId: "member-1", recipientId: "peer-1", body: "Yeni metin", status: "active", readAt: null, createdAt: now, updatedAt: now });
    apiMocks.deletePrivateMessage.mockResolvedValue({ id: "own-2", senderId: "member-1", recipientId: "peer-1", body: "Bu mesaj silindi", status: "deleted", readAt: null, createdAt: now, updatedAt: now });
    renderWithProviders(<MessagesPage />, "/messages?peer=peer-1");
    await screen.findByText("Merhaba dünya");
    const [editText, editMedia] = screen.getAllByTitle("Düzenle");
    fireEvent.click(editText!);
    const textarea = screen.getByLabelText("Mesaj") as HTMLTextAreaElement;
    await waitFor(() => expect(textarea.value).toBe("Merhaba dünya"));
    await waitFor(() => expect(HTMLElement.prototype.scrollIntoView).toHaveBeenCalled());
    // Yalnız medyalı mesaj: kutu boş gelir, medyalar yükleme önizlemesi gibi listelenir.
    fireEvent.click(editMedia!);
    await waitFor(() => expect(textarea.value).toBe(""));
    const strip = screen.getByLabelText("Mesajın medyaları (2)");
    expect(within(strip).getByAltText("a.jpg")).toBeInTheDocument();
    fireEvent.click(within(strip).getByLabelText("b.mp4 dosyasını kaldır"));
    expect(screen.getByLabelText("Mesajın medyaları (1)")).toBeInTheDocument();
    fireEvent.change(textarea, { target: { value: "Yeni metin" } });
    fireEvent.click(screen.getByRole("button", { name: /Gönder/ }));
    await waitFor(() => expect(apiMocks.editPrivateMessageWithMedia).toHaveBeenCalledWith("own-1", { body: "Yeni metin", removeAttachment: undefined }));
    expect(apiMocks.deletePrivateMessage).toHaveBeenCalledWith("own-2");
  });

  it("#15 sesli mesaj balonu: süre, hız ve yazıya dönüştürme (yapılandırılmamışsa açık mesaj)", async () => {
    apiMocks.listConversationMessages.mockResolvedValue({ items: [
      { id: "voice-1", senderId: "peer-1", recipientId: "member-1", body: "", attachmentUrl: "/uploads/v.webm", attachmentType: "audio/webm", attachmentDurationMs: 42_000, attachmentPeaks: [0.2, 0.8, 1, 0.4], status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
    ], page: 1, pageSize: 50, total: 1, hasNextPage: false });
    apiMocks.transcribeVoiceMessage.mockRejectedValue(new Error("Sesli mesajı yazıya dönüştürme servisi henüz yapılandırılmadı. Lütfen daha sonra yeniden deneyin."));
    renderWithProviders(<MessagesPage />, "/messages?peer=peer-1");
    expect(await screen.findByText("0:42")).toBeVisible();
    expect(screen.getByRole("button", { name: "Oynat" })).toBeVisible();
    expect(screen.getByRole("slider", { name: /Sesli mesaj/ })).toBeVisible();
    const speed = screen.getByRole("button", { name: "Oynatma hızı 1x" });
    fireEvent.click(speed);
    expect(screen.getByRole("button", { name: "Oynatma hızı 1,5x" })).toHaveTextContent("1,5x");
    fireEvent.click(screen.getByRole("button", { name: "Yazıya dönüştür" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("henüz yapılandırılmadı");
    // Sesli mesaj metin olarak düzenlenemez; konuşma kartı ikonla gösterir.
    expect(screen.queryByTitle("Düzenle")).not.toBeInTheDocument();
  });

  it("#15 mikrofon: tarayıcı izin vermezse kullanıcıya açıklama gösterir", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException("denied", "NotAllowedError")) } });
    vi.stubGlobal("MediaRecorder", class { static isTypeSupported() { return true; } });
    renderWithProviders(<MessagesPage />, "/messages?peer=peer-1");
    fireEvent.click(await screen.findByRole("button", { name: "Sesli mesaj kaydet" }));
    expect(await screen.findByText(/Mikrofon izni verilmedi/)).toBeVisible();
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith({ audio: true });
    vi.unstubAllGlobals();
  });

  it("#43 paylaşılan gönderi girintili kartta, başlık gönderiye bağlantılı ve uzun metin kısaltılmış görünür", async () => {
    const longBody = "Çok güzel bir geceydi. ".repeat(20);
    apiMocks.listConversationMessages.mockResolvedValue({ items: [
      { id: "share-1", senderId: "peer-1", recipientId: "member-1", body: "Buna bak!", sharedContentType: "event_post", sharedContentId: "c1", sharedContent: { type: "event_post", id: "c1", available: true, href: "/events/gece#post-c1", title: "Gece Yürüyüşü", venue: "Moda Sahil", body: longBody }, status: "active", readAt: null, createdAt: now, updatedAt: now, reactions: [] },
    ], page: 1, pageSize: 50, total: 1, hasNextPage: false });
    renderWithProviders(<MessagesPage />, "/messages?peer=peer-1");
    const link = await screen.findByRole("link", { name: "Gece Yürüyüşü @Moda Sahil" });
    expect(link).toHaveAttribute("href", "/events/gece#post-c1");
    expect(screen.getByText("Buna bak!")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "daha fazla" }));
    expect(screen.queryByRole("button", { name: "daha fazla" })).not.toBeInTheDocument();
  });
});

describe("28/11 #43 paylaşılan içerik kartı", () => {
  it("tür başına başlık ve alanlar", () => {
    expect(sharedContentTitle({ type: "tag", id: "t", available: true, href: "/tags/caz", title: "Caz" })).toBe("# Caz");
    expect(sharedContentTitle({ type: "user", id: "u", available: true, href: "/users/ada", title: "Ada", username: "ada" })).toBe("@ada");
    expect(truncateSharedPost("a".repeat(250))).toMatchObject({ truncated: true });
    renderWithProviders(<SharedContentCard content={{ type: "tag", id: "t", available: true, href: "/tags/caz", title: "Caz", usageCount: 0 }} language="tr"/>);
    expect(screen.getByText("0 kullanım")).toBeVisible();
    cleanup();
    renderWithProviders(<SharedContentCard content={{ type: "place", id: "p", available: false, href: null, title: "" }} language="tr"/>);
    expect(screen.getByText("Paylaşılan içerik artık görüntülenemiyor.")).toBeVisible();
  });
});

describe("28/11 #43 Paylaş penceresi", () => {
  it("'Harici paylaş' mevcut seçenekleri korur; 'Özel mesaj gönder' alıcı seçip içeriği mesajla paylaşır", async () => {
    apiMocks.sharePrivateMessage.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ id: "m-share", senderId: "member-1", recipientId: "peer-2", body: "Bak", status: "active", readAt: null, createdAt: now, updatedAt: now }), 20)));
    renderWithProviders(<ShareDialog onClose={vi.fn()} open targetId="e1" targetType="event" title="Gece Yürüyüşü" url="https://konnektora.com/events/gece"/>);
    expect(screen.getByRole("tab", { name: "Harici paylaş" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "QR kodu" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Özel mesaj gönder" }));
    expect(screen.queryByRole("button", { name: "QR kodu" })).not.toBeInTheDocument();
    const recipient = screen.getByPlaceholderText("Kullanıcı adı veya ad soyad yazarak seç");
    fireEvent.focus(recipient);
    fireEvent.click(await screen.findByRole("button", { name: /@ece/ }));
    const message = screen.getByPlaceholderText("Buraya paylaşımınıza özel bir mesaj yazabilirsiniz...");
    fireEvent.change(message, { target: { value: "Bak" } });
    fireEvent.click(screen.getByRole("button", { name: "Gönder" }));
    expect(await screen.findByRole("button", { name: "Gönderiliyor…" })).toBeDisabled();
    expect(await screen.findByText(/İçerik paylaşıldı\. İletinize/)).toBeVisible();
    expect(apiMocks.sharePrivateMessage).toHaveBeenCalledWith("peer-2", { body: "Bak", sharedType: "event", sharedId: "e1" });
    expect((screen.getByPlaceholderText("Buraya paylaşımınıza özel bir mesaj yazabilirsiniz...") as HTMLTextAreaElement).value).toBe("");
    expect(screen.getByRole("link", { name: "mesajlarım" })).toHaveAttribute("href", "/messages?peer=peer-2");
  });
});
