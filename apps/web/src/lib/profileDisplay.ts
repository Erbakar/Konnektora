export type ProfileTagRow = {
  tag: { id: string; slug: string; name: string };
  sentiment?: "like" | "ok" | "dislike";
  commentCount?: number;
  lastActivityAt?: string | Date;
};

/** 28/11 #27: profil etiketleri ile yalnız gönderi yazılmış (profile eklenmemiş) etiketleri son etkinliğe göre birleştirir. */
export function mergeProfileTags<T extends ProfileTagRow>(interests: T[], posted: ProfileTagRow[]): ProfileTagRow[] {
  const ids = new Set(interests.map((item) => item.tag.id));
  const time = (item: ProfileTagRow) => (item.lastActivityAt ? new Date(item.lastActivityAt).getTime() : 0);
  const extra = posted.filter((item) => !ids.has(item.tag.id)).map((item) => ({ ...item, sentiment: undefined }));
  if (!extra.length) return interests;
  return [...interests, ...extra].sort((a, b) => time(b) - time(a));
}

/** Doğum tarihi gün/ayı (UTC olarak saklanır). 29 Şubat artık yıl olmayan yıllarda 28 Şubat sayılır. */
export function birthdayMonthDay(value: string | Date, year: number) {
  const birth = new Date(value);
  const month = birth.getUTCMonth();
  let day = birth.getUTCDate();
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (month === 1 && day === 29 && !leap) day = 28;
  return { month, day };
}

/** 28/11 #62 #61: bugün (ziyaretçinin yerel tarihi) doğum günü mü? */
export function isBirthdayOn(value: string | Date | null | undefined, date: Date) {
  if (!value || !Number.isFinite(new Date(value).getTime())) return false;
  const { month, day } = birthdayMonthDay(value, date.getFullYear());
  return month === date.getMonth() && day === date.getDate();
}

export function isBirthdayToday(value: string | Date | null | undefined, now = new Date()) {
  return isBirthdayOn(value, now);
}

/** Ziyaretçinin yerel takvim günü (YYYY-MM-DD). */
export function localIsoDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** 28/11 #61: "28 Kasım" gibi yılsız tarih (YYYY-MM-DD yerel takvim günü olarak okunur). */
export function birthdayHeading(isoDate: string, language: "tr" | "en") {
  const [year = 2000, month = 1, day = 1] = isoDate.split("-").map(Number);
  return new Intl.DateTimeFormat(language === "tr" ? "tr-TR" : "en-GB", { day: "numeric", month: "long" }).format(new Date(year, month - 1, day));
}
