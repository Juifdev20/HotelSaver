/**
 * Stock par emplacement (lot 2.2, 31/12/2026) : chaque comptoir, le restaurant et le magasin ont leur propre stock.
 *
 * Le comptoir PRINCIPAL (la « Cafétéria » d'origine, `Hotel.pointDeVentePrincipalId`) n'a pas de ligne à lui : son stock est le total du produit
 * (`Produit.stockActuel`) moins ce qui se trouve ailleurs. Les autres emplacements ont une ligne `StockEmplacement`. Toute variation d'un
 * emplacement change AUSSI le total, du même montant ; un transfert entre deux emplacements ne change pas le total.
 * Conséquence voulue : un petit hôtel (un seul comptoir) ne crée aucune ligne et fonctionne exactement comme avant.
 *
 * Règles PARTAGÉES par le serveur et le hors ligne (packages/miroir-local) : mêmes calculs, mêmes identifiants.
 */

export interface PosteDeVente {
  /** Point de vente du compte (un vendeur = un comptoir). Absent/null = aucun (patron, comptable…) : il travaille sur le principal. */
  pointDeVenteId?: string | null;
  /** Comptoir principal de l'hôtel. Absent = ancien profil : tout se passe sur le principal (comportement d'avant le lot 2). */
  pointDeVentePrincipalId?: string | null;
}

/** Identifiant de la ligne de stock d'un produit à un emplacement : le même sur l'appareil et le serveur (pas de doublon à la synchronisation). */
export function idStockEmplacement(produitId: string, pointDeVenteId: string): string {
  return `${produitId}:${pointDeVenteId}`;
}

/** L'emplacement SÉPARÉ où ce poste vend et compte son stock, ou null s'il travaille sur le comptoir principal. */
export function emplacementSepare(poste: PosteDeVente): string | null {
  const { pointDeVenteId, pointDeVentePrincipalId } = poste;
  if (!pointDeVenteId || !pointDeVentePrincipalId) return null;
  return pointDeVenteId === pointDeVentePrincipalId ? null : pointDeVenteId;
}

/** Un emplacement demandé explicitement (`demande`) ou, à défaut, celui du poste ; null = comptoir principal. */
export function emplacementVise(demande: string | null | undefined, poste: PosteDeVente): string | null {
  if (demande) return demande === poste.pointDeVentePrincipalId ? null : demande;
  return emplacementSepare(poste);
}

/** Stock du comptoir principal : le total moins tout ce qui est rangé ailleurs. */
export function stockDuPrincipal(stockTotal: number | string, autres: readonly { quantite: number | string }[]): number {
  return arrondiQuantite(Number(stockTotal) - autres.reduce((s, l) => s + Number(l.quantite), 0));
}

/**
 * Stock disponible pour un poste : celui de son emplacement séparé (0 s'il n'a encore rien reçu), sinon celui du principal.
 * `lignes` = lignes StockEmplacement du produit (toutes ou seulement celle de l'emplacement : seul `pointDeVenteId` compte).
 */
export function stockPourEmplacement(
  stockTotal: number | string,
  lignes: readonly { pointDeVenteId: string; quantite: number | string }[],
  emplacement: string | null
): number {
  if (emplacement === null) return stockDuPrincipal(stockTotal, lignes);
  const ligne = lignes.find((l) => l.pointDeVenteId === emplacement);
  return ligne ? Number(ligne.quantite) : 0;
}

/** Les quantités sont des décimales (kg de viande) : on évite les 0,30000000000000004. */
export function arrondiQuantite(q: number): number {
  return Math.round(q * 1000) / 1000;
}

export const MESSAGE_EMPLACEMENT_INCONNU = "Ce point de vente n'existe pas ou n'est plus actif.";
export const MESSAGE_EMPLACEMENT_VENDEUR = "Un vendeur ne gère que le stock de son propre comptoir.";
