/**
 * Dépenses et pertes validées (lot 4, étape 2 — 01/01/2027). Règles pures, partagées par le serveur et les appareils (mêmes messages).
 *
 * Dépense (si l'hôtel a une caisse centrale) : le service DEMANDE → le comptable VALIDE (le patron seul au-dessus du seuil d'approbation)
 * → la caisse PAIE. Sans caisse centrale, rien ne change : la dépense est enregistrée payée, comme avant.
 * Perte ou casse : le service DÉCLARE → le comptable (ou le patron au-dessus du seuil) VALIDE ; le stock ne bouge qu'à ce moment.
 * Personne ne valide sa propre demande.
 */
import { peutFaire } from "./organisation";

type Code = "USD" | "CDF";

export const STATUTS_DEPENSE = ["DEMANDEE", "VALIDEE", "PAYEE", "REFUSEE"] as const;
export type StatutDepense = (typeof STATUTS_DEPENSE)[number];
export const LIBELLE_STATUT_DEPENSE: Record<StatutDepense, string> = {
  DEMANDEE: "À valider",
  VALIDEE: "Validée, à payer",
  PAYEE: "Payée",
  REFUSEE: "Refusée",
};

export const STATUTS_PERTE = ["DECLAREE", "VALIDEE", "REFUSEE"] as const;
export type StatutPerte = (typeof STATUTS_PERTE)[number];
export const LIBELLE_STATUT_PERTE: Record<StatutPerte, string> = {
  DECLAREE: "À valider",
  VALIDEE: "Validée",
  REFUSEE: "Refusée",
};

export const MESSAGE_VALIDATION_DEPENSE_RESERVEE = "Seul le comptable (à défaut le patron) peut valider ou refuser.";
export const MESSAGE_SEUIL_PATRON = "Ce montant dépasse le seuil d'approbation : seul le patron peut le valider.";
export const MESSAGE_PROPRE_DEMANDE = "Vous ne pouvez pas valider votre propre demande : une autre personne doit le faire.";
export const MESSAGE_MOTIF_REFUS = "Indiquez pourquoi vous refusez.";
export const MESSAGE_DEPENSE_PAS_A_VALIDER = "Cette dépense n'attend plus de validation.";
export const MESSAGE_DEPENSE_PAS_A_PAYER = "Cette dépense n'est pas validée : la caisse ne peut pas encore la payer.";
export const MESSAGE_DEPENSE_PAYEE_FIGEE = "Cette dépense est déjà payée par la caisse : elle ne peut plus être modifiée ni annulée.";
export const MESSAGE_DEPENSE_REFUSEE_FIGEE = "Cette dépense a été refusée : elle ne peut plus être modifiée.";
export const MESSAGE_DEPENSE_VALIDEE_FIGEE = "Cette dépense est déjà validée : seule l'annulation reste possible.";
export const MESSAGE_DEPARTEMENT_DEPENSE = "Choisissez le département de la dépense : réception ou cafétéria.";
export const MESSAGE_PATRON_DEPENSE = "Le patron consulte les dépenses mais ne les saisit pas.";
export const MESSAGE_ROLE_DEPENSE = "Votre rôle ne peut pas saisir de dépense.";
export const MESSAGE_PERTE_PAS_A_VALIDER = "Cette perte n'attend plus de validation.";
export const MESSAGE_QUANTITE_PERTE = "La quantité perdue doit être un nombre supérieur à zéro.";
export const MESSAGE_CATEGORIE_PERTE = "Choisissez le genre de perte : moisie (abîmé, périmé), casse ou autre.";
export const MESSAGE_MOTIF_PERTE = "Expliquez ce qui s'est passé (3 caractères au moins).";
export const MESSAGE_ROLE_PERTE = "Seuls les comptoirs, le restaurant et le magasin déclarent une perte.";
export const MESSAGE_PERTE_STOCK = "Le stock de cet endroit est plus petit que la quantité déclarée.";
export const MESSAGE_PRODUIT_PERTE = "Ce produit n'existe pas ou n'est pas suivi en stock.";
export const MESSAGE_SEUIL_INVALIDE = "Le seuil d'approbation doit être un nombre positif (laissez vide pour aucun seuil).";

/** Genres de perte déclarables (la fermeture de journée connaît déjà MOISIE et CASSE). */
export const CATEGORIES_DECLARATION_PERTE = ["MOISIE", "CASSE", "AUTRE"] as const;
export type CategorieDeclarationPerte = (typeof CATEGORIES_DECLARATION_PERTE)[number];
export const LIBELLE_CATEGORIE_DECLARATION: Record<CategorieDeclarationPerte, string> = {
  MOISIE: "Moisie (abîmé, périmé)",
  CASSE: "Casse",
  AUTRE: "Autre perte",
};

/** Seuils d'approbation du patron, par devise. null / absent = pas de seuil (le comptable valide tout). */
export interface SeuilsApprobation {
  seuilApprobationUSD?: number | string | null;
  seuilApprobationCDF?: number | string | null;
}

export function seuilDe(devise: string, seuils: SeuilsApprobation | null | undefined): number | null {
  const v = devise === "USD" ? seuils?.seuilApprobationUSD : devise === "CDF" ? seuils?.seuilApprobationCDF : null;
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Le montant demande-t-il l'accord du patron ? (strictement au-dessus du seuil) */
export function depasseSeuil(montant: number | string, devise: string, seuils: SeuilsApprobation | null | undefined): boolean {
  const s = seuilDe(devise, seuils);
  return s !== null && Number(montant) > s;
}

/** Le seuil saisi dans les réglages : null (vide) ou un nombre positif. Renvoie le message d'erreur ou null. */
export function raisonRefusSeuil(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1e12 ? null : MESSAGE_SEUIL_INVALIDE;
}

/** Le rôle qui doit valider CE montant : le patron au-dessus du seuil, sinon le comptable (à défaut le patron). */
export function validateurAttendu(montant: number | string, devise: string, seuils: SeuilsApprobation | null | undefined, rolesPresents: readonly string[]): "PATRON" | "COMPTABLE" {
  if (depasseSeuil(montant, devise, seuils)) return "PATRON";
  return peutFaire("COMPTABLE", "VALIDER_DEPENSE", rolesPresents) ? "COMPTABLE" : "PATRON";
}

/**
 * Pourquoi CETTE personne ne peut pas valider (ou refuser) cette demande ; null = elle peut. Le refus suit la même règle que la validation
 * (sinon un comptable pourrait refuser ce que seul le patron décide), sauf le seuil : `refus` = true ne vérifie pas le seuil.
 */
export function raisonRefusValidation(p: {
  role: string;
  userId: string;
  auteurId: string;
  montant: number | string;
  devise: string;
  seuils: SeuilsApprobation | null | undefined;
  rolesPresents: readonly string[];
  refus?: boolean;
}): string | null {
  if (!peutFaire(p.role, "VALIDER_DEPENSE", p.rolesPresents)) return MESSAGE_VALIDATION_DEPENSE_RESERVEE;
  if (p.userId === p.auteurId) return MESSAGE_PROPRE_DEMANDE;
  if (!p.refus && p.role !== "PATRON" && depasseSeuil(p.montant, p.devise, p.seuils)) return MESSAGE_SEUIL_PATRON;
  return null;
}

/** Statut d'une nouvelle dépense : demande à valider si l'hôtel a une caisse centrale, sinon payée tout de suite (petit hôtel, comme avant). */
export function statutInitialDepense(caisseCentraleActive: boolean | null | undefined): StatutDepense {
  return caisseCentraleActive ? "DEMANDEE" : "PAYEE";
}

/**
 * Département d'une dépense selon le rôle de son auteur. Réception → RECEPTION ; comptoir, restaurant, magasin → CAFETERIA ; le comptable et
 * la caisse choisissent (ils saisissent pour tout l'hôtel). Renvoie le département ou un message d'erreur.
 */
export function departementDeDepense(role: string, choisi?: string | null): { departement: "RECEPTION" | "CAFETERIA" } | { erreur: string } {
  if (role === "PATRON") return { erreur: MESSAGE_PATRON_DEPENSE };
  if (role === "RECEPTIONNISTE") return { departement: "RECEPTION" };
  if (role === "CAFETARIA" || role === "RESTAURANT" || role === "MAGASINIER") return { departement: "CAFETERIA" };
  if (role === "COMPTABLE" || role === "CAISSIER") {
    return choisi === "RECEPTION" || choisi === "CAFETERIA" ? { departement: choisi } : { erreur: MESSAGE_DEPARTEMENT_DEPENSE };
  }
  return { erreur: MESSAGE_ROLE_DEPENSE };
}

/** Rôles qui saisissent des dépenses (le patron consulte seulement). */
export const ROLES_SAISIE_DEPENSE = ["RECEPTIONNISTE", "CAFETARIA", "RESTAURANT", "MAGASINIER", "COMPTABLE", "CAISSIER"] as const;

/** Une dépense peut-elle encore être modifiée (champs) ou annulée par son département ? null = oui. */
export function raisonRefusModificationDepense(statut: string | null | undefined, annulation: boolean, payeeParLaCaisse: boolean): string | null {
  if (statut === "REFUSEE") return MESSAGE_DEPENSE_REFUSEE_FIGEE;
  // Petit hôtel : une dépense « payée » sans passage par la caisse reste modifiable et annulable, comme avant.
  if (statut === "PAYEE" && payeeParLaCaisse) return MESSAGE_DEPENSE_PAYEE_FIGEE;
  if (statut === "VALIDEE" && !annulation) return MESSAGE_DEPENSE_VALIDEE_FIGEE;
  return null;
}

/** Une dépense compte-t-elle comme argent sorti (rapports, tableau financier) ? Payée et non annulée. */
export function depenseComptee(d: { statut?: string | null; annulee?: boolean | null }): boolean {
  return !d.annulee && (d.statut ?? "PAYEE") === "PAYEE";
}

/** Rôles qui déclarent une perte (ceux qui gardent du stock). */
export function peutDeclarerPerte(role: string): boolean {
  return role === "CAFETARIA" || role === "RESTAURANT" || role === "MAGASINIER";
}

/** Valeur d'une perte, au prix d'achat s'il est connu, sinon au prix de vente (centimes en USD, francs entiers en CDF). */
export function valeurPerte(quantite: number | string, prixAchat: number | string | null | undefined, prix: number | string | null | undefined, devise: string): number {
  const pu = prixAchat !== null && prixAchat !== undefined && prixAchat !== "" && Number(prixAchat) > 0 ? Number(prixAchat) : Number(prix ?? 0);
  const v = Math.abs(Number(quantite)) * (Number.isFinite(pu) ? pu : 0);
  return devise === "CDF" ? Math.round(v) : Math.round(v * 100) / 100;
}

/** Contrôles d'une déclaration de perte (mêmes messages au serveur et sur l'appareil). */
export function raisonRefusDeclarationPerte(d: { quantite: unknown; categorie: unknown; motif: unknown }): string | null {
  const q = typeof d.quantite === "string" ? Number(d.quantite) : d.quantite;
  if (typeof q !== "number" || !Number.isFinite(q) || q <= 0 || q > 1e6) return MESSAGE_QUANTITE_PERTE;
  if (!CATEGORIES_DECLARATION_PERTE.includes(d.categorie as CategorieDeclarationPerte)) return MESSAGE_CATEGORIE_PERTE;
  const m = typeof d.motif === "string" ? d.motif.trim() : "";
  if (m.length < 3 || m.length > 300) return MESSAGE_MOTIF_PERTE;
  return null;
}

/** Une dépense telle que le livre de caisse la lit. */
export interface DepensePourLivre {
  id: string;
  statut?: string | null;
  annulee?: boolean | null;
  motif: string;
  montant: number | string;
  devise: string;
  payeeLe?: string | Date | null;
  reference?: string | null;
  /** Lot 4.3 : numéro du bon de sortie (référence du livre). */
  numeroBon?: string | null;
}

/** Les sorties du livre : les dépenses PAYÉES PAR LA CAISSE (date du paiement), non annulées. */
export function sortiesDesDepenses(depenses: readonly DepensePourLivre[]): { date: string | Date; devise: Code; sens: "SORTIE"; montant: number; libelle: string; reference: string | null }[] {
  return depenses.flatMap((d) => {
    if (d.annulee || d.statut !== "PAYEE" || !d.payeeLe || (d.devise !== "USD" && d.devise !== "CDF")) return [];
    return [{ date: d.payeeLe, devise: d.devise, sens: "SORTIE" as const, montant: Number(d.montant), libelle: d.motif, reference: d.reference ?? d.numeroBon ?? null }];
  });
}
