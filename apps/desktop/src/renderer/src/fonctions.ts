import type { Fonction } from "@hotel-chicago/regles";

/**
 * Fonctions d'abonnement (ce que la formule de l'hôtel ouvre). Le profil porte la liste des fonctions OUVERTES ; absente = tout est ouvert
 * (anciens profils mémorisés). Le serveur refuse de toute façon les routes d'une fonction non incluse (403 FONCTION_NON_INCLUSE) :
 * masquer les écrans n'est qu'un confort, jamais une protection.
 */
export function fonctionOuverte(profil: { fonctions?: string[] } | null | undefined, fonction: Fonction): boolean {
  return !profil?.fonctions || profil.fonctions.includes(fonction);
}

/** Fonction qu'exige chaque écran (les écrans absents d'ici n'exigent rien). */
export const FONCTION_PAR_PAGE: Record<string, Fonction> = {
  chambres: "RECEPTION",
  reservations: "RECEPTION",
  remboursements: "RECEPTION",
  "journal-journee": "RECEPTION",
  clients: "RECEPTION",
  facturation: "RECEPTION",
  caisse: "CAFETERIA",
  "comptes-ouverts": "CAFETERIA",
  "retrait-commande": "CAFETERIA",
  cuisine: "CAFETERIA",
  menu: "CAFETERIA",
  stock: "CAFETERIA",
  inventaire: "CAFETERIA",
  "site-hotel": "SITE_PUBLIC",
  fournisseurs: "MAGASIN",
  approvisionnement: "MAGASIN",
  magasin: "MAGASIN",
  fermeture: "CAFETERIA",
  "suivi-comptoirs": "CAFETERIA",
  "caisse-centrale": "CAISSE_CENTRALE",
  // Lot 5.1 : les crédits naissent à la vente.
  credits: "CAFETERIA",
  // Lot 4.2 : les pertes touchent au stock de la cafétéria.
  pertes: "CAFETERIA",
  // Lot 7 : location d'espaces.
  espaces: "ESPACES",
};

/** Nom de la fonction, dit simplement, pour les panneaux « non incluse ». */
export const NOM_FONCTION: Record<Fonction, string> = {
  RECEPTION: "la réception (chambres, réservations, clients, facturation)",
  CAFETERIA: "la cafétaria (menu, stock, comptes ouverts, ventes)",
  SITE_PUBLIC: "le site de réservation de l'hôtel",
  DOMAINE_PERSONNALISE: "le nom de domaine personnalisé",
  ACOMPTE_EN_LIGNE: "le paiement de l'acompte en ligne",
  MAGASIN: "le magasin central (stock, fournisseurs, approvisionnement des comptoirs)",
  CAISSE_CENTRALE: "la caisse centrale (versements, bons d'entrée et de sortie)",
  COMPTABILITE: "la comptabilité (contrôle des journées, dépenses, rapports)",
  ESPACES: "la location d'espaces (salles, tarifs, réservations d'événements)",
};

export function pageOuverte(profil: { fonctions?: string[] } | null | undefined, page: string): boolean {
  const requise = FONCTION_PAR_PAGE[page];
  return !requise || fonctionOuverte(profil, requise);
}
