// Hôtels FICTIFS pour la base « Hotelsaver Test » (27/12/2026, voir DECISIONS.md « Environnement de test »).
//
// Crée trois hôtels d'essai (chambres, clients, réservations, produits, comptes du personnel), pour essayer l'application
// de bout en bout sans vrais clients ni vrai argent. Tous les noms de domaine commencent par « demo- » : c'est la seule
// chose que ce script crée, modifie ou efface.
//
// Usage (depuis la racine du dépôt) :
//   pnpm --filter @hotel-chicago/database hotels-fictifs                 crée ce qui manque (peut être relancé)
//   pnpm --filter @hotel-chicago/database hotels-fictifs -- --effacer     efface les hôtels « demo- » puis les recrée propres
//   pnpm --filter @hotel-chicago/database hotels-fictifs -- --seulement-effacer
//
// Mot de passe commun des comptes d'essai : variable MOT_DE_PASSE_DEMO, sinon un mot de passe au hasard, affiché UNE fois à la
// fin dans cette fenêtre (jamais écrit dans un fichier, jamais commité).
//
// GARDE-FOUS : ce script REFUSE la production — pas de --prod, pas de projet Prod, pas de base dont l'adresse contient
// la référence du projet Prod. Il lit .env.test (voir cible.js).
const crypto = require("crypto");

// Référence du projet « Hotelsaver Prod » (visible dans son adresse publique, pas un secret) : jamais ciblée par ce script.
const REFERENCE_PROD = "axeznwmwupcgmhuajvte";
const PREFIXE_DOMAINE = "demo-";

if (process.argv.includes("--prod") || (process.env.CIBLE || "").toLowerCase() === "prod") {
  console.error("\nÉchec : ce script ne fonctionne JAMAIS sur la production. Il crée des hôtels fictifs, seulement dans « Hotelsaver Test ».");
  process.exit(1);
}
require("./cible.js").chargerCible();
for (const variable of ["DATABASE_URL", "SUPABASE_URL"]) {
  if ((process.env[variable] || "").includes(REFERENCE_PROD)) {
    console.error(`\nÉchec : ${variable} vise le projet de PRODUCTION (${REFERENCE_PROD}). Arrêt, rien n'a été modifié.`);
    process.exit(1);
  }
}

const { prisma } = require("../dist/index.js");
const { normaliserTelephoneRdc, emailDuCompte } = require("./telephone.js");

const JOUR = 24 * 3600 * 1000;
const dans = (jours) => new Date(Date.now() + jours * JOUR);

/** Trois hôtels d'essai. Numéros fictifs (990000101…) : aucun SMS n'est jamais envoyé depuis la base de test. */
const HOTELS = [
  {
    nom: "Hôtel Démo Kasindi",
    sousDomaine: `${PREFIXE_DOMAINE}kasindi`,
    description: "Hôtel complet : réception, cafétéria avec cuisine, commande en ligne.",
    reglages: { statutLicence: "ESSAI", joursEssai: 3650, cuisineActivee: true, commandeWebActivee: true, adresse: "Kasindi (hôtel fictif)" },
    comptes: [["990000101", "Patron Démo Kasindi", "PATRON"], ["990000102", "Réception Démo Kasindi", "RECEPTIONNISTE"], ["990000103", "Cafétéria Démo Kasindi", "CAFETARIA"]],
    chambres: [
      ["101", "Standard", 50, "USD", "LIBRE"], ["102", "Standard", 50, "USD", "OCCUPEE"], ["103", "Standard", 50, "USD", "LIBRE"],
      ["104", "Standard", 50, "USD", "NETTOYAGE"], ["105", "Économique", 90000, "CDF", "LIBRE"],
      ["201", "Supérieure", 80, "USD", "RESERVEE"], ["202", "Supérieure", 80, "USD", "LIBRE"], ["301", "Suite", 150, "USD", "LIBRE"],
    ],
    // [indice du client, numéro de chambre, jours d'arrivée, jours de départ, statut, acompte]
    reservations: [
      [0, "102", -1, 2, "EN_COURS", 0], [1, "201", 3, 5, "CONFIRMEE", 20], [2, "103", -10, -7, "TERMINEE", 0], [3, "301", 10, 12, "EN_ATTENTE", 0],
    ],
    clients: ["Amani Démo", "Grâce Démo", "Patrick Démo", "Sarah Démo", "Jean-Claude Démo"],
    produits: [
      ["Bière Primus 72 cl", "Boissons", 3, "USD", "ARTICLE", 48, 12, null], ["Eau minérale 1,5 l", "Boissons", 2, "USD", "ARTICLE", 60, 12, null],
      ["Soda 50 cl", "Boissons", 1.5, "USD", "ARTICLE", 40, 10, null], ["Café", "Boissons chaudes", 3000, "CDF", "ARTICLE", 30, 8, null],
      ["Poulet braisé", "Plats", 8, "USD", "PLAT", 0, 0, "Poulet braisé au feu de bois, accompagné de frites ou de bananes plantain."],
      ["Brochettes de chèvre", "Plats", 6, "USD", "PLAT", 0, 0, "Six brochettes grillées, sauce pili-pili."],
      ["Riz et haricots", "Plats", 4, "USD", "PLAT", 0, 0, "Le plat du jour, copieux."],
    ],
  },
  {
    nom: "Hôtel Démo Goma",
    sousDomaine: `${PREFIXE_DOMAINE}goma`,
    description: "Petit hôtel sans cuisine : vente au comptoir seulement.",
    reglages: { statutLicence: "ESSAI", joursEssai: 3650, cuisineActivee: false, commandeWebActivee: false, adresse: "Goma (hôtel fictif)" },
    comptes: [["990000201", "Patron Démo Goma", "PATRON"], ["990000202", "Réception Démo Goma", "RECEPTIONNISTE"], ["990000203", "Cafétéria Démo Goma", "CAFETARIA"]],
    chambres: [["1", "Simple", 30, "USD", "LIBRE"], ["2", "Simple", 30, "USD", "LIBRE"], ["3", "Double", 45, "USD", "LIBRE"], ["4", "Double", 45, "USD", "OCCUPEE"]],
    reservations: [[0, "4", -2, 1, "EN_COURS", 0]],
    clients: ["Esther Démo", "Joël Démo"],
    produits: [["Bière Primus 72 cl", "Boissons", 3, "USD", "ARTICLE", 24, 6, null], ["Eau minérale 1,5 l", "Boissons", 2, "USD", "ARTICLE", 30, 6, null]],
  },
  {
    // Essai terminé depuis longtemps : sert à vérifier l'écran « Votre abonnement a expiré » et le paiement de l'abonnement.
    nom: "Hôtel Démo Expiré",
    sousDomaine: `${PREFIXE_DOMAINE}expire`,
    description: "Essai terminé : pour vérifier le blocage et l'écran de renouvellement.",
    reglages: { statutLicence: "ESSAI", joursEssai: 1, cuisineActivee: false, commandeWebActivee: false, adresse: "Hôtel fictif (essai expiré)", createdAt: dans(-60) },
    comptes: [["990000301", "Patron Démo Expiré", "PATRON"], ["990000302", "Réception Démo Expiré", "RECEPTIONNISTE"], ["990000303", "Cafétéria Démo Expiré", "CAFETARIA"]],
    chambres: [["1", "Simple", 25, "USD", "LIBRE"], ["2", "Simple", 25, "USD", "LIBRE"]],
    reservations: [],
    clients: [],
    produits: [],
  },
];

async function appelAdmin(methode, chemin, corps) {
  const cle = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!cle) throw new Error("SUPABASE_SERVICE_ROLE_KEY manquant dans .env.test.");
  const reponse = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin${chemin}`, {
    method: methode,
    headers: { apikey: cle, Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: corps ? JSON.stringify(corps) : undefined,
  });
  const json = await reponse.json().catch(() => ({}));
  if (!reponse.ok) throw new Error(`Supabase Auth a refusé (${reponse.status}) : ${json.msg || json.message || JSON.stringify(json)}`);
  return json;
}

/** Efface les hôtels « demo- » : leurs données, leurs comptes Supabase, puis eux-mêmes. Rien d'autre n'est touché. */
async function effacer() {
  const hotels = await prisma.hotel.findMany({ where: { sousDomaine: { startsWith: PREFIXE_DOMAINE } }, select: { id: true, sousDomaine: true } });
  if (!hotels.length) return console.log("Aucun hôtel fictif à effacer.");
  const ids = hotels.map((h) => h.id);
  const parHotel = { hotelId: { in: ids } };
  const utilisateurs = await prisma.utilisateur.findMany({ where: parHotel, select: { id: true, supabaseAuthId: true } });
  const idsUtilisateurs = utilisateurs.map((u) => u.id);

  // Ordre : ce qui dépend d'autre chose d'abord. En cas de lien inattendu, la transaction est annulée en entier.
  await prisma.$transaction([
    prisma.ligneCommande.deleteMany({ where: parHotel }),
    prisma.sousCompte.deleteMany({ where: parHotel }),
    prisma.compteCafeteria.deleteMany({ where: parHotel }),
    prisma.venteCafeteria.deleteMany({ where: parHotel }),
    prisma.mouvementStock.deleteMany({ where: parHotel }),
    prisma.menuDuJourItem.deleteMany({ where: { menu: parHotel } }),
    prisma.menuDuJour.deleteMany({ where: parHotel }),
    prisma.inventairePhysiqueItem.deleteMany({ where: { inventaire: parHotel } }),
    prisma.inventairePhysique.deleteMany({ where: parHotel }),
    prisma.remboursement.deleteMany({ where: parHotel }),
    prisma.paiementReservation.deleteMany({ where: parHotel }),
    prisma.facture.deleteMany({ where: parHotel }),
    prisma.reservation.deleteMany({ where: parHotel }),
    prisma.client.deleteMany({ where: parHotel }),
    prisma.chambre.deleteMany({ where: parHotel }),
    prisma.produit.deleteMany({ where: parHotel }),
    prisma.tauxChange.deleteMany({ where: parHotel }),
    prisma.depense.deleteMany({ where: parHotel }),
    prisma.rapportMensuel.deleteMany({ where: parHotel }),
    prisma.paiementAbonnement.deleteMany({ where: parHotel }),
    prisma.paiementMaintenance.deleteMany({ where: parHotel }),
    prisma.paiementLicence.deleteMany({ where: parHotel }),
    prisma.licenceHotel.deleteMany({ where: parHotel }),
    prisma.syncCorrespondance.deleteMany({ where: parHotel }),
    prisma.suppression.deleteMany({ where: parHotel }),
    prisma.notificationLue.deleteMany({ where: { utilisateurId: { in: idsUtilisateurs } } }),
    prisma.notification.deleteMany({ where: parHotel }),
    prisma.alerteStockCoupee.deleteMany({ where: { utilisateurId: { in: idsUtilisateurs } } }),
    prisma.appareilPush.deleteMany({ where: { utilisateurId: { in: idsUtilisateurs } } }),
    prisma.sessionUtilisateur.deleteMany({ where: { utilisateurId: { in: idsUtilisateurs } } }),
    prisma.utilisateur.deleteMany({ where: parHotel }),
    prisma.hotel.deleteMany({ where: { id: { in: ids } } }),
  ]);
  for (const u of utilisateurs) {
    try {
      await appelAdmin("DELETE", `/users/${u.supabaseAuthId}`);
    } catch (erreur) {
      console.warn(`  (compte Supabase ${u.supabaseAuthId} non supprimé : ${erreur.message})`);
    }
  }
  console.log(`Effacé : ${hotels.map((h) => h.sousDomaine).join(", ")} (${utilisateurs.length} comptes).`);
}

async function creerHotel(definition, motDePasse) {
  let hotel = await prisma.hotel.findUnique({ where: { sousDomaine: definition.sousDomaine } });
  if (hotel) {
    console.log(`= ${definition.nom} existe déjà (${definition.sousDomaine}) : laissé tel quel.`);
    return { hotel, cree: false };
  }
  hotel = await prisma.hotel.create({
    data: {
      nom: definition.nom,
      sousDomaine: definition.sousDomaine,
      ...definition.reglages,
      emailContact: null,
      site: { create: { slogan: "Hôtel fictif pour les essais", presentation: `${definition.description} Aucune donnée réelle.` } },
    },
  });

  // Comptes du personnel : compte Supabase Auth + ligne Utilisateur (comme creer-utilisateur.js).
  const utilisateurs = [];
  for (const [saisie, nom, role] of definition.comptes) {
    const telephone = normaliserTelephoneRdc(saisie);
    const compteAuth = await appelAdmin("POST", "/users", { email: emailDuCompte(telephone, null), password: motDePasse, email_confirm: true });
    try {
      utilisateurs.push(await prisma.utilisateur.create({ data: { nom, role, actif: true, supabaseAuthId: compteAuth.id, hotelId: hotel.id, telephone } }));
    } catch (erreur) {
      await appelAdmin("DELETE", `/users/${compteAuth.id}`).catch(() => {});
      throw erreur;
    }
  }
  const patron = utilisateurs.find((u) => u.role === "PATRON");
  const reception = utilisateurs.find((u) => u.role === "RECEPTIONNISTE");

  await prisma.tauxChange.create({ data: { hotelId: hotel.id, cdfParUsd: 2800, definiPar: patron.id } });

  const chambres = {};
  for (const [numero, type, prixParNuit, devise, statut] of definition.chambres) {
    chambres[numero] = await prisma.chambre.create({ data: { hotelId: hotel.id, numero, type, prixParNuit, devise, statut, photos: [] } });
  }
  const clients = [];
  for (const nom of definition.clients) clients.push(await prisma.client.create({ data: { hotelId: hotel.id, nom } }));
  for (const [indexClient, numeroChambre, arrivee, depart, statut, acompte] of definition.reservations) {
    await prisma.reservation.create({
      data: {
        hotelId: hotel.id, chambreId: chambres[numeroChambre].id, clientId: clients[indexClient].id,
        dateArrivee: dans(arrivee), dateDepart: dans(depart), acompte, statut, origine: "RECEPTION", createdBy: reception.id,
        arriveeLe: statut === "EN_COURS" || statut === "TERMINEE" ? dans(arrivee) : null,
        departLe: statut === "TERMINEE" ? dans(depart) : null,
      },
    });
  }
  for (const [nom, categorie, prix, devise, typeProduit, stockActuel, seuilAlerte, description] of definition.produits) {
    await prisma.produit.create({
      data: {
        hotelId: hotel.id, nom, categorie, prix, devise, typeProduit, stockActuel, seuilAlerte,
        description, commandableEnLigne: typeProduit === "PLAT" && !!definition.reglages.commandeWebActivee,
      },
    });
  }
  console.log(`+ ${definition.nom} créé (${definition.sousDomaine}) : ${utilisateurs.length} comptes, ${definition.chambres.length} chambres, ${definition.produits.length} produits.`);
  return { hotel, cree: true };
}

async function main() {
  const seulementEffacer = process.argv.includes("--seulement-effacer");
  if (process.argv.includes("--effacer") || seulementEffacer) await effacer();
  if (seulementEffacer) return;

  const motDePasse = process.env.MOT_DE_PASSE_DEMO || `Demo-${crypto.randomBytes(6).toString("hex")}`;
  let nouveau = false;
  for (const definition of HOTELS) {
    const { cree } = await creerHotel(definition, motDePasse);
    nouveau = nouveau || cree;
  }
  console.log("\nHôtels fictifs prêts. Comptes (identifiant = numéro de téléphone) :");
  for (const h of HOTELS) for (const [numero, nom, role] of h.comptes) console.log(`  +243${numero}  ${role.padEnd(15)} ${nom}`);
  console.log(nouveau
    ? `\nMot de passe commun : ${motDePasse}\n(affiché une seule fois ; notez-le dans votre gestionnaire de mots de passe, il n'est écrit nulle part)`
    : "\nRien de nouveau n'a été créé : le mot de passe des comptes déjà existants n'a pas changé.");
}

main()
  .catch((erreur) => {
    console.error(`\nÉchec : ${String(erreur.message).trim()}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
