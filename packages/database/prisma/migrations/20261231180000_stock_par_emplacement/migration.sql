-- Lot 2, étape 2 (31/12/2026) : stock par emplacement (comptoirs, restaurant, magasin).
-- Le comptoir PRINCIPAL garde le stock de départ (Produit.stockActuel) : aucune ligne StockEmplacement pour lui.
-- AlterTable
ALTER TABLE "Hotel" ADD COLUMN     "pointDeVentePrincipalId" TEXT;

-- AlterTable
ALTER TABLE "MouvementStock" ADD COLUMN     "pointDeVenteId" TEXT;

-- AlterTable
ALTER TABLE "LigneCommande" ADD COLUMN     "pointDeVenteId" TEXT;

-- CreateTable
CREATE TABLE "StockEmplacement" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "produitId" TEXT NOT NULL,
    "pointDeVenteId" TEXT NOT NULL,
    "quantite" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "StockEmplacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StockEmplacement_hotelId_idx" ON "StockEmplacement"("hotelId");

-- CreateIndex
CREATE INDEX "StockEmplacement_pointDeVenteId_idx" ON "StockEmplacement"("pointDeVenteId");

-- CreateIndex
CREATE UNIQUE INDEX "StockEmplacement_produitId_pointDeVenteId_key" ON "StockEmplacement"("produitId", "pointDeVenteId");

-- AddForeignKey
ALTER TABLE "StockEmplacement" ADD CONSTRAINT "StockEmplacement_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockEmplacement" ADD CONSTRAINT "StockEmplacement_produitId_fkey" FOREIGN KEY ("produitId") REFERENCES "Produit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StockEmplacement" ADD CONSTRAINT "StockEmplacement_pointDeVenteId_fkey" FOREIGN KEY ("pointDeVenteId") REFERENCES "PointDeVente"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reprise : le comptoir principal de chaque hôtel = son premier comptoir (la « Cafétéria » créée au lot 1).
UPDATE "Hotel" h SET "pointDeVentePrincipalId" = (
  SELECT p."id" FROM "PointDeVente" p
  WHERE p."hotelId" = h."id" AND p."type" = 'COMPTOIR'
  ORDER BY p."ordre" ASC, p."createdAt" ASC
  LIMIT 1
);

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
