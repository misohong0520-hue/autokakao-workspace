BEGIN;
ALTER TABLE "bc_configs" ADD COLUMN "daily_basis_start" DATE;
COMMIT;
