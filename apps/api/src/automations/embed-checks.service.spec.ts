import { NotFoundException } from "@nestjs/common";
import { brokenEmbedNoticeBody, checkEmbedLink, embeddedLink, formatNoticeDateTime } from "../common/embed-links";
import { EmbedChecksService } from "./embed-checks.service";

describe("28/11 #55 embedded link checks", () => {
  const response = (status: number, url = "") => ({ ok: status >= 200 && status < 300, status, url });

  it("finds the embedded YouTube / SoundCloud link like the client player", () => {
    expect(embeddedLink("Dinleyin https://soundcloud.com/a/b ve https://youtu.be/abcdefgh123.")).toEqual({ provider: "youtube", url: "https://youtu.be/abcdefgh123" });
    expect(embeddedLink("Kayıt: https://soundcloud.com/artist/track")).toEqual({ provider: "soundcloud", url: "https://soundcloud.com/artist/track" });
    expect(embeddedLink("\"\"Video|https://youtu.be/abcdefgh123\"\" ve https://example.com")).toBeNull();
  });

  it("classifies oEmbed answers: removed/private is broken, outages are unknown", async () => {
    const link = { provider: "youtube" as const, url: "https://youtu.be/abcdefgh123" };
    expect(await checkEmbedLink(link, async () => response(200))).toBe("ok");
    expect(await checkEmbedLink(link, async () => response(404))).toBe("broken");
    expect(await checkEmbedLink(link, async () => response(401))).toBe("broken");
    expect(await checkEmbedLink(link, async () => response(503))).toBe("unknown");
    expect(await checkEmbedLink(link, async () => { throw new Error("offline"); })).toBe("unknown");
    const short = { provider: "soundcloud" as const, url: "https://on.soundcloud.com/xyz" };
    expect(await checkEmbedLink(short, async () => response(404))).toBe("broken");
    const calls: string[] = [];
    expect(await checkEmbedLink(short, async (url) => { calls.push(url); return calls.length === 1 ? response(200, "https://soundcloud.com/a/b") : response(200); })).toBe("ok");
    expect(calls[1]).toContain(encodeURIComponent("https://soundcloud.com/a/b"));
  });

  it("formats the notice texts A/B/C with the Istanbul publish time", () => {
    const at = new Date("2026-11-28T09:05:00Z");
    expect(formatNoticeDateTime(at)).toBe("28/11/2026 12:05");
    expect(brokenEmbedNoticeBody("tag", "Caz", at)).toBe("“Caz” etiketine 28/11/2026 12:05 zamanında yayınladığınız gönderide geçen link şu anda geçerli değil. Lütfen gönderinizi kontrol edip, gerekiyorsa güncelleyiniz.");
    expect(brokenEmbedNoticeBody("event", "Gece", at)).toContain("“Gece” etkinliğine");
    expect(brokenEmbedNoticeBody("place", "Salon", at)).toContain("“Salon” mekânına");
  });

  describe("service", () => {
    const post = { id: "11111111-1111-4111-8111-111111111111", body: "https://youtu.be/abcdefgh123", targetType: "tag", targetId: "tag-1", authorId: "author-1", createdAt: new Date("2026-11-28T09:05:00Z") };
    const setup = (row: Record<string, unknown> | null = null) => {
      const state = { row: row as Record<string, unknown> | null };
      const prisma = {
        contentComment: { findMany: jest.fn().mockResolvedValue([post]), findFirst: jest.fn().mockResolvedValue(post) },
        embedLinkCheck: {
          findMany: jest.fn(async () => (state.row ? [state.row] : [])),
          findUnique: jest.fn(async () => state.row),
          upsert: jest.fn(async ({ create, update }: { create: Record<string, unknown>; update: Record<string, any> }) => {
            state.row = state.row
              ? { ...state.row, checkedAt: update.checkedAt, ...(update.status ? { status: update.status } : {}), failureCount: update.failureCount?.increment ? Number(state.row.failureCount) + 1 : update.failureCount === 0 ? 0 : state.row.failureCount }
              : { id: "check-1", notifiedAt: null, ...create };
            return state.row;
          }),
          updateMany: jest.fn(async () => { if (state.row?.notifiedAt) return { count: 0 }; state.row = { ...state.row, notifiedAt: new Date() }; return { count: 1 }; }),
        },
        tag: { findUnique: jest.fn().mockResolvedValue({ name: "Caz", slug: "caz" }) },
        notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      };
      const service = new EmbedChecksService(prisma as never, { get: () => undefined } as never);
      return { prisma, service, state };
    };

    it("needs two consecutive broken scheduled checks, then notifies the post owner exactly once with a link to the post", async () => {
      const { prisma, service } = setup();
      const broken = async () => response(404);
      const start = new Date("2026-11-28T10:00:00Z");
      await service.runScheduled(start, broken);
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
      await service.runScheduled(new Date(start.getTime() + 30 * 60_000), broken); // not due yet
      expect(prisma.embedLinkCheck.upsert).toHaveBeenCalledTimes(1);
      const second = await service.runScheduled(new Date(start.getTime() + 61 * 60_000), broken);
      expect(second.notified).toBe(1);
      const data = prisma.notification.createMany.mock.calls[0][0].data[0];
      expect(data).toEqual(expect.objectContaining({ userId: "author-1", type: "broken_embed_link", targetType: "embed_link", eventKey: expect.stringContaining("author-1:broken-embed:") }));
      expect(data.context).toEqual(expect.objectContaining({ systemNotice: true, targetUrl: `/tags/caz?post=${post.id}`, targetLabel: "Caz" }));
      await service.runScheduled(new Date(start.getTime() + 3 * 3_600_000), broken);
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it("treats a browser report confirmed by oEmbed as enough, and refuses links that are not in the post", async () => {
      const { prisma, service } = setup();
      await expect(service.report({ commentId: post.id, url: "https://evil.example" }, new Date(), async () => response(404))).rejects.toBeInstanceOf(NotFoundException);
      const result = await service.report({ commentId: post.id, url: post.body }, new Date(), async () => response(404));
      expect(result.status).toBe("notified");
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
      const again = await service.report({ commentId: post.id, url: post.body }, new Date(), async () => response(404));
      expect(again.status).toBe("notified");
      expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    });

    it("does not notify when the provider is merely unreachable", async () => {
      const { prisma, service } = setup();
      await service.report({ commentId: post.id, url: post.body }, new Date(), async () => response(503));
      expect(prisma.notification.createMany).not.toHaveBeenCalled();
    });
  });
});
