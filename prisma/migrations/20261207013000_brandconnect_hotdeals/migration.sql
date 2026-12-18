BEGIN;
-- CreateTable
CREATE TABLE "bc_channels" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "account_id" TEXT,
    "chat_id" TEXT,
    "verified_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bc_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_configs" (
    "channel_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "min_score" DOUBLE PRECISION NOT NULL DEFAULT 70,
    "per_batch" INTEGER NOT NULL DEFAULT 5,
    "cooldown_hours" INTEGER NOT NULL DEFAULT 72,
    "early_hours" INTEGER NOT NULL DEFAULT 24,
    "price_drop_bps" INTEGER NOT NULL DEFAULT 500,
    "history_days" INTEGER NOT NULL DEFAULT 7,
    "history_window" INTEGER NOT NULL DEFAULT 14,
    "freshness_minutes" INTEGER NOT NULL DEFAULT 5,
    "grace_minutes" INTEGER NOT NULL DEFAULT 15,
    "deadline_minutes" INTEGER NOT NULL DEFAULT 30,
    "include_image" BOOLEAN NOT NULL DEFAULT true,
    "score_version" TEXT NOT NULL DEFAULT 'price-v1',
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bc_configs_pkey" PRIMARY KEY ("channel_id")
);

-- CreateTable
CREATE TABLE "bc_collection_runs" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "count" INTEGER NOT NULL DEFAULT 0,
    "coverage" JSONB,
    "error" TEXT,

    CONSTRAINT "bc_collection_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_products" (
    "id" TEXT NOT NULL,
    "external_id" TEXT NOT NULL,
    "canonical_key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "category_id" TEXT,
    "product_url" TEXT,
    "image_url" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bc_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_price_snapshots" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "observed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "canonical_key" TEXT NOT NULL,
    "offer_key" TEXT NOT NULL,
    "sale_price" INTEGER,
    "discounted_price" INTEGER,
    "shipping" INTEGER,
    "public_cost" INTEGER,
    "commission_rate" DECIMAL(8,4),
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "reasons" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "raw" JSONB NOT NULL,

    CONSTRAINT "bc_price_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_deal_candidates" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "snapshot_id" TEXT NOT NULL,
    "canonical_key" TEXT NOT NULL,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "score_version" TEXT NOT NULL,
    "breakdown" JSONB NOT NULL,
    "reasons" JSONB NOT NULL,
    "eligible" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "bc_deal_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_affiliate_links" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bc_affiliate_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_publish_batches" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "slot" INTEGER NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "mode" TEXT NOT NULL DEFAULT 'preview',
    "config" JSONB NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bc_publish_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_publications" (
    "id" TEXT NOT NULL,
    "batch_id" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "canonical_key" TEXT NOT NULL,
    "snapshot_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "public_cost" INTEGER NOT NULL,
    "offer_key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'prepared',
    "exposed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bc_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_product_claims" (
    "id" TEXT NOT NULL,
    "channel_id" TEXT NOT NULL,
    "canonical_key" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "publication_id" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'reserved',

    CONSTRAINT "bc_product_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bc_delivery_parts" (
    "id" TEXT NOT NULL,
    "publication_id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'prepared',
    "receipt" JSONB,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bc_delivery_parts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "bc_channels_account_id_chat_id_key" ON "bc_channels"("account_id", "chat_id");

-- CreateIndex
CREATE INDEX "bc_collection_runs_channel_id_created_at_idx" ON "bc_collection_runs"("channel_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "bc_products_external_id_key" ON "bc_products"("external_id");

-- CreateIndex
CREATE INDEX "bc_products_canonical_key_idx" ON "bc_products"("canonical_key");

-- CreateIndex
CREATE INDEX "bc_price_snapshots_canonical_key_observed_at_idx" ON "bc_price_snapshots"("canonical_key", "observed_at");

-- CreateIndex
CREATE INDEX "bc_price_snapshots_run_id_idx" ON "bc_price_snapshots"("run_id");

-- CreateIndex
CREATE INDEX "bc_deal_candidates_batch_id_eligible_score_idx" ON "bc_deal_candidates"("batch_id", "eligible", "score");

-- CreateIndex
CREATE UNIQUE INDEX "bc_deal_candidates_batch_id_snapshot_id_key" ON "bc_deal_candidates"("batch_id", "snapshot_id");

-- CreateIndex
CREATE INDEX "bc_affiliate_links_product_id_created_at_idx" ON "bc_affiliate_links"("product_id", "created_at");

-- CreateIndex
CREATE INDEX "bc_publish_batches_state_scheduled_at_idx" ON "bc_publish_batches"("state", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "bc_publish_batches_channel_id_day_slot_mode_key" ON "bc_publish_batches"("channel_id", "day", "slot", "mode");

-- CreateIndex
CREATE INDEX "bc_publications_canonical_key_exposed_at_idx" ON "bc_publications"("canonical_key", "exposed_at");

-- CreateIndex
CREATE UNIQUE INDEX "bc_publications_batch_id_position_key" ON "bc_publications"("batch_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "bc_product_claims_publication_id_key" ON "bc_product_claims"("publication_id");

-- CreateIndex
CREATE UNIQUE INDEX "bc_product_claims_channel_id_canonical_key_day_key" ON "bc_product_claims"("channel_id", "canonical_key", "day");

-- CreateIndex
CREATE UNIQUE INDEX "bc_delivery_parts_request_id_key" ON "bc_delivery_parts"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "bc_delivery_parts_publication_id_kind_key" ON "bc_delivery_parts"("publication_id", "kind");

-- AddForeignKey
ALTER TABLE "bc_configs" ADD CONSTRAINT "bc_configs_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "bc_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_collection_runs" ADD CONSTRAINT "bc_collection_runs_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "bc_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_price_snapshots" ADD CONSTRAINT "bc_price_snapshots_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "bc_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_price_snapshots" ADD CONSTRAINT "bc_price_snapshots_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "bc_collection_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_deal_candidates" ADD CONSTRAINT "bc_deal_candidates_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "bc_publish_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_deal_candidates" ADD CONSTRAINT "bc_deal_candidates_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "bc_price_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_affiliate_links" ADD CONSTRAINT "bc_affiliate_links_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "bc_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_publish_batches" ADD CONSTRAINT "bc_publish_batches_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "bc_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_publications" ADD CONSTRAINT "bc_publications_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "bc_publish_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_publications" ADD CONSTRAINT "bc_publications_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "bc_price_snapshots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_product_claims" ADD CONSTRAINT "bc_product_claims_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "bc_channels"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_product_claims" ADD CONSTRAINT "bc_product_claims_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "bc_publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bc_delivery_parts" ADD CONSTRAINT "bc_delivery_parts_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "bc_publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "bc_configs" ADD CONSTRAINT "bc_config_bounds" CHECK ("min_score" BETWEEN 70 AND 100 AND "per_batch" BETWEEN 1 AND 5 AND "early_hours" >= 24 AND "cooldown_hours" >= "early_hours" AND "price_drop_bps" BETWEEN 500 AND 10000 AND "history_days" >= 7 AND "history_window" >= "history_days" AND "freshness_minutes" BETWEEN 1 AND 5 AND "grace_minutes" >= 0 AND "deadline_minutes" > "grace_minutes");
ALTER TABLE "bc_publish_batches" ADD CONSTRAINT "bc_batch_slot" CHECK ("slot" IN (7,12,18,22) AND "mode" IN ('preview','live'));
ALTER TABLE "bc_publications" ADD CONSTRAINT "bc_publication_position" CHECK ("position" BETWEEN 1 AND 5 AND "public_cost" > 0);
ALTER TABLE "bc_delivery_parts" ADD CONSTRAINT "bc_part_kind" CHECK ("kind" IN ('text','image'));
COMMIT;
