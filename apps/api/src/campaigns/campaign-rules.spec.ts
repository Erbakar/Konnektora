import { campaignKeysForUser, campaignRecipientKey, campaignRewardMessage, dueCampaignTiers, mergeCampaignGift, normalizeCampaignEmail, normalizeCampaignPhone } from "./campaign-rules";
import { evaluateCampaignRewards, grantCampaignReward, recordCampaignInvites, syncCampaignSignup } from "./campaign-engine";

const keys = (tiers: { key: string }[]) => tiers.map((tier) => tier.key);

describe("28/11 #31 campaign rules", () => {
  it("normalizes emails and rejects plus-addressing and other aliases", () => {
    expect(normalizeCampaignEmail("  Ali.Veli@Example.COM ")).toBe("ali.veli@example.com");
    expect(normalizeCampaignEmail("a+b@x.com")).toBeNull();
    expect(normalizeCampaignEmail("a=b@x.com")).toBeNull();
    expect(normalizeCampaignEmail("a..b@x.com")).toBeNull();
    expect(normalizeCampaignEmail("not-an-email")).toBeNull();
    expect(normalizeCampaignEmail("phone-abc@invite.konnektora.local")).toBeNull();
    // Gmail nokta ve googlemail varyasyonları aynı kişidir.
    expect(normalizeCampaignEmail("Ali.Veli@googlemail.com")).toBe("aliveli@gmail.com");
    expect(campaignRecipientKey({ email: "a.li@gmail.com" })?.key).toBe(campaignRecipientKey({ email: "ALI@gmail.com" })?.key);
  });

  it("normalizes phones to E.164 and rejects numbers without a country code", () => {
    expect(normalizeCampaignPhone("+90 (532) 123-45-67")).toBe("+905321234567");
    expect(normalizeCampaignPhone("00905321234567")).toBe("+905321234567");
    expect(normalizeCampaignPhone("05321234567")).toBeNull();
    expect(campaignRecipientKey({ phone: "+90 532 123 45 67" })).toEqual(campaignRecipientKey({ phone: "0090-532-1234567" }));
    expect(campaignRecipientKey({ phone: "123" })).toBeNull();
  });

  it("applies individual thresholds: 5 sign-ups or 25 invites → Premium, 10 sign-ups or 50 invites → Platinum", () => {
    expect(keys(dueCampaignTiers({ validInvites: 24, signups: 4 }, "individual", []))).toEqual([]);
    expect(keys(dueCampaignTiers({ validInvites: 25, signups: 0 }, "individual", []))).toEqual(["individual_premium"]);
    expect(keys(dueCampaignTiers({ validInvites: 3, signups: 5 }, "individual", []))).toEqual(["individual_premium"]);
    expect(keys(dueCampaignTiers({ validInvites: 10, signups: 10 }, "individual", []))).toEqual(["individual_premium", "individual_platinum"]);
    expect(keys(dueCampaignTiers({ validInvites: 50, signups: 0 }, "individual", ["individual_premium"]))).toEqual(["individual_platinum"]);
  });

  it("applies corporate thresholds (50 Pro, 100 Venue, 250 Venue 3 months) and ignores sign-up counts", () => {
    expect(keys(dueCampaignTiers({ validInvites: 49, signups: 100 }, "corporate", []))).toEqual([]);
    expect(keys(dueCampaignTiers({ validInvites: 50, signups: 0 }, "corporate", []))).toEqual(["corporate_pro"]);
    expect(keys(dueCampaignTiers({ validInvites: 100, signups: 0 }, "corporate", ["corporate_pro"]))).toEqual(["corporate_venue"]);
    expect(keys(dueCampaignTiers({ validInvites: 250, signups: 0 }, "corporate", ["corporate_pro", "corporate_venue"]))).toEqual(["corporate_venue_3m"]);
    // Kurumsal hesap bireysel kademeleri, bireysel hesap kurumsal kademeleri alamaz; Instagram otomatik verilmez.
    expect(keys(dueCampaignTiers({ validInvites: 300, signups: 30 }, "corporate", [])).some((key) => key.startsWith("individual"))).toBe(false);
    expect(keys(dueCampaignTiers({ validInvites: 300, signups: 30 }, "individual", []))).toEqual(["individual_premium", "individual_platinum"]);
  });

  it("each tier can be used once", () => {
    expect(dueCampaignTiers({ validInvites: 999, signups: 999 }, "individual", ["individual_premium", "individual_platinum"])).toEqual([]);
  });

  it("stacks gift time and never downgrades the current plan", () => {
    const now = Date.UTC(2026, 10, 28);
    const fresh = mergeCampaignGift({ planGifts: null, audience: "individual", plan: "premium", months: 1, paidPlan: "free", now });
    expect(fresh.gift).toEqual({ plan: "premium", expiresAt: new Date(now + 31 * 86_400_000).toISOString() });
    const stacked = mergeCampaignGift({ planGifts: fresh.gifts, audience: "individual", plan: "platinum", months: 1, paidPlan: "free", now });
    expect(stacked.gift).toEqual({ plan: "platinum", expiresAt: new Date(now + 62 * 86_400_000).toISOString() });
    expect(mergeCampaignGift({ planGifts: null, audience: "individual", plan: "premium", months: 1, paidPlan: "platinum", now }).gift.plan).toBe("platinum");
    expect(mergeCampaignGift({ planGifts: { researcher: { plan: "starter", expiresAt: new Date(now + 1000).toISOString() } }, audience: "corporate", plan: "venue", months: 3, paidPlan: "free", now }).gifts).toMatchObject({ researcher: { plan: "starter" }, corporate: { plan: "venue", expiresAt: new Date(now + 93 * 86_400_000).toISOString() } });
  });

  it("uses the requested notification text", () => {
    expect(campaignRewardMessage("Premium", 1)).toBe("Tebrikler! 1 ay süresi boyunca geçerli “Premium” paketi hediye olarak hesabınıza tanımlanmıştır. Kullanımınızı “Mağaza & Fiyatlar” sayfasından takip edebilirsiniz.");
  });

  it("derives keys for a user's own contact details", () => {
    expect(campaignKeysForUser({ email: "x+y@z.com", phone: "+905321234567" })).toHaveLength(1);
  });
});

function fakeDb(state: { user: Record<string, unknown>; invites?: number; signedUp?: string[]; verified?: number; rewards?: string[] }) {
  const rewards = new Set(state.rewards ?? []);
  const tx = {
    $queryRaw: jest.fn(),
    campaignReward: {
      findUnique: jest.fn(async ({ where }: { where: { userId_tier: { tier: string } } }) => (rewards.has(where.userId_tier.tier) ? { id: "r" } : null)),
      create: jest.fn(async ({ data }: { data: { tier: string; expiresAt: Date } }) => { rewards.add(data.tier); return { id: `r-${data.tier}`, ...data }; }),
    },
    user: { findUnique: jest.fn(async () => state.user), update: jest.fn() },
    planAudit: { create: jest.fn() },
  };
  const db = {
    ...tx,
    $transaction: jest.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
    user: { ...tx.user, findMany: jest.fn(async () => []), count: jest.fn(async () => state.verified ?? 0) },
    campaignInvite: {
      count: jest.fn(async () => state.invites ?? 0),
      findMany: jest.fn(async () => (state.signedUp ?? []).map((id) => ({ signedUpUserId: id, inviterId: "inviter" }))),
      createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      updateMany: jest.fn(),
      findFirst: jest.fn(async () => null),
    },
    campaignReward: { ...tx.campaignReward, findMany: jest.fn(async () => [...rewards].map((tier) => ({ tier }))) },
    notification: { createMany: jest.fn() },
  };
  return { db, tx, rewards };
}

describe("28/11 #31 campaign engine", () => {
  const base = { id: "u1", status: "active", accountType: "individual", memberPlan: "free", businessPlan: "free", planGifts: null, phoneVerified: true, email: "me@x.com", phone: "+905320000000" };

  it("grants a reached tier once and is idempotent on repeated evaluation", async () => {
    const { db, tx } = fakeDb({ user: base, invites: 25 });
    const first = await evaluateCampaignRewards(db as never, "u1");
    const second = await evaluateCampaignRewards(db as never, "u1");
    expect(first.map((reward) => reward.tier)).toEqual(["individual_premium"]);
    expect(second).toEqual([]);
    expect(tx.user.update).toHaveBeenCalledTimes(1);
    expect(db.notification.createMany).toHaveBeenCalledTimes(1);
    const note = (db.notification.createMany.mock.calls[0] as any)[0].data[0];
    expect(note).toMatchObject({ type: "campaign_reward", eventKey: "u1:campaign:individual_premium", context: { targetUrl: "/store", targetLabel: "Mağaza & Fiyatlar" } });
  });

  it("requires an SMS-verified phone before any reward", async () => {
    const { db } = fakeDb({ user: { ...base, phoneVerified: false }, invites: 100 });
    expect(await evaluateCampaignRewards(db as never, "u1")).toEqual([]);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("counts only sign-ups whose phone was verified", async () => {
    const { db } = fakeDb({ user: base, invites: 0, signedUp: ["a", "b", "c", "d", "e"], verified: 4 });
    expect(await evaluateCampaignRewards(db as never, "u1")).toEqual([]);
    const ok = fakeDb({ user: base, invites: 0, signedUp: ["a", "b", "c", "d", "e"], verified: 5 });
    expect((await evaluateCampaignRewards(ok.db as never, "u1")).map((reward) => reward.tier)).toEqual(["individual_premium"]);
  });

  it("gives corporate accounts corporate tiers only", async () => {
    const { db } = fakeDb({ user: { ...base, accountType: "corporate" }, invites: 100 });
    expect((await evaluateCampaignRewards(db as never, "u1")).map((reward) => reward.tier)).toEqual(["corporate_pro", "corporate_venue"]);
  });

  it("manual Instagram grant works once per individual user and refuses corporate accounts", async () => {
    const { db } = fakeDb({ user: base });
    await grantCampaignReward(db as never, "u1", "instagram_premium", { actorId: "admin", strict: true });
    await expect(grantCampaignReward(db as never, "u1", "instagram_premium", { actorId: "admin", strict: true })).rejects.toThrow("daha önce");
    const corporate = fakeDb({ user: { ...base, accountType: "corporate" } });
    await expect(grantCampaignReward(corporate.db as never, "u1", "instagram_premium", { actorId: "admin", strict: true })).rejects.toThrow("bireysel");
  });

  it("records only valid, unique, non-self invitations", async () => {
    const { db } = fakeDb({ user: base });
    const count = await recordCampaignInvites(db as never, "u1", [{ email: "a+b@x.com" }, { email: "friend@x.com" }, { email: "FRIEND@x.com " }, { email: "me@x.com" }, { phone: "+90 532 000 00 00" }, { phone: "+905321111111" }, { phone: "bad" }], "contacts");
    expect(count).toBe(2);
    expect((db.campaignInvite.createMany.mock.calls[0] as any)[0]).toMatchObject({ skipDuplicates: true });
  });

  it("marks invitations as signed up and credits a shared invite link once", async () => {
    const { db } = fakeDb({ user: { ...base, invitedById: "inviter" } });
    await syncCampaignSignup(db as never, "u1");
    expect(db.campaignInvite.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ signedUpUserId: null, inviterId: { not: "u1" } }) }));
    expect((db.campaignInvite.createMany.mock.calls[0] as any)[0].data[0]).toMatchObject({ inviterId: "inviter", source: "link", signedUpUserId: "u1" });
  });
});
