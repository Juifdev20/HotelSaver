-- Lot 1 « grands hôtels » (31/12/2026) : nouveaux rôles, points de vente (comptoirs, restaurant, magasin), affectation d'un employé à un
-- point de vente, réglages d'organisation de l'hôtel. Voir DECISIONS.md. Les petits hôtels ne voient aucun changement : chaque hôtel existant
-- reçoit UN point de vente « Cafétéria », et ses comptes cafétaria y sont rattachés.

CREATE TYPE "TypePointDeVente" AS ENUM ('COMPTOIR', 'RESTAURANT', 'MAGASIN');

-- PostgreSQL 12+ : ADD VALUE est permis dans une transaction (les nouvelles valeurs ne servent pas dans cette migration).
ALTER TYPE "Role" ADD VALUE 'COMPTABLE';
ALTER TYPE "Role" ADD VALUE 'CAISSIER';
ALTER TYPE "Role" ADD VALUE 'MAGASINIER';
ALTER TYPE "Role" ADD VALUE 'RESTAURANT';

ALTER TABLE "Hotel" ADD COLUMN "caisseCentraleActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "locationEspacesActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "magasinActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "tablesServeursActive" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Utilisateur" ADD COLUMN "pointDeVenteId" TEXT;

CREATE TABLE "PointDeVente" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "nom" TEXT NOT NULL,
    "type" "TypePointDeVente" NOT NULL DEFAULT 'COMPTOIR',
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "ordre" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "syncVersion" INTEGER NOT NULL DEFAULT 1,
    CONSTRAINT "PointDeVente_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PointDeVente_hotelId_idx" ON "PointDeVente"("hotelId");
CREATE UNIQUE INDEX "PointDeVente_hotelId_nom_key" ON "PointDeVente"("hotelId", "nom");
CREATE INDEX "Utilisateur_pointDeVenteId_idx" ON "Utilisateur"("pointDeVenteId");
ALTER TABLE "Utilisateur" ADD CONSTRAINT "Utilisateur_pointDeVenteId_fkey" FOREIGN KEY ("pointDeVenteId") REFERENCES "PointDeVente"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PointDeVente" ADD CONSTRAINT "PointDeVente_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reprise : un point de vente « Cafétéria » par hôtel existant, et les comptes cafétaria qui y travaillent.
INSERT INTO "PointDeVente" ("id", "hotelId", "nom", "type", "updatedAt")
SELECT gen_random_uuid()::text, h."id", 'Cafétéria', 'COMPTOIR', CURRENT_TIMESTAMP FROM "Hotel" h;
UPDATE "Utilisateur" u SET "pointDeVenteId" = p."id"
FROM "PointDeVente" p
WHERE p."hotelId" = u."hotelId" AND u."role" = 'CAFETARIA';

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
