import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { PrismaService } from "../prisma/prisma.service";
import { publicName } from "../common/public-name";
import { visibleLocation } from "../common/privacy-context";

/**
 * 28/11 #43: "Paylaş" penceresindeki "Özel mesaj gönder" sekmesiyle mesaja eklenen içerik.
 * Mesajda yalnız tür + kimlik saklanır; kart bilgileri (ad, zaman, yer, gönderi metni…) her okumada güncel hâliyle çözülür.
 */
export const sharedContentTypes = ["event", "place", "tag", "user", "event_post", "place_post", "tag_post", "social_post"] as const;
export type SharedContentType = (typeof sharedContentTypes)[number];
/** Paylaş penceresinin bildiği hedef türleri; "post" sunucuda gönderinin gerçek türüne çevrilir. */
export const shareTargetInputTypes = [...sharedContentTypes, "post"] as const;

export type SharedContentCard = {
  type: SharedContentType;
  id: string;
  available: boolean;
  href: string | null;
  title: string;
  imageUrl: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  timezone: string | null;
  format: string | null;
  venue: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  category: string | null;
  usageCount: number | null;
  body: string | null;
  userId: string | null;
  username: string | null;
};

const commentKinds: Record<string, SharedContentType> = { event: "event_post", place: "place_post", tag: "tag_post" };

/** Paylaş penceresinden gelen hedefi doğrular ve mesajda saklanacak gerçek türe çevirir. */
export async function resolveShareTarget(prisma: PrismaService, type: string, id: string): Promise<{ type: SharedContentType; id: string }> {
  if (!(shareTargetInputTypes as readonly string[]).includes(type)) throw new BadRequestException("Paylaşılan içerik türü geçersiz.");
  const missing = () => new NotFoundException("Paylaşılan içerik bulunamadı.");
  if (type === "event") { if (!await prisma.event.findFirst({ where: { id, status: "published" }, select: { id: true } })) throw missing(); return { type, id }; }
  if (type === "place") { if (!await prisma.place.findFirst({ where: { id, status: "active" }, select: { id: true } })) throw missing(); return { type, id }; }
  if (type === "tag") { if (!await prisma.tag.findFirst({ where: { id, status: "active" }, select: { id: true } })) throw missing(); return { type, id }; }
  if (type === "user") { if (!await prisma.user.findFirst({ where: { id, status: "active" }, select: { id: true } })) throw missing(); return { type, id }; }
  if (type === "post" || type === "event_post" || type === "place_post" || type === "tag_post") {
    const comment = await prisma.contentComment.findFirst({ where: { id, status: "active" }, select: { id: true, targetType: true } });
    const kind = comment ? commentKinds[comment.targetType] : undefined;
    if (comment && kind && (type === "post" || type === kind)) return { type: kind, id };
    if (type !== "post") throw missing();
  }
  if (!await prisma.post.findFirst({ where: { id, status: "active" }, select: { id: true } })) throw missing();
  return { type: "social_post", id };
}

const emptyCard = (type: SharedContentType, id: string): SharedContentCard => ({ type, id, available: false, href: null, title: "", imageUrl: null, startsAt: null, endsAt: null, timezone: null, format: null, venue: null, city: null, region: null, country: null, category: null, usageCount: null, body: null, userId: null, username: null });
const key = (type: string, id: string) => `${type}:${id}`;

/** Mesaj listesindeki paylaşılan içerik kartlarını tür başına tek sorguyla çözer. */
export async function loadSharedContent(prisma: PrismaService, refs: Array<{ sharedContentType?: string | null; sharedContentId?: string | null }>) {
  const cards = new Map<string, SharedContentCard>();
  const ids = (type: SharedContentType) => [...new Set(refs.filter((ref) => ref.sharedContentType === type && ref.sharedContentId).map((ref) => ref.sharedContentId!))];
  const comments = ids("event_post").concat(ids("place_post"), ids("tag_post"));
  if (!refs.some((ref) => ref.sharedContentType && ref.sharedContentId)) return cards;
  const [commentRows, postRows] = await Promise.all([
    comments.length ? prisma.contentComment.findMany({ where: { id: { in: comments }, status: "active" }, select: { id: true, targetType: true, targetId: true, body: true } }) : Promise.resolve([]),
    ids("social_post").length ? prisma.post.findMany({ where: { id: { in: ids("social_post") }, status: "active" }, select: { id: true, body: true, author: { select: { id: true, name: true, username: true, status: true, accountType: true, companyName: true, privacySettings: { select: { profileNameAudience: true } } } } } }) : Promise.resolve([]),
  ]);
  const eventIds = [...new Set([...ids("event"), ...commentRows.filter((row) => row.targetType === "event").map((row) => row.targetId)])];
  const placeIds = [...new Set([...ids("place"), ...commentRows.filter((row) => row.targetType === "place").map((row) => row.targetId)])];
  const tagIds = [...new Set([...ids("tag"), ...commentRows.filter((row) => row.targetType === "tag").map((row) => row.targetId)])];
  const userIds = ids("user");
  const [events, places, tags, users] = await Promise.all([
    eventIds.length ? prisma.event.findMany({ where: { id: { in: eventIds }, status: "published" }, select: { id: true, title: true, slug: true, startsAt: true, endsAt: true, timezone: true, format: true, coverImageUrl: true, locationName: true, city: true, country: true, region: true, place: { select: { name: true } } } }) : Promise.resolve([]),
    placeIds.length ? prisma.place.findMany({ where: { id: { in: placeIds }, status: "active" }, select: { id: true, name: true, slug: true, placeType: true, coverImageUrl: true, city: true, region: true, country: true } }) : Promise.resolve([]),
    tagIds.length ? prisma.tag.findMany({ where: { id: { in: tagIds }, status: "active" }, select: { id: true, name: true, slug: true, usageCount: true } }) : Promise.resolve([]),
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds }, status: "active" }, select: { id: true, name: true, username: true, status: true, accountType: true, companyName: true, city: true, country: true, privacySettings: { select: { profileNameAudience: true, locationAudience: true, addressAudience: true } }, uploadedMedia: { where: { contentType: "user", status: "active", isProfilePicture: true }, select: { url: true }, orderBy: { sortOrder: "asc" }, take: 1 } } }) : Promise.resolve([]),
  ]);
  const eventMap = new Map(events.map((event) => [event.id, event]));
  const placeMap = new Map(places.map((place) => [place.id, place]));
  const tagMap = new Map(tags.map((tag) => [tag.id, tag]));
  for (const event of events) cards.set(key("event", event.id), { ...emptyCard("event", event.id), available: true, href: `/events/${event.slug}`, title: event.title, imageUrl: event.coverImageUrl, startsAt: event.startsAt, endsAt: event.endsAt, timezone: event.timezone, format: event.format, venue: event.place?.name ?? event.locationName, city: event.city, region: event.region, country: event.country });
  for (const place of places) cards.set(key("place", place.id), { ...emptyCard("place", place.id), available: true, href: `/places/${place.slug}`, title: place.name, imageUrl: place.coverImageUrl, category: place.placeType, city: place.city, region: place.region, country: place.country });
  for (const tag of tags) cards.set(key("tag", tag.id), { ...emptyCard("tag", tag.id), available: true, href: `/tags/${tag.slug}`, title: tag.name, usageCount: tag.usageCount });
  for (const user of users) {
    const location = visibleLocation(user);
    cards.set(key("user", user.id), { ...emptyCard("user", user.id), available: true, href: user.username ? `/users/${user.username}` : `/users/id/${user.id}`, title: publicName(user), username: user.username, userId: user.id, imageUrl: user.uploadedMedia[0]?.url ?? null, city: location.city, country: location.country });
  }
  for (const row of commentRows) {
    const type = commentKinds[row.targetType];
    if (!type) continue;
    const base = { ...emptyCard(type, row.id), body: row.body };
    if (row.targetType === "event") { const event = eventMap.get(row.targetId); if (event) cards.set(key(type, row.id), { ...base, available: true, href: `/events/${event.slug}#post-${row.id}`, title: event.title, venue: event.place?.name ?? event.locationName, city: event.city, country: event.country }); }
    if (row.targetType === "place") { const place = placeMap.get(row.targetId); if (place) cards.set(key(type, row.id), { ...base, available: true, href: `/places/${place.slug}#post-${row.id}`, title: place.name, city: place.city, country: place.country }); }
    if (row.targetType === "tag") { const tag = tagMap.get(row.targetId); if (tag) cards.set(key(type, row.id), { ...base, available: true, href: `/tags/${tag.slug}#post-${row.id}`, title: tag.name }); }
  }
  for (const post of postRows) cards.set(key("social_post", post.id), { ...emptyCard("social_post", post.id), available: true, href: `/feed#post-${post.id}`, title: publicName(post.author), username: post.author.username, userId: post.author.id, body: post.body });
  // Silinmiş/gizlenmiş içerik de kart olarak (erişilemez biçimde) gösterilir.
  for (const ref of refs) if (ref.sharedContentType && ref.sharedContentId && !cards.has(key(ref.sharedContentType, ref.sharedContentId)) && (sharedContentTypes as readonly string[]).includes(ref.sharedContentType)) cards.set(key(ref.sharedContentType, ref.sharedContentId), emptyCard(ref.sharedContentType as SharedContentType, ref.sharedContentId));
  return cards;
}

/** Mesajlara `sharedContent` kartını ekler (paylaşım içermeyen mesajlarda null). */
export async function attachSharedContent<T extends { sharedContentType?: string | null; sharedContentId?: string | null }>(prisma: PrismaService, messages: T[]): Promise<Array<T & { sharedContent: SharedContentCard | null }>> {
  const cards = await loadSharedContent(prisma, messages);
  return messages.map((message) => ({ ...message, sharedContent: message.sharedContentType && message.sharedContentId ? cards.get(key(message.sharedContentType, message.sharedContentId)) ?? null : null }));
}
