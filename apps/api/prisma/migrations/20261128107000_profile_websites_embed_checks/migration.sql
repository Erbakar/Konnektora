-- 28/11 #54: profilde 2.–4. web siteleri (ilk adres mevcut "website" sütununda kalır).
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "extra_websites" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- 28/11 #55: gönderilerdeki YouTube / SoundCloud gömmelerinin oEmbed kontrolleri (gönderi + bağlantı başına tek satır).
CREATE TABLE IF NOT EXISTS "embed_link_checks" (
    "id" TEXT NOT NULL,
    "comment_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "failure_count" INTEGER NOT NULL DEFAULT 0,
    "checked_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "embed_link_checks_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "embed_link_checks_comment_id_url_key" ON "embed_link_checks"("comment_id", "url");
CREATE INDEX IF NOT EXISTS "embed_link_checks_status_checked_at_idx" ON "embed_link_checks"("status", "checked_at");
