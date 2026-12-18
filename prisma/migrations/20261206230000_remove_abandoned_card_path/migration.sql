-- DropForeignKey
ALTER TABLE "card_deliveries" DROP CONSTRAINT "card_deliveries_account_id_fkey";

-- DropForeignKey
ALTER TABLE "card_deliveries" DROP CONSTRAINT "card_deliveries_card_id_fkey";

-- DropForeignKey
ALTER TABLE "digest_cards" DROP CONSTRAINT "digest_cards_digest_id_fkey";

-- DropTable
DROP TABLE "briefing_destinations";

-- DropTable
DROP TABLE "card_deliveries";

-- DropTable
DROP TABLE "daily_digests";

-- DropTable
DROP TABLE "digest_cards";
