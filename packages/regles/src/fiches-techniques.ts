/**
 * Lot 6.3 (02/01/2027) : fiches techniques — un plat consomme des matières premières (1 « poulet braisé » = 0,25 kg de poulet).
 * Chaque plat commandé retire sa consommation THÉORIQUE du stock de la cuisine ; le comptage de la fermeture de journée du restaurant
 * la compare à la consommation réelle (écart signalé au comptable). Règles pures partagées par le serveur, le bureau et le mobile.
 */
import { arrondiQuantite } from "./stock-emplacement";

export interface LigneRecette {
  /** Matière première (Produit de type MATIERE). */
  produitId: string;
  /** Quantité consommée par plat, dans l'unité de la matière (0,25 = 0,25 kg). */
  quantite: number;
}

export const MAX_LIGNES_RECETTE = 20;
export const MESSAGE_RECETTE_PLAT = "Seul un plat préparé a une fiche technique.";
export const MESSAGE_RECETTE_MATIERES = "Une fiche technique ne contient que des matières premières de l'hôtel.";
export const MESSAGE_RECETTE_QUANTITE = "Chaque quantité de la fiche technique doit être positive (1000 au plus).";
export const MESSAGE_RECETTE_DOUBLON = "Une matière n'apparaît qu'une fois dans la fiche technique.";
export const MESSAGE_RECETTE_TROP_LONGUE = `Une fiche technique a ${MAX_LIGNES_RECETTE} matières au plus.`;

/** Lignes lues d'un champ JSON (serveur, miroir) : ce qui n'a pas la bonne forme est ignoré. */
export function lireRecette(valeur: unknown): LigneRecette[] {
  if (!Array.isArray(valeur)) return [];
  return valeur
    .filter((l): l is { produitId: string; quantite: unknown } => !!l && typeof l === "object" && typeof (l as { produitId?: unknown }).produitId === "string")
    .map((l) => ({ produitId: l.produitId, quantite: Number(l.quantite) }))
    .filter((l) => Number.isFinite(l.quantite) && l.quantite > 0);
}

/**
 * Pourquoi une fiche technique est refusée (null = acceptée). `produits` : les produits de l'hôtel cités (les autres sont inconnus).
 * Une fiche vide est acceptée : elle retire la fiche.
 */
export function raisonRefusRecette(
  typeProduit: string | null | undefined,
  recette: readonly { produitId: string; quantite: number }[],
  produits: readonly { id: string; typeProduit?: string | null }[]
): string | null {
  if (recette.length === 0) return null;
  if (typeProduit !== "PLAT") return MESSAGE_RECETTE_PLAT;
  if (recette.length > MAX_LIGNES_RECETTE) return MESSAGE_RECETTE_TROP_LONGUE;
  const vus = new Set<string>();
  for (const l of recette) {
    const q = Number(l.quantite);
    if (!Number.isFinite(q) || q <= 0 || q > 1000) return MESSAGE_RECETTE_QUANTITE;
    if (vus.has(l.produitId)) return MESSAGE_RECETTE_DOUBLON;
    vus.add(l.produitId);
    if (produits.find((p) => p.id === l.produitId)?.typeProduit !== "MATIERE") return MESSAGE_RECETTE_MATIERES;
  }
  return null;
}

/** La fiche telle qu'enregistrée : quantités arrondies au millième ; null si vide. */
export function normaliserRecette(recette: readonly { produitId: string; quantite: number }[]): LigneRecette[] | null {
  const lignes = recette.map((l) => ({ produitId: l.produitId, quantite: arrondiQuantite(Number(l.quantite)) })).filter((l) => l.quantite > 0);
  return lignes.length === 0 ? null : lignes;
}

/** Consommation théorique de `quantite` plats : chaque matière × quantité (arrondie au millième). */
export function consommationTheorique(recette: unknown, quantite: number): LigneRecette[] {
  return lireRecette(recette).map((l) => ({ produitId: l.produitId, quantite: arrondiQuantite(l.quantite * quantite) }));
}

/**
 * Où la cuisine prend ses matières : le premier restaurant actif de l'hôtel (par ordre), sinon le comptoir principal (null).
 * Rend null aussi quand le restaurant EST le comptoir principal (convention des emplacements : null = principal).
 */
export function emplacementCuisine(
  points: readonly { id: string; type: string; actif?: boolean; ordre?: number }[],
  principalId: string | null | undefined
): string | null {
  const restaurant = [...points].filter((p) => p.type === "RESTAURANT" && p.actif !== false).sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0))[0];
  if (!restaurant || restaurant.id === principalId) return null;
  return restaurant.id;
}

/** Texte du mouvement de stock d'une consommation (même texte partout). */
export function motifConsommation(plat: string, quantite: number): string {
  return `Fiche technique : ${plat} × ${String(quantite).replace(".", ",")}`;
}
