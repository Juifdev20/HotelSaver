-- AlterTable
ALTER TABLE "VersementCaisse" ADD COLUMN     "reservationEspaceId" TEXT;

-- CreateTable
CREATE TABLE "ReservationEspace" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "espaceId" TEXT NOT NULL,
    "espaceNom" TEXT NOT NULL,
    "typeActiviteId" TEXT NOT NULL,
    "activiteNom" TEXT NOT NULL,
    "clientNom" TEXT NOT NULL,
    "clientTelephone" TEXT,
    "debut" TIMESTAMP(3) NOT NULL,
    "fin" TIMESTAMP(3) NOT NULL,
    "invites" INTEGER NOT NULL DEFAULT 0,
    "mode" TEXT NOT NULL,
    "prixUnitaire" DECIMAL(65,30) NOT NULL,
    "unites" INTEGER NOT NULL,
    "devise" "Devise" NOT NULL,
    "options" JSONB NOT NULL DEFAULT '[]',
    "montantCalcule" DECIMAL(65,30) NOT NULL,
    "montantTotal" DECIMAL(65,30) NOT NULL,
    "motifAjustement" TEXT,
    "acomptePourcent" INTEGER NOT NULL,
    "acompteDu" DECIMAL(65,30) NOT NULL,
    "note" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'RESERVEE',
    "motifAnnulation" TEXT,
    "annuleParNom" TEXT,
    "annuleLe" TIMESTAMP(3),
    "historique" JSONB NOT NULL DEFAULT '[]',
    "creeParId" TEXT NOT NULL,
    "creeParNom" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ReservationEspace_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ReservationEspace_hotelId_debut_idx" ON "ReservationEspace"("hotelId", "debut");

-- CreateIndex
CREATE INDEX "ReservationEspace_espaceId_debut_idx" ON "ReservationEspace"("espaceId", "debut");

-- CreateIndex
CREATE INDEX "VersementCaisse_reservationEspaceId_idx" ON "VersementCaisse"("reservationEspaceId");

-- AddForeignKey
ALTER TABLE "ReservationEspace" ADD CONSTRAINT "ReservationEspace_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;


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
