import type { DiscoveryFeed, SocialPost } from "@konnektora/shared";
import { placeLocationLabel } from "./formats";

type Activity = DiscoveryFeed["activities"][number];

/** 28/11 #7: Akış içerik türü barı — Fotoğraflar ve Videolar "Medyalar" altında birleşti; sıra test listesindeki gibidir. */
export const feedContentTypes = ["all", "tags", "events", "places", "posts", "media"] as const;
export type FeedContentType = (typeof feedContentTypes)[number];

export const feedContentTypeLabels: Record<"tr" | "en", Record<FeedContentType, string>> = {
  tr: { all: "Tüm içerikler", tags: "Etiketler", events: "Etkinlikler", places: "Mekânlar", posts: "Gönderiler", media: "Medyalar" },
  en: { all: "All content", tags: "Interests", events: "Events", places: "Places", posts: "Posts", media: "Media" },
};

/** Etkinlik / mekân / etikete yazılan gönderi kartları ("…ileti yazdı") `comment-<gönderiId>` kimliği taşır. */
export function activityPostId(activity: Pick<Activity, "activityId">) {
  return activity.activityId?.startsWith("comment-") ? activity.activityId.slice("comment-".length) : null;
}

export function activityMatchesContentType(activity: Activity, type: FeedContentType) {
  if (type === "all") return true;
  if (type === "events") return activity.kind === "event";
  if (type === "places") return activity.kind === "place";
  if (type === "tags") return activity.kind === "tag";
  // "Gönderiler": etkinlik/mekân/etikete yazılan gönderiler (Akış'taki "…ileti yazdı" kartları).
  if (type === "posts") return Boolean(activityPostId(activity));
  return Boolean(activity.media?.length);
}

export function postMatchesContentType(post: Pick<SocialPost, "media">, type: FeedContentType) {
  if (type === "all" || type === "posts") return true;
  if (type === "media") return post.media.length > 0;
  return false;
}

/** Metni sınırdan (mümkünse kelime sonundan) keser; kesildiyse `truncated` true döner. */
export function truncateText(text: string, limit: number) {
  if (text.length <= limit) return { text, truncated: false };
  const slice = text.slice(0, limit);
  const lastSpace = slice.search(/\s\S*$/);
  const endsOnWord = /\s/.test(text.charAt(limit));
  const cut = !endsOnWord && lastSpace > limit * 0.7 ? slice.slice(0, lastSpace) : slice;
  return { text: cut.trimEnd(), truncated: true };
}

/** 28/11 #17: uzun Guest List adları sonundan kesilip "…" ile gösterilir. */
export const GUEST_LIST_NAME_MAX = 30;
export function truncateLabel(value: string, max = GUEST_LIST_NAME_MAX) {
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed;
}

export function sortByNameAZ<T extends { name: string }>(items: T[]) {
  return [...items].sort((first, second) => first.name.localeCompare(second.name, "tr", { sensitivity: "base" }));
}

/** 28/11 #23: mekân kartlarında ad altındaki konum — "İlçe, İl" (Türkiye) veya "Şehir, Eyalet". */
export function feedPlaceLocation(activity: Pick<Activity, "city" | "region">, language: "tr" | "en") {
  return placeLocationLabel({ city: activity.city, region: activity.region }, language);
}
