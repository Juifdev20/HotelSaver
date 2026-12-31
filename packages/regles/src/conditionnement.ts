/**
 * Conditionnement d'achat (31/12/2026, lot 2) : on achète par casier ou carton (24, 12, 6 pièces…), on vend à la pièce.
 * Règles PARTAGÉES par le serveur, le bureau et le téléphone (hors ligne) : mêmes nombres et mêmes messages partout.
 */

export const MESSAGE_PIECES_PAR_COLIS = "Le nombre de pièces par colis doit être un nombre entier entre 2 et 1000.";
export const MESSAGE_NOM_COLIS = "Donnez un nom au colis (casier, carton…) quand vous indiquez le nombre de pièces.";

export interface Conditionnement {
  nomColis?: string | null;
  piecesParColis?: number | null;
}

/** null si le conditionnement est valable (ou absent), sinon le message de refus (400). */
export function raisonRefusConditionnement(c: Conditionnement): string | null {
  const pieces = c.piecesParColis;
  if (pieces === undefined || pieces === null) return null;
  if (!Number.isInteger(pieces) || pieces < 2 || pieces > 1000) return MESSAGE_PIECES_PAR_COLIS;
  if (!c.nomColis || !c.nomColis.trim()) return MESSAGE_NOM_COLIS;
  return null;
}

/** Nombre de pièces pour `colis` colis et `pieces` pièces en plus (« 10 casiers et 3 bouteilles »). Sans conditionnement : les pièces seules. */
export function piecesDepuisColis(colis: number, piecesEnPlus: number, piecesParColis?: number | null): number {
  const parColis = piecesParColis && piecesParColis > 1 ? piecesParColis : 0;
  return Math.max(0, Math.floor(colis)) * parColis + Math.max(0, piecesEnPlus);
}

/** « 243 » avec un casier de 24 → { colis: 10, pieces: 3 } ; sans conditionnement : tout en pièces. */
export function decomposerEnColis(quantite: number, piecesParColis?: number | null): { colis: number; pieces: number } {
  if (!piecesParColis || piecesParColis < 2 || quantite <= 0) return { colis: 0, pieces: Math.max(0, quantite) };
  const colis = Math.floor(quantite / piecesParColis);
  return { colis, pieces: Math.round((quantite - colis * piecesParColis) * 1000) / 1000 };
}

/** Prix d'achat d'UNE pièce à partir du prix du colis, au centime (25 000 FC le casier de 24 → 1 041,67 FC). */
export function prixAchatUnitaire(prixDuColis: number, piecesParColis: number): number {
  if (!(piecesParColis > 0)) return prixDuColis;
  return Math.round((prixDuColis / piecesParColis) * 100) / 100;
}

/** Bénéfice d'une pièce vendue : prix de vente − prix d'achat ; null si le prix d'achat est inconnu. */
export function beneficeUnitaire(prixVente: number, prixAchat?: number | null): number | null {
  if (prixAchat === undefined || prixAchat === null) return null;
  return Math.round((prixVente - prixAchat) * 100) / 100;
}

/** Marge en pourcentage du prix de vente (arrondie à l'unité) ; null si inconnue ou prix de vente nul. */
export function margePourcent(prixVente: number, prixAchat?: number | null): number | null {
  const benefice = beneficeUnitaire(prixVente, prixAchat);
  if (benefice === null || !(prixVente > 0)) return null;
  return Math.round((benefice / prixVente) * 100);
}
