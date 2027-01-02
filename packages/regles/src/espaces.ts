/**
 * Location d'espaces (lot 7 « grands hôtels », 03/01/2027) : catalogue des salles, grille de tarifs et prix d'une location.
 *
 * Rien n'est écrit dans le code pour un hôtel précis : chaque hôtel crée ses espaces (salle A, terrasse…), ses types d'activité (mariage,
 * réunion…), ses options payantes (sonorisation…) et, pour chaque espace et chaque activité, un prix avec sa FAÇON DE CALCULER. Ce fichier ne
 * fournit que ces façons de calculer : UNE seule version pour l'API et les applications (calculable hors ligne).
 */

import { arrondir } from "./encaissement";

/** Façons de calculer le prix d'une location. */
export const MODES_TARIF = ["FORFAIT", "HEURE", "DEMI_JOURNEE", "JOURNEE", "INVITE"] as const;
export type ModeTarif = (typeof MODES_TARIF)[number];

/** Une demi-journée = 4 heures ; une journée = 24 heures (une soirée de 18 h à 2 h compte pour une journée). */
export const HEURES_DEMI_JOURNEE = 4;
export const HEURES_JOURNEE = 24;

export const LIBELLE_MODE_TARIF: Record<ModeTarif, string> = {
  FORFAIT: "Forfait (prix fixe)",
  HEURE: "Par heure",
  DEMI_JOURNEE: "Par demi-journée (4 h)",
  JOURNEE: "Par journée",
  INVITE: "Par invité",
};

/** Ce que l'unité facturée s'appelle, pour le détail du prix (« 3 heures », « 120 invités »). */
const UNITE_MODE: Record<ModeTarif, [string, string]> = {
  FORFAIT: ["forfait", "forfaits"],
  HEURE: ["heure", "heures"],
  DEMI_JOURNEE: ["demi-journée", "demi-journées"],
  JOURNEE: ["journée", "journées"],
  INVITE: ["invité", "invités"],
};

export type DeviseEspace = "USD" | "CDF";

/** Un prix de la grille : pour UNE activité dans UN espace. */
export interface TarifEspace {
  typeActiviteId: string;
  mode: ModeTarif;
  prix: number;
  devise: DeviseEspace;
}

/** Une option payante (sonorisation, décoration, chaises supplémentaires…), commune à tous les espaces de l'hôtel. */
export interface OptionLocation {
  id: string;
  nom: string;
  prix: number;
  devise: DeviseEspace;
  /** Vrai : le prix est multiplié par le nombre d'invités (ex. chaises) ; faux : prix fixe. */
  parInvite: boolean;
}

export const MAX_TARIFS_ESPACE = 30;
export const PRIX_MAX_ESPACE = 1_000_000_000;
export const MAX_INVITES = 100_000;

export const MESSAGE_TARIF_MODE = "Choisissez une façon de calculer le prix : forfait, par heure, par demi-journée, par journée ou par invité.";
export const MESSAGE_TARIF_PRIX = "Chaque prix de la grille doit être un nombre positif.";
export const MESSAGE_TARIF_DEVISE = "La devise d'un prix doit être USD ou CDF.";
export const MESSAGE_TARIF_ACTIVITE = "Chaque prix de la grille doit être lié à un type d'activité de l'hôtel.";
export const MESSAGE_TARIF_DOUBLON = "Un espace n'a qu'un prix par type d'activité.";
export const MESSAGE_TARIFS_TROP = `Un espace a ${MAX_TARIFS_ESPACE} prix au plus.`;
export const MESSAGE_ACOMPTE_POURCENT = "L'acompte doit être un pourcentage entier entre 0 et 100.";
export const MESSAGE_CAPACITE = "La capacité doit être un nombre entier positif (ou vide).";

export function estModeTarif(v: unknown): v is ModeTarif {
  return (MODES_TARIF as readonly string[]).includes(v as string);
}

/** Lit une grille stockée (JSON) sans jamais lever : les lignes illisibles sont ignorées. */
export function lireTarifs(valeur: unknown): TarifEspace[] {
  if (!Array.isArray(valeur)) return [];
  return valeur
    .map((l: any) => ({ typeActiviteId: String(l?.typeActiviteId ?? ""), mode: l?.mode, prix: Number(l?.prix), devise: l?.devise }))
    .filter((l): l is TarifEspace => !!l.typeActiviteId && estModeTarif(l.mode) && Number.isFinite(l.prix) && l.prix > 0 && (l.devise === "USD" || l.devise === "CDF"));
}

/**
 * Pourquoi cette grille est refusée (null = acceptée). `activites` = identifiants des types d'activité de CET hôtel : un prix ne peut pas
 * viser l'activité d'un autre hôtel. Mêmes messages au serveur et sur l'appareil.
 */
export function raisonRefusTarifs(tarifs: readonly { typeActiviteId: string; mode: unknown; prix: unknown; devise: unknown }[], activites: readonly string[]): string | null {
  if (tarifs.length > MAX_TARIFS_ESPACE) return MESSAGE_TARIFS_TROP;
  const vus = new Set<string>();
  for (const t of tarifs) {
    if (!estModeTarif(t.mode)) return MESSAGE_TARIF_MODE;
    const prix = Number(t.prix);
    if (!Number.isFinite(prix) || prix <= 0 || prix > PRIX_MAX_ESPACE) return MESSAGE_TARIF_PRIX;
    if (t.devise !== "USD" && t.devise !== "CDF") return MESSAGE_TARIF_DEVISE;
    if (!activites.includes(t.typeActiviteId)) return MESSAGE_TARIF_ACTIVITE;
    if (vus.has(t.typeActiviteId)) return MESSAGE_TARIF_DOUBLON;
    vus.add(t.typeActiviteId);
  }
  return null;
}

/** Grille prête à écrire : prix arrondis selon la devise (centimes en USD, francs entiers en CDF). */
export function normaliserTarifs(tarifs: readonly TarifEspace[]): TarifEspace[] {
  return tarifs.map((t) => ({ typeActiviteId: t.typeActiviteId, mode: t.mode, prix: arrondir(Number(t.prix), t.devise), devise: t.devise }));
}

export function raisonRefusAcompte(pourcent: unknown): string | null {
  const p = Number(pourcent);
  return Number.isInteger(p) && p >= 0 && p <= 100 ? null : MESSAGE_ACOMPTE_POURCENT;
}

export function raisonRefusCapacite(capacite: unknown): string | null {
  if (capacite === null || capacite === undefined) return null;
  const c = Number(capacite);
  return Number.isInteger(c) && c > 0 && c <= MAX_INVITES ? null : MESSAGE_CAPACITE;
}

/** Durée en heures entre deux instants (0 si la fin n'est pas après le début). */
export function dureeHeures(debut: Date, fin: Date): number {
  const ms = fin.getTime() - debut.getTime();
  return ms > 0 ? ms / 3_600_000 : 0;
}

/**
 * Nombre d'unités facturées : toute tranche commencée est due (2 h 10 = 3 heures ; 5 h = 2 demi-journées ; 26 h = 2 journées).
 * Une petite marge (1 minute) évite de facturer une tranche de plus pour quelques secondes.
 */
export function unitesFacturees(mode: ModeTarif, duree: { debut: Date; fin: Date; invites: number }): number {
  const heures = Math.max(0, dureeHeures(duree.debut, duree.fin) - 1 / 60);
  switch (mode) {
    case "FORFAIT":
      return 1;
    case "HEURE":
      return Math.max(1, Math.ceil(heures));
    case "DEMI_JOURNEE":
      return Math.max(1, Math.ceil(heures / HEURES_DEMI_JOURNEE));
    case "JOURNEE":
      return Math.max(1, Math.ceil(heures / HEURES_JOURNEE));
    case "INVITE":
      return Math.max(0, Math.floor(Number(duree.invites) || 0));
  }
}

/** « 3 heures », « 1 forfait », « 120 invités ». */
export function libelleUnites(mode: ModeTarif, unites: number): string {
  const [un, plusieurs] = UNITE_MODE[mode];
  return `${unites} ${unites > 1 ? plusieurs : un}`;
}

export interface DetailPrixLocation {
  devise: DeviseEspace;
  unites: number;
  libelleUnites: string;
  /** Prix de la salle seule. */
  location: number;
  /** Options retenues (celles d'une autre devise ne sont jamais additionnées : USD et CDF restent séparés). */
  options: { id: string; nom: string; montant: number }[];
  total: number;
  /** Acompte demandé à la réservation (selon le pourcentage de l'hôtel) et reste à payer. */
  acompte: number;
  solde: number;
}

/** Le prix d'une location, calculé de la même façon partout. `optionsChoisies` : les options cochées (celles d'une autre devise sont ignorées). */
export function prixLocation(
  tarif: Pick<TarifEspace, "mode" | "prix" | "devise">,
  duree: { debut: Date; fin: Date; invites: number },
  optionsChoisies: readonly OptionLocation[] = [],
  acomptePourcent = 100
): DetailPrixLocation {
  const devise = tarif.devise;
  const unites = unitesFacturees(tarif.mode, duree);
  const location = arrondir(Number(tarif.prix) * unites, devise);
  const invites = Math.max(0, Math.floor(Number(duree.invites) || 0));
  const options = optionsChoisies
    .filter((o) => o.devise === devise)
    .map((o) => ({ id: o.id, nom: o.nom, montant: arrondir(Number(o.prix) * (o.parInvite ? invites : 1), devise) }));
  const total = arrondir(location + options.reduce((s, o) => s + o.montant, 0), devise);
  const pourcent = raisonRefusAcompte(acomptePourcent) ? 100 : Number(acomptePourcent);
  const acompte = arrondir((total * pourcent) / 100, devise);
  return { devise, unites, libelleUnites: libelleUnites(tarif.mode, unites), location, options, total, acompte, solde: arrondir(total - acompte, devise) };
}

/** « 50 USD par heure », « 300 000 CDF forfait », pour la grille affichée. */
export function libelleTarif(t: Pick<TarifEspace, "mode" | "prix" | "devise">): string {
  const prix = `${Number(t.prix).toLocaleString("fr-FR")} ${t.devise}`;
  switch (t.mode) {
    case "FORFAIT":
      return `${prix} (forfait)`;
    case "HEURE":
      return `${prix} par heure`;
    case "DEMI_JOURNEE":
      return `${prix} par demi-journée`;
    case "JOURNEE":
      return `${prix} par journée`;
    case "INVITE":
      return `${prix} par invité`;
  }
}
