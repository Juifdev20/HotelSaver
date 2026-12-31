/**
 * Organisation de l'hôtel (lot 1 « grands hôtels », 31/12/2026) : qui fait quoi.
 *
 * Chaque tâche a un RESPONSABLE (le poste prévu pour elle) et un REMPLAÇANT quand l'hôtel n'a pas ce poste : un petit hôtel (réception +
 * cafétaria) confie au patron ce qu'un grand hôtel confie au comptable, à la caisse ou au magasin. UNE seule règle, utilisée par l'API (droits,
 * destinataires des notifications) et par les applications (écrans affichés) : pure, sans dépendance, calculable hors ligne.
 */

/** Rôles tels que le serveur les écrit (valeurs de l'enum `Role` de packages/types). */
export type CodeRole = "PATRON" | "RECEPTIONNISTE" | "CAFETARIA" | "COMPTABLE" | "CAISSIER" | "MAGASINIER" | "RESTAURANT";

export type Tache =
  /** Fixer et changer les prix de vente (jamais le magasinier ni le vendeur). */
  | "FIXER_PRIX"
  /** Valider une dépense ou une perte (sous le seuil d'approbation du patron). */
  | "VALIDER_DEPENSE"
  /** Recevoir la fermeture de journée d'un comptoir et la contrôler. */
  | "CONTROLER_JOURNEE"
  /** Recevoir l'argent versé par les services et payer les dépenses validées. */
  | "TENIR_CAISSE"
  /** Recevoir les livraisons des fournisseurs et approvisionner les comptoirs. */
  | "GERER_MAGASIN"
  /** Enregistrer les réservations d'espaces (salles, terrasse…). */
  | "RESERVER_ESPACE";

/** Ordre de préférence pour chaque tâche : le premier rôle présent dans l'hôtel la fait ; le patron ferme toujours la liste. */
const ORDRE: Record<Tache, readonly CodeRole[]> = {
  FIXER_PRIX: ["COMPTABLE", "PATRON"],
  VALIDER_DEPENSE: ["COMPTABLE", "PATRON"],
  CONTROLER_JOURNEE: ["COMPTABLE", "PATRON"],
  TENIR_CAISSE: ["CAISSIER", "COMPTABLE", "PATRON"],
  GERER_MAGASIN: ["MAGASINIER", "PATRON"],
  RESERVER_ESPACE: ["COMPTABLE", "RECEPTIONNISTE", "PATRON"],
};

/**
 * Le rôle qui fait cette tâche dans CET hôtel. `rolesPresents` = rôles qui ont au moins un compte ACTIF. Le patron est toujours présent
 * (un hôtel a toujours son patron) : la réponse n'est jamais vide.
 */
export function responsableDe(tache: Tache, rolesPresents: readonly string[]): CodeRole {
  return ORDRE[tache].find((r) => r === "PATRON" || rolesPresents.includes(r)) ?? "PATRON";
}

/** Le rôle `role` fait-il cette tâche dans cet hôtel ? Le patron garde toujours le droit de la faire lui-même (il supervise tout). */
export function peutFaire(role: string, tache: Tache, rolesPresents: readonly string[]): boolean {
  return role === "PATRON" || responsableDe(tache, rolesPresents) === role;
}

/** Un rôle n'a qu'UN compte par hôtel : le patron (celui qui crée l'hôtel et règle tout). Les autres postes peuvent avoir plusieurs personnes. */
export function roleUnique(role: string): boolean {
  return role === "PATRON";
}

/** Le rôle travaille-t-il À un point de vente précis (et doit-il y être affecté) ? */
export function roleAffecteAUnPointDeVente(role: string): boolean {
  return role === "CAFETARIA" || role === "RESTAURANT";
}

/** Le type de point de vente qui convient à un rôle affecté. */
export function typePointDeVenteDuRole(role: string): "COMPTOIR" | "RESTAURANT" | null {
  return role === "CAFETARIA" ? "COMPTOIR" : role === "RESTAURANT" ? "RESTAURANT" : null;
}
