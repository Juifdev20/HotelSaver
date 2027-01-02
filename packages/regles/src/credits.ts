/**
 * Crédits et clients d'honneur (lot 5, étape 1 — 01/01/2027).
 *
 * Le vendeur accorde le crédit lui-même, sans validation (réponse de l'hôtel, 31/12/2026) ; la traçabilité est obligatoire : nom et téléphone
 * du client, articles, montant, date, vendeur. Une vente à crédit est un reçu au mode `CREDIT` : elle compte dans les ventes mais pas dans
 * l'argent à remettre (comme la note d'une chambre) ; elle fait naître une créance. Plafond facultatif par comptoir : ce que le client peut
 * devoir au total (toutes ses créances ouvertes), par devise.
 */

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
