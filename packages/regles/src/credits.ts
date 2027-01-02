/**
 * Crédits et clients d'honneur (lot 5, étape 1 — 01/01/2027).
 *
 * Le vendeur accorde le crédit lui-même, sans validation (réponse de l'hôtel, 31/12/2026) ; la traçabilité est obligatoire : nom et téléphone
 * du client, articles, montant, date, vendeur. Une vente à crédit est un reçu au mode `CREDIT` : elle compte dans les ventes mais pas dans
 * l'argent à remettre (comme la note d'une chambre) ; elle fait naître une créance. Plafond facultatif par comptoir : ce que le client peut
 * devoir au total (toutes ses créances ouvertes), par devise.
 */

import { totauxFactureSejour, type EntreeFactureSejour } from "./sejour";

type Code = "USD" | "CDF";
const arrondi = (n: number, d: Code) => (d === "CDF" ? Math.round(n) : Math.round(n * 100) / 100);

export const MODE_CREDIT = "CREDIT";
export const STATUTS_CREANCE = ["OUVERTE", "SOLDEE", "ANNULEE"] as const;
export type StatutCreance = (typeof STATUTS_CREANCE)[number];
export const LIBELLE_STATUT_CREANCE: Record<StatutCreance, string> = { OUVERTE: "À payer", SOLDEE: "Soldée", ANNULEE: "Annulée" };

export const MESSAGE_CLIENT_CREDIT = "Pour un crédit, indiquez le nom et le téléphone du client (8 chiffres au moins).";
export const MESSAGE_MODE_CREDIT = "Un crédit se donne pour toute la table ou pour une seule personne, sans paiement en autre devise.";
export const MESSAGE_CREDIT_SEULEMENT_COMPTOIR = "Le crédit se donne au comptoir (cafétaria, restaurant), pas sur une facture de séjour.";
export const MESSAGE_CREANCE_PAYEE_ANNULATION = "Ce crédit a déjà été payé en partie : enregistrez plutôt un remboursement, le reçu ne peut plus être annulé.";
export const MESSAGE_PLAFOND_INVALIDE = "Le plafond de crédit doit être un nombre positif (laissez vide pour aucun plafond).";
export function messagePlafondCredit(devise: Code, plafond: number, encours: number): string {
  const f = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
  return `Plafond de crédit dépassé : ce client doit déjà ${f(encours)} et le comptoir n'accorde pas plus de ${f(plafond)} au total.`;
}

/** Le téléphone sert à retrouver le client : chiffres seulement (« +243 81-234 » → « 24381234 »). */
export function normaliserTelephone(t: string | null | undefined): string {
  return (t ?? "").replace(/\D/g, "");
}

export function raisonRefusClientCredit(c: { nom?: string | null; telephone?: string | null } | null | undefined): string | null {
  if (!c || (c.nom ?? "").trim().length < 2 || normaliserTelephone(c.telephone).length < 8) return MESSAGE_CLIENT_CREDIT;
  return null;
}

/** Contrôles du geste d'encaissement à crédit (mode de la table, pas de paiement croisé, pas sur un séjour). */
export function raisonRefusEncaissementCredit(d: { mode: string; deviseRegleeParClient?: unknown; montantRegleParClient?: unknown; reservationLieeId?: unknown }): string | null {
  if (d.reservationLieeId) return MESSAGE_CREDIT_SEULEMENT_COMPTOIR;
  if ((d.mode !== "GROUPE" && d.mode !== "UNE_PERSONNE") || d.deviseRegleeParClient !== undefined || d.montantRegleParClient !== undefined) return MESSAGE_MODE_CREDIT;
  return null;
}

export interface CreancePourCalcul {
  statut: string;
  clientId?: string | null;
  montantUSD: number | string;
  montantCDF: number | string;
  payeUSD?: number | string | null;
  payeCDF?: number | string | null;
}

/** Ce qui reste à payer sur une créance, par devise (jamais négatif). */
export function resteDu(c: CreancePourCalcul): { USD: number; CDF: number } {
  if (c.statut !== "OUVERTE") return { USD: 0, CDF: 0 };
  return {
    USD: Math.max(0, arrondi(Number(c.montantUSD ?? 0) - Number(c.payeUSD ?? 0), "USD")),
    CDF: Math.max(0, arrondi(Number(c.montantCDF ?? 0) - Number(c.payeCDF ?? 0), "CDF")),
  };
}

/** Ce que le client doit en tout (créances ouvertes). */
export function encoursClient(creances: readonly CreancePourCalcul[], clientId: string): { USD: number; CDF: number } {
  return creances
    .filter((c) => c.clientId === clientId)
    .reduce((t, c) => {
      const r = resteDu(c);
      return { USD: arrondi(t.USD + r.USD, "USD"), CDF: arrondi(t.CDF + r.CDF, "CDF") };
    }, { USD: 0, CDF: 0 });
}

/** null = sous le plafond (ou pas de plafond) ; sinon le message. */
export function raisonRefusPlafond(
  encours: { USD: number; CDF: number },
  nouveau: { USD: number; CDF: number },
  plafond: { plafondCreditUSD?: number | string | null; plafondCreditCDF?: number | string | null } | null | undefined,
): string | null {
  for (const d of ["USD", "CDF"] as const) {
    const brut = d === "USD" ? plafond?.plafondCreditUSD : plafond?.plafondCreditCDF;
    if (brut === null || brut === undefined || brut === "") continue;
    const p = Number(brut);
    if (!Number.isFinite(p)) continue;
    if (nouveau[d] > 0 && arrondi(encours[d] + nouveau[d], d) > p) return messagePlafondCredit(d, p, encours[d]);
  }
  return null;
}

/** Jours depuis que le crédit a été accordé (jours entiers de Lubumbashi). */
export function ancienneteJours(accordeLe: string | Date, maintenant: string | Date | number = Date.now()): number {
  const jour = (t: number) => Math.floor((t + 2 * 3_600_000) / 86_400_000);
  return Math.max(0, jour(new Date(maintenant).getTime()) - jour(new Date(accordeLe).getTime()));
}

export interface LigneCreancier {
  clientId: string;
  nom: string;
  telephone: string;
  du: { USD: number; CDF: number };
  nombre: number;
  /** Ancienneté de la plus vieille créance ouverte. */
  plusAncienne: number;
}

/** La liste des créances par client (les plus anciennes dettes d'abord). */
export function creanciers(
  creances: readonly (CreancePourCalcul & { clientId: string; clientNom: string; clientTelephone: string; createdAt: string | Date })[],
  maintenant: string | Date | number = Date.now(),
): LigneCreancier[] {
  const parClient = new Map<string, LigneCreancier>();
  for (const c of creances) {
    const r = resteDu(c);
    if (!r.USD && !r.CDF) continue;
    const l = parClient.get(c.clientId) ?? { clientId: c.clientId, nom: c.clientNom, telephone: c.clientTelephone, du: { USD: 0, CDF: 0 }, nombre: 0, plusAncienne: 0 };
    l.du = { USD: arrondi(l.du.USD + r.USD, "USD"), CDF: arrondi(l.du.CDF + r.CDF, "CDF") };
    l.nombre += 1;
    l.plusAncienne = Math.max(l.plusAncienne, ancienneteJours(c.createdAt, maintenant));
    parClient.set(c.clientId, l);
  }
  return [...parClient.values()].sort((a, b) => b.plusAncienne - a.plusAncienne || a.nom.localeCompare(b.nom, "fr"));
}

// ------------------------------------------------------------------ Lot 5.2 : paiement d'un crédit (recouvrement)
//
// Le client revient payer tout ou partie de sa dette, au comptoir : l'argent compte dans la recette du JOUR où il paie (fermeture de ce
// comptoir, ligne « paiements de crédits »), pas dans celle du jour du crédit. Quand il ne reste rien, la créance est « soldée ».

export const MODES_PAIEMENT_CREANCE = ["CASH", "MOBILE_MONEY"] as const;
export const ROLES_PAIEMENT_CREANCE = ["CAFETARIA", "RESTAURANT", "PATRON"];
export const MESSAGE_MONTANT_PAIEMENT_CREANCE = "Indiquez le montant payé par le client (plus que 0).";
export const MESSAGE_MODE_PAIEMENT_CREANCE = "Un crédit se paie en espèces ou par Mobile Money.";
export const MESSAGE_CREANCE_FERMEE = "Ce crédit est déjà soldé ou annulé : il n'y a plus rien à payer.";
export const MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR = "Ce crédit a été accordé à un autre comptoir : c'est là que le client le paie.";
export const MESSAGE_PAIEMENT_CREANCE_ROLE = "Seul le comptoir (ou le patron) reçoit le paiement d'un crédit : l'argent entre dans sa journée.";
export function messagePaiementTropEleve(devise: Code, reste: number): string {
  return `Le client ne doit plus que ${reste.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"} : le montant payé ne peut pas dépasser ce reste.`;
}

export interface MontantPaiement {
  USD?: number | string | null;
  CDF?: number | string | null;
}

const lu = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? 0 : Number(v));

/** Qui peut recevoir le paiement : un vendeur, pour un crédit de SON comptoir ; le patron (qui vend sur un petit hôtel). */
export function raisonRefusRolePaiementCreance(role: string, poste: { pointDeVenteId?: string | null; pointDeVentePrincipalId?: string | null }, pointDeLaCreance: string | null | undefined): string | null {
  if (!ROLES_PAIEMENT_CREANCE.includes(role)) return MESSAGE_PAIEMENT_CREANCE_ROLE;
  if (role === "PATRON") return null;
  const point = poste.pointDeVenteId ?? poste.pointDeVentePrincipalId ?? null;
  if (pointDeLaCreance && point !== pointDeLaCreance) return MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR;
  return null;
}

/** Contrôles du paiement (créance ouverte, montant positif, pas plus que le reste dans chaque devise, mode permis). */
export function raisonRefusPaiementCreance(c: CreancePourCalcul, montant: MontantPaiement, modePaiement: string): string | null {
  if (c.statut !== "OUVERTE") return MESSAGE_CREANCE_FERMEE;
  if (!(MODES_PAIEMENT_CREANCE as readonly string[]).includes(modePaiement)) return MESSAGE_MODE_PAIEMENT_CREANCE;
  const m = { USD: lu(montant.USD), CDF: lu(montant.CDF) };
  if (!Number.isFinite(m.USD) || !Number.isFinite(m.CDF) || m.USD < 0 || m.CDF < 0 || (m.USD === 0 && m.CDF === 0)) return MESSAGE_MONTANT_PAIEMENT_CREANCE;
  const reste = resteDu(c);
  for (const d of ["USD", "CDF"] as const) if (arrondi(m[d], d) > reste[d]) return messagePaiementTropEleve(d, reste[d]);
  return null;
}

/** La créance après le paiement : nouveaux montants payés et statut (SOLDEE quand il ne reste rien). Un paiement fait sans connexion qui
 * dépasse le reste (deux appareils) est gardé tel quel : l'argent a été reçu. */
export function apresPaiement(c: CreancePourCalcul, montant: MontantPaiement): { payeUSD: number; payeCDF: number; statut: StatutCreance; soldee: boolean } {
  const payeUSD = arrondi(lu(c.payeUSD) + lu(montant.USD), "USD");
  const payeCDF = arrondi(lu(c.payeCDF) + lu(montant.CDF), "CDF");
  const soldee = payeUSD >= arrondi(lu(c.montantUSD), "USD") && payeCDF >= arrondi(lu(c.montantCDF), "CDF");
  return { payeUSD, payeCDF, statut: soldee ? "SOLDEE" : (c.statut as StatutCreance), soldee };
}

// ------------------------------------------------------------------ Lot 5.3 : ancienneté, alerte, relances, séjours non payés

/** Seuil d'alerte par défaut : un crédit ouvert depuis plus de 7 jours est « en retard » (réglable par hôtel, vide = pas d'alerte). */
export const JOURS_ALERTE_CREDIT_DEFAUT = 7;
export const MESSAGE_SEUIL_ALERTE_CREDIT = "Le délai d'alerte doit être un nombre de jours entre 1 et 365 (laissez vide pour ne pas être alerté).";
export function raisonRefusSeuilAlerteCredit(jours: number | null | undefined): string | null {
  if (jours === null || jours === undefined) return null;
  return Number.isInteger(jours) && jours >= 1 && jours <= 365 ? null : MESSAGE_SEUIL_ALERTE_CREDIT;
}

/** Le seuil de l'hôtel (absent = défaut ; null = pas d'alerte). */
export function seuilAlerteCredit(reglage: number | null | undefined): number | null {
  return reglage === undefined ? JOURS_ALERTE_CREDIT_DEFAUT : reglage;
}

/** Un crédit ouvert plus vieux que le seuil. */
export function creditEnRetard(c: { statut: string; createdAt: string | Date }, seuil: number | null, maintenant: string | Date | number = Date.now()): boolean {
  return seuil !== null && c.statut === "OUVERTE" && ancienneteJours(c.createdAt, maintenant) > seuil;
}

export const MOYENS_RELANCE = ["APPEL", "SMS", "VISITE", "AUTRE"] as const;
export type MoyenRelance = (typeof MOYENS_RELANCE)[number];
export const LIBELLE_MOYEN_RELANCE: Record<MoyenRelance, string> = { APPEL: "Appel", SMS: "SMS", VISITE: "Visite", AUTRE: "Autre" };
export const ROLES_RELANCE = ["CAFETARIA", "RESTAURANT", "COMPTABLE", "CAISSIER", "PATRON"];
export const MESSAGE_RELANCE_INVALIDE = "Choisissez comment le client a été relancé (appel, SMS, visite, autre).";
export const MESSAGE_RELANCE_FERMEE = "Ce crédit n'est plus à payer : inutile de relancer le client.";

/** Qui relance : le comptable, la caisse, le patron partout ; un vendeur, les crédits de SON comptoir. */
export function raisonRefusRelance(role: string, poste: { pointDeVenteId?: string | null; pointDeVentePrincipalId?: string | null }, c: { statut: string; pointDeVenteId?: string | null }, moyen: string): string | null {
  if (!ROLES_RELANCE.includes(role)) return "Seuls le comptoir, le comptable, la caisse et le patron relancent les clients.";
  if ((role === "CAFETARIA" || role === "RESTAURANT") && c.pointDeVenteId && (poste.pointDeVenteId ?? poste.pointDeVentePrincipalId ?? null) !== c.pointDeVenteId) return MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR;
  if (c.statut !== "OUVERTE") return MESSAGE_RELANCE_FERMEE;
  if (!(MOYENS_RELANCE as readonly string[]).includes(moyen)) return MESSAGE_RELANCE_INVALIDE;
  return null;
}

/** Le SMS de relance, poli et court (le vendeur peut le modifier avant de l'envoyer). */
export function texteRelance(p: { nom: string; hotel: string; du: { USD: number; CDF: number } }): string {
  const f = (n: number, d: Code) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
  const montant = [p.du.USD ? f(p.du.USD, "USD") : "", p.du.CDF ? f(p.du.CDF, "CDF") : ""].filter(Boolean).join(" + ");
  return `Bonjour ${p.nom}, ${p.hotel} vous rappelle qu'il reste ${montant} à payer sur votre crédit. Merci de passer le régler. Bonne journée.`;
}

/** Un séjour terminé (le client est parti) sans facture : ce qu'il doit encore, comme un crédit (même liste). */
export interface SejourPourCreance extends EntreeFactureSejour {
  reservationId: string;
  statut: string;
  aUneFacture: boolean;
  clientNom: string;
  clientTelephone: string | null;
  chambre: string;
  departLe: string | Date | null;
}

export interface LigneSejourNonPaye {
  reservationId: string;
  nom: string;
  telephone: string;
  chambre: string;
  du: { USD: number; CDF: number };
  /** Jours depuis le départ du client. */
  depuis: number;
  parti: string;
}

export function sejoursNonPayes(sejours: readonly SejourPourCreance[], maintenant: string | Date | number = Date.now()): LigneSejourNonPaye[] {
  const lignes: LigneSejourNonPaye[] = [];
  for (const s of sejours) {
    if (s.statut !== "TERMINEE" || s.aUneFacture) continue;
    const t = totauxFactureSejour(s);
    if (!t.montantTotalUSD && !t.montantTotalCDF) continue;
    const parti = new Date(s.departLe ?? s.dateDepart).toISOString();
    lignes.push({ reservationId: s.reservationId, nom: s.clientNom, telephone: s.clientTelephone ?? "", chambre: s.chambre, du: { USD: t.montantTotalUSD, CDF: t.montantTotalCDF }, depuis: ancienneteJours(parti, maintenant), parti });
  }
  return lignes.sort((a, b) => b.depuis - a.depuis || a.nom.localeCompare(b.nom, "fr"));
}

