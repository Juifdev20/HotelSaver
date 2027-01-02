-- AlterTable
ALTER TABLE "Hotel" ADD COLUMN     "acompteEspacesPourcent" INTEGER NOT NULL DEFAULT 100;

-- CreateTable
CREATE TABLE "Espace" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "description" TEXT,
    "capacite" INTEGER,
    "tarifs" JSONB NOT NULL DEFAULT '[]',
    "ordre" INTEGER NOT NULL DEFAULT 0,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "Espace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TypeActivite" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "TypeActivite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OptionEspace" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "prix" DECIMAL(65,30) NOT NULL,
    "devise" "Devise" NOT NULL,
    "parInvite" BOOLEAN NOT NULL DEFAULT false,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "OptionEspace_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Espace_hotelId_idx" ON "Espace"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "Espace_hotelId_nom_key" ON "Espace"("hotelId", "nom");

-- CreateIndex
CREATE INDEX "TypeActivite_hotelId_idx" ON "TypeActivite"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "TypeActivite_hotelId_nom_key" ON "TypeActivite"("hotelId", "nom");

-- CreateIndex
CREATE INDEX "OptionEspace_hotelId_idx" ON "OptionEspace"("hotelId");

-- CreateIndex
CREATE UNIQUE INDEX "OptionEspace_hotelId_nom_key" ON "OptionEspace"("hotelId", "nom");

-- AddForeignKey
ALTER TABLE "Espace" ADD CONSTRAINT "Espace_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TypeActivite" ADD CONSTRAINT "TypeActivite_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OptionEspace" ADD CONSTRAINT "OptionEspace_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- En dernier : RLS sur TOUTES les tables du schéma public. RLS sans policy = aucun accès direct pour anon /
-- authenticated (la clé anon est publique, embarquée dans les apps) ; l'API (rôle postgres, rolbypassrls) n'est pas
-- concernée. Idempotent ; à rejouer dans toute migration qui ajoute une table.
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
