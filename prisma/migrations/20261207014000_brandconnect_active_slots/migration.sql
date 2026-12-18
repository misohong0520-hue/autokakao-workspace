BEGIN;
ALTER TABLE "bc_affiliate_links" ADD COLUMN "space_id" TEXT NOT NULL DEFAULT '';
DROP INDEX "bc_publications_batch_id_position_key";
CREATE INDEX "bc_publications_batch_id_position_idx" ON "bc_publications"("batch_id", "position");
-- 취소한 미발송 시도는 이력으로 남기되 실제 회차 자리를 다시 쓸 수 있게 한다.
CREATE UNIQUE INDEX "bc_publications_active_position_key" ON "bc_publications"("batch_id", "position") WHERE "state" <> 'cancelled';
COMMIT;
