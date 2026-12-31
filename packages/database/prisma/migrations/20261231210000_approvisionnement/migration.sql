-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "pointDeVenteId" TEXT;

-- CreateTable
CREATE TABLE "TransfertStock" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "demandeId" TEXT,
    "lignes" JSONB NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'ENVOYE',
    "note" TEXT,
    "envoyeParId" TEXT NOT NULL,
    "envoyeParNom" TEXT NOT NULL,
    "recuParId" TEXT,
    "recuParNom" TEXT,
    "recuLe" TIMESTAMP(3),
    "motifEcart" TEXT,
    "annuleParNom" TEXT,
    "annuleLe" TIMESTAMP(3),
    "motifAnnulation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "TransfertStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DemandeStock" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "pointDeVenteId" TEXT NOT NULL,
    "lignes" JSONB NOT NULL,
    "note" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'EN_ATTENTE',
    "demandeParId" TEXT NOT NULL,
    "demandeParNom" TEXT NOT NULL,
    "traiteeParNom" TEXT,
    "traiteeLe" TIMESTAMP(3),
    "motifRefus" TEXT,
    "transfertId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "DemandeStock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LivraisonStock" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "fournisseurId" TEXT,
    "fournisseurNom" TEXT,
    "pointDeVenteId" TEXT NOT NULL,
    "reference" TEXT,
    "note" TEXT,
    "lignes" JSONB NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'ENREGISTREE',
    "creeParId" TEXT NOT NULL,
    "creeParNom" TEXT NOT NULL,
    "valideeParId" TEXT,
    "valideeParNom" TEXT,
    "valideeLe" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "LivraisonStock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TransfertStock_hotelId_idx" ON "TransfertStock"("hotelId");

-- CreateIndex
CREATE INDEX "TransfertStock_destinationId_idx" ON "TransfertStock"("destinationId");

-- CreateIndex
CREATE INDEX "TransfertStock_sourceId_idx" ON "TransfertStock"("sourceId");

-- CreateIndex
CREATE INDEX "DemandeStock_hotelId_idx" ON "DemandeStock"("hotelId");

-- CreateIndex
CREATE INDEX "DemandeStock_pointDeVenteId_idx" ON "DemandeStock"("pointDeVenteId");

-- CreateIndex
CREATE INDEX "LivraisonStock_hotelId_idx" ON "LivraisonStock"("hotelId");

-- AddForeignKey
ALTER TABLE "TransfertStock" ADD CONSTRAINT "TransfertStock_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransfertStock" ADD CONSTRAINT "TransfertStock_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TransfertStock" ADD CONSTRAINT "TransfertStock_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandeStock" ADD CONSTRAINT "DemandeStock_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DemandeStock" ADD CONSTRAINT "DemandeStock_pointDeVenteId_fkey" FOREIGN KEY ("pointDeVenteId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivraisonStock" ADD CONSTRAINT "LivraisonStock_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivraisonStock" ADD CONSTRAINT "LivraisonStock_fournisseurId_fkey" FOREIGN KEY ("fournisseurId") REFERENCES "Fournisseur"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LivraisonStock" ADD CONSTRAINT "LivraisonStock_pointDeVenteId_fkey" FOREIGN KEY ("pointDeVenteId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;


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
