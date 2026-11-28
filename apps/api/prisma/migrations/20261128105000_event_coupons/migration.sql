-- 28/11 #41: etkinlik promosyon & indirim kuponları (yalnız yeni tablolar; mevcut veriye dokunulmaz)
CREATE TABLE "event_coupons" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "discount_type" TEXT NOT NULL,
    "discount_percent" DECIMAL(5,2),
    "discount_amount" DECIMAL(10,2),
    "currency" TEXT,
    "total_usage_limit" INTEGER,
    "per_user_ticket_limit" INTEGER,
    "min_purchase_amount" DECIMAL(10,2),
    "min_ticket_count" INTEGER,
    "valid_from" TIMESTAMP(3),
    "valid_until" TIMESTAMP(3),
    "usage_count" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "event_coupons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "event_coupon_redemptions" (
    "id" TEXT NOT NULL,
    "coupon_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "ticket_type_id" TEXT NOT NULL,
    "order_id" TEXT,
    "coupon_code" TEXT NOT NULL,
    "coupon_name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "subtotal_amount" DECIMAL(10,2) NOT NULL,
    "discount_amount" DECIMAL(10,2) NOT NULL,
    "total_amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "reserved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "redeemed_at" TIMESTAMP(3),
    "released_at" TIMESTAMP(3),
    CONSTRAINT "event_coupon_redemptions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_coupons_event_id_code_key" ON "event_coupons"("event_id", "code");
CREATE INDEX "event_coupons_event_id_deleted_at_sort_order_idx" ON "event_coupons"("event_id", "deleted_at", "sort_order");
CREATE UNIQUE INDEX "event_coupon_redemptions_order_id_key" ON "event_coupon_redemptions"("order_id");
CREATE INDEX "event_coupon_redemptions_coupon_id_status_idx" ON "event_coupon_redemptions"("coupon_id", "status");
CREATE INDEX "event_coupon_redemptions_coupon_id_user_id_status_idx" ON "event_coupon_redemptions"("coupon_id", "user_id", "status");
CREATE INDEX "event_coupon_redemptions_event_id_status_idx" ON "event_coupon_redemptions"("event_id", "status");

ALTER TABLE "event_coupon_redemptions" ADD CONSTRAINT "event_coupon_redemptions_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "event_coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
