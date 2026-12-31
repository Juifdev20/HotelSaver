/**
 * Caisse centrale (lot 4, étape 1 — 31/12/2026) : les services versent leur argent à la caisse, qui compte et confirme ; le livre de caisse
 * (un par devise, jamais mélangés) se tient tout seul. Règles pures, partagées par le serveur et les appareils (mêmes messages).
 *
 * Un versement « attendu » naît de la fermeture d'un comptoir (les espèces que le vendeur a déclaré remettre) ; la caisse saisit ce qu'elle a
 * VRAIMENT compté. La caisse enregistre aussi les autres entrées (réception, location d'espace…) directement comme reçues.
 */
import { peutFaire } from "./organisation";

type Code = "USD" | "CDF";

export const SOURCES_VERSEMENT = ["COMPTOIR", "RECEPTION", "ESPACE", "AUTRE"] as const;
export type SourceVersement = (typeof SOURCES_VERSEMENT)[number];
export const LIBELLE_SOURCE_VERSEMENT: Record<SourceVersement, string> = {
  COMPTOIR: "Comptoir",
  RECEPTION: "Logement (réception)",
  ESPACE: "Location d'espace",
  AUTRE: "Autre entrée",
};

export const STATUTS_VERSEMENT = ["A_RECEVOIR", "RECU", "ANNULE"] as const;
export type StatutVersement = (typeof STATUTS_VERSEMENT)[number];
export const LIBELLE_STATUT_VERSEMENT: Record<StatutVersement, string> = {
  A_RECEVOIR: "À recevoir",
  RECU: "Reçu",
  ANNULE: "Annulé",
};

export const MESSAGE_CAISSE_RESERVEE = "Seule la personne qui tient la caisse (le caissier, à défaut le comptable ou le patron) peut faire cela.";
export const MESSAGE_VERSEMENT_INCONNU = "Ce versement n'existe pas.";
export const MESSAGE_VERSEMENT_DEJA_RECU = "La caisse a déjà reçu ce versement.";
export const MESSAGE_VERSEMENT_PAS_RECU = "Ce versement n'a pas encore été reçu : il n'y a rien à annuler.";
export const MESSAGE_VERSEMENT_ANNULE = "Ce versement est annulé (la journée a été rouverte).";
export const MESSAGE_MONTANT_VERSEMENT = "Les montants reçus doivent être des nombres positifs.";
export const MESSAGE_VERSEMENT_VIDE = "Indiquez au moins un montant reçu (en francs ou en dollars).";
export const MESSAGE_MOTIF_ECART_VERSEMENT = "L'argent compté ne correspond pas à l'argent annoncé : indiquez pourquoi.";
export const MESSAGE_MOTIF_ANNULATION_RECEPTION = "Indiquez pourquoi vous annulez cette réception.";
export const MESSAGE_LIBELLE_VERSEMENT = "Indiquez d'où vient cet argent (ex. « Recette logement du 31/12 »).";
export const MESSAGE_SOURCE_VERSEMENT = "Choisissez d'où vient l'argent : logement, location d'espace ou autre entrée.";
export const MESSAGE_REOUVERTURE_VERSEMENT_RECU =
  "La caisse a déjà reçu l'argent de cette journée : elle doit d'abord annuler la réception du versement (avec un motif) avant de rouvrir la journée.";

/** Tenir la caisse : le caissier ; sans caissier, le comptable ; sans comptable, le patron. Le patron garde toujours la main. */
export function peutTenirCaisse(role: string, rolesPresents: readonly string[]): boolean {
  return peutFaire(role, "TENIR_CAISSE", rolesPresents);
}

/** Voir les versements et le livre : la caisse, le comptable, le patron ; le vendeur voit ceux de son point. */
export function peutVoirCaisse(role: string): boolean {
  return ["CAISSIER", "COMPTABLE", "PATRON", "CAFETARIA", "RESTAURANT"].includes(role);
}

const arrondi = (n: number, d: Code) => (d === "CDF" ? Math.round(n) : Math.round(n * 100) / 100);
const valide = (n: unknown) => n === undefined || n === null || (typeof n === "number" && Number.isFinite(n) && n >= 0);

export interface MontantsDevises {
  USD: number;
  CDF: number;
}

/** Écart reçu − attendu, par devise (négatif = il manque de l'argent). */
export function ecartVersement(attendu: MontantsDevises, recu: MontantsDevises): MontantsDevises {
  return { USD: arrondi(recu.USD - attendu.USD, "USD"), CDF: arrondi(recu.CDF - attendu.CDF, "CDF") };
}

/** Recevoir un versement attendu : montants positifs ; motif obligatoire s'ils diffèrent de l'annonce. */
export function raisonRefusReceptionVersement(attendu: MontantsDevises, recu: { USD?: number | null; CDF?: number | null }, motif?: string | null): string | null {
  if (!valide(recu.USD) || !valide(recu.CDF)) return MESSAGE_MONTANT_VERSEMENT;
  const e = ecartVersement(attendu, { USD: recu.USD ?? 0, CDF: recu.CDF ?? 0 });
  if ((e.USD !== 0 || e.CDF !== 0) && !(motif ?? "").trim()) return MESSAGE_MOTIF_ECART_VERSEMENT;
  return null;
}

/** Une entrée enregistrée directement par la caisse (pas de fermeture derrière). */
export function raisonRefusNouveauVersement(d: { source?: string; libelle?: string | null; recuUSD?: number | null; recuCDF?: number | null }): string | null {
  if (!d.source || d.source === "COMPTOIR" || !(SOURCES_VERSEMENT as readonly string[]).includes(d.source)) return MESSAGE_SOURCE_VERSEMENT;
  if (!(d.libelle ?? "").trim()) return MESSAGE_LIBELLE_VERSEMENT;
  if (!valide(d.recuUSD) || !valide(d.recuCDF)) return MESSAGE_MONTANT_VERSEMENT;
  if (!(d.recuUSD ?? 0) && !(d.recuCDF ?? 0)) return MESSAGE_VERSEMENT_VIDE;
  return null;
}

/** Ce qu'un comptoir doit verser à la caisse après sa fermeture : les espèces qu'il a déclaré remettre (le mobile money ne passe pas par la caisse). */
export function attenduDeLaFermeture(argent: { USD: { especesRemises: number }; CDF: { especesRemises: number } }): MontantsDevises {
  return { USD: arrondi(argent.USD.especesRemises, "USD"), CDF: arrondi(argent.CDF.especesRemises, "CDF") };
}

// ------------------------------------------------------------------ Livre de caisse

/** Une ligne source du livre : une entrée ou une sortie d'argent dans UNE devise. */
export interface MouvementLivre {
  date: string | Date;
  devise: Code;
  sens: "ENTREE" | "SORTIE";
  montant: number;
  libelle: string;
  reference?: string | null;
}

export interface LigneLivre {
  /** Début du jour (Lubumbashi) en ms, pour regrouper. */
  jour: number;
  date: number | null;
  libelle: string;
  reference: string;
  entree: number | null;
  sortie: number | null;
  solde: number;
  genre: "SOLDE_A_NOUVEAU" | "MOUVEMENT" | "TOTAL_DU_JOUR";
}

const JOUR_MS = 86_400_000;
const DECALAGE_MS = 2 * 3_600_000; // Lubumbashi = UTC+2, sans heure d'été
const debutJour = (t: number) => Math.floor((t + DECALAGE_MS) / JOUR_MS) * JOUR_MS - DECALAGE_MS;

/**
 * Le livre de caisse d'UNE devise, au format du livre papier : chaque jour qui a bougé commence par « Solde à nouveau », puis ses entrées et
 * sorties (solde après chaque ligne), puis « Total du jour ». `du` / `au` (ms) bornent l'affichage ; le solde de départ tient compte de tout ce
 * qui précède `du`.
 */
export function livreDeCaisse(mouvements: readonly MouvementLivre[], devise: Code, du?: number | null, au?: number | null): { lignes: LigneLivre[]; soldeFinal: number; totalEntrees: number; totalSorties: number } {
  const siens = mouvements
    .filter((m) => m.devise === devise && Number.isFinite(Number(m.montant)) && Number(m.montant) !== 0)
    .map((m) => ({ ...m, t: new Date(m.date).getTime(), montant: arrondi(Math.abs(Number(m.montant)), devise) }))
    .sort((a, b) => a.t - b.t);
  let solde = 0;
  let totalEntrees = 0;
  let totalSorties = 0;
  const lignes: LigneLivre[] = [];
  let jourCourant: number | null = null;
  let entreesJour = 0;
  let sortiesJour = 0;
  const fermerJour = () => {
    if (jourCourant === null) return;
    lignes.push({ jour: jourCourant, date: null, libelle: "Total du jour", reference: "", entree: entreesJour, sortie: sortiesJour, solde, genre: "TOTAL_DU_JOUR" });
  };
  for (const m of siens) {
    const signe = m.sens === "ENTREE" ? 1 : -1;
    if (du !== null && du !== undefined && m.t < du) {
      solde = arrondi(solde + signe * m.montant, devise);
      continue;
    }
    if (au !== null && au !== undefined && m.t >= au) break;
    const jour = debutJour(m.t);
    if (jour !== jourCourant) {
      fermerJour();
      jourCourant = jour;
      entreesJour = 0;
      sortiesJour = 0;
      lignes.push({ jour, date: null, libelle: "Solde à nouveau", reference: "", entree: null, sortie: null, solde, genre: "SOLDE_A_NOUVEAU" });
    }
    solde = arrondi(solde + signe * m.montant, devise);
    if (signe > 0) {
      entreesJour = arrondi(entreesJour + m.montant, devise);
      totalEntrees = arrondi(totalEntrees + m.montant, devise);
    } else {
      sortiesJour = arrondi(sortiesJour + m.montant, devise);
      totalSorties = arrondi(totalSorties + m.montant, devise);
    }
    lignes.push({ jour, date: m.t, libelle: m.libelle, reference: m.reference ?? "", entree: signe > 0 ? m.montant : null, sortie: signe < 0 ? m.montant : null, solde, genre: "MOUVEMENT" });
  }
  fermerJour();
  return { lignes, soldeFinal: solde, totalEntrees, totalSorties };
}

/** Un versement tel que le livre le lit (forme commune au serveur et au miroir local : montants en texte ou en nombre). */
export interface VersementPourLivre {
  id: string;
  statut: string;
  libelle: string;
  recuLe?: string | Date | null;
  recuUSD?: number | string | null;
  recuCDF?: number | string | null;
  reference?: string | null;
  /** Lot 4.3 : numéro du bon d'entrée (référence du livre). */
  numeroBon?: string | null;
}

/** Les entrées du livre qui viennent des versements REÇUS (un versement en deux devises donne deux lignes, une par livre). */
export function mouvementsDesVersements(versements: readonly VersementPourLivre[]): MouvementLivre[] {
  return versements.flatMap((v) => {
    if (v.statut !== "RECU" || !v.recuLe) return [];
    return (["USD", "CDF"] as const).flatMap((d): MouvementLivre[] => {
      const n = Number((d === "USD" ? v.recuUSD : v.recuCDF) ?? 0);
      return n ? [{ date: v.recuLe!, devise: d, sens: "ENTREE", montant: n, libelle: v.libelle, reference: v.reference ?? v.numeroBon ?? null }] : [];
    });
  });
}
