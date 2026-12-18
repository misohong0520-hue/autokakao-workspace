-- CreateTable
CREATE TABLE "briefing_routes" (
    "id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "source_chat_id" TEXT NOT NULL,
    "destination_chat_id" TEXT NOT NULL,

    CONSTRAINT "briefing_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "briefing_jobs" (
    "id" SERIAL NOT NULL,
    "route_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "publish" BOOLEAN NOT NULL DEFAULT false,
    "state" TEXT NOT NULL DEFAULT 'queued',
    "messages" JSONB,
    "summary" JSONB,
    "error" TEXT,
    "retry_at" TIMESTAMPTZ(3),

    CONSTRAINT "briefing_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "briefing_cards" (
    "id" SERIAL NOT NULL,
    "job_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "png" BYTEA NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "receipt" JSONB,

    CONSTRAINT "briefing_cards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "briefing_jobs_route_id_day_key" ON "briefing_jobs"("route_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "briefing_cards_job_id_position_key" ON "briefing_cards"("job_id", "position");

-- AddForeignKey
ALTER TABLE "briefing_jobs" ADD CONSTRAINT "briefing_jobs_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "briefing_routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "briefing_cards" ADD CONSTRAINT "briefing_cards_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "briefing_jobs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
