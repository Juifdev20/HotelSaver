-- AlterEnum
ALTER TYPE "ModePaiement" ADD VALUE 'CREDIT';

-- AlterTable
ALTER TABLE "PointDeVente" ADD COLUMN     "plafondCreditCDF" DECIMAL(65,30),
ADD COLUMN     "plafondCreditUSD" DECIMAL(65,30);

-- CreateTable
CREATE TABLE "ClientCredit" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "telephone" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ClientCredit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Creance" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientNom" TEXT NOT NULL,
    "clientTelephone" TEXT NOT NULL,
    "origine" TEXT NOT NULL DEFAULT 'VENTE',
    "venteId" TEXT,
    "numeroRecu" TEXT,
    "pointDeVenteId" TEXT,
    "libelle" TEXT NOT NULL,
    "montantUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "montantCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "payeUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "payeCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "statut" TEXT NOT NULL DEFAULT 'OUVERTE',
    "accordeeParId" TEXT NOT NULL,
    "accordeeParNom" TEXT NOT NULL,
    "soldeeLe" TIMESTAMP(3),
    "historique" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Creance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientCredit_hotelId_telephone_key" ON "ClientCredit"("hotelId", "telephone");

-- CreateIndex
CREATE UNIQUE INDEX "Creance_venteId_key" ON "Creance"("venteId");

-- CreateIndex
CREATE INDEX "Creance_hotelId_statut_idx" ON "Creance"("hotelId", "statut");

-- CreateIndex
CREATE INDEX "Creance_clientId_idx" ON "Creance"("clientId");

-- AddForeignKey
ALTER TABLE "ClientCredit" ADD CONSTRAINT "ClientCredit_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Creance" ADD CONSTRAINT "Creance_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Creance" ADD CONSTRAINT "Creance_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "ClientCredit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RLS sur toute table du schéma public (aucun accès direct pour anon / authenticated ; l'API, rôle postgres, n'est pas concernée).
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;
END $$;
