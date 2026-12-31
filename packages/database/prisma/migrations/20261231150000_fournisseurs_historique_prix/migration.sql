-- Lot 2, étape 1 (31/12/2026) : conditionnement d'achat des produits, fournisseurs, historique des prix.
-- AlterTable
ALTER TABLE "Produit" ADD COLUMN     "nomColis" TEXT,
ADD COLUMN     "piecesParColis" INTEGER;

-- CreateTable
CREATE TABLE "Fournisseur" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "telephone" TEXT,
    "note" TEXT,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Fournisseur_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HistoriquePrix" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "produitId" TEXT NOT NULL,
    "champ" TEXT NOT NULL,
    "ancien" DECIMAL(65,30),
    "nouveau" DECIMAL(65,30),
    "devise" "Devise" NOT NULL,
    "auteurId" TEXT,
    "auteurNom" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HistoriquePrix_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Fournisseur_hotelId_idx" ON "Fournisseur"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "Fournisseur_hotelId_nom_key" ON "Fournisseur"("hotelId", "nom");

-- CreateIndex
CREATE INDEX "HistoriquePrix_produitId_createdAt_idx" ON "HistoriquePrix"("produitId", "createdAt");

-- CreateIndex
CREATE INDEX "HistoriquePrix_hotelId_idx" ON "HistoriquePrix"("hotelId");

-- AddForeignKey
ALTER TABLE "Fournisseur" ADD CONSTRAINT "Fournisseur_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HistoriquePrix" ADD CONSTRAINT "HistoriquePrix_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HistoriquePrix" ADD CONSTRAINT "HistoriquePrix_produitId_fkey" FOREIGN KEY ("produitId") REFERENCES "Produit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
