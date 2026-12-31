/**
 * Bons d'entrée et de sortie de caisse (lot 4, étape 3 — 01/01/2027) : comme les carnets « BE-… » / « BS-… » de l'hôtel visité.
 *
 * Chaque argent REÇU par la caisse (versement) donne un bon d'entrée ; chaque dépense PAYÉE par la caisse, un bon de sortie. Le numéro est donné
 * par le serveur (un compteur par hôtel, par genre et par année : jamais deux fois le même, même avec plusieurs appareils sans connexion) ;
 * l'appareil affiche « provisoire » tant qu'il ne l'a pas reçu. Le montant s'écrit aussi en lettres. Les trois signatures du papier deviennent
 * trois validations électroniques (nom, date, heure) ; le bon reste imprimable pour une signature à la main.
 */

import { peutFaire } from "./organisation";

type Code = "USD" | "CDF";

// ─────────────────────────────────────────────────────────── Montant en lettres (français)

const UNITES = ["zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize", "quatorze", "quinze", "seize"];
const DIZAINES = ["", "dix", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

/** 0 à 99. `final` : le nombre termine l'expression (« quatre-vingts » prend alors son s). */
function deuxChiffres(n: number, final: boolean): string {
  if (n <= 16) return UNITES[n];
  if (n < 20) return `dix-${UNITES[n - 10]}`;
  const d = Math.floor(n / 10);
  let u = n % 10;
  // 70-79 et 90-99 : soixante-dix…, quatre-vingt-dix…
  if (d === 7 || d === 9) u += 10;
  const base = DIZAINES[d];
  if (u === 0) return d === 8 && final ? "quatre-vingts" : base;
  if (u === 1 && d !== 8 && d !== 9) return `${base}-et-un`;
  if (u === 11 && d === 7) return `${base}-et-onze`;
  return `${base}-${deuxChiffres(u, final)}`;
}

/** 0 à 999. */
function troisChiffres(n: number, final: boolean): string {
  const c = Math.floor(n / 100);
  const reste = n % 100;
  if (c === 0) return deuxChiffres(reste, final);
  const cent = c === 1 ? "cent" : `${UNITES[c]}-cent${reste === 0 && final ? "s" : ""}`;
  return reste === 0 ? cent : `${cent}-${deuxChiffres(reste, final)}`;
}

/** Un entier positif en toutes lettres (orthographe de 1990 : traits d'union partout), jusqu'aux milliards. */
export function nombreEnLettres(n: number): string {
  const entier = Math.floor(Math.abs(n));
  if (entier === 0) return "zéro";
  const groupes: [number, string, string][] = [
    [1_000_000_000, "milliard", "milliards"],
    [1_000_000, "million", "millions"],
  ];
  let reste = entier;
  const morceaux: string[] = [];
  for (const [valeur, sing, plur] of groupes) {
    const q = Math.floor(reste / valeur);
    if (q) {
      morceaux.push(`${troisChiffres(q, true)}-${q > 1 ? plur : sing}`);
      reste %= valeur;
    }
  }
  const milliers = Math.floor(reste / 1000);
  if (milliers) {
    morceaux.push(milliers === 1 ? "mille" : `${troisChiffres(milliers, false)}-mille`);
    reste %= 1000;
  }
  if (reste) morceaux.push(troisChiffres(reste, true));
  return morceaux.join("-");
}

/** « Cent vingt-cinq dollars américains et cinquante cents » / « Soixante-quinze-mille francs congolais ». Majuscule au début. */
export function montantEnLettres(montant: number | string, devise: string): string {
  const n = Math.abs(Number(montant) || 0);
  const entier = Math.floor(n + 1e-9);
  const centimes = Math.round((n - entier) * 100);
  const unite = devise === "USD" ? (entier > 1 ? "dollars américains" : "dollar américain") : entier > 1 ? "francs congolais" : "franc congolais";
  // « un million de francs », « deux millions de dollars » : « de » après million(s) / milliard(s) tout ronds.
  const lettres = nombreEnLettres(entier);
  const de = /(million|milliard)s?$/.test(lettres) ? " de" : "";
  let texte = `${lettres}${de} ${unite}`;
  if (centimes) texte += ` et ${nombreEnLettres(centimes)} ${devise === "USD" ? (centimes > 1 ? "cents" : "cent") : centimes > 1 ? "centimes" : "centime"}`;
  return texte.charAt(0).toUpperCase() + texte.slice(1);
}

// ─────────────────────────────────────────────────────────── Numérotation

export const PREFIXE_BON_ENTREE = "BE";
export const PREFIXE_BON_SORTIE = "BS";
export const MESSAGE_PREFIXE_BON = "Le préfixe d'un bon : 1 à 6 lettres ou chiffres (ex. BE, BS, ENT).";

/** Clé du compteur d'un genre de bon pour une année (un carnet par année). */
export function cleCompteurBon(genre: "ENTREE" | "SORTIE", annee: number): string {
  return `${genre}-${annee}`;
}

/** « BE-2027-0042 ». */
export function numeroDeBon(prefixe: string, annee: number, rang: number): string {
  return `${prefixe}-${annee}-${String(rang).padStart(4, "0")}`;
}

export function raisonRefusPrefixe(p: unknown): string | null {
  return typeof p === "string" && /^[A-Za-z0-9]{1,6}$/.test(p) ? null : MESSAGE_PREFIXE_BON;
}

/** Année d'un bon : celle de Lubumbashi au moment du geste. */
export function anneeDuBon(le: Date | string | number): number {
  return new Date(new Date(le).getTime() + 2 * 3_600_000).getUTCFullYear();
}

// ─────────────────────────────────────────────────────────── Modes de paiement

/** Liste de départ (comme les cases du bon papier) ; chaque hôtel la règle dans « Organisation de l'hôtel ». */
export const MODES_PAIEMENT_DEPART = ["Espèces", "M-Pesa", "Airtel Money", "Orange Money", "Afrimoney", "Banque", "Autre"] as const;
export const MODE_ESPECES = "Espèces";
export const MESSAGE_MODE_PAIEMENT = "Choisissez un mode de paiement de la liste de l'hôtel.";
export const MESSAGE_REFERENCE_PAIEMENT = "Indiquez le numéro de la transaction (Mobile Money, banque…) : il sert de preuve.";
export const MESSAGE_LISTE_MODES = "La liste des modes de paiement doit garder « Espèces » et compter au plus 15 modes de 30 caractères.";

/** Les modes de l'hôtel (liste de départ s'il n'en a pas). */
export function modesDeLHotel(modes: readonly string[] | null | undefined): string[] {
  return modes && modes.length ? [...modes] : [...MODES_PAIEMENT_DEPART];
}

/** Mode et référence d'un argent reçu ou payé. Le mode absent vaut « Espèces » (anciens appareils) ; hors espèces, la référence est exigée. */
export function raisonRefusModePaiement(mode: string | null | undefined, reference: string | null | undefined, modes: readonly string[] | null | undefined): string | null {
  const m = mode ?? MODE_ESPECES;
  if (!modesDeLHotel(modes).includes(m)) return MESSAGE_MODE_PAIEMENT;
  if (m !== MODE_ESPECES && !(reference ?? "").trim()) return MESSAGE_REFERENCE_PAIEMENT;
  return null;
}

export function raisonRefusListeModes(modes: unknown): string | null {
  if (!Array.isArray(modes) || modes.length > 15 || !modes.includes(MODE_ESPECES)) return MESSAGE_LISTE_MODES;
  const propres = modes.map((m) => (typeof m === "string" ? m.trim() : ""));
  if (propres.some((m) => !m || m.length > 30) || new Set(propres).size !== propres.length) return MESSAGE_LISTE_MODES;
  return null;
}

// ─────────────────────────────────────────────────────────── Le bon lui-même (calculé, aucune table)

export interface SignatureBon {
  /** « Caissier(ère) », « Versant », « Bénéficiaire », « Comptabilité / Direction ». */
  qui: string;
  nom: string | null;
  le: string | null;
}

export interface BonDeCaisse {
  genre: "ENTREE" | "SORTIE";
  titre: string;
  /** null tant que le serveur ne l'a pas donné (geste fait sans connexion). */
  numero: string | null;
  date: string | null;
  service: string;
  /** « Reçu de » (entrée) ou « Payé à » (sortie). */
  personne: string | null;
  motif: string;
  montants: { devise: Code; montant: number; lettres: string }[];
  mode: string;
  reference: string | null;
  signatures: SignatureBon[];
  annule: boolean;
}

/** Un versement tel que le bon le lit (serveur ou miroir local). */
export interface VersementPourBon {
  statut: string;
  source: string;
  libelle: string;
  numeroBon?: string | null;
  recuLe?: string | Date | null;
  recuUSD?: number | string | null;
  recuCDF?: number | string | null;
  recuParNom?: string | null;
  remisParNom?: string | null;
  modePaiement?: string | null;
  referencePaiement?: string | null;
  viseParNom?: string | null;
  viseLe?: string | Date | null;
  createdAt?: string | Date | null;
}

const texteDate = (d: string | Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const LIBELLE_SOURCE: Record<string, string> = { COMPTOIR: "Comptoir", RECEPTION: "Logement (réception)", ESPACE: "Location d'espace", AUTRE: "Autre entrée" };

/** Bon d'entrée d'un versement REÇU (ou annulé après réception) ; null s'il n'a jamais été reçu. */
export function bonDEntree(v: VersementPourBon): BonDeCaisse | null {
  if (v.statut !== "RECU" && !v.numeroBon) return null;
  const montants = (["CDF", "USD"] as const)
    .map((d) => ({ devise: d, montant: Number((d === "USD" ? v.recuUSD : v.recuCDF) ?? 0) }))
    .filter((m) => m.montant > 0)
    .map((m) => ({ ...m, lettres: montantEnLettres(m.montant, m.devise) }));
  return {
    genre: "ENTREE",
    titre: "Bon d'entrée de caisse",
    numero: v.numeroBon ?? null,
    date: texteDate(v.recuLe),
    service: v.source === "COMPTOIR" ? v.libelle.replace(/^Recette\s+/, "") : (LIBELLE_SOURCE[v.source] ?? v.source),
    personne: v.remisParNom ?? null,
    motif: v.libelle,
    montants,
    mode: v.modePaiement ?? MODE_ESPECES,
    reference: v.referencePaiement ?? null,
    signatures: [
      { qui: "Caissier(ère)", nom: v.recuParNom ?? null, le: texteDate(v.recuLe) },
      { qui: "Versant", nom: v.remisParNom ?? null, le: v.source === "COMPTOIR" ? texteDate(v.createdAt) : null },
      { qui: "Comptabilité / Direction", nom: v.viseParNom ?? null, le: texteDate(v.viseLe) },
    ],
    annule: v.statut !== "RECU",
  };
}

/** Une dépense telle que le bon la lit. */
export interface DepensePourBon {
  statut?: string | null;
  annulee?: boolean | null;
  departement: string;
  motif: string;
  montant: number | string;
  devise: string;
  numeroBon?: string | null;
  creeParNom: string;
  createdAt?: string | Date | null;
  valideParNom?: string | null;
  valideLe?: string | Date | null;
  payeeParNom?: string | null;
  payeeLe?: string | Date | null;
  payeA?: string | null;
  modePaiement?: string | null;
  referencePaiement?: string | null;
}

/** Bon de sortie d'une dépense PAYÉE PAR LA CAISSE ; null sinon. La validation du comptable (ou du patron) tient lieu de visa. */
export function bonDeSortie(d: DepensePourBon, service?: string | null): BonDeCaisse | null {
  if (d.statut !== "PAYEE" || !d.payeeLe) return null;
  const devise: Code = d.devise === "USD" ? "USD" : "CDF";
  const montant = Number(d.montant);
  return {
    genre: "SORTIE",
    titre: "Bon de sortie de caisse",
    numero: d.numeroBon ?? null,
    date: texteDate(d.payeeLe),
    service: service ?? (d.departement === "RECEPTION" ? "Réception" : "Cafétaria"),
    personne: d.payeA ?? d.creeParNom,
    motif: d.motif,
    montants: [{ devise, montant, lettres: montantEnLettres(montant, devise) }],
    mode: d.modePaiement ?? MODE_ESPECES,
    reference: d.referencePaiement ?? null,
    signatures: [
      { qui: "Caissier(ère)", nom: d.payeeParNom ?? null, le: texteDate(d.payeeLe) },
      { qui: "Bénéficiaire", nom: d.payeA ?? d.creeParNom, le: texteDate(d.createdAt) },
      { qui: "Comptabilité / Direction", nom: d.valideParNom ?? null, le: texteDate(d.valideLe) },
    ],
    annule: !!d.annulee,
  };
}

/** Viser un bon d'entrée : le comptable, à défaut le patron (même tâche que le contrôle des journées). */
export const MESSAGE_VISA_RESERVE = "Seul le comptable (à défaut le patron) vise les bons de caisse.";
export const MESSAGE_BON_PAS_A_VISER = "Ce bon n'est pas reçu, ou il est déjà visé.";
export const MESSAGE_VISA_PROPRE_BON = "Vous avez reçu cet argent vous-même : une autre personne doit viser le bon.";

/** Pourquoi CETTE personne ne peut pas viser ce bon d'entrée ; null = elle peut. */
export function raisonRefusVisa(p: { role: string; userId: string; recuParId?: string | null; statut: string; viseParNom?: string | null; rolesPresents: readonly string[] }): string | null {
  if (!peutFaire(p.role, "CONTROLER_JOURNEE", p.rolesPresents)) return MESSAGE_VISA_RESERVE;
  if (p.statut !== "RECU" || p.viseParNom) return MESSAGE_BON_PAS_A_VISER;
  if (p.recuParId && p.recuParId === p.userId && p.role !== "PATRON") return MESSAGE_VISA_PROPRE_BON;
  return null;
}
