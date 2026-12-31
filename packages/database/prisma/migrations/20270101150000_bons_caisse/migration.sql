-- AlterTable
ALTER TABLE "Hotel" ADD COLUMN     "modesPaiement" JSONB,
ADD COLUMN     "prefixeBonEntree" TEXT NOT NULL DEFAULT 'BE',
ADD COLUMN     "prefixeBonSortie" TEXT NOT NULL DEFAULT 'BS';

-- AlterTable
ALTER TABLE "VersementCaisse" ADD COLUMN     "modePaiement" TEXT,
ADD COLUMN     "numeroBon" TEXT,
ADD COLUMN     "referencePaiement" TEXT,
ADD COLUMN     "viseLe" TIMESTAMP(3),
ADD COLUMN     "viseParId" TEXT,
ADD COLUMN     "viseParNom" TEXT;

-- AlterTable
ALTER TABLE "Depense" ADD COLUMN     "modePaiement" TEXT,
ADD COLUMN     "numeroBon" TEXT,
ADD COLUMN     "payeA" TEXT,
ADD COLUMN     "referencePaiement" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "VersementCaisse_hotelId_numeroBon_key" ON "VersementCaisse"("hotelId", "numeroBon");

-- CreateIndex
CREATE UNIQUE INDEX "Depense_hotelId_numeroBon_key" ON "Depense"("hotelId", "numeroBon");

