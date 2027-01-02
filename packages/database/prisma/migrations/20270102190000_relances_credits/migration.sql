-- AlterTable
ALTER TABLE "Hotel" ADD COLUMN     "joursAlerteCredit" INTEGER DEFAULT 7;

-- AlterTable
ALTER TABLE "Creance" ADD COLUMN     "alerteEnvoyeeLe" TIMESTAMP(3),
ADD COLUMN     "derniereRelanceLe" TIMESTAMP(3),
ADD COLUMN     "nombreRelances" INTEGER NOT NULL DEFAULT 0;

