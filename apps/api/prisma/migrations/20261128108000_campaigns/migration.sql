-- 28/11 #31: Kampanyalar (davet sayacı ve hediye paket kayıtları). Yalnız yeni tablolar; mevcut veriye dokunmaz.
CREATE TABLE "campaign_invites" (
    "id" TEXT NOT NULL,
    "inviter_id" TEXT NOT NULL,
    "recipient_key" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "signed_up_user_id" TEXT,
    "signed_up_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "campaign_invites_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "campaign_invites_inviter_id_recipient_key_key" ON "campaign_invites"("inviter_id", "recipient_key");
CREATE INDEX "campaign_invites_recipient_key_idx" ON "campaign_invites"("recipient_key");
CREATE INDEX "campaign_invites_signed_up_user_id_idx" ON "campaign_invites"("signed_up_user_id");

CREATE TABLE "campaign_rewards" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "plan" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "granted_by_id" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "campaign_rewards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "campaign_rewards_user_id_tier_key" ON "campaign_rewards"("user_id", "tier");
CREATE INDEX "campaign_rewards_created_at_idx" ON "campaign_rewards"("created_at");
