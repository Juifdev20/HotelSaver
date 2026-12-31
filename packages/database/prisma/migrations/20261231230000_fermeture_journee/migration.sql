-- AlterTable
ALTER TABLE "MouvementStock" ADD COLUMN     "categorie" TEXT,
ADD COLUMN     "fermetureId" TEXT;

-- AlterTable
ALTER TABLE "VenteCafeteria" ADD COLUMN     "fermetureId" TEXT,
ADD COLUMN     "pointDeVenteId" TEXT;

-- CreateTable
CREATE TABLE "FermetureJournee" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "pointDeVenteId" TEXT NOT NULL,
    "debut" TIMESTAMP(3),
    "fin" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statut" TEXT NOT NULL DEFAULT 'FERMEE',
    "fermeeParId" TEXT NOT NULL,
    "fermeeParNom" TEXT NOT NULL,
    "lignes" JSONB NOT NULL,
    "argent" JSONB NOT NULL,
    "motifDifference" TEXT,
    "mouvementsCrees" JSONB NOT NULL DEFAULT '[]',
    "rouverteParNom" TEXT,
    "rouverteLe" TIMESTAMP(3),
    "motifReouverture" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "FermetureJournee_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FermetureJournee_hotelId_pointDeVenteId_fin_idx" ON "FermetureJournee"("hotelId", "pointDeVenteId", "fin");

-- CreateIndex
CREATE INDEX "MouvementStock_hotelId_fermetureId_idx" ON "MouvementStock"("hotelId", "fermetureId");

-- CreateIndex
CREATE INDEX "VenteCafeteria_hotelId_fermetureId_idx" ON "VenteCafeteria"("hotelId", "fermetureId");

-- AddForeignKey
ALTER TABLE "FermetureJournee" ADD CONSTRAINT "FermetureJournee_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FermetureJournee" ADD CONSTRAINT "FermetureJournee_pointDeVenteId_fkey" FOREIGN KEY ("pointDeVenteId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;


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
