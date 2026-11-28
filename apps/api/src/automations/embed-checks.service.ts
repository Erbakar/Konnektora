import { Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "../prisma/prisma.service";
import { recordActivity } from "../notifications/activity-events";
import { brokenEmbedNoticeBody, checkEmbedLink, embeddedLink, embedUrlKey, type EmbedCheckResult, type EmbedLink } from "../common/embed-links";

type Fetcher = Parameters<typeof checkEmbedLink>[1];
type Post = { id: string; body: string; targetType: string; targetId: string; authorId: string | null; createdAt: Date };

const POST_KINDS = ["tag", "event", "place"] as const;
/** Zamanlanmış kontrolde yanlış alarmı önlemek için art arda iki "kırık" sonucu gerekir. */
const SCHEDULED_STRIKES = 2;
/** Tarayıcıda da yüklenemediği bildirilen bağlantıda sunucunun tek oEmbed doğrulaması yeterlidir. */
const REPORTED_STRIKES = 1;
const RECHECK_OK_MS = 7 * 86_400_000;
const RECHECK_SUSPECT_MS = 60 * 60_000;
const REPORT_COOLDOWN_MS = 60 * 60_000;
const BATCH_SIZE = 25;

/**
 * 28/11 #55: etiket / etkinlik / mekân gönderilerindeki YouTube ve SoundCloud bağlantıları oEmbed ile kontrol
 * edilir; yayında değilse ya da kırıksa gönderi sahibine (her gönderi + bağlantı için bir kez) bildirim gider.
 */
@Injectable()
export class EmbedChecksService {
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService) {}

  enabled() {
    return this.config.get<string>("EMBED_LINK_CHECKS_ENABLED") !== "false";
  }

  /** Zamanlanmış çalıştırma: her seferinde vadesi gelmiş en fazla BATCH_SIZE gönderi kontrol edilir. */
  async runScheduled(now = new Date(), fetcher?: Fetcher) {
    if (!this.enabled()) return { checked: 0, notified: 0, disabled: true };
    const posts = await this.prisma.contentComment.findMany({
      where: {
        parentId: null,
        status: "active",
        authorId: { not: null },
        targetType: { in: [...POST_KINDS] },
        OR: [{ body: { contains: "youtu", mode: "insensitive" } }, { body: { contains: "soundcloud.com", mode: "insensitive" } }],
      },
      select: { id: true, body: true, targetType: true, targetId: true, authorId: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 2000,
    });
    const candidates = posts.flatMap((post) => { const link = embeddedLink(post.body); return link ? [{ post, link }] : []; });
    if (!candidates.length) return { checked: 0, notified: 0 };
    const rows = await this.prisma.embedLinkCheck.findMany({ where: { commentId: { in: candidates.map((item) => item.post.id) } } });
    const byKey = new Map(rows.map((row) => [`${row.commentId}|${row.url}`, row]));
    const due = candidates.filter(({ post, link }) => {
      const row = byKey.get(`${post.id}|${link.url}`);
      if (!row?.checkedAt) return true;
      if (row.notifiedAt) return false;
      const age = now.getTime() - row.checkedAt.getTime();
      return row.status === "broken" ? age >= RECHECK_SUSPECT_MS : age >= RECHECK_OK_MS;
    }).slice(0, BATCH_SIZE);
    let notified = 0;
    for (const { post, link } of due) {
      const result = await checkEmbedLink(link, fetcher);
      if (await this.record(post, link, result, SCHEDULED_STRIKES, now)) notified += 1;
    }
    return { checked: due.length, notified };
  }

  /** Tarayıcıda yüklenemeyen gömme bildirimi: sunucu oEmbed ile doğrular, kırıksa sahibine bildirir. */
  async report(input: { commentId: string; url: string }, now = new Date(), fetcher?: Fetcher) {
    const post = await this.prisma.contentComment.findFirst({
      where: { id: input.commentId, parentId: null, status: "active", targetType: { in: [...POST_KINDS] } },
      select: { id: true, body: true, targetType: true, targetId: true, authorId: true, createdAt: true },
    });
    const link = post ? embeddedLink(post.body) : null;
    // Yalnız gönderide gerçekten oynatılan bağlantı kontrol edilir (keyfi adres yoklaması yapılmaz).
    if (!post || !link || link.url !== input.url) throw new NotFoundException("Gönderi bağlantısı bulunamadı.");
    if (!this.enabled()) return { ok: true, status: "skipped" as const };
    const row = await this.prisma.embedLinkCheck.findUnique({ where: { commentId_url: { commentId: post.id, url: link.url } } });
    if (row?.notifiedAt || (row?.checkedAt && now.getTime() - row.checkedAt.getTime() < REPORT_COOLDOWN_MS && row.status !== "broken"))
      return { ok: true, status: row.notifiedAt ? "notified" as const : "recently_checked" as const };
    const result = await checkEmbedLink(link, fetcher);
    const notified = await this.record(post, link, result, REPORTED_STRIKES, now);
    return { ok: true, status: notified ? "notified" as const : result };
  }

  private async record(post: Post, link: EmbedLink, result: EmbedCheckResult, strikes: number, now: Date) {
    const row = await this.prisma.embedLinkCheck.upsert({
      where: { commentId_url: { commentId: post.id, url: link.url } },
      create: { commentId: post.id, url: link.url, provider: link.provider, status: result, failureCount: result === "broken" ? 1 : 0, checkedAt: now },
      update: {
        checkedAt: now,
        ...(result === "broken" ? { status: "broken", failureCount: { increment: 1 } } : result === "ok" ? { status: "ok", failureCount: 0 } : {}),
      },
    });
    if (result !== "broken" || row.failureCount < strikes || row.notifiedAt || !post.authorId) return false;
    // Bildirim tek sefer: notifiedAt koşullu güncellenir; ayrıca bildirim anahtarı (eventKey) benzersizdir.
    const claimed = await this.prisma.embedLinkCheck.updateMany({ where: { id: row.id, notifiedAt: null }, data: { notifiedAt: now } });
    if (claimed.count !== 1) return false;
    const target = await this.target(post);
    if (!target) return false;
    await recordActivity(this.prisma, {
      userId: post.authorId,
      type: "broken_embed_link",
      title: "Gönderinizdeki bağlantı geçersiz",
      body: brokenEmbedNoticeBody(post.targetType as "tag" | "event" | "place", target.name, post.createdAt),
      targetType: "embed_link",
      targetId: post.id,
      key: `broken-embed:${post.id}:${embedUrlKey(link.url)}`,
      // Konnektora (Admin Panel) logosu; ad, gönderinin bulunduğu yere (…?post=<id>) bağlanır.
      context: { systemNotice: true, targetUrl: target.url, targetLabel: target.name, postId: post.id },
      createdAt: now,
    });
    return true;
  }

  private async target(post: Post) {
    const query = `?post=${encodeURIComponent(post.id)}`;
    if (post.targetType === "tag") {
      const tag = await this.prisma.tag.findUnique({ where: { id: post.targetId }, select: { name: true, slug: true } });
      return tag ? { name: tag.name, url: `/tags/${tag.slug}${query}` } : null;
    }
    if (post.targetType === "event") {
      const event = await this.prisma.event.findUnique({ where: { id: post.targetId }, select: { title: true, slug: true } });
      return event ? { name: event.title, url: `/events/${event.slug}${query}` } : null;
    }
    const place = await this.prisma.place.findUnique({ where: { id: post.targetId }, select: { name: true, slug: true } });
    return place ? { name: place.name, url: `/places/${place.slug}${query}` } : null;
  }
}
