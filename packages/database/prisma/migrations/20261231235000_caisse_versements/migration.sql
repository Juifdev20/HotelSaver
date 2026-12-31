-- CreateTable
CREATE TABLE "VersementCaisse" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "pointDeVenteId" TEXT,
    "fermetureId" TEXT,
    "libelle" TEXT NOT NULL,
    "attenduUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "attenduCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "recuUSD" DECIMAL(65,30),
    "recuCDF" DECIMAL(65,30),
    "motifEcart" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'A_RECEVOIR',
    "remisParNom" TEXT,
    "recuParId" TEXT,
    "recuParNom" TEXT,
    "recuLe" TIMESTAMP(3),
    "historique" JSONB NOT NULL DEFAULT '[]',
    "creeParId" TEXT NOT NULL,
    "creeParNom" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "VersementCaisse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VersementCaisse_fermetureId_key" ON "VersementCaisse"("fermetureId");

-- CreateIndex
CREATE INDEX "VersementCaisse_hotelId_statut_idx" ON "VersementCaisse"("hotelId", "statut");

-- CreateIndex
CREATE INDEX "VersementCaisse_hotelId_recuLe_idx" ON "VersementCaisse"("hotelId", "recuLe");

-- AddForeignKey
ALTER TABLE "VersementCaisse" ADD CONSTRAINT "VersementCaisse_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
