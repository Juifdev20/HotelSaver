/**
 * Lot 4.4 (01/01/2027) : clôture de la caisse centrale et tableau financier.
 *
 * Clôture (une par jour de Lubumbashi) : l'attendu est le solde du livre de caisse à l'instant de la clôture (toutes les entrées reçues −
 * toutes les sorties payées + les écarts des clôtures d'avant) ; la caisse compte ; l'écart (motif obligatoire) devient une ligne du livre,
 * pour que le solde du livre reste égal à l'argent réellement dans la caisse.
 *
 * Tableau financier : les quatre sources d'entrée (comptoirs, restaurant, logement, espaces) et les autres entrées, les dépenses par
 * département, le résultat — en dollars et en francs, jamais mélangés. Calculé sur l'appareil, à partir de ce que la caisse a reçu et payé.
 */
import { livreDeCaisse, type MontantsDevises, type MouvementLivre } from "./caisse-centrale";

type Code = "USD" | "CDF";
const arrondi = (n: number, d: Code) => (d === "CDF" ? Math.round(n) : Math.round(n * 100) / 100);
const DECALAGE_MS = 2 * 3_600_000;

export const MESSAGE_CLOTURE_DEJA_FAITE = "La caisse est déjà clôturée pour ce jour.";
export const MESSAGE_COMPTE_CLOTURE = "Indiquez l'argent compté dans la caisse, en francs et en dollars (0 s'il n'y en a pas).";
export const MESSAGE_MOTIF_ECART_CLOTURE = "L'argent compté ne correspond pas au solde du livre de caisse : indiquez pourquoi.";

/** « AAAA-MM-JJ » à Lubumbashi. */
export function jourDeLubumbashi(t: Date | string | number): string {
  return new Date(new Date(t).getTime() + DECALAGE_MS).toISOString().slice(0, 10);
}

export interface ClotureCaissePourLivre {
  jour: string;
  le: string | Date;
  ecartUSD: number | string;
  ecartCDF: number | string;
  motif?: string | null;
}

/** L'écart d'une clôture devient une ligne du livre : un surplus entre, un manque sort. */
export function mouvementsDesClotures(clotures: readonly ClotureCaissePourLivre[]): MouvementLivre[] {
  return clotures.flatMap((c) =>
    (["USD", "CDF"] as const).flatMap((d): MouvementLivre[] => {
      const e = Number((d === "USD" ? c.ecartUSD : c.ecartCDF) ?? 0);
      if (!e) return [];
      const [a, m, j] = c.jour.split("-");
      return [{ date: c.le, devise: d, sens: e > 0 ? "ENTREE" : "SORTIE", montant: Math.abs(e), libelle: `Écart de clôture${c.motif ? ` (${c.motif})` : ""}`, reference: `Clôture ${j}/${m}/${a}` }];
    }),
  );
}

/** Ce qu'il doit y avoir dans la caisse à l'instant `le` : le solde du livre, par devise. */
export function attenduDeLaCaisse(mouvements: readonly MouvementLivre[], le: Date | string | number): MontantsDevises {
  const t = new Date(le).getTime();
  const avant = mouvements.filter((m) => new Date(m.date).getTime() <= t);
  return { USD: livreDeCaisse(avant, "USD").soldeFinal, CDF: livreDeCaisse(avant, "CDF").soldeFinal };
}

export function ecartCloture(attendu: MontantsDevises, compte: MontantsDevises): MontantsDevises {
  return { USD: arrondi(compte.USD - attendu.USD, "USD"), CDF: arrondi(compte.CDF - attendu.CDF, "CDF") };
}

/** Les deux montants comptés sont obligatoires (0 permis) ; un écart exige un motif. */
export function raisonRefusCloture(attendu: MontantsDevises, compte: { USD?: number | null; CDF?: number | null }, motif?: string | null): string | null {
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!ok(compte.USD) || !ok(compte.CDF)) return MESSAGE_COMPTE_CLOTURE;
  const e = ecartCloture(attendu, { USD: compte.USD!, CDF: compte.CDF! });
  if ((e.USD || e.CDF) && (motif ?? "").trim().length < 3) return MESSAGE_MOTIF_ECART_CLOTURE;
  return null;
}

// ─────────────────────────────────────────────────────────── Tableau financier

export const SOURCES_FINANCIERES = ["COMPTOIRS", "RESTAURANT", "LOGEMENT", "ESPACES", "AUTRE"] as const;
export type SourceFinanciere = (typeof SOURCES_FINANCIERES)[number];
export const LIBELLE_SOURCE_FINANCIERE: Record<SourceFinanciere, string> = {
  COMPTOIRS: "Comptoirs",
  RESTAURANT: "Restaurant",
  LOGEMENT: "Logement",
  ESPACES: "Location d'espaces",
  AUTRE: "Autres entrées",
};
export const LIBELLE_DEPARTEMENT: Record<string, string> = { CAFETERIA: "Cafétaria, comptoirs et magasin", RECEPTION: "Réception et logement" };

export interface LigneFinanciere {
  cle: string;
  libelle: string;
  USD: number;
  CDF: number;
}

export interface TableauFinancier {
  entrees: LigneFinanciere[];
  /** Détail des comptoirs et du restaurant, point par point. */
  parPoint: LigneFinanciere[];
  sorties: LigneFinanciere[];
  totalEntrees: MontantsDevises;
  totalSorties: MontantsDevises;
  /** Entrées − sorties, par devise. */
  resultat: MontantsDevises;
}

interface VersementPourTableau {
  statut: string;
  source: string;
  pointDeVenteId?: string | null;
  libelle: string;
  recuLe?: string | Date | null;
  recuUSD?: number | string | null;
  recuCDF?: number | string | null;
}
interface DepensePourTableau {
  statut?: string | null;
  annulee?: boolean | null;
  departement: string;
  pointDeVenteId?: string | null;
  montant: number | string;
  devise: string;
  payeeLe?: string | Date | null;
}

/**
 * Entrées = argent REÇU par la caisse dans la période (date de réception) ; sorties = dépenses PAYÉES par la caisse (date du paiement).
 * `pointDeVenteId` : ne garder qu'un comptoir (ses versements et ses dépenses).
 */
export function tableauFinancier(p: {
  versements: readonly VersementPourTableau[];
  depenses: readonly DepensePourTableau[];
  pointsDeVente: readonly { id: string; nom: string; type?: string | null }[];
  du: number;
  au: number;
  pointDeVenteId?: string | null;
}): TableauFinancier {
  const dans = (d: string | Date | null | undefined) => {
    if (!d) return false;
    const t = new Date(d).getTime();
    return t >= p.du && t < p.au;
  };
  const points = new Map(p.pointsDeVente.map((x) => [x.id, x]));
  const entrees = new Map<string, LigneFinanciere>(SOURCES_FINANCIERES.map((s) => [s, { cle: s, libelle: LIBELLE_SOURCE_FINANCIERE[s], USD: 0, CDF: 0 }]));
  const parPoint = new Map<string, LigneFinanciere>();
  const sorties = new Map<string, LigneFinanciere>();
  const ajouter = (l: LigneFinanciere, usd: number, cdf: number) => {
    l.USD = arrondi(l.USD + usd, "USD");
    l.CDF = arrondi(l.CDF + cdf, "CDF");
  };

  for (const v of p.versements) {
    if (v.statut !== "RECU" || !dans(v.recuLe)) continue;
    if (p.pointDeVenteId && v.pointDeVenteId !== p.pointDeVenteId) continue;
    const usd = Number(v.recuUSD ?? 0);
    const cdf = Number(v.recuCDF ?? 0);
    const point = v.pointDeVenteId ? points.get(v.pointDeVenteId) : undefined;
    const source: SourceFinanciere =
      v.source === "COMPTOIR" ? (point?.type === "RESTAURANT" ? "RESTAURANT" : "COMPTOIRS") : v.source === "RECEPTION" ? "LOGEMENT" : v.source === "ESPACE" ? "ESPACES" : "AUTRE";
    ajouter(entrees.get(source)!, usd, cdf);
    if (v.source === "COMPTOIR") {
      const cle = v.pointDeVenteId ?? "?";
      if (!parPoint.has(cle)) parPoint.set(cle, { cle, libelle: point?.nom ?? v.libelle.replace(/^Recette\s+/, ""), USD: 0, CDF: 0 });
      ajouter(parPoint.get(cle)!, usd, cdf);
    }
  }
  for (const d of p.depenses) {
    if (d.statut !== "PAYEE" || d.annulee || !dans(d.payeeLe)) continue;
    if (p.pointDeVenteId && d.pointDeVenteId !== p.pointDeVenteId) continue;
    const point = d.pointDeVenteId ? points.get(d.pointDeVenteId) : undefined;
    const cle = point ? `PDV:${point.id}` : d.departement;
    if (!sorties.has(cle)) sorties.set(cle, { cle, libelle: point ? point.nom : (LIBELLE_DEPARTEMENT[d.departement] ?? d.departement), USD: 0, CDF: 0 });
    const n = Number(d.montant);
    ajouter(sorties.get(cle)!, d.devise === "USD" ? n : 0, d.devise === "USD" ? 0 : n);
  }

  const somme = (lignes: LigneFinanciere[]) => ({ USD: arrondi(lignes.reduce((s, l) => s + l.USD, 0), "USD"), CDF: arrondi(lignes.reduce((s, l) => s + l.CDF, 0), "CDF") });
  const lignesEntrees = [...entrees.values()];
  const lignesSorties = [...sorties.values()].sort((a, b) => a.libelle.localeCompare(b.libelle, "fr"));
  const totalEntrees = somme(lignesEntrees);
  const totalSorties = somme(lignesSorties);
  return {
    entrees: lignesEntrees,
    parPoint: [...parPoint.values()].sort((a, b) => a.libelle.localeCompare(b.libelle, "fr")),
    sorties: lignesSorties,
    totalEntrees,
    totalSorties,
    resultat: { USD: arrondi(totalEntrees.USD - totalSorties.USD, "USD"), CDF: arrondi(totalEntrees.CDF - totalSorties.CDF, "CDF") },
  };
}

/** Le tableau en lignes (Excel, impression) : une colonne par devise. */
export function lignesDuTableauFinancier(t: TableauFinancier): { lignes: (string | number)[][]; fortes: number[] } {
  const lignes: (string | number)[][] = [];
  const fortes: number[] = [];
  const titre = (s: string) => {
    fortes.push(lignes.length);
    lignes.push([s, "Francs (FC)", "Dollars ($)"]);
  };
  const total = (s: string, m: MontantsDevises) => {
    fortes.push(lignes.length);
    lignes.push([s, m.CDF, m.USD]);
  };
  titre("Entrées");
  for (const l of t.entrees) lignes.push([l.libelle, l.CDF, l.USD]);
  total("Total des entrées", t.totalEntrees);
  if (t.parPoint.length) {
    lignes.push([]);
    titre("Détail des comptoirs et du restaurant");
    for (const l of t.parPoint) lignes.push([l.libelle, l.CDF, l.USD]);
  }
  lignes.push([]);
  titre("Dépenses par département");
  for (const l of t.sorties) lignes.push([l.libelle, l.CDF, l.USD]);
  total("Total des dépenses", t.totalSorties);
  lignes.push([]);
  total("Résultat (entrées − dépenses)", t.resultat);
  return { lignes, fortes };
}
