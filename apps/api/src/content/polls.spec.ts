import { pollSummaries, votePoll, createPoll, planPollOptionUpdate, votersOverLimit, updatePoll, deletePoll } from "./polls";
import { formatNotificationDateTime } from "../notifications/activity-events";

const future = new Date(Date.now() + 86400000);

function db(overrides: Record<string, unknown> = {}) {
  const poll = { id: "p1", commentId: "c1", question: "Hangi gün?", allowMultiple: false, maxChoices: 1, allowOpenAnswer: false, audience: "everyone", closesAt: null, comment: { id: "c1", status: "active", targetType: "event", targetId: "e1" }, options: [{ id: "o1", label: "Cuma" }, { id: "o2", label: "Cumartesi" }] };
  const tx = { contentPollOption: { create: jest.fn(), deleteMany: jest.fn() }, contentPollVote: { deleteMany: jest.fn(), createMany: jest.fn() } };
  return {
    tx,
    contentPoll: {
      findUnique: jest.fn().mockResolvedValue({ ...poll, ...overrides }),
      findMany: jest.fn().mockResolvedValue([{ ...poll, ...overrides, comment: { targetType: "event", targetId: "e1" }, options: [{ id: "o1", label: "Cuma", isOpenAnswer: false, _count: { votes: 1 } }, { id: "o2", label: "Cumartesi", isOpenAnswer: false, _count: { votes: 3 } }], votes: [{ userId: "u1", optionId: "o1" }, { userId: "u2", optionId: "o2" }, { userId: "u3", optionId: "o2" }, { userId: "u4", optionId: "o2" }] }]),
      create: jest.fn(),
    },
    contentComment: { findUnique: jest.fn() },
    event: { findUnique: jest.fn().mockResolvedValue({ endsAt: future, createdById: "owner" }) },
    eventParticipant: { findMany: jest.fn().mockResolvedValue([{ userId: "u1" }, { userId: "u2" }, { userId: "u3" }, { userId: "u4" }, { userId: "u5" }, { userId: "u6" }, { userId: "u7" }]) },
    $transaction: jest.fn(async (fn: (client: unknown) => unknown) => fn(tx)),
  };
}

describe("07/11 #21 içerik anketleri", () => {
  it("sonuçları yalnız oy veren kullanıcıya oranlarıyla gösterir ve katılım oranını hesaplar", async () => {
    const prisma = db();
    const voted = (await pollSummaries(prisma as never, ["c1"], "u1")).get("c1") as any;
    expect(voted.resultsVisible).toBe(true);
    expect(voted.viewerOptionIds).toEqual(["o1"]);
    expect(voted.options.map((option: any) => [option.votes, option.percent])).toEqual([[1, 25], [3, 75]]);
    expect(voted.totalVoters).toBe(4);
    expect(voted.eligibleCount).toBe(8);
    expect(voted.participationRate).toBe(50);
    const stranger = (await pollSummaries(prisma as never, ["c1"], "u9")).get("c1") as any;
    expect(stranger.resultsVisible).toBe(false);
    expect(stranger.options.every((option: any) => option.votes === null)).toBe(true);
  });

  it("tek seçimli ankette birden fazla oyu ve yalnız katılımcılara açık ankette dışarıdan oyu reddeder", async () => {
    await expect(votePoll(db() as never, "p1", { optionIds: ["o1", "o2"] }, { id: "u1" } as never)).rejects.toThrow("Yalnız bir seçenek");
    await expect(votePoll(db({ audience: "participants" }) as never, "p1", { optionIds: ["o1"] }, { id: "dışarıdan" } as never)).rejects.toThrow("etkinlik katılımcıları");
  });

  it("oy değiştirildiğinde önceki oyları silip yenisini kaydeder", async () => {
    const prisma = db();
    await votePoll(prisma as never, "p1", { optionIds: ["o2"] }, { id: "u1" } as never);
    expect(prisma.tx.contentPollVote.deleteMany).toHaveBeenCalledWith({ where: { pollId: "p1", userId: "u1" } });
    expect(prisma.tx.contentPollVote.createMany).toHaveBeenCalledWith({ data: [{ pollId: "p1", optionId: "o2", userId: "u1" }], skipDuplicates: true });
  });

  it("anketi yalnız ileti sahibi ekleyebilir", async () => {
    const prisma = db();
    prisma.contentComment.findUnique.mockResolvedValue({ id: "c1", authorId: "owner", status: "active", parentId: null, targetType: "event", targetId: "e1", poll: null });
    await expect(createPoll(prisma as never, "c1", { question: "Soru?", options: ["A", "B"] }, { id: "başkası" } as never)).rejects.toThrow("ileti sahibi");
  });
});

describe("28/11 #2, #3 anket düzenleme", () => {
  const existing = [
    { id: "o1", label: "Cuma", isOpenAnswer: false },
    { id: "o2", label: "Cumartesi", isOpenAnswer: false },
    { id: "o3", label: "Pazar", isOpenAnswer: false },
    { id: "x1", label: "Pazartesi akşamı", isOpenAnswer: true },
  ];

  it("metni aynı kalan seçeneği oylarıyla korur, değişeni siler, yeniyi ekler; açık uçlu cevaplar kalır", () => {
    const plan = planPollOptionUpdate(existing, ["  cumartesi ", "Pazar öğlen", "Cuma"]);
    expect(plan.keep).toEqual([{ id: "o2", label: "cumartesi", sortOrder: 0 }, { id: "o1", label: "Cuma", sortOrder: 2 }]);
    expect(plan.create).toEqual([{ label: "Pazar öğlen", sortOrder: 1 }]);
    expect(plan.remove).toEqual(["o3"]);
    expect(plan.openAnswers).toEqual([{ id: "x1", sortOrder: 3 }]);
  });

  it("yeni seçim sınırını aşan kullanıcıların oyları sıfırlanır; kaldırılan seçenekteki oylar sayılmaz", () => {
    const votes = [{ userId: "u1", optionId: "o1" }, { userId: "u1", optionId: "o2" }, { userId: "u2", optionId: "o1" }, { userId: "u3", optionId: "o3" }, { userId: "u3", optionId: "o1" }];
    expect(votersOverLimit(votes, 1)).toEqual(["u1", "u3"]);
    expect(votersOverLimit(votes, 1, ["o3"])).toEqual(["u1"]);
    expect(votersOverLimit(votes, 2)).toEqual([]);
  });

  function editDb() {
    const tx = { contentPoll: { update: jest.fn() }, contentPollOption: { deleteMany: jest.fn(), update: jest.fn(), createMany: jest.fn() }, contentPollVote: { deleteMany: jest.fn() } };
    const prisma = db();
    const comment = { id: "c1", authorId: "owner", status: "active", poll: { id: "p1", closesAt: null, options: existing, votes: [{ userId: "u1", optionId: "o1" }, { userId: "u1", optionId: "o2" }] } };
    return Object.assign(prisma, { tx, contentComment: { findUnique: jest.fn().mockResolvedValue(comment) }, $transaction: jest.fn(async (fn: (client: unknown) => unknown) => fn(tx)) });
  }

  it("anketi yalnız ileti sahibi düzenler; tek seçime geçince fazla oylar sıfırlanır", async () => {
    await expect(updatePoll(editDb() as never, "c1", { question: "Hangi gün?", options: ["Cuma", "Cumartesi"] }, { id: "başkası" } as never)).rejects.toThrow("ileti sahibi");
    const prisma = editDb();
    await updatePoll(prisma as never, "c1", { question: "Hangi gün olsun?", options: ["Cuma", "Cumartesi", "Pazar"], allowMultiple: false }, { id: "owner" } as never);
    expect(prisma.tx.contentPoll.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p1" }, data: expect.objectContaining({ question: "Hangi gün olsun?", allowMultiple: false, maxChoices: 1 }) }));
    expect(prisma.tx.contentPollOption.createMany).not.toHaveBeenCalled();
    expect(prisma.tx.contentPollVote.deleteMany).toHaveBeenCalledWith({ where: { pollId: "p1", userId: { in: ["u1"] } } });
  });

  it("anket silinebilir", async () => {
    const prisma = editDb();
    Object.assign(prisma.contentPoll, { delete: jest.fn() });
    await expect(deletePoll(prisma as never, "c1", { id: "owner" } as never)).resolves.toEqual({ ok: true });
    expect((prisma.contentPoll as any).delete).toHaveBeenCalledWith({ where: { id: "p1" } });
  });
});

describe("07/11 #4 bildirim tarih biçimi", () => {
  it("ISO zaman yerine okunur tarih ve saat üretir", () => {
    expect(formatNotificationDateTime(new Date("2026-10-31T19:00:00.000Z"), "UTC")).toBe("31.10.2026 19:00");
    expect(formatNotificationDateTime(new Date("2026-11-01T02:00:00.000Z"), "Europe/Istanbul")).toBe("01.11.2026 05:00");
  });
});
