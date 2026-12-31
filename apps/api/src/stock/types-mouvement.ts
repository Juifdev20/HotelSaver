/** Section 7 : MouvementStock.type est un champ String libre en base (pas un
 * enum Prisma), mais sa valeur doit toujours être l'une de celles-ci. */
export const TYPES_MOUVEMENT = ["ENTREE", "SORTIE_VENTE", "PERTE", "AJUSTEMENT"] as const;
export type TypeMouvement = (typeof TYPES_MOUVEMENT)[number];

/** Mouvement AUTOMATIQUE (jamais saisi à la main, donc absent de
 * TYPES_MOUVEMENT) : articles remis en stock à l'annulation d'un reçu
 * cafétaria (15/10/2026). Compte en + dans le stock et réduit les ventes
 * nettes de l'inventaire. */
export const TYPE_RETOUR_VENTE = "RETOUR_VENTE";

/** Mouvement AUTOMATIQUE d'un envoi entre deux points de vente (lot 2.3) : quantité SIGNÉE comme un ajustement (− au départ, + à l'arrivée).
 * Ce qui manque à l'arrivée est une PERTE du point d'arrivée, enregistrée à part. */
export const TYPE_TRANSFERT = "TRANSFERT";

/** Mouvement AUTOMATIQUE d'une fermeture de journée (lot 3) : écart de comptage inexpliqué, SIGNÉ (− manquant, + surplus). La moisie et la
 * casse déclarées sont des PERTE avec `categorie`. Même valeur que TYPE_COMPTAGE de packages/regles. */
export const TYPE_COMPTAGE = "COMPTAGE";
