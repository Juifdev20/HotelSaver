/**
 * Suivi en direct des comptoirs (lot 3, étape 2 — 31/12/2026). Le comptable et le patron voient, avant la fermeture, ce que chaque point de
 * vente a déjà vendu et encaissé dans sa journée en cours, et l'évolution sur plusieurs jours. Calcul pur, sur l'appareil (ventes du miroir
 * local) : rien de plus à faire pour le serveur.
 */
import type { ArgentFermeture } from "@hotel-chicago/types";
import { argentDeLaJournee, dansLaJournee, debutPremiereJournee, type RecuPourFermeture } from "./fermeture-journee";
import { bornesDuJour } from "./sejours-du-jour";

export interface VentePourSuivi extends RecuPourFermeture {
  pointDeVenteId?: string | null;
  fermetureId?: string | null;
  createdAt: string | Date;
}

export interface FermeturePourSuivi {
  pointDeVenteId: string;
  fin: string | Date;
  statut: string;
}

export interface PointPourSuivi {
  id: string;
  nom: string;
  type?: string;
  actif?: boolean;
}

export interface SuiviComptoir {
  pointDeVenteId: string;
  nom: string;
  /** Début de la journée en cours : la fin de la dernière fermeture, sinon le début du jour. */
  debut: number;
  argent: ArgentFermeture;
  /** Heure (ms) du dernier reçu de la journée en cours, null s'il n'y en a pas. */
  derniereVente: number | null;
  /** Heure (ms) de la dernière fermeture du point (toutes dates), null s'il n'a jamais fermé. */
  derniereFermeture: number | null;
}

export interface JourDeVentes {
  /** Début du jour (heure de Lubumbashi), en ms. */
  debut: number;
  /** Total des reçus du jour, par devise (jamais additionnées). */
  USD: number;
  CDF: number;
  nombreRecus: number;
}

const ms = (d: string | Date) => new Date(d).getTime();
/** Une vente sans point (petits hôtels, ventes d'avant le lot 2) appartient au point principal. */
const pointDe = (v: VentePourSuivi, principalId: string | null) => v.pointDeVenteId ?? principalId;

/**
 * La journée en cours de chaque point de vente (les magasins et les points désactivés sont laissés de côté), dans l'ordre des points donnés.
 * Les reçus annulés sont exclus, comme à la fermeture.
 */
export function suiviEnDirect(
  points: readonly PointPourSuivi[],
  ventes: readonly VentePourSuivi[],
  fermetures: readonly FermeturePourSuivi[],
  principalId: string | null,
  maintenant: Date = new Date(),
): SuiviComptoir[] {
  const premierDebut = debutPremiereJournee(maintenant);
  return points
    .filter((p) => p.actif !== false && p.type !== "MAGASIN")
    .map((p) => {
      const fermees = fermetures.filter((f) => f.pointDeVenteId === p.id && f.statut === "FERMEE");
      const derniere = fermees.reduce<number | null>((max, f) => (max === null || ms(f.fin) > max ? ms(f.fin) : max), null);
      const debut = derniere ?? premierDebut.getTime();
      const duJour = ventes.filter((v) => pointDe(v, principalId) === p.id && dansLaJournee(v, new Date(debut)));
      const valides = duJour.filter((v) => !v.annuleLe);
      return {
        pointDeVenteId: p.id,
        nom: p.nom,
        debut,
        argent: argentDeLaJournee(duJour, [], {}),
        derniereVente: valides.reduce<number | null>((max, v) => (max === null || ms(v.createdAt) > max ? ms(v.createdAt) : max), null),
        derniereFermeture: derniere,
      };
    });
}

/** Le total de tous les points, par devise (pour la ligne « Tous les comptoirs »). */
export function totalDuSuivi(suivi: readonly SuiviComptoir[]): { USD: number; CDF: number; nombreRecus: number; especesUSD: number; especesCDF: number } {
  return suivi.reduce(
    (t, s) => ({
      USD: t.USD + s.argent.USD.ventes,
      CDF: t.CDF + s.argent.CDF.ventes,
      nombreRecus: t.nombreRecus + s.argent.nombreRecus,
      especesUSD: t.especesUSD + s.argent.USD.especes,
      especesCDF: t.especesCDF + s.argent.CDF.especes,
    }),
    { USD: 0, CDF: 0, nombreRecus: 0, especesUSD: 0, especesCDF: 0 },
  );
}

/**
 * Les ventes des `jours` derniers jours (aujourd'hui compris, du plus ancien au plus récent), par jour du calendrier de Lubumbashi. Un jour
 * sans vente vaut 0 (il apparaît quand même : un trou dans le graphique est une information). `pointDeVenteId` absent = tous les points.
 */
export function ventesParJour(
  ventes: readonly VentePourSuivi[],
  jours: number,
  principalId: string | null,
  pointDeVenteId?: string | null,
  maintenant: Date = new Date(),
): JourDeVentes[] {
  const { debut: aujourdhui } = bornesDuJour(maintenant);
  const JOUR = 86_400_000;
  const n = Math.max(1, Math.min(Math.floor(jours), 366));
  const premier = aujourdhui - (n - 1) * JOUR;
  const resultat: JourDeVentes[] = Array.from({ length: n }, (_, i) => ({ debut: premier + i * JOUR, USD: 0, CDF: 0, nombreRecus: 0 }));
  for (const v of ventes) {
    if (v.annuleLe) continue;
    if (pointDeVenteId && pointDe(v, principalId) !== pointDeVenteId) continue;
    const i = Math.floor((bornesDuJour(new Date(v.createdAt)).debut - premier) / JOUR);
    if (i < 0 || i >= n) continue;
    resultat[i].USD += Number(v.montantTotalUSD ?? 0);
    resultat[i].CDF += Number(v.montantTotalCDF ?? 0);
    resultat[i].nombreRecus += 1;
  }
  for (const j of resultat) {
    j.USD = Math.round(j.USD * 100) / 100;
    j.CDF = Math.round(j.CDF);
  }
  return resultat;
}

/** Moyenne des jours passés (aujourd'hui exclu, journée pas finie) pour une devise : repère « d'habitude » du suivi. */
export function moyenneDesJoursPasses(jours: readonly JourDeVentes[], devise: "USD" | "CDF"): number {
  const passes = jours.slice(0, -1);
  if (passes.length === 0) return 0;
  const m = passes.reduce((s, j) => s + j[devise], 0) / passes.length;
  return devise === "CDF" ? Math.round(m) : Math.round(m * 100) / 100;
}
