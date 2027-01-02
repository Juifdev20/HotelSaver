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

// ─────────────────────────────────────────────────────────── Réservations d'espaces (lot 7.2, 03/01/2027)

/** Une location dure au plus 7 jours (au-delà, c'est une erreur de saisie). */
export const DUREE_MAX_RESERVATION_HEURES = 7 * 24;
const DECALAGE_LUBUMBASHI_MS = 2 * 3_600_000;

export const MESSAGE_RESERVATION_CLIENT = "Indiquez le nom du client.";
export const MESSAGE_RESERVATION_HEURES = "L'heure de fin doit être après l'heure de début.";
export const MESSAGE_RESERVATION_TROP_LONGUE = "Une location dure 7 jours au plus.";
export const MESSAGE_RESERVATION_INVITES = "Le nombre d'invités doit être un nombre entier positif.";
export const MESSAGE_RESERVATION_SANS_PRIX = "Cet espace n'a pas de prix pour cette activité : fixez-le d'abord dans la grille de tarifs.";
export const MESSAGE_RESERVATION_ESPACE_INACTIF = "Cet espace est désactivé : il ne se réserve plus.";
export const MESSAGE_MOTIF_AJUSTEMENT = "Vous changez le prix calculé : indiquez pourquoi.";
export const MESSAGE_PRIX_AJUSTE = "Le prix convenu doit être un nombre positif (ou zéro pour une location offerte).";
export const MESSAGE_RESERVATION_ANNULEE = "Cette réservation est annulée.";
export const MESSAGE_RESERVATION_DEJA_ANNULEE = "Cette réservation est déjà annulée.";
export const MESSAGE_MOTIF_ANNULATION_ESPACE = "Indiquez pourquoi vous annulez cette réservation.";
export const MESSAGE_PAIEMENT_ESPACE_MONTANT = "Le montant payé doit être un nombre positif.";
export const MESSAGE_RESERVATION_RIEN_A_PAYER = "Cette réservation est déjà entièrement payée.";
export const MESSAGE_RESERVATION_RESERVEE = "Seul le responsable des réservations d'espaces (le comptable, à défaut la réception, ou le patron) peut faire cela.";

/** « 14/02/2027 » et « 16 h 30 », à l'heure de Lubumbashi (les serveurs tournent en UTC). */
function dateLubumbashi(t: Date): { jour: string; heure: string } {
  const d = new Date(t.getTime() + DECALAGE_LUBUMBASHI_MS);
  const deux = (n: number) => String(n).padStart(2, "0");
  const minutes = d.getUTCMinutes();
  return { jour: `${deux(d.getUTCDate())}/${deux(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`, heure: `${d.getUTCHours()} h${minutes ? ` ${deux(minutes)}` : ""}` };
}

/** « le 14/02/2027 de 16 h à 23 h » (ou « du 14/02/2027 16 h au 15/02/2027 2 h » sur deux jours). */
export function libellePeriode(debut: Date, fin: Date): string {
  const a = dateLubumbashi(debut);
  const b = dateLubumbashi(fin);
  return a.jour === b.jour ? `le ${a.jour} de ${a.heure} à ${b.heure}` : `du ${a.jour} ${a.heure} au ${b.jour} ${b.heure}`;
}

/** Deux périodes se chevauchent-elles ? Une location qui finit à 14 h et une autre qui commence à 14 h ne se gênent pas. */
export function chevauche(a: { debut: Date; fin: Date }, b: { debut: Date; fin: Date }): boolean {
  return a.debut.getTime() < b.fin.getTime() && b.debut.getTime() < a.fin.getTime();
}

/** La réservation (non annulée) qui occupe déjà l'espace à ce moment, s'il y en a une. */
export function reservationEnConflit<T extends { debut: Date | string; fin: Date | string; statut: string; id?: string }>(
  periode: { debut: Date; fin: Date },
  existantes: readonly T[],
  saufId?: string
): T | null {
  return existantes.find((r) => r.statut !== "ANNULEE" && r.id !== saufId && chevauche(periode, { debut: new Date(r.debut), fin: new Date(r.fin) })) ?? null;
}

export function messageConflit(espace: string, autre: { debut: Date | string; fin: Date | string; clientNom: string; activiteNom?: string | null }): string {
  return `« ${espace} » est déjà réservé ${libellePeriode(new Date(autre.debut), new Date(autre.fin))} (${[autre.activiteNom, autre.clientNom].filter(Boolean).join(" — ")}).`;
}

/** Pourquoi cette demande de réservation est refusée (null = acceptée). `capacite` null = pas de limite. */
export function raisonRefusReservation(d: { clientNom?: string | null; debut: Date; fin: Date; invites: unknown; capacite?: number | null; espaceNom?: string }): string | null {
  if (!d.clientNom || !d.clientNom.trim()) return MESSAGE_RESERVATION_CLIENT;
  if (!(d.debut instanceof Date) || Number.isNaN(d.debut.getTime()) || !(d.fin instanceof Date) || Number.isNaN(d.fin.getTime()) || d.fin.getTime() <= d.debut.getTime()) {
    return MESSAGE_RESERVATION_HEURES;
  }
  if (dureeHeures(d.debut, d.fin) > DUREE_MAX_RESERVATION_HEURES) return MESSAGE_RESERVATION_TROP_LONGUE;
  const invites = Number(d.invites);
  if (!Number.isInteger(invites) || invites < 0 || invites > MAX_INVITES) return MESSAGE_RESERVATION_INVITES;
  if (d.capacite != null && invites > d.capacite) return `« ${d.espaceNom ?? "Cet espace"} » reçoit ${d.capacite} personnes au plus (${invites} invités demandés).`;
  return null;
}

/**
 * Prix convenu différent du prix calculé : permis (remise, geste commercial), mais motivé. `null` = on garde le prix calculé.
 * Une BAISSE est signalée au patron (voir `estBaisseDePrix`).
 */
export function raisonRefusAjustement(calcule: number, convenu: number | null | undefined, motif: string | null | undefined): string | null {
  if (convenu === null || convenu === undefined) return null;
  if (!Number.isFinite(Number(convenu)) || Number(convenu) < 0 || Number(convenu) > PRIX_MAX_ESPACE) return MESSAGE_PRIX_AJUSTE;
  if (Number(convenu) !== calcule && !(motif && motif.trim())) return MESSAGE_MOTIF_AJUSTEMENT;
  return null;
}

export function estBaisseDePrix(calcule: number, convenu: number): boolean {
  return convenu < calcule;
}

export type EtatPaiementEspace = "A_PAYER" | "ACOMPTE_PAYE" | "SOLDEE";
export const LIBELLE_ETAT_PAIEMENT_ESPACE: Record<EtatPaiementEspace, string> = {
  A_PAYER: "Acompte à payer",
  ACOMPTE_PAYE: "Acompte payé",
  SOLDEE: "Tout est payé",
};

/** Où en est le paiement d'une réservation : `paye` = total des paiements reçus par la caisse (réceptions annulées exclues). */
export function etatPaiementEspace(r: { total: number; acompte: number; paye: number; devise: DeviseEspace }): { etat: EtatPaiementEspace; reste: number; resteAcompte: number } {
  const reste = Math.max(0, arrondir(r.total - r.paye, r.devise));
  const resteAcompte = Math.max(0, arrondir(r.acompte - r.paye, r.devise));
  const etat: EtatPaiementEspace = reste <= 0 ? "SOLDEE" : resteAcompte <= 0 && r.paye > 0 ? "ACOMPTE_PAYE" : "A_PAYER";
  return { etat, reste, resteAcompte };
}

/** Un paiement : positif, jamais plus que ce qui reste à payer. */
export function raisonRefusPaiementEspace(montant: unknown, reste: number, devise: DeviseEspace): string | null {
  const m = Number(montant);
  if (reste <= 0) return MESSAGE_RESERVATION_RIEN_A_PAYER;
  if (!Number.isFinite(m) || m <= 0) return MESSAGE_PAIEMENT_ESPACE_MONTANT;
  if (arrondir(m, devise) > reste) return `Il ne reste que ${reste.toLocaleString("fr-FR")} ${devise} à payer.`;
  return null;
}

/** Libellé de l'entrée de caisse d'un paiement : « Acompte — Salle A — Kahindo (le 14/02/2027 de 16 h à 23 h) ». */
export function libellePaiementEspace(r: { espaceNom: string; clientNom: string; debut: Date | string; fin: Date | string }, solde: boolean): string {
  return `${solde ? "Solde" : "Acompte"} — ${r.espaceNom} — ${r.clientNom} (${libellePeriode(new Date(r.debut), new Date(r.fin))})`.slice(0, 200);
}

// ─── Saisie des heures, toujours à l'heure de Lubumbashi (quel que soit le réglage du téléphone ou du PC).

/** « 16:00 », « 16h », « 16 h 30 », « 9 » → { h, m } ; null si illisible. */
export function lireHeure(t: string): { h: number; m: number } | null {
  const x = t.trim().toLowerCase().match(/^(\d{1,2})\s*(?:[:h]\s*(\d{1,2})?)?$/);
  if (!x) return null;
  const h = Number(x[1]);
  const m = x[2] ? Number(x[2]) : 0;
  return h <= 23 && m <= 59 ? { h, m } : null;
}

/** L'instant « jour à heure » à Lubumbashi (jour = « AAAA-MM-JJ »). */
export function instantLubumbashi(jour: string, h: number, m = 0): Date {
  const [a, mo, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, mo - 1, j, h, m) - DECALAGE_LUBUMBASHI_MS);
}

/** Période saisie : une fin avant (ou égale à) le début = le lendemain (soirée de 18 h à 2 h). null si le jour ou une heure est illisible. */
export function periodeDepuisSaisie(jour: string, heureDebut: string, heureFin: string): { debut: Date; fin: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jour)) return null;
  const a = lireHeure(heureDebut);
  const b = lireHeure(heureFin);
  if (!a || !b) return null;
  const debut = instantLubumbashi(jour, a.h, a.m);
  let fin = instantLubumbashi(jour, b.h, b.m);
  if (fin.getTime() <= debut.getTime()) fin = new Date(fin.getTime() + 24 * 3_600_000);
  return { debut, fin };
}

/** « AAAA-MM-JJ » et « 16:30 » d'un instant, à Lubumbashi. */
export function jourEtHeureLubumbashi(t: Date | string): { jour: string; heure: string } {
  const d = new Date(new Date(t).getTime() + DECALAGE_LUBUMBASHI_MS);
  const iso = d.toISOString();
  return { jour: iso.slice(0, 10), heure: iso.slice(11, 16) };
}

/** Le lundi (« AAAA-MM-JJ ») de la semaine d'un jour, et les 7 jours qui suivent. */
export function semaineDe(jour: string): string[] {
  const [a, mo, j] = jour.split("-").map(Number);
  const d = new Date(Date.UTC(a, mo - 1, j));
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => new Date(d.getTime() + i * 86_400_000).toISOString().slice(0, 10));
}

/** Décale un jour « AAAA-MM-JJ » de n jours. */
export function decalerJour(jour: string, n: number): string {
  const [a, mo, j] = jour.split("-").map(Number);
  return new Date(Date.UTC(a, mo - 1, j + n)).toISOString().slice(0, 10);
}
