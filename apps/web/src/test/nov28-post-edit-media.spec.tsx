import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { ContentComments } from "../components/ContentComments";
import { MediaAlbum, MediaViewer } from "../components/MediaAlbum";
import { MediaPicker } from "../components/MediaPicker";
import { LanguageProvider } from "../lib/i18n";
import { editableBody, planPostEdit, pollDraftForValidation, pollDraftFromSummary } from "../lib/postEdit";
import { applyVideoVolume, readVideoVolume, rememberVideoVolume, VIDEO_VOLUME_KEY } from "../lib/videoVolume";
import { firstNewMediaIndex } from "../lib/mediaSelection";
import type { ContentPollSummary } from "../lib/api";

const apiMocks = vi.hoisted(() => ({
  createContentComment: vi.fn(),
  updateContentComment: vi.fn(),
  updateContentPoll: vi.fn(),
  deleteContentPoll: vi.fn(),
  deleteContentMedia: vi.fn(),
  uploadContentMediaWithProgress: vi.fn(),
  getUserSession: vi.fn(),
  listContentComments: vi.fn(),
  listFollowing: vi.fn(),
}));

vi.mock("../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../lib/api")>("../lib/api");
  return { ...actual, ...apiMocks };
});
vi.mock("../lib/useGuestListEntitlement", () => ({ useGuestListEntitlement: () => ({ canUseGuestLists: false }) }));

const member = { id: "member-1", name: "Ada", username: "ada", role: "user", status: "active", onboardingCompleted: true };
const poll: ContentPollSummary = {
  id: "poll-1", question: "Hangi gün?", allowMultiple: false, maxChoices: 1, allowOpenAnswer: true, audience: "everyone", closesAt: "2026-12-01T18:00:00.000Z", customClosesAt: null,
  closed: false, canVote: true, viewerVoted: false, viewerOptionIds: [], resultsVisible: false, totalVoters: null, eligibleCount: 3, participationRate: null,
  options: [{ id: "o1", label: "Cuma", isOpenAnswer: false, votes: null, percent: null }, { id: "o2", label: "Cumartesi", isOpenAnswer: false, votes: null, percent: null }, { id: "o3", label: "Pazar sabahı", isOpenAnswer: true, votes: null, percent: null }],
};
const mine = { id: "post-1", targetId: "event-1", targetType: "event", parentId: null, authorId: "member-1", author: { id: "member-1", name: "Ada", username: "ada" }, body: "Hangi gün?", likeCount: 0, createdAt: "2026-11-28T10:00:00.000Z", updatedAt: "2026-11-28T10:00:00.000Z", replies: [], poll, media: [{ id: "m1", type: "image", url: "/uploads/a.jpg" }, { id: "m2", type: "video", url: "/uploads/b.mp4" }] };

function shell(children: ReactNode) {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <LanguageProvider><MemoryRouter>{children}</MemoryRouter></LanguageProvider>
    </QueryClientProvider>
  );
}

afterEach(cleanup);
beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
  apiMocks.getUserSession.mockReturnValue(member);
  apiMocks.listFollowing.mockResolvedValue([]);
  apiMocks.listContentComments.mockResolvedValue([mine]);
  apiMocks.updateContentComment.mockResolvedValue({});
  apiMocks.updateContentPoll.mockResolvedValue(poll);
  apiMocks.deleteContentMedia.mockResolvedValue([]);
  apiMocks.uploadContentMediaWithProgress.mockResolvedValue({});
});

describe("28/11 #2, #3, #4 ana gönderiyi ana gönderi kutusunda düzenleme", () => {
  it("planPostEdit yalnız değişenleri uygular; anket sorusu metin olarak tekrarlanmaz", () => {
    const target = { id: "p", body: "Hangi gün?", media: [{ id: "m1", type: "image", url: "a" }, { id: "m2", type: "video", url: "b" }], poll };
    expect(editableBody(target)).toBe("");
    const unchanged = planPostEdit(target, { body: "", keptMediaIds: ["m1", "m2"], poll: pollDraftFromSummary(poll), pollEnabled: true });
    expect(unchanged).toEqual({ body: null, removeMediaIds: [], pollAction: "none" });
    const draft = { ...pollDraftFromSummary(poll), question: "Hangi gün olsun?" };
    expect(planPostEdit(target, { body: "", keptMediaIds: ["m2"], poll: draft, pollEnabled: true })).toEqual({ body: "Hangi gün olsun?", removeMediaIds: ["m1"], pollAction: "update" });
    expect(planPostEdit(target, { body: "Yeni metin", keptMediaIds: ["m1", "m2"], poll: null, pollEnabled: true }).pollAction).toBe("delete");
    expect(planPostEdit({ id: "t", body: "Eski" }, { body: "Eski ", keptMediaIds: [], poll: null, pollEnabled: false })).toEqual({ body: null, removeMediaIds: [], pollAction: "none" });
  });

  it("anket taslağı açık uçlu cevapları içermez; değişmeyen geçmiş kapanma zamanı yeniden denetlenmez", () => {
    const draft = pollDraftFromSummary({ ...poll, customClosesAt: "2020-01-01T10:00:00.000Z" });
    expect(draft.options).toEqual(["Cuma", "Cumartesi"]);
    expect(draft.closesAt).not.toBe("");
    expect(pollDraftForValidation(draft, { ...poll, customClosesAt: "2020-01-01T10:00:00.000Z" }).closesAt).toBe("");
    expect(pollDraftForValidation({ ...draft, closesAt: "2020-02-01T10:00" }, { ...poll, customClosesAt: "2020-01-01T10:00:00.000Z" }).closesAt).toBe("2020-02-01T10:00");
  });

  it("Düzenle ana gönderi kutusunu doldurur, medyaları listeler, anketi açar ve Kaydet değişiklikleri uygular", async () => {
    render(shell(<ContentComments targetId="event-1" targetType="event" title="Gönderiler" />));
    const card = (await screen.findByLabelText("Anket")).closest("article")!;
    await userEvent.click(within(card).getByRole("button", { name: "Düzenle" }));
    expect(within(card).queryByRole("textbox", { name: "Yorumu düzenle" })).not.toBeInTheDocument();
    const box = await screen.findByRole("textbox", { name: "Gönderiyi düzenle" });
    expect(box.closest("form")).toHaveClass("content-post-composer");
    expect(screen.getByLabelText("Soru başlığı")).toHaveValue("Hangi gün?");
    const strip = screen.getByLabelText("Seçilen medyalar (2)");
    expect(within(strip).getAllByTestId("video-play-overlay")).toHaveLength(1);
    await userEvent.click(within(strip).getByRole("button", { name: "Yüklü medya 1 kaldır" }));
    await userEvent.type(box, "Bu hafta buluşalım");
    await userEvent.click(screen.getByRole("button", { name: "Kaydet" }));
    await waitFor(() => expect(apiMocks.updateContentComment).toHaveBeenCalledWith("post-1", "Bu hafta buluşalım"));
    expect(apiMocks.deleteContentMedia).toHaveBeenCalledWith("event_comment", "post-1", "m1");
    expect(apiMocks.updateContentPoll).not.toHaveBeenCalled();
    expect(apiMocks.createContentComment).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Gönderiyi düzenle" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Yayınla" })).toBeInTheDocument();
  });

  it("Vazgeç düzenlemeyi kapatır, taslağı ve gönderiyi değiştirmez", async () => {
    render(shell(<ContentComments targetId="event-1" targetType="event" title="Gönderiler" />));
    const card = (await screen.findByLabelText("Anket")).closest("article")!;
    await userEvent.click(within(card).getByRole("button", { name: "Düzenle" }));
    await userEvent.click(await screen.findByRole("button", { name: "Vazgeç" }));
    expect(screen.getByPlaceholderText("Yorum yaz…")).toHaveValue("");
    expect(apiMocks.updateContentComment).not.toHaveBeenCalled();
  });
});

describe("28/11 #8 video küçük resimlerinde oynat ikonu", () => {
  it("albüm ve yükleme önizlemesinde yalnız videolarda ikon gösterir", () => {
    render(shell(<MediaAlbum items={[{ id: "a", type: "image", url: "/a.jpg" }, { id: "b", type: "video", url: "/b.mp4" }]} />));
    expect(screen.getAllByTestId("video-play-overlay")).toHaveLength(1);
    cleanup();
    render(<MediaPicker files={[new File(["x"], "klip.mp4", { type: "video/mp4" }), new File(["x"], "foto.jpg", { type: "image/jpeg" })]} language="tr" onChange={() => {}}/>);
    expect(screen.getAllByTestId("video-play-overlay")).toHaveLength(1);
  });
});

describe("28/11 #11, #57, #58 Medya Detay lightbox", () => {
  it("Sağa döndür seçeneği saat yönünde dönen ok ikonunu kullanır", async () => {
    render(shell(<MediaViewer items={[{ id: "a", type: "image", url: "/a.jpg" }]} index={0} onChange={() => {}} onClose={() => {}} actions={{ kind: "post", canManage: true, target: { type: "event_comment", id: "c" } }}/>));
    await userEvent.click(screen.getByRole("button", { name: /Aksiyonlar/ }));
    const rotate = screen.getByRole("menuitem", { name: "Sağa döndür" });
    expect(rotate.querySelector("[data-icon='rotate-right']")).not.toBeNull();
  });

  it("yükleme sonrası listede yeni görünen ilk medyaya geçer", async () => {
    expect(firstNewMediaIndex([{ id: "a" }, { id: "n1" }, { id: "n2" }], new Set(["a"]))).toBe(1);
    expect(firstNewMediaIndex([{ id: "a" }], new Set(["a"]))).toBeNull();
    const onChange = vi.fn();
    const items = [{ id: "a", type: "image", url: "/a.jpg" }];
    const onUpload = vi.fn().mockResolvedValue(undefined);
    const view = (list: typeof items) => shell(<MediaViewer items={list} index={0} onChange={onChange} onClose={() => {}} actions={{ kind: "post", canManage: true, onUpload }}/>);
    const { container, rerender } = render(view(items));
    const input = container.ownerDocument.querySelector<HTMLInputElement>("input[type='file']")!;
    fireEvent.change(input, { target: { files: [new File(["x"], "yeni.jpg", { type: "image/jpeg" })] } });
    await waitFor(() => expect(onUpload).toHaveBeenCalled());
    rerender(view([...items, { id: "b", type: "image", url: "/b.jpg" }, { id: "c", type: "image", url: "/c.jpg" }]));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(1));
  });

  it("ses tercihini saklar ve sonraki videolara uygular", () => {
    const first = document.createElement("video");
    first.volume = 0.3;
    first.muted = true;
    rememberVideoVolume(first);
    expect(JSON.parse(window.localStorage.getItem(VIDEO_VOLUME_KEY)!)).toEqual({ volume: 0.3, muted: true });
    const next = document.createElement("video");
    applyVideoVolume(next);
    expect(next.volume).toBeCloseTo(0.3);
    expect(next.muted).toBe(true);
    window.localStorage.setItem(VIDEO_VOLUME_KEY, "{bozuk");
    expect(readVideoVolume()).toBeNull();
  });
});
