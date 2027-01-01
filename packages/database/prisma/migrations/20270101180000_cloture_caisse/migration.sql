-- CreateTable
CREATE TABLE "ClotureCaisse" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "jour" TEXT NOT NULL,
    "le" TIMESTAMP(3) NOT NULL,
    "attenduUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "attenduCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "compteUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "compteCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "ecartUSD" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "ecartCDF" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "motif" TEXT,
    "clotureParId" TEXT NOT NULL,
    "clotureParNom" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ClotureCaisse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ClotureCaisse_hotelId_le_idx" ON "ClotureCaisse"("hotelId", "le");

-- CreateIndex
CREATE UNIQUE INDEX "ClotureCaisse_hotelId_jour_key" ON "ClotureCaisse"("hotelId", "jour");

-- AddForeignKey
ALTER TABLE "ClotureCaisse" ADD CONSTRAINT "ClotureCaisse_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
