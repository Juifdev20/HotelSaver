/**
 * Mouvements de stock saisis à la main (18/10/2026) : la caisse (CAFETARIA) n'enregistre que des ENTRÉES (réception de
 * marchandise). PERTE et AJUSTEMENT font baisser ou corriger le stock sans vente : réservés au patron. Règle et message
 * PARTAGÉS entre le serveur (apps/api/src/stock/stock.service.ts) et le hors ligne (packages/miroir-local, Ecritures).
 */

export const MESSAGE_MOUVEMENT_RESERVE_PATRON = "Seuls le patron et le comptable peuvent enregistrer une perte ou un ajustement de stock.";

/** Types de mouvement manuel que ce rôle peut saisir. Lot 2 : le comptable comme le patron ; le magasin et la caisse, des entrées. */
export function typesMouvementAutorises(role: string): ("ENTREE" | "PERTE" | "AJUSTEMENT")[] {
  return role === "PATRON" || role === "COMPTABLE" ? ["ENTREE", "PERTE", "AJUSTEMENT"] : ["ENTREE"];
}

/** null si le mouvement est permis, sinon le message de refus (403). */
export function raisonRefusMouvementStock(role: string, type: string): string | null {
  return (typesMouvementAutorises(role) as string[]).includes(type) ? null : MESSAGE_MOUVEMENT_RESERVE_PATRON;
}
