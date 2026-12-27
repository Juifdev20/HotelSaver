-- Trace des mots de passe réinitialisés (27/12/2026) : qui a changé le mot de passe de quel compte, et quand (jamais le mot de passe).
-- Voir DECISIONS.md. Nouvelle table seulement : aucune donnée existante n'est touchée.

CREATE TABLE "ReinitialisationMotDePasse" (
    "id" TEXT NOT NULL,
    "hotelId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "cibleId" TEXT NOT NULL,
    "cibleNom" TEXT NOT NULL,
    "cibleRole" "Role" NOT NULL,
    "auteurId" TEXT,
    "auteurNom" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReinitialisationMotDePasse_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ReinitialisationMotDePasse_hotelId_createdAt_idx" ON "ReinitialisationMotDePasse"("hotelId", "createdAt");
CREATE INDEX "ReinitialisationMotDePasse_createdAt_idx" ON "ReinitialisationMotDePasse"("createdAt");
ALTER TABLE "ReinitialisationMotDePasse" ADD CONSTRAINT "ReinitialisationMotDePasse_hotelId_fkey" FOREIGN KEY ("hotelId") REFERENCES "Hotel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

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
