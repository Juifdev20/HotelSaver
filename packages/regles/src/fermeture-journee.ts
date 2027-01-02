/**
 * Fermeture de la journée d'un point de vente (lot 3, 31/12/2026) : le pointage automatique remplace le comptage du comptable chaque matin.
 *
 * La fiche reprend les colonnes du papier de l'hôtel : SI (stock initial), entrée, ST (= SI + entrée), vente, moisie, casse, SF (stock final),
 * et la valeur de la vente. Le stock final ATTENDU est celui que l'application connaît ; le vendeur compte, déclare la moisie et la casse, et
 * ce qui reste d'écart est un MANQUANT, compté dans le « dû » au prix de vente (comme sur le papier, où la vente se déduisait du comptage).
 *
 * Argent, par devise (jamais additionnées) : dû = espèces encaissées + mobile money + manquants ; remis = espèces remises + mobile money ;
 * différence = remis − dû, motif obligatoire si elle n'est pas nulle. Ce qui est mis sur la note d'une chambre n'est pas dû au comptoir.
 *
 * Règles PARTAGÉES : l'appareil calcule la fiche (hors ligne, à 1 h du matin), le serveur la refait à la synchronisation avec ses propres
 * données et c'est sa version qui fait foi.
 */
import { arrondiQuantite } from "./stock-emplacement";
import { bornesDuJour } from "./sejours-du-jour";
import { pointDuVendeur } from "./approvisionnement";
import type { PosteDeVente } from "./stock-emplacement";
import type { ArgentFermeture, LigneFermeture } from "@hotel-chicago/types";

export const CATEGORIES_PERTE = ["MOISIE", "CASSE"] as const;
export type CategoriePerte = (typeof CATEGORIES_PERTE)[number];
export const LIBELLE_CATEGORIE_PERTE: Record<CategoriePerte, string> = { MOISIE: "Moisie (abîmé, périmé)", CASSE: "Casse" };
export const LIBELLE_STATUT_FERMETURE: Record<"FERMEE" | "ROUVERTE", string> = { FERMEE: "Fermée", ROUVERTE: "Rouverte" };

/** Ce qu'une fermeture crée dans le journal du stock (voir aussi TYPE_TRANSFERT côté serveur). Signé comme un ajustement. */
export const TYPE_COMPTAGE = "COMPTAGE";

export const MESSAGE_FERMETURE_RESERVEE = "Seuls le vendeur du point de vente, le comptable et le patron peuvent fermer la journée.";
export const MESSAGE_FERMETURE_AUTRE_POINT = "Vous ne pouvez fermer que la journée de votre point de vente.";
export const MESSAGE_REOUVERTURE_RESERVEE = "Seuls le comptable et le patron peuvent rouvrir une journée fermée.";
export const MESSAGE_MOTIF_REOUVERTURE = "Indiquez pourquoi vous rouvrez cette journée.";
export const MESSAGE_FERMETURE_DEJA_ROUVERTE = "Cette journée a déjà été rouverte.";
export const MESSAGE_FERMETURE_PAS_DERNIERE = "Seule la dernière fermeture de ce point de vente peut être rouverte.";
export const MESSAGE_FERMETURE_INCONNUE = "Fermeture introuvable.";
export const MESSAGE_MOTIF_DIFFERENCE = "Il y a une différence entre l'argent remis et l'argent dû : indiquez pourquoi.";
export const MESSAGE_COMPTAGE_INVALIDE = "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives.";
export const MESSAGE_ARGENT_INVALIDE = "Les espèces remises ne peuvent pas être négatives.";
export const MESSAGE_POINT_FERMETURE_INCONNU = "Point de vente introuvable.";

export function messageComptesOuverts(tables: readonly string[]): string {
  const liste = tables.slice(0, 5).join(", ") + (tables.length > 5 ? "…" : "");
  return `Encaissez ou annulez d'abord les comptes encore ouverts à ce point de vente : ${liste}.`;
}

const ROLES_VENDEUR = ["CAFETARIA", "RESTAURANT"];

/** Fermer la journée du point `pointDeVenteId` : son vendeur, ou le comptable et le patron (pour un vendeur absent). */
export function raisonRefusFermeture(role: string, poste: PosteDeVente, pointDeVenteId: string): string | null {
  if (ROLES_VENDEUR.includes(role)) return pointDuVendeur(poste) === pointDeVenteId ? null : MESSAGE_FERMETURE_AUTRE_POINT;
  return role === "PATRON" || role === "COMPTABLE" ? null : MESSAGE_FERMETURE_RESERVEE;
}

export function peutRouvrirFermeture(role: string): boolean {
  return role === "PATRON" || role === "COMPTABLE";
}

/** Voir les fermetures : le vendeur (les siennes), le comptable, le caissier et le patron. */
export function peutVoirFermetures(role: string): boolean {
  return [...ROLES_VENDEUR, "PATRON", "COMPTABLE", "CAISSIER"].includes(role);
}

// ------------------------------------------------------------------ Pointage

export interface ProduitPointage {
  id: string;
  nom: string;
  prix: number | string;
  devise: "USD" | "CDF";
}

export interface MouvementPointage {
  produitId: string;
  type: string;
  quantite: number | string;
  categorie?: string | null;
}

/**
 * Fiche article par article d'une journée, AVANT le comptage. `stockFinal` = stock actuel de chaque produit au point (ce que l'application
 * connaît), `mouvements` = ceux de la journée à ce point. Le SI se déduit : SF − ce qui est entré + ce qui est sorti. Une ligne n'apparaît que
 * si l'article a bougé ou s'il en reste.
 */
export function pointageDuJour(
  produits: readonly ProduitPointage[],
  stockFinal: (produitId: string) => number,
  mouvements: readonly MouvementPointage[],
): Omit<LigneFermeture, "sfCompte" | "ecart">[] {
  const parProduit = new Map<string, MouvementPointage[]>();
  for (const m of mouvements) {
    const l = parProduit.get(m.produitId) ?? [];
    l.push(m);
    parProduit.set(m.produitId, l);
  }
  const lignes = [];
  for (const p of produits) {
    const mvts = parProduit.get(p.id) ?? [];
    const sf = arrondiQuantite(stockFinal(p.id));
    if (mvts.length === 0 && sf === 0) continue;
    let entree = 0, envoye = 0, vente = 0, moisie = 0, casse = 0, autresPertes = 0, ajustement = 0;
    for (const m of mvts) {
      const q = Number(m.quantite);
      switch (m.type) {
        case "ENTREE": entree += Math.abs(q); break;
        case "TRANSFERT": if (q > 0) entree += q; else envoye += -q; break;
        case "SORTIE_VENTE": vente += Math.abs(q); break;
        case "RETOUR_VENTE": vente -= Math.abs(q); break;
        case "PERTE":
          if (m.categorie === "MOISIE") moisie += Math.abs(q);
          else if (m.categorie === "CASSE") casse += Math.abs(q);
          else autresPertes += Math.abs(q);
          break;
        default: ajustement += q; // AJUSTEMENT, COMPTAGE : signés
      }
    }
    const si = arrondiQuantite(sf - entree + envoye + vente + moisie + casse + autresPertes - ajustement);
    const prix = Number(p.prix);
    lignes.push({
      produitId: p.id,
      nom: p.nom,
      prix,
      devise: p.devise,
      si,
      entree: arrondiQuantite(entree),
      st: arrondiQuantite(si + entree),
      vente: arrondiQuantite(vente),
      envoye: arrondiQuantite(envoye),
      moisie: arrondiQuantite(moisie),
      casse: arrondiQuantite(casse),
      autresPertes: arrondiQuantite(autresPertes),
      ajustement: arrondiQuantite(ajustement),
      sfAttendu: sf,
      valeurVente: centimes(vente * prix),
    });
  }
  return lignes.sort((a, b) => a.nom.localeCompare(b.nom));
}

export interface ComptageArticle {
  produitId: string;
  /** Quantité comptée. Absente = le vendeur confirme le stock attendu (moins la moisie et la casse qu'il déclare). */
  compte?: number | null;
  moisie?: number | null;
  casse?: number | null;
}

/** Message si un comptage est impossible (quantité négative), sinon null. */
export function raisonRefusComptage(comptages: readonly ComptageArticle[]): string | null {
  for (const c of comptages) {
    for (const v of [c.compte, c.moisie, c.casse]) if (v !== undefined && v !== null && (!Number.isFinite(Number(v)) || Number(v) < 0)) return MESSAGE_COMPTAGE_INVALIDE;
  }
  return null;
}

/**
 * Applique le comptage du vendeur : la moisie et la casse déclarées s'ajoutent à leurs colonnes, le SF devient le compté, et l'écart restant
 * (compté − attendu après moisie et casse) est inexpliqué. Renvoie aussi ce que la fermeture doit écrire dans le stock.
 */
export function appliquerComptage(
  lignes: readonly Omit<LigneFermeture, "sfCompte" | "ecart">[],
  comptages: readonly ComptageArticle[],
): {
  lignes: LigneFermeture[];
  /** À écrire au stock du point : pertes catégorisées puis correction de comptage (signée). */
  corrections: { produitId: string; moisie: number; casse: number; ecart: number }[];
} {
  const parProduit = new Map(comptages.map((c) => [c.produitId, c]));
  const corrections: { produitId: string; moisie: number; casse: number; ecart: number }[] = [];
  const resultat = lignes.map((l) => {
    const c = parProduit.get(l.produitId);
    const moisie = arrondiQuantite(Number(c?.moisie ?? 0));
    const casse = arrondiQuantite(Number(c?.casse ?? 0));
    const apresPertes = arrondiQuantite(l.sfAttendu - moisie - casse);
    const sfCompte = c?.compte === undefined || c?.compte === null ? apresPertes : arrondiQuantite(Number(c.compte));
    const ecart = arrondiQuantite(sfCompte - apresPertes);
    if (moisie || casse || ecart) corrections.push({ produitId: l.produitId, moisie, casse, ecart });
    return { ...l, moisie: arrondiQuantite(l.moisie + moisie), casse: arrondiQuantite(l.casse + casse), sfCompte, ecart };
  });
  return { lignes: resultat, corrections };
}

// ------------------------------------------------------------------ Argent

/** Lot 5.2 : un paiement de crédit reçu pendant la journée. */
export interface PaiementCreditPourFermeture {
  modePaiement: string;
  montantUSD: number | string;
  montantCDF: number | string;
}

export interface RecuPourFermeture {
  modePaiement: string;
  montantTotalUSD: number | string;
  montantTotalCDF: number | string;
  deviseRegleeParClient?: string | null;
  montantRegleParClient?: number | string | null;
  deviseMonnaieRendue?: string | null;
  montantMonnaieRendue?: number | string | null;
  annuleLe?: string | Date | null;
}

type Devise = "USD" | "CDF";
const DEVISES: Devise[] = ["USD", "CDF"];

function centimes(n: number): number {
  return Math.round(n * 100) / 100;
}
function arrondiDevise(n: number, d: Devise): number {
  return d === "CDF" ? Math.round(n) : centimes(n);
}

/**
 * L'argent de la journée. Espèces : ce que le client a VRAIMENT donné dans chaque devise, moins la monnaie rendue (paiement croisé : une note
 * en dollars payée en francs met des francs dans la caisse). Un reçu annulé ne compte pas.
 */
export function argentDeLaJournee(
  recus: readonly RecuPourFermeture[],
  lignes: readonly Pick<LigneFermeture, "ecart" | "prix" | "devise">[],
  especesRemises: Partial<Record<Devise, number>>,
  paiementsCredits: readonly PaiementCreditPourFermeture[] = [],
): ArgentFermeture {
  const vide = () => ({ ventes: 0, especes: 0, mobileMoney: 0, chambres: 0, credits: 0, recouvrements: 0, manquants: 0, du: 0, especesRemises: 0, remis: 0, difference: 0 });
  const a = { USD: vide(), CDF: vide() };
  let nombreRecus = 0;
  for (const r of recus) {
    if (r.annuleLe) continue;
    nombreRecus += 1;
    const total: Record<Devise, number> = { USD: Number(r.montantTotalUSD ?? 0), CDF: Number(r.montantTotalCDF ?? 0) };
    for (const d of DEVISES) a[d].ventes += total[d];
    if (r.modePaiement === "MOBILE_MONEY") for (const d of DEVISES) a[d].mobileMoney += total[d];
    else if (r.modePaiement === "FACTURE_CHAMBRE") for (const d of DEVISES) a[d].chambres += total[d];
    // Lot 5 : vendu à crédit — compté dans les ventes, pas dans l'argent à remettre.
    else if (r.modePaiement === "CREDIT") for (const d of DEVISES) a[d].credits += total[d];
    else if (r.deviseRegleeParClient && r.montantRegleParClient !== null && r.montantRegleParClient !== undefined) {
      a[r.deviseRegleeParClient as Devise].especes += Number(r.montantRegleParClient);
      if (r.deviseMonnaieRendue && r.montantMonnaieRendue) a[r.deviseMonnaieRendue as Devise].especes -= Number(r.montantMonnaieRendue);
    } else for (const d of DEVISES) a[d].especes += total[d];
  }
  // Lot 5.2 : un crédit payé aujourd'hui entre dans l'argent d'aujourd'hui (espèces ou Mobile Money), pas dans les ventes.
  for (const p of paiementsCredits) {
    const m: Record<Devise, number> = { USD: Number(p.montantUSD ?? 0), CDF: Number(p.montantCDF ?? 0) };
    for (const d of DEVISES) {
      a[d].recouvrements += m[d];
      if (p.modePaiement === "MOBILE_MONEY") a[d].mobileMoney += m[d];
      else a[d].especes += m[d];
    }
  }
  return completerArgent({ ...a, nombreRecus }, lignes, especesRemises);
}

/**
 * Ajoute à l'argent encaissé les manquants du comptage et les espèces remises : dû, remis, différence. Sert aussi à l'écran, qui recalcule à
 * chaque chiffre saisi sans relire les reçus.
 */
export function completerArgent(
  base: ArgentFermeture,
  lignes: readonly Pick<LigneFermeture, "ecart" | "prix" | "devise">[],
  especesRemises: Partial<Record<Devise, number>>,
): ArgentFermeture {
  const resultat = { USD: { ...base.USD, manquants: 0 }, CDF: { ...base.CDF, manquants: 0 }, nombreRecus: base.nombreRecus };
  for (const l of lignes) if (l.ecart < 0) resultat[l.devise].manquants += -l.ecart * l.prix;
  for (const d of DEVISES) {
    const x = resultat[d];
    for (const k of ["ventes", "especes", "mobileMoney", "chambres", "credits", "recouvrements", "manquants"] as const) x[k] = arrondiDevise(x[k] ?? 0, d);
    x.du = arrondiDevise(x.especes + x.mobileMoney + x.manquants, d);
    x.especesRemises = arrondiDevise(Math.max(0, Number(especesRemises[d] ?? 0) || 0), d);
    x.remis = arrondiDevise(x.especesRemises + x.mobileMoney, d);
    x.difference = arrondiDevise(x.remis - x.du, d);
  }
  return resultat;
}

/** Une différence non nulle dans au moins une devise. */
export function aUneDifference(argent: Pick<ArgentFermeture, "USD" | "CDF">): boolean {
  return argent.USD.difference !== 0 || argent.CDF.difference !== 0;
}

/** Contrôles de la fiche complète, dans l'ordre où le vendeur les voit. */
export function raisonRefusArgent(argent: Pick<ArgentFermeture, "USD" | "CDF">, especesRemises: Partial<Record<Devise, number>>, motif?: string | null): string | null {
  for (const d of DEVISES) {
    const v = especesRemises[d];
    if (v !== undefined && v !== null && (!Number.isFinite(Number(v)) || Number(v) < 0)) return MESSAGE_ARGENT_INVALIDE;
  }
  if (aUneDifference(argent) && !(motif ?? "").trim()) return MESSAGE_MOTIF_DIFFERENCE;
  return null;
}

/** Les lignes de la journée de ce point : celles qui ne sont dans aucune fermeture, et (sur l'appareil) d'après la fin de la dernière. */
export function dansLaJournee<T extends { fermetureId?: string | null; createdAt?: string | Date | null }>(element: T, finDerniere: string | Date | null): boolean {
  if (element.fermetureId) return false;
  if (!finDerniere || !element.createdAt) return true;
  return new Date(element.createdAt).getTime() > new Date(finDerniere).getTime();
}

/** Une journée qui finit avant 6 h du matin appartient à la veille (un comptoir ferme souvent après minuit). */
const HEURES_FIN_DE_NUIT = 6;

/**
 * Début de la PREMIÈRE journée d'un point qui n'a jamais été fermé : le début du jour (Lubumbashi), ou de la veille avant 6 h. Les ventes et
 * mouvements plus anciens (avant l'arrivée de la fermeture de journée) ne sont pas comptés, mais la première fermeture les marque quand même.
 */
export function debutPremiereJournee(maintenant: Date): Date {
  return new Date(bornesDuJour(new Date(maintenant.getTime() - HEURES_FIN_DE_NUIT * 3_600_000)).debut);
}
