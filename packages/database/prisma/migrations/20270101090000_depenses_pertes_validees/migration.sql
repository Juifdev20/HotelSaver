-- AlterTable
ALTER TABLE "Hotel" ADD COLUMN     "seuilApprobationCDF" DECIMAL(65,30),
ADD COLUMN     "seuilApprobationUSD" DECIMAL(65,30);

-- AlterTable
ALTER TABLE "Depense" ADD COLUMN     "historique" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "justificatif" TEXT,
ADD COLUMN     "motifRefus" TEXT,
ADD COLUMN     "payeeLe" TIMESTAMP(3),
ADD COLUMN     "payeeParId" TEXT,
ADD COLUMN     "payeeParNom" TEXT,
ADD COLUMN     "pointDeVenteId" TEXT,
ADD COLUMN     "statut" TEXT NOT NULL DEFAULT 'PAYEE',
ADD COLUMN     "valideLe" TIMESTAMP(3),
ADD COLUMN     "valideParId" TEXT,
ADD COLUMN     "valideParNom" TEXT;

-- CreateTable
CREATE TABLE "DeclarationPerte" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "produitId" TEXT NOT NULL,
    "produitNom" TEXT NOT NULL,
    "pointDeVenteId" TEXT,
    "quantite" DECIMAL(65,30) NOT NULL,
    "categorie" TEXT NOT NULL,
    "motif" TEXT NOT NULL,
    "valeur" DECIMAL(65,30) NOT NULL,
    "devise" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'DECLAREE',
    "declareParId" TEXT NOT NULL,
    "declareParNom" TEXT NOT NULL,
    "valideParId" TEXT,
    "valideParNom" TEXT,
    "valideLe" TIMESTAMP(3),
    "motifRefus" TEXT,
    "mouvementId" TEXT,
    "historique" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "DeclarationPerte_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeclarationPerte_hotelId_statut_idx" ON "DeclarationPerte"("hotelId", "statut");

-- CreateIndex
CREATE INDEX "Depense_hotelId_statut_idx" ON "Depense"("hotelId", "statut");

-- AddForeignKey
ALTER TABLE "DeclarationPerte" ADD CONSTRAINT "DeclarationPerte_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
