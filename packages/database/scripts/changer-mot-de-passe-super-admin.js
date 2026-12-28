// Change le mot de passe d'un compte Super-Admin existant (compte Supabase Auth). Utile pour qu'un Super-Admin de TEST n'ait plus
// le même mot de passe que celui de la production (27/12/2026).
//
// Usage (depuis la racine du dépôt) :
//   NOUVEAU_MOT_DE_PASSE='...' pnpm --filter @hotel-chicago/database changer-mot-de-passe-super-admin <telephone>
// Vise la base TEST par défaut (.env.test), voir cible.js ; --prod --oui-prod pour la production. Le mot de passe passe par une variable
// d'environnement (jamais dans l'historique des commandes) et n'est ni affiché ni enregistré ailleurs. 8 caractères minimum.
const { chargerCible } = require("./cible.js");
chargerCible();
const { prisma } = require("../dist/index.js");
const { normaliserTelephoneRdc } = require("./telephone.js");

async function main() {
  const [saisie] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
  const telephone = normaliserTelephoneRdc(saisie);
  const motDePasse = process.env.NOUVEAU_MOT_DE_PASSE;
  if (!telephone || !motDePasse) {
    throw new Error(`Usage : NOUVEAU_MOT_DE_PASSE='...' pnpm --filter @hotel-chicago/database changer-mot-de-passe-super-admin <telephone RDC>`);
  }
  if (motDePasse.length < 8) throw new Error("Le mot de passe doit contenir au moins 8 caractères.");
  for (const variable of ["DATABASE_URL", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
    if (!process.env[variable]) throw new Error(`${variable} manquant (voir les .env.example).`);
  }

  const superAdmin = await prisma.superAdmin.findUnique({ where: { telephone }, select: { id: true, nom: true, supabaseAuthId: true } });
  if (!superAdmin) throw new Error(`Aucun Super-Admin avec le numéro ${telephone} dans cette base.`);

  const cle = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const reponse = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users/${superAdmin.supabaseAuthId}`, {
    method: "PUT",
    headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: JSON.stringify({ password: motDePasse }),
  });
  if (!reponse.ok) {
    const json = await reponse.json().catch(() => ({}));
    throw new Error(`Supabase Auth a refusé (${reponse.status}) : ${json.msg || json.message || JSON.stringify(json)}`);
  }
  console.log(`Mot de passe changé pour le Super-Admin « ${superAdmin.nom} » (${telephone}).`);
}

main()
  .catch((erreur) => {
    console.error(`Échec : ${erreur.message.trim()}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
