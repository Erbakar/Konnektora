-- 28/11 #1: "Trend aramalar" için arama kayıtları (yalnız yeni tablo; mevcut verilere dokunmaz)
CREATE TABLE IF NOT EXISTS "search_query_logs" (
    "id" TEXT NOT NULL,
    "query" VARCHAR(100) NOT NULL,
    "normalized" VARCHAR(100) NOT NULL,
    "user_id" TEXT,
    "source" VARCHAR(20) NOT NULL DEFAULT 'search_page',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "search_query_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "search_query_logs_created_at_idx" ON "search_query_logs"("created_at");
CREATE INDEX IF NOT EXISTS "search_query_logs_normalized_created_at_idx" ON "search_query_logs"("normalized", "created_at");
