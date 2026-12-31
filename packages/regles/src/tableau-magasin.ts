/**
 * Tableau du magasin (lot 2, étape 4, 31/12/2026) : ce que le magasinier, le comptable et le patron voient d'un coup d'œil. Calculé sur
 * l'appareil, à partir du miroir local (produits, lignes de stock, envois, demandes, livraisons, mouvements) : il marche sans connexion et ne
 * coûte rien au serveur. Le serveur utilise `repartitionDuStock` pour GET /stock/emplacements : mêmes chiffres partout.
 */
import { arrondiQuantite, stockDuPrincipal } from "./stock-emplacement";

export interface PointRepartition {
  id: string;
  nom: string;
  type: string;
  principal: boolean;
}

export interface ProduitRepartition {
  id: string;
  nom: string;
  categorie: string;
  stockActuel: number | string;
}

export interface LigneRepartition {
  produitId: string;
  nom: string;
  categorie: string;
  total: number;
  /** Une case par point de vente, dans l'ordre des points. */
  parEmplacement: { pointDeVenteId: string; quantite: number }[];
}

/**
 * Stock de chaque produit dans chaque point de vente. Le comptoir principal n'a pas de ligne : sa part = total − les autres (lot 2.2).
 * `points` : les points actifs, dans l'ordre d'affichage ; `principalId` peut manquer (hôtel d'avant le lot 2.2).
 */
export function repartitionDuStock(
  points: readonly PointRepartition[],
  produits: readonly ProduitRepartition[],
  lignes: readonly { produitId: string; pointDeVenteId: string; quantite: number | string }[],
): LigneRepartition[] {
  const parProduit = new Map<string, { pointDeVenteId: string; quantite: number }[]>();
  for (const l of lignes) {
    const liste = parProduit.get(l.produitId) ?? [];
    liste.push({ pointDeVenteId: l.pointDeVenteId, quantite: Number(l.quantite) });
    parProduit.set(l.produitId, liste);
  }
  return produits.map((p) => {
    const autres = parProduit.get(p.id) ?? [];
    return {
      produitId: p.id,
      nom: p.nom,
      categorie: p.categorie,
      total: arrondiQuantite(Number(p.stockActuel)),
      parEmplacement: points.map((pt) => ({
        pointDeVenteId: pt.id,
        quantite: pt.principal ? stockDuPrincipal(p.stockActuel, autres) : arrondiQuantite(autres.find((a) => a.pointDeVenteId === pt.id)?.quantite ?? 0),
      })),
    };
  });
}

export interface PrixProduit {
  prix: number | string;
  devise: string;
  prixAchat?: number | string | null;
}

export interface ValeurPoint {
  pointDeVenteId: string | null;
  /** Articles avec une quantité positive à cet endroit. */
  articles: number;
  /** Valeur au prix d'achat, par devise (articles sans prix d'achat exclus, comptés dans `sansPrixAchat`). */
  achat: Record<string, number>;
  /** Valeur au prix de vente, par devise. */
  vente: Record<string, number>;
  /** Ce que rapporterait la vente de tout ce stock (vente − achat), sur les articles qui ont un prix d'achat. */
  benefice: Record<string, number>;
  sansPrixAchat: number;
}

function ajouter(acc: Record<string, number>, devise: string, montant: number): void {
  acc[devise] = Math.round(((acc[devise] ?? 0) + montant) * 100) / 100;
}

function valeurDe(pointDeVenteId: string | null, quantites: { produitId: string; quantite: number }[], prix: (id: string) => PrixProduit | undefined): ValeurPoint {
  const v: ValeurPoint = { pointDeVenteId, articles: 0, achat: {}, vente: {}, benefice: {}, sansPrixAchat: 0 };
  for (const { produitId, quantite } of quantites) {
    const p = prix(produitId);
    if (!p || quantite <= 0) continue;
    v.articles += 1;
    const vente = Number(p.prix) * quantite;
    ajouter(v.vente, p.devise, vente);
    if (p.prixAchat === undefined || p.prixAchat === null || p.prixAchat === "") {
      v.sansPrixAchat += 1;
      continue;
    }
    const achat = Number(p.prixAchat) * quantite;
    ajouter(v.achat, p.devise, achat);
    ajouter(v.benefice, p.devise, vente - achat);
  }
  return v;
}

/** Valeur du stock de chaque point (dans l'ordre des cases de la répartition), puis celle de tout l'hôtel (`pointDeVenteId: null`). Un stock négatif ne compte pas. */
export function valeurDuStock(
  repartition: readonly LigneRepartition[],
  pointsIds: readonly string[],
  prix: (produitId: string) => PrixProduit | undefined,
): { parPoint: ValeurPoint[]; total: ValeurPoint } {
  const parPoint = pointsIds.map((id, i) =>
    valeurDe(
      id,
      repartition.map((l) => ({ produitId: l.produitId, quantite: l.parEmplacement[i]?.quantite ?? 0 })),
      prix,
    ),
  );
  const total = valeurDe(null, repartition.map((l) => ({ produitId: l.produitId, quantite: l.total })), prix);
  return { parPoint, total };
}

/**
 * Un article vide (ou négatif) dans un point de vente alors qu'il en reste ailleurs : à envoyer. Un seul point = rien à proposer. Le magasin
 * (réserve) ne reçoit jamais de proposition : il se remplit par les livraisons, pas depuis les comptoirs.
 */
export interface AReapprovisionner {
  produitId: string;
  nom: string;
  pointDeVenteId: string;
  quantite: number;
  /** Le point qui en a le plus (et combien). */
  disponibleA: { pointDeVenteId: string; quantite: number };
}

export function aReapprovisionner(repartition: readonly LigneRepartition[], points: readonly Pick<PointRepartition, "id" | "type">[]): AReapprovisionner[] {
  const reserves = new Set(points.filter((p) => p.type === "MAGASIN").map((p) => p.id));
  const resultat: AReapprovisionner[] = [];
  for (const l of repartition) {
    if (l.parEmplacement.length < 2) continue;
    const plusFourni = l.parEmplacement.reduce((a, b) => (b.quantite > a.quantite ? b : a));
    if (plusFourni.quantite <= 0) continue;
    for (const e of l.parEmplacement) {
      if (e.quantite <= 0 && e.pointDeVenteId !== plusFourni.pointDeVenteId && !reserves.has(e.pointDeVenteId)) {
        resultat.push({ produitId: l.produitId, nom: l.nom, pointDeVenteId: e.pointDeVenteId, quantite: e.quantite, disponibleA: { ...plusFourni } });
      }
    }
  }
  return resultat;
}

/** Une demande attend depuis plus de 24 h, ou un envoi est en route depuis plus de 24 h : signalé en rouge. */
export const HEURES_RETARD_MAGASIN = 24;

export interface ElementAFaire<T> {
  element: T;
  heures: number;
  enRetard: boolean;
}

function age<T extends { createdAt: string | Date }>(liste: readonly T[], maintenant: Date): ElementAFaire<T>[] {
  return liste
    .map((element) => {
      const heures = Math.max(0, Math.floor((maintenant.getTime() - new Date(element.createdAt).getTime()) / 3_600_000));
      return { element, heures, enRetard: heures >= HEURES_RETARD_MAGASIN };
    })
    .sort((a, b) => b.heures - a.heures);
}

/** Ce qui attend quelqu'un : demandes à servir, envois pas encore confirmés, livraisons dont le comptable doit valider les prix. Plus ancien d'abord. */
export function aFaireMagasin<
  D extends { statut: string; createdAt: string | Date },
  T extends { statut: string; createdAt: string | Date },
  L extends { statut: string; createdAt: string | Date },
>(documents: { demandes: readonly D[]; transferts: readonly T[]; livraisons: readonly L[] }, maintenant: Date) {
  return {
    demandesEnAttente: age(documents.demandes.filter((d) => d.statut === "EN_ATTENTE"), maintenant),
    envoisEnRoute: age(documents.transferts.filter((t) => t.statut === "ENVOYE"), maintenant),
    livraisonsAValider: age(documents.livraisons.filter((l) => l.statut === "ENREGISTREE"), maintenant),
  };
}

/** Sans vente ni sortie depuis 30 jours, un article encore en stock « dort » : de l'argent immobilisé. */
export const JOURS_ARTICLE_DORMANT = 30;
/** Ce qui fait bouger un article : une vente, une perte, un envoi. Une entrée seule ne le réveille pas. */
const TYPES_SORTIE = new Set(["SORTIE_VENTE", "PERTE", "TRANSFERT"]);

export interface ArticleDormant {
  produitId: string;
  nom: string;
  stock: number;
  /** Dernière sortie connue, ou null s'il n'en a jamais eu. */
  derniereSortie: string | null;
}

/**
 * Articles en stock sans aucune sortie depuis `jours` jours. Un article créé depuis moins longtemps n'est pas compté (il n'a pas eu le temps).
 * `mouvements` : ceux que l'appareil connaît (une sortie plus ancienne que son historique local ne change rien : l'article dort quand même).
 */
export function articlesDormants(
  produits: readonly { id: string; nom: string; stockActuel: number | string; createdAt?: string | Date | null }[],
  mouvements: readonly { produitId: string; type: string; quantite: number | string; createdAt: string | Date }[],
  maintenant: Date,
  jours = JOURS_ARTICLE_DORMANT,
): ArticleDormant[] {
  const limite = maintenant.getTime() - jours * 86_400_000;
  const derniere = new Map<string, number>();
  for (const m of mouvements) {
    // Un TRANSFERT positif est une arrivée, pas une sortie.
    if (!TYPES_SORTIE.has(m.type) || (m.type === "TRANSFERT" && Number(m.quantite) > 0)) continue;
    const t = new Date(m.createdAt).getTime();
    if (t > (derniere.get(m.produitId) ?? 0)) derniere.set(m.produitId, t);
  }
  return produits
    .filter((p) => Number(p.stockActuel) > 0)
    .filter((p) => !p.createdAt || new Date(p.createdAt).getTime() <= limite)
    .filter((p) => (derniere.get(p.id) ?? 0) < limite)
    .map((p) => {
      const t = derniere.get(p.id);
      return { produitId: p.id, nom: p.nom, stock: arrondiQuantite(Number(p.stockActuel)), derniereSortie: t ? new Date(t).toISOString() : null };
    })
    .sort((a, b) => (a.derniereSortie ?? "").localeCompare(b.derniereSortie ?? "") || a.nom.localeCompare(b.nom));
}

export interface FiltreMouvements {
  produitId?: string;
  /** Point visé ; « principal » = les mouvements sans point (comptoir principal). */
  pointDeVenteId?: string;
  principalId?: string | null;
  /** Depuis ce nombre de jours (0 ou absent = tout). */
  jours?: number;
}

/** Filtre des mouvements par article, par point et par période (vue « Mouvements » du tableau du magasin). Plus récent d'abord. */
export function filtrerMouvements<M extends { produitId: string; pointDeVenteId?: string | null; createdAt: string | Date }>(
  mouvements: readonly M[],
  filtre: FiltreMouvements,
  maintenant: Date,
): M[] {
  const depuis = filtre.jours ? maintenant.getTime() - filtre.jours * 86_400_000 : 0;
  return mouvements
    .filter((m) => !filtre.produitId || m.produitId === filtre.produitId)
    .filter((m) => {
      if (!filtre.pointDeVenteId) return true;
      const point = m.pointDeVenteId ?? filtre.principalId ?? null;
      return point === filtre.pointDeVenteId;
    })
    .filter((m) => new Date(m.createdAt).getTime() >= depuis)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
