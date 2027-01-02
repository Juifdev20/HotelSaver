/**
 * Lot 6.2 (02/01/2027) : matières premières du restaurant (viande, poulet, poisson, huile…).
 * Une matière se stocke et se livre comme un article, mais ne se vend jamais au comptoir : elle sert à préparer les plats.
 * Règles pures partagées par le serveur, le bureau et le mobile (mêmes messages partout).
 */
import { MESSAGE_LIVRAISON_RESERVEE, peutEnregistrerLivraison, pointDuVendeur } from "./approvisionnement";
import type { PosteDeVente } from "./stock-emplacement";

/** Unités proposées pour une matière (null = à la pièce). */
export const UNITES_MATIERE = ["kg", "g", "L", "cl", "pièce", "sac", "botte"] as const;
export type UniteMatiere = (typeof UNITES_MATIERE)[number];

export const MESSAGE_UNITE_INVALIDE = `L'unité doit être l'une de : ${UNITES_MATIERE.join(", ")}.`;
export const MESSAGE_MATIERE_NON_VENDUE = "Une matière première ne se vend pas au comptoir : elle sert à préparer les plats.";
export const MESSAGE_PRIX_POSITIF = "Le prix doit être un nombre positif.";
export const MESSAGE_ACHAT_DIRECT_AUTRE_POINT = "Le restaurant enregistre seulement les achats livrés chez lui.";
export const MESSAGE_ACHAT_DIRECT_MATIERES = "Le restaurant achète seulement des matières premières ; les autres articles passent par le magasin.";

/** Une matière n'est jamais proposée à la vente (caisse, scan, site). */
export function estVendable(produit: { typeProduit?: string | null }): boolean {
  return produit.typeProduit !== "MATIERE";
}

export function raisonRefusUnite(unite: string | null | undefined): string | null {
  if (unite === null || unite === undefined || unite === "") return null;
  return (UNITES_MATIERE as readonly string[]).includes(unite) ? null : MESSAGE_UNITE_INVALIDE;
}

/** Prix de vente : obligatoire et positif, sauf pour une matière (elle ne se vend pas : 0 accepté). */
export function raisonRefusPrixProduit(typeProduit: string | null | undefined, prix: number): string | null {
  if (!Number.isFinite(prix) || prix < 0) return MESSAGE_PRIX_POSITIF;
  if (prix === 0 && typeProduit !== "MATIERE") return MESSAGE_PRIX_POSITIF;
  return null;
}

/** Le restaurant peut enregistrer ses achats directs (en plus du magasin, du comptable et du patron). */
export function peutEnregistrerAchat(role: string): boolean {
  return peutEnregistrerLivraison(role) || role === "RESTAURANT";
}

/**
 * Qui peut enregistrer une livraison, et où : le magasin, le comptable et le patron partout ; le restaurant seulement chez lui
 * et seulement des matières premières (achat direct). Le stock entre aussitôt ; le comptable (ou le patron) valide ensuite les prix.
 */
export function raisonRefusLivraison(
  role: string,
  poste: PosteDeVente,
  pointDeVenteId: string,
  produits: readonly { typeProduit?: string | null }[]
): string | null {
  if (peutEnregistrerLivraison(role)) return null;
  if (role !== "RESTAURANT") return MESSAGE_LIVRAISON_RESERVEE;
  if (pointDuVendeur(poste) !== pointDeVenteId) return MESSAGE_ACHAT_DIRECT_AUTRE_POINT;
  if (produits.some((p) => p.typeProduit !== "MATIERE")) return MESSAGE_ACHAT_DIRECT_MATIERES;
  return null;
}

/** « 2,5 kg », « 12 » (sans unité = à la pièce). */
export function libelleQuantite(quantite: number | string, unite?: string | null): string {
  const n = Number(quantite);
  const texte = Number.isFinite(n) ? String(Math.round(n * 1000) / 1000).replace(".", ",") : String(quantite);
  return unite && unite !== "pièce" ? `${texte} ${unite}` : texte;
}
