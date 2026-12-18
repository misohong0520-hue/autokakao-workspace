CREATE SCHEMA IF NOT EXISTS "public";

CREATE TABLE "kakao_rooms" (
    "account_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "members" INTEGER NOT NULL,
    "unread" INTEGER NOT NULL,
    "key_cached" BOOLEAN NOT NULL,
    "last_message" TEXT,
    "last_updated" TIMESTAMP(0),
    "synced_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kakao_rooms_pkey" PRIMARY KEY ("account_id","chat_id")
);

CREATE INDEX "kakao_rooms_account_id_last_updated_idx"
ON "kakao_rooms"("account_id", "last_updated");
