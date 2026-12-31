/**
 * Approvisionnement (lot 2.3, 31/12/2026) : livraisons des fournisseurs, envois d'un point de vente à un autre (magasin → comptoir…) et
 * demandes des comptoirs. Règles PARTAGÉES par le serveur et le hors ligne (packages/miroir-local) : mêmes contrôles, mêmes messages.
 *
 * Le stock suit le principe du lot 2.2 : chaque variation d'un emplacement change aussi le total. Un envoi RETIRE la marchandise du point de
 * départ dès qu'il part (elle est « en route », comptée nulle part) et le point d'arrivée l'AJOUTE à la confirmation, pour la quantité
 * réellement reçue. Ce qui manque à l'arrivée est enregistré comme une perte du point d'arrivée, motif obligatoire.
 */
import { arrondiQuantite, emplacementVise, type PosteDeVente } from "./stock-emplacement";

export const STATUTS_TRANSFERT = ["ENVOYE", "RECU", "ANNULE"] as const;
export type StatutTransfert = (typeof STATUTS_TRANSFERT)[number];
export const STATUTS_DEMANDE = ["EN_ATTENTE", "SERVIE", "REFUSEE", "ANNULEE"] as const;
export type StatutDemande = (typeof STATUTS_DEMANDE)[number];
export const STATUTS_LIVRAISON = ["ENREGISTREE", "VALIDEE"] as const;
export type StatutLivraison = (typeof STATUTS_LIVRAISON)[number];

/** Au plus 200 articles par envoi, demande ou livraison (garde-fou : un document n'est jamais illimité). */
export const MAX_LIGNES_APPROVISIONNEMENT = 200;
/** Quantité maximale d'une ligne (pièces). */
export const MAX_QUANTITE_LIGNE = 1_000_000;

export const MESSAGE_AUCUNE_LIGNE = "Ajoutez au moins un article.";
export const MESSAGE_TROP_DE_LIGNES = `Un même document ne peut pas dépasser ${MAX_LIGNES_APPROVISIONNEMENT} articles.`;
export const MESSAGE_QUANTITE_LIGNE = "Chaque quantité doit être un nombre positif.";
export const MESSAGE_LIGNE_EN_DOUBLE = "Un même article apparaît deux fois : regroupez les quantités sur une seule ligne.";
export const MESSAGE_MEME_POINT = "Le point de départ et le point d'arrivée doivent être différents.";
export const MESSAGE_ENVOI_RESERVE = "Seuls le magasin, le comptable et le patron envoient du stock d'un point de vente à un autre.";
export const MESSAGE_LIVRAISON_RESERVEE = "Seuls le magasin, le comptable et le patron enregistrent une livraison de fournisseur.";
export const MESSAGE_VALIDATION_RESERVEE = "Seuls le comptable et le patron valident les prix d'une livraison.";
export const MESSAGE_LIVRAISON_DEJA_VALIDEE = "Cette livraison est déjà validée.";
export const MESSAGE_RECEPTION_AUTRE_POINT = "Seul le point de vente qui reçoit peut confirmer cet envoi.";
export const MESSAGE_TRANSFERT_DEJA_TRAITE = "Cet envoi a déjà été reçu ou annulé.";
export const MESSAGE_RECU_TROP = "La quantité reçue ne peut pas dépasser la quantité envoyée.";
export const MESSAGE_MOTIF_ECART = "Il manque des articles à l'arrivée : indiquez pourquoi (motif obligatoire).";
export const MESSAGE_MOTIF_OBLIGATOIRE = "Le motif est obligatoire.";
export const MESSAGE_DEMANDE_AUTRE_POINT = "Un vendeur ne fait de demandes que pour son propre comptoir.";
export const MESSAGE_DEMANDE_RESERVEE = "Les demandes de stock viennent des comptoirs (ou du patron et du comptable pour eux).";
export const MESSAGE_DEMANDE_DEJA_TRAITEE = "Cette demande a déjà été traitée.";
export const MESSAGE_REFUS_RESERVE = "Seuls le magasin, le comptable et le patron refusent une demande.";
export const MESSAGE_ANNULATION_DEMANDE_RESERVEE = "Seul le comptoir qui a fait la demande (ou le patron) peut l'annuler.";
export const MESSAGE_ANNULATION_ENVOI_RESERVEE = "Seuls le magasin, le comptable et le patron annulent un envoi.";
export const MESSAGE_ARTICLES_INCONNUS = "Un ou plusieurs articles sont introuvables.";
export const MESSAGE_PLATS_SANS_STOCK = "Les plats n'ont pas de stock (ils sont préparés à la commande) : ils ne s'envoient pas.";
export const MESSAGE_FOURNISSEUR_INCONNU = "Ce fournisseur n'existe pas.";
export const MESSAGE_ENVOI_INCONNU = "Cet envoi n'existe pas.";
export const MESSAGE_DEMANDE_INCONNUE = "Cette demande n'existe pas.";
/** Même texte que le refus du serveur (stock.service.ts) quand un emplacement n'a pas assez. */
export function messageStockInsuffisant(nom: string, enStock: number, demande: number): string {
  return `Stock insuffisant pour "${nom}" : ${enStock} en stock, ${demande} demandé(s).`;
}
export const MESSAGE_DEMANDE_AUTRE_DESTINATION = "Cette demande vient d'un autre point de vente : l'envoi doit partir vers lui.";

const ROLES_MAGASIN: readonly string[] = ["PATRON", "COMPTABLE", "MAGASINIER"];
const ROLES_VENDEUR: readonly string[] = ["CAFETARIA", "RESTAURANT"];

/** Envoyer du stock d'un point à un autre (et annuler un envoi pas encore reçu). */
export function peutEnvoyer(role: string): boolean {
  return ROLES_MAGASIN.includes(role);
}

/** Enregistrer une livraison de fournisseur. */
export function peutEnregistrerLivraison(role: string): boolean {
  return ROLES_MAGASIN.includes(role);
}

/** Valider les prix d'une livraison (c'est fixer le prix d'achat). */
export function peutValiderLivraison(role: string): boolean {
  return role === "PATRON" || role === "COMPTABLE";
}

/** Le point de vente où travaille un vendeur (son comptoir, ou le principal s'il n'est affecté nulle part). */
export function pointDuVendeur(poste: PosteDeVente): string | null {
  return poste.pointDeVenteId ?? poste.pointDeVentePrincipalId ?? null;
}

/** Confirmer la réception d'un envoi vers `destinationId` : le vendeur de ce point, ou le magasin, le comptable, le patron. */
export function peutRecevoir(role: string, poste: PosteDeVente, destinationId: string): boolean {
  if (ROLES_MAGASIN.includes(role)) return true;
  return ROLES_VENDEUR.includes(role) && pointDuVendeur(poste) === destinationId;
}

/** Faire une demande pour le point `pointDeVenteId` : le vendeur de ce point, ou le patron et le comptable pour lui. */
export function raisonRefusDemande(role: string, poste: PosteDeVente, pointDeVenteId: string): string | null {
  if (ROLES_VENDEUR.includes(role)) return pointDuVendeur(poste) === pointDeVenteId ? null : MESSAGE_DEMANDE_AUTRE_POINT;
  return role === "PATRON" || role === "COMPTABLE" ? null : MESSAGE_DEMANDE_RESERVEE;
}

/** Annuler une demande en attente : le comptoir qui l'a faite, le patron ou le comptable. */
export function peutAnnulerDemande(role: string, poste: PosteDeVente, pointDeVenteId: string): boolean {
  return raisonRefusDemande(role, poste, pointDeVenteId) === null;
}

/** Contrôle commun des lignes d'un document : au moins une, pas trop, quantités positives, pas deux fois le même article. */
export function raisonRefusLignes(lignes: readonly { produitId: string; quantite: number }[]): string | null {
  if (lignes.length === 0) return MESSAGE_AUCUNE_LIGNE;
  if (lignes.length > MAX_LIGNES_APPROVISIONNEMENT) return MESSAGE_TROP_DE_LIGNES;
  const vus = new Set<string>();
  for (const l of lignes) {
    const q = Number(l.quantite);
    if (!Number.isFinite(q) || q <= 0 || q > MAX_QUANTITE_LIGNE) return MESSAGE_QUANTITE_LIGNE;
    if (vus.has(l.produitId)) return MESSAGE_LIGNE_EN_DOUBLE;
    vus.add(l.produitId);
  }
  return null;
}

/**
 * Contrôle d'une réception : chaque quantité reçue entre 0 et la quantité envoyée ; s'il manque quelque chose, motif obligatoire.
 * `recues` absent pour un article = reçu en entier.
 */
export function raisonRefusReception(
  lignes: readonly { produitId: string; quantiteEnvoyee: number }[],
  recues: Readonly<Record<string, number>>,
  motif: string | null | undefined
): string | null {
  let manque = false;
  for (const l of lignes) {
    const recu = recues[l.produitId] ?? l.quantiteEnvoyee;
    if (!Number.isFinite(recu) || recu < 0) return MESSAGE_QUANTITE_LIGNE;
    if (recu > l.quantiteEnvoyee + 1e-9) return MESSAGE_RECU_TROP;
    if (recu < l.quantiteEnvoyee - 1e-9) manque = true;
  }
  if (manque && !(motif ?? "").trim()) return MESSAGE_MOTIF_ECART;
  return null;
}

/** Lignes après réception : quantité reçue posée sur chaque ligne (absente = tout reçu). */
export function lignesRecues<L extends { produitId: string; quantiteEnvoyee: number }>(
  lignes: readonly L[],
  recues: Readonly<Record<string, number>>
): (L & { quantiteRecue: number })[] {
  return lignes.map((l) => ({ ...l, quantiteRecue: arrondiQuantite(recues[l.produitId] ?? l.quantiteEnvoyee) }));
}

/** Ce qui manque à l'arrivée, article par article (seulement les articles où il manque quelque chose). */
export function manquesTransfert(lignes: readonly { produitId: string; nom?: string; quantiteEnvoyee: number; quantiteRecue?: number | null }[]) {
  return lignes
    .map((l) => ({ produitId: l.produitId, nom: l.nom ?? "", manque: arrondiQuantite(l.quantiteEnvoyee - (l.quantiteRecue ?? l.quantiteEnvoyee)) }))
    .filter((l) => l.manque > 0);
}

/**
 * Emplacement de stock d'un point de vente pour les calculs du lot 2.2 : null = comptoir principal (il n'a pas de ligne à lui).
 */
export function emplacementDuPoint(pointDeVenteId: string, pointDeVentePrincipalId: string | null | undefined): string | null {
  return emplacementVise(pointDeVenteId, { pointDeVentePrincipalId: pointDeVentePrincipalId ?? null });
}

export interface LigneValeurLivraison {
  quantite: number;
  /** Prix d'achat d'UNE pièce (dans la devise du produit) ; absent = inconnu. */
  prixAchatUnitaire?: number | string | null;
  /** Prix de vente d'une pièce. */
  prixVente: number | string;
  devise: string;
}

/**
 * Valeur d'une livraison, par devise (jamais mélangées) : ce qu'elle a coûté et le bénéfice attendu si tout est vendu au prix actuel.
 * Les lignes sans prix d'achat ne comptent ni dans le coût ni dans le bénéfice (`lignesSansPrix` les compte).
 */
export function valeurLivraison(lignes: readonly LigneValeurLivraison[]): {
  cout: Record<string, number>;
  beneficeAttendu: Record<string, number>;
  lignesSansPrix: number;
} {
  const cout: Record<string, number> = {};
  const beneficeAttendu: Record<string, number> = {};
  let lignesSansPrix = 0;
  for (const l of lignes) {
    if (l.prixAchatUnitaire === undefined || l.prixAchatUnitaire === null || l.prixAchatUnitaire === "") {
      lignesSansPrix += 1;
      continue;
    }
    const achat = Number(l.prixAchatUnitaire);
    cout[l.devise] = arrondiCentime((cout[l.devise] ?? 0) + achat * l.quantite);
    beneficeAttendu[l.devise] = arrondiCentime((beneficeAttendu[l.devise] ?? 0) + (Number(l.prixVente) - achat) * l.quantite);
  }
  return { cout, beneficeAttendu, lignesSansPrix };
}

function arrondiCentime(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Libellés pour les écrans. */
export const LIBELLE_STATUT_TRANSFERT: Record<StatutTransfert, string> = { ENVOYE: "En route", RECU: "Reçu", ANNULE: "Annulé" };
export const LIBELLE_STATUT_DEMANDE: Record<StatutDemande, string> = { EN_ATTENTE: "En attente", SERVIE: "Servie", REFUSEE: "Refusée", ANNULEE: "Annulée" };
export const LIBELLE_STATUT_LIVRAISON: Record<StatutLivraison, string> = { ENREGISTREE: "Prix à valider", VALIDEE: "Validée" };
