-- CreateTable
CREATE TABLE "PaiementCreance" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "creanceId" TEXT NOT NULL,
    "clientNom" TEXT NOT NULL,
    "pointDeVenteId" TEXT,
    "montantUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "montantCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "modePaiement" TEXT NOT NULL DEFAULT 'CASH',
    "referencePaiement" TEXT,
    "recuParId" TEXT NOT NULL,
    "recuParNom" TEXT NOT NULL,
    "resteUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "resteCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "le" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fermetureId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "PaiementCreance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaiementCreance_hotelId_pointDeVenteId_fermetureId_idx" ON "PaiementCreance"("hotelId", "pointDeVenteId", "fermetureId");

-- CreateIndex
CREATE INDEX "PaiementCreance_creanceId_idx" ON "PaiementCreance"("creanceId");

-- AddForeignKey
ALTER TABLE "PaiementCreance" ADD CONSTRAINT "PaiementCreance_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaiementCreance" ADD CONSTRAINT "PaiementCreance_creanceId_fkey" FOREIGN KEY ("creanceId") REFERENCES "Creance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
