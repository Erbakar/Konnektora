-- 28/11 #15, #43: sesli mesaj (süre, dalga formu, yazıya döküm) ve özel mesajla paylaşılan içerik.
-- Yalnız boş bırakılabilir sütunlar eklenir; mevcut mesajlar etkilenmez.
ALTER TABLE "private_messages" ADD COLUMN IF NOT EXISTS "attachment_duration_ms" INTEGER;
ALTER TABLE "private_messages" ADD COLUMN IF NOT EXISTS "attachment_peaks" JSONB;
ALTER TABLE "private_messages" ADD COLUMN IF NOT EXISTS "transcript" TEXT;
ALTER TABLE "private_messages" ADD COLUMN IF NOT EXISTS "shared_content_type" TEXT;
ALTER TABLE "private_messages" ADD COLUMN IF NOT EXISTS "shared_content_id" TEXT;
