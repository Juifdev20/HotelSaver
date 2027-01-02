import { LIBELLE_ROLE as LIBELLE_ROLE_PARTAGE, Role } from "@hotel-chicago/types";
import { fonctionOuverte, type CodeFonction } from "./fonctions";

/** Onglets du bas, filtrés par rôle — même matrice 9.3 que le desktop
 * (`apps/desktop/src/renderer/src/navigation.ts`), et même principe de 4
 * icônes par rôle que la maquette mobile : RECEPTIONNISTE/PATRON gardent
 * Accueil/Chambres/Séjours/Plus, CAFETARIA a Accueil/Caisse/Comptes/Plus —
 * les deux actions utilisées en continu (ouvrir une vente, reprendre un
 * compte) en onglet direct, Menu/Stock (consultés occasionnellement)
 * restent dans "Plus" (retour du patron, 28/09/2026). */
export type IdOnglet = "tableau-de-bord" | "chambres" | "reservations" | "caisse" | "comptes-ouverts" | "cuisine" | "depenses" | "plus";

export interface OngletNavigation {
  id: IdOnglet;
  libelle: string;
  roles: Role[];
  /** false = écran pas encore construit, affiché « Bientôt » — jamais un onglet muet. */
  disponible: boolean;
}

const TOUS = [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.PATRON];
const RECEPTION = [Role.RECEPTIONNISTE, Role.PATRON];
/** Tous les postes, y compris ceux des grands hôtels (31/12/2026) : Accueil et Plus ne manquent jamais, même à un poste dont les écrans arrivent. */
const TOUS_LES_POSTES = Object.values(Role);

export const ONGLETS: OngletNavigation[] = [
  { id: "tableau-de-bord", libelle: "Accueil", roles: TOUS_LES_POSTES, disponible: true },
  { id: "chambres", libelle: "Chambres", roles: RECEPTION, disponible: true },
  { id: "reservations", libelle: "Séjours", roles: RECEPTION, disponible: true },
  { id: "caisse", libelle: "Vente", roles: [Role.CAFETARIA], disponible: true },
  { id: "comptes-ouverts", libelle: "En cours", roles: [Role.CAFETARIA], disponible: true },
  // Lot 6.1 : la cuisine (rôle Restaurant) a son onglet ; le comptoir trouve la cuisine dans « En cours ».
  { id: "cuisine", libelle: "Cuisine", roles: [Role.RESTAURANT], disponible: true },
  // Dépenses (07/10/2026) : saisies par la réception et la cafétaria ; le
  // patron, qui ne les saisit pas, les consulte depuis « Plus ».
  { id: "depenses", libelle: "Dépenses", roles: [Role.RECEPTIONNISTE, Role.CAFETARIA], disponible: true },
  { id: "plus", libelle: "Plus", roles: TOUS_LES_POSTES, disponible: true },
];

/** Fonction d'abonnement dont dépend chaque écran (onglet, entrée de « Plus » ou vue). Absent = toujours disponible. « AU_MOINS_UNE » = écran partagé
 * entre les deux services (journal des reçus, rapports) : utile tant qu'au moins une des fonctions de SON rôle est ouverte. */
const FONCTION_PAR_ECRAN: Record<string, CodeFonction | "AU_MOINS_UNE"> = {
  // Réception
  chambres: "RECEPTION",
  reservations: "RECEPTION",
  planning: "RECEPTION",
  "journal-journee": "RECEPTION",
  clients: "RECEPTION",
  remboursements: "RECEPTION",
  // Cafétaria
  caisse: "CAFETERIA",
  "comptes-ouverts": "CAFETERIA",
  "retrait-commande": "CAFETERIA",
  cuisine: "CAFETERIA",
  menu: "CAFETERIA",
  stock: "CAFETERIA",
  inventaire: "CAFETERIA",
  // Les deux services
  "journal-recus": "AU_MOINS_UNE",
  rapports: "AU_MOINS_UNE",
  // Site public
  "site-hotel": "SITE_PUBLIC",
  // Magasin (lot 2)
  fournisseurs: "MAGASIN",
  approvisionnement: "MAGASIN",
  magasin: "MAGASIN",
  // Fermer la journée (lot 3)
  fermeture: "CAFETERIA",
  "suivi-comptoirs": "CAFETERIA",
  // Caisse centrale (lot 4)
  "caisse-centrale": "CAISSE_CENTRALE",
  // Lot 4.2 : les pertes touchent au stock de la cafétéria.
  pertes: "CAFETERIA",
  // Lot 5.1 : les crédits naissent à la vente.
  credits: "CAFETERIA",
  // Lot 7 : location d'espaces.
  espaces: "ESPACES",
};

/** Fonctions qui font le travail d'un rôle (le patron suit les deux services). */
export function fonctionsDuRole(role: Role): CodeFonction[] {
  if (role === Role.PATRON) return ["RECEPTION", "CAFETERIA"];
  if (role === Role.CAFETARIA) return ["CAFETERIA"];
  if (role === Role.RECEPTIONNISTE) return ["RECEPTION"];
  return [];
}

/** La fonction d'abonnement qui manque pour ouvrir cet écran (`null` = il est ouvert, ou ne dépend d'aucune fonction). `fonctions` absent = tout est ouvert. */
export function fonctionManquante(ecran: string, role: Role, fonctions: readonly string[] | undefined): CodeFonction | null {
  const requise = FONCTION_PAR_ECRAN[ecran];
  if (!requise) return null;
  if (requise === "AU_MOINS_UNE") {
    const utiles = fonctionsDuRole(role);
    return utiles.some((f) => fonctionOuverte(fonctions, f)) ? null : (utiles[0] ?? null);
  }
  return fonctionOuverte(fonctions, requise) ? null : requise;
}

/** Onglets du rôle, sans ceux que la formule de l'hôtel n'ouvre pas. « Accueil » et « Plus » ne dépendent d'aucune fonction : la barre n'est jamais vide. */
export function ongletsPourRole(role: Role, fonctions?: readonly string[]): OngletNavigation[] {
  return ONGLETS.filter((o) => o.roles.includes(role) && fonctionManquante(o.id, role, fonctions) === null);
}

export function libelleOnglet(id: IdOnglet): string {
  return ONGLETS.find((o) => o.id === id)?.libelle ?? "";
}

export const LIBELLE_ROLE: Record<Role, string> = { ...LIBELLE_ROLE_PARTAGE, [Role.RECEPTIONNISTE]: "Réceptionniste" };

/** Entrées qui n'ont pas leur propre onglet en bas (contrairement à Accueil,
 * Chambres, Réserv.) — affichées dans l'onglet "Plus", même répartition par
 * rôle et mêmes libellés que la barre latérale desktop
 * (`apps/desktop/src/renderer/src/navigation.ts`). Toutes "Bientôt" pour
 * l'instant, comme sur desktop : on les montre quand même pour que chaque
 * rôle (notamment CAFETARIA, qui n'a autrement aucun onglet dédié) voie que
 * son module existe. */
export interface EntreeMenuPlus {
  id: string;
  libelle: string;
  roles: Role[];
  /** false = affiché « Bientôt », comme `OngletNavigation.disponible`. */
  disponible: boolean;
}

export interface SectionMenuPlus {
  titre: string;
  entrees: EntreeMenuPlus[];
}

const CAFETARIA_ROLES = [Role.CAFETARIA, Role.PATRON];

export const SECTIONS_PLUS: SectionMenuPlus[] = [
  {
    // 12/11/2026 : « Plus » en tuiles, par métier. Cuisine, Retrait commande et Inventaire n'ont plus de ligne ici : ils vivent dans leur écran
    // (En cours › En cuisine, bouton « Retirer une commande web », Stock › Inventaire). Les réglages de l'appareil (Paramètres, Imprimante, Sons, Notifications,
    // Synchronisation, Mise à jour, Guide) sont rangés dans « Réglages » ; l'abonnement s'ouvre par la pastille du profil.
    titre: "Réception",
    entrees: [
      { id: "planning", libelle: "Planning", roles: RECEPTION, disponible: true },
      { id: "clients", libelle: "Clients", roles: RECEPTION, disponible: true },
      { id: "journal-journee", libelle: "Journal du jour", roles: RECEPTION, disponible: true },
      // Acomptes payés en ligne à rendre ou à garder (PATRON : c'est son argent).
      { id: "remboursements", libelle: "Remboursements", roles: [Role.PATRON], disponible: true },
    ],
  },
  {
    titre: "Cafétéria",
    entrees: [
      // Vente / En cours ont leur propre onglet pour CAFETARIA ; le PATRON, qui n'a pas ces onglets, les garde ici.
      { id: "caisse", libelle: "Vente", roles: [Role.PATRON], disponible: true },
      { id: "comptes-ouverts", libelle: "En cours", roles: [Role.PATRON], disponible: true },
      // Produits : aussi le comptable (il fixe les prix) et le magasin (lecture) — lot 2, 31/12/2026.
      { id: "menu", libelle: "Produits", roles: [...CAFETARIA_ROLES, Role.COMPTABLE, Role.MAGASINIER], disponible: true },
      // Stock : aussi le comptable et le magasin (lot 2.2 : stock par comptoir).
      { id: "stock", libelle: "Stock", roles: [...CAFETARIA_ROLES, Role.COMPTABLE, Role.MAGASINIER], disponible: true },
      // Fermer la journée (lot 3) : chaque vendeur ferme son point ; le comptable et la caisse reçoivent les fermetures.
      // Suivi en direct (lot 3.2) : le comptable et le patron.
      { id: "suivi-comptoirs", libelle: "Suivi des comptoirs", roles: [Role.PATRON, Role.COMPTABLE], disponible: true },
      { id: "fermeture", libelle: "Fermer la journée", roles: [...CAFETARIA_ROLES, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER], disponible: true },
      // Crédits (lot 5.1) : ce que les clients doivent ; le comptable et le patron règlent les plafonds.
      { id: "credits", libelle: "Crédits", roles: [...CAFETARIA_ROLES, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.RECEPTIONNISTE], disponible: true },
      // Pertes et casse (lot 4.2) : déclarées par le comptoir, le restaurant, le magasin ; le stock baisse à la validation.
      { id: "pertes", libelle: "Pertes et casse", roles: [Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER], disponible: true },
    ],
  },
  {
    // Caisse centrale (lot 4) : ouverte par la fonction CAISSE_CENTRALE de la formule.
    titre: "Caisse",
    entrees: [{ id: "caisse-centrale", libelle: "Caisse centrale", roles: [Role.PATRON, Role.COMPTABLE, Role.CAISSIER], disponible: true }],
  },
  {
    // Location d'espaces (lot 7) : ouverte par la fonction ESPACES de la formule ; le patron ou le comptable fixent les prix.
    titre: "Espaces",
    entrees: [{ id: "espaces", libelle: "Location d'espaces", roles: [Role.PATRON, Role.COMPTABLE, Role.RECEPTIONNISTE, Role.CAISSIER], disponible: true }],
  },
  {
    // Magasin (lot 2) : ouvert par la fonction MAGASIN de la formule (FONCTION_PAR_ECRAN) ; un petit hôtel ne le voit pas.
    titre: "Magasin",
    entrees: [
      // Tableau du magasin (lot 2.4) : accueil du magasinier et du comptable ; le patron l'ouvre ici.
      { id: "magasin", libelle: "Tableau du magasin", roles: [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER], disponible: true },
      // Approvisionnement (lot 2.3) : livraisons, envois aux comptoirs, demandes ; les vendeurs y reçoivent et demandent.
      { id: "approvisionnement", libelle: "Approvisionnement", roles: [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.CAFETARIA, Role.RESTAURANT], disponible: true },
      { id: "fournisseurs", libelle: "Fournisseurs", roles: [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER], disponible: true },
    ],
  },
  {
    // Un seul écran « Reçus » pour les deux métiers (filtré par rôle dans EcranJournalRecus) ; rapports PDF par département.
    titre: "Argent",
    entrees: [
      { id: "journal-recus", libelle: "Reçus", roles: TOUS, disponible: true },
      { id: "rapports", libelle: "Rapports", roles: TOUS, disponible: true },
      // Le personnel a l'onglet « Dépenses » ; le patron consulte ici.
      // Lot 4.2 : le restaurant, le magasin, le comptable et la caisse saisissent aussi des dépenses (ils n'ont pas l'onglet).
      { id: "depenses", libelle: "Dépenses", roles: [Role.PATRON, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.CAISSIER], disponible: true },
      // À valider (lot 4.2) : dépenses demandées et pertes déclarées.
      { id: "validations", libelle: "À valider", roles: [Role.PATRON, Role.COMPTABLE], disponible: true },
      { id: "taux-de-change", libelle: "Taux de change", roles: [Role.PATRON], disponible: true },
    ],
  },
  {
    titre: "Mon hôtel",
    entrees: [
      { id: "site-hotel", libelle: "Site de l'hôtel", roles: [Role.PATRON], disponible: true },
      { id: "utilisateurs", libelle: "Utilisateurs", roles: [Role.PATRON], disponible: true },
    ],
  },
];

/** `operer` = `peutOperer(utilisateur)` ; `cuisineActivee` = réglage hôtel
 * « suivi cuisine » (faux = vente au comptoir, l'écran Cuisine est masqué) ; `fonctions` = `utilisateur.fonctions` (entrées des fonctions fermées masquées). */
export function sectionsPlusPourRole(role: Role, operer = true, cuisineActivee = false, fonctions?: readonly string[]): SectionMenuPlus[] {
  return SECTIONS_PLUS.map((section) => ({
    ...section,
    entrees: section.entrees.filter(
      (entree) =>
        entree.roles.includes(role) &&
        (operer || entree.id !== "caisse") &&
        (cuisineActivee || entree.id !== "cuisine") &&
        fonctionManquante(entree.id, role, fonctions) === null
    ),
  })).filter((section) => section.entrees.length > 0);
}
