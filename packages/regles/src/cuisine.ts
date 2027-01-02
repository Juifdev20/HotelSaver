/**
 * Lot 6.1 (02/01/2027) : commandes de plats entre les comptoirs et la cuisine.
 * Règles pures partagées par le serveur, le bureau et le mobile.
 */

/** Rôles qui font avancer un plat dans la file de la cuisine (la cuisine le prépare, le comptoir le sert). */
export const ROLES_STATUT_CUISINE = ["CAFETARIA", "RESTAURANT", "PATRON"];

export interface PointPourCuisine {
  id: string;
  nom: string;
  type: string;
  actif?: boolean;
  principal?: boolean;
}

/**
 * D'où vient une commande, pour l'écran de la cuisine : « Commande du site », le nom du comptoir qui a commandé, ou null quand
 * l'hôtel n'a qu'un seul point qui vend (inutile de répéter « Cafétéria » sur chaque carte).
 * `pointDeVenteId` null = comptoir principal.
 */
export function provenanceCommande(
  commande: { pointDeVenteId?: string | null; origine?: string | null },
  points: readonly PointPourCuisine[]
): string | null {
  if (commande.origine === "SITE_PUBLIC") return "Commande du site";
  const vendeurs = points.filter((p) => p.type !== "MAGASIN" && p.actif !== false);
  if (vendeurs.length <= 1) return null;
  const point = commande.pointDeVenteId ? points.find((p) => p.id === commande.pointDeVenteId) : points.find((p) => p.principal);
  return point?.nom ?? null;
}
