-- CreateTable
CREATE TABLE "daily_digests" (
    "id" SERIAL NOT NULL,
    "account_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "publish" BOOLEAN NOT NULL DEFAULT false,
    "summary" JSONB,
    "retry_after" TIMESTAMPTZ(3),
    "error" TEXT,

    CONSTRAINT "daily_digests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "digest_cards" (
    "id" SERIAL NOT NULL,
    "digest_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "png" BYTEA NOT NULL,

    CONSTRAINT "digest_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "briefing_destinations" (
    "account_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "chat_id" TEXT,
    "proof" TEXT NOT NULL,
    "bound_at" TIMESTAMPTZ(3),

    CONSTRAINT "briefing_destinations_pkey" PRIMARY KEY ("account_id")
);

-- CreateTable
CREATE TABLE "card_deliveries" (
    "account_id" TEXT NOT NULL,
    "card_id" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'sending',
    "reason" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_deliveries_pkey" PRIMARY KEY ("account_id","card_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "daily_digests_account_id_chat_id_day_key" ON "daily_digests"("account_id", "chat_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "digest_cards_digest_id_position_key" ON "digest_cards"("digest_id", "position");

-- AddForeignKey
ALTER TABLE "digest_cards" ADD CONSTRAINT "digest_cards_digest_id_fkey" FOREIGN KEY ("digest_id") REFERENCES "daily_digests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_deliveries" ADD CONSTRAINT "card_deliveries_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "digest_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_deliveries" ADD CONSTRAINT "card_deliveries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "briefing_destinations"("account_id") ON DELETE RESTRICT ON UPDATE CASCADE;
