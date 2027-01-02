/**
 * Écritures « d'abord sur l'appareil » : chaque action est appliquée au miroir local (l'écran la voit tout de suite) ET mise en file
 * d'envoi dans la MÊME transaction. Les règles métier de base sont vérifiées ici avec les mêmes messages que le serveur, pour que la
 * personne soit prévenue sur le champ ; le serveur reste l'autorité (il refuse ce que le miroir ne pouvait pas savoir).
 */
import {
  apresPaiement,
  raisonRefusPaiementCreance,
  raisonRefusRolePaiementCreance,
  resteDu,
  encoursClient,
  normaliserTelephone,
  raisonRefusClientCredit,
  raisonRefusEncaissementCredit,
  raisonRefusPlafond,
  acompteMaximal,
  refusModificationSejour,
  calculerEncaissement,
  MESSAGE_ACOMPTE_TROP_ELEVE,
  messagePlafondEssai,
  MESSAGE_COMPTE_ANNULE,
  raisonRefusAnnulationCompte,
  raisonRefusFermetureCompte,
  raisonRefusMouvementStock,
  raisonRefusConditionnement,
  arrondiQuantite,
  emplacementSepare,
  emplacementVise,
  idStockEmplacement,
  MESSAGE_EMPLACEMENT_VENDEUR,
  roleAffecteAUnPointDeVente,
  ErreurRegle,
  numeroRecuProvisoire,
  emplacementDuPoint,
  lignesRecues,
  manquesTransfert,
  messageStockInsuffisant,
  MESSAGE_ANNULATION_DEMANDE_RESERVEE,
  MESSAGE_ANNULATION_ENVOI_RESERVEE,
  MESSAGE_ARTICLES_INCONNUS,
  MESSAGE_DEMANDE_AUTRE_DESTINATION,
  MESSAGE_DEMANDE_DEJA_TRAITEE,
  MESSAGE_DEMANDE_INCONNUE,
  MESSAGE_ENVOI_INCONNU,
  MESSAGE_ENVOI_RESERVE,
  MESSAGE_FOURNISSEUR_INCONNU,
  MESSAGE_LIVRAISON_RESERVEE,
  MESSAGE_MEME_POINT,
  MESSAGE_MOTIF_OBLIGATOIRE,
  MESSAGE_PLATS_SANS_STOCK,
  MESSAGE_RECEPTION_AUTRE_POINT,
  MESSAGE_REFUS_RESERVE,
  MESSAGE_TRANSFERT_DEJA_TRAITE,
  peutAnnulerDemande,
  peutEnregistrerAchat,
  raisonRefusLivraison,
  estVendable,
  MESSAGE_MATIERE_NON_VENDUE,
  raisonRefusPrixProduit,
  raisonRefusUnite,
  consommationTheorique,
  normaliserRecette,
  raisonRefusRecette,
  peutEnvoyer,
  peutRecevoir,
  raisonRefusDemande,
  raisonRefusLignes,
  raisonRefusReception,
  stockDuPrincipal,
  jourCompact,
  repartirEnParts,
  sechevauchent,
  sommerParDevise,
  STATUTS_OCCUPANTS,
  totauxFactureSejour,
  appliquerComptage,
  argentDeLaJournee,
  aUneDifference,
  dansLaJournee,
  debutPremiereJournee,
  messageComptesOuverts,
  pointageDuJour,
  raisonRefusArgent,
  raisonRefusComptage,
  raisonRefusFermeture,
  MESSAGE_POINT_FERMETURE_INCONNU,
  type ComptageArticle,
  ecartVersement,
  MESSAGE_CAISSE_RESERVEE,
  MESSAGE_MOTIF_ANNULATION_RECEPTION,
  MESSAGE_VERSEMENT_ANNULE,
  MESSAGE_VERSEMENT_DEJA_RECU,
  MESSAGE_VERSEMENT_INCONNU,
  MESSAGE_VERSEMENT_PAS_RECU,
  peutTenirCaisse,
  raisonRefusNouveauVersement,
  departementDeDepense,
  raisonRefusModificationDepense,
  statutInitialDepense,
  raisonRefusValidation,
  peutDeclarerPerte,
  raisonRefusDeclarationPerte,
  valeurPerte,
  MESSAGE_PATRON_DEPENSE,
  MESSAGE_MOTIF_REFUS,
  MESSAGE_DEPENSE_PAS_A_VALIDER,
  MESSAGE_DEPENSE_PAS_A_PAYER,
  MESSAGE_PERTE_PAS_A_VALIDER,
  MESSAGE_ROLE_PERTE,
  MESSAGE_PRODUIT_PERTE,
  raisonRefusReceptionVersement,
  raisonRefusModePaiement,
  raisonRefusVisa,
  attenduDeLaCaisse,
  ecartCloture,
  jourDeLubumbashi,
  MESSAGE_CLOTURE_DEJA_FAITE,
  mouvementsDesClotures,
  mouvementsDesVersements,
  raisonRefusCloture,
  sortiesDesDepenses,
  MESSAGE_BON_PAS_A_VISER,
} from "@hotel-chicago/regles";
import type { EntitePull, TypeOperationPush } from "@hotel-chicago/api-client";
import type { LigneFileAttente } from "@hotel-chicago/sync-engine";
import type { OperationMagasin } from "./magasin";
import { erreur, exigerOperationnel, exigerRole, type Contexte } from "./contexte";
import { uuid } from "./references";

type Doc = Record<string, any>;
type Operation = Omit<LigneFileAttente, "id" | "createdAt" | "attempts" | "lastError">;

const iso = (d: Date) => d.toISOString();
const texte = (v: unknown) => (typeof v === "string" ? v.trim() : "");

export class Ecritures {
  constructor(private readonly ctx: Contexte) {}

  private get s() {
    return this.ctx.stockage;
  }

  private get v() {
    return this.ctx.vues;
  }

  private ecrire(collection: string, doc: Doc): OperationMagasin {
    return { type: "ecrire", collection, id: doc.id, valeur: doc };
  }

  private async agir(ecritures: OperationMagasin[], operation?: Operation): Promise<void> {
    await this.s.enregistrerAction(ecritures, operation);
    this.ctx.declencher();
  }

  /** Opération « modifier » : la version de départ est celle que l'appareil connaît (les modifications enchaînées sont gérées à l'envoi). */
  private modification(entiteType: TypeOperationPush, doc: Doc, payload: Record<string, unknown>, touche?: Operation["touche"]): Operation {
    return { entiteType, localId: doc.id, remoteId: doc.id, operation: "UPDATE", payload, baseSyncVersion: doc.syncVersion ?? 1, touche };
  }

  private creation(entiteType: TypeOperationPush, doc: Doc, payload: Record<string, unknown>, touche?: Operation["touche"]): Operation {
    return { entiteType, localId: doc.id, operation: "CREATE", payload, touche };
  }

  private base(extra: Doc = {}): Doc {
    const maintenant = iso(this.ctx.maintenant());
    return { hotelId: this.ctx.utilisateur().hotelId, createdAt: maintenant, updatedAt: maintenant, syncVersion: 1, ...extra };
  }

  /** Copie du document avec `updatedAt` à l'instant (la version serveur reste inchangée jusqu'à confirmation). */
  private touche(_entiteType: EntitePull, doc: Doc): Doc {
    return { ...doc, updatedAt: iso(this.ctx.maintenant()) };
  }

  // =============================================================== Chambres

  async creerChambre(d: { numero: string; type: string; prixParNuit: number; devise: string; statut?: string; photos?: string[] }) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "PATRON");
    const numero = texte(d.numero);
    if (!numero) throw erreur(400, "Le numéro de la chambre est obligatoire.");
    if (this.s.lister("Chambre").some((c) => c.numero === numero)) throw erreur(409, `Une chambre avec le numéro "${numero}" existe déjà.`);
    // Essai gratuit : même plafond et même message que le serveur (chambres.service.ts).
    const plafonds = u.abonnement?.plafondsEssai;
    if (plafonds && this.s.lister("Chambre").length >= plafonds.chambres) throw erreur(400, messagePlafondEssai.chambres(plafonds.chambres));
    const chambre = this.base({ id: uuid(), numero, type: d.type, prixParNuit: String(d.prixParNuit), devise: d.devise, statut: d.statut ?? "LIBRE", photos: d.photos ?? [] });
    await this.agir([this.ecrire("Chambre", chambre)], this.creation("Chambre", chambre, { ...d, numero }));
    return chambre;
  }

  async modifierChambre(id: string, d: Record<string, any>) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "RECEPTIONNISTE", "PATRON");
    const chambre = this.s.obtenir("Chambre", id);
    if (!chambre) throw erreur(404, `Aucune chambre trouvée avec l'identifiant ${id}.`);
    const champs: Doc = { ...d };
    if (champs.prixParNuit !== undefined) champs.prixParNuit = String(champs.prixParNuit);
    if (champs.numero !== undefined && this.s.lister("Chambre").some((c) => c.numero === champs.numero && c.id !== chambre.id)) {
      throw erreur(409, `Une chambre avec le numéro "${champs.numero}" existe déjà.`);
    }
    const maj = this.touche("Chambre", { ...chambre, ...champs });
    await this.agir([this.ecrire("Chambre", maj)], this.modification("Chambre", chambre, d));
    return maj;
  }

  // =============================================================== Produits & stock

  /** Conditionnement saisi → valeurs enregistrées, comme le serveur (produits.service.ts) : même message de refus. */
  private conditionnement(nomColis: unknown, piecesParColis: unknown): { nomColis: string | null; piecesParColis: number | null } {
    const pieces = piecesParColis === undefined || piecesParColis === null ? null : Number(piecesParColis);
    const nom = typeof nomColis === "string" ? nomColis.trim() : null;
    const refus = raisonRefusConditionnement({ nomColis: nom, piecesParColis: pieces });
    if (refus) throw erreur(400, refus);
    return pieces === null ? { nomColis: null, piecesParColis: null } : { nomColis: nom, piecesParColis: pieces };
  }

  async creerProduit(d: Record<string, any>) {
    const u = this.ctx.utilisateur();
    // Fixer les prix : le patron et le comptable (lot 2), comme le serveur.
    exigerRole(u, "PATRON", "COMPTABLE");
    // Essai gratuit : même plafond et même message que le serveur (produits.service.ts).
    const plafonds = u.abonnement?.plafondsEssai;
    if (plafonds && this.s.lister("Produit").length >= plafonds.produits) throw erreur(400, messagePlafondEssai.produits(plafonds.produits));
    if (d.codeBarres && this.s.lister("Produit").some((p) => p.codeBarres === d.codeBarres)) throw erreur(409, "Ce code-barres est déjà associé à un autre produit.");
    // Lot 6.2 : même contrôle du prix et de l'unité que le serveur (0 permis pour une matière seulement).
    const refusPrix = raisonRefusPrixProduit(d.typeProduit, Number(d.prix)) ?? raisonRefusUnite(d.unite) ?? this.refusRecette(d.typeProduit ?? "ARTICLE", d.recette);
    if (refusPrix) throw erreur(400, refusPrix);
    const produit = this.base({
      id: uuid(), nom: d.nom, categorie: d.categorie, prix: String(d.prix), devise: d.devise, typeProduit: d.typeProduit ?? "ARTICLE", photo: d.photo ?? null,
      stockActuel: String(d.stockActuel ?? 0), seuilAlerte: String(d.seuilAlerte ?? 0), prixAchat: d.prixAchat !== undefined ? String(d.prixAchat) : null, actif: true,
      commandableEnLigne: d.commandableEnLigne ?? false, description: d.description ?? null, portionsDisponibles: d.portionsDisponibles ?? null, codeBarres: d.codeBarres ?? null,
      ...this.conditionnement(d.nomColis, d.piecesParColis),
      unite: d.unite ?? null,
      recette: Array.isArray(d.recette) ? normaliserRecette(d.recette) : null,
    });
    await this.agir([this.ecrire("Produit", produit)], this.creation("Produit", produit, d));
    return produit;
  }

  async modifierProduit(id: string, d: Record<string, any>) {
    exigerRole(this.ctx.utilisateur(), "PATRON", "COMPTABLE");
    const produit = this.s.obtenir("Produit", id);
    if (!produit) throw erreur(404, `Aucun produit trouvé avec l'identifiant ${id}.`);
    const prixVise = d.prix ?? (produit.prix == null ? undefined : produit.prix);
    if ((d.prix !== undefined || d.typeProduit !== undefined) && prixVise !== undefined) {
      const refusPrix = raisonRefusPrixProduit(d.typeProduit ?? produit.typeProduit, Number(prixVise));
      if (refusPrix) throw erreur(400, refusPrix);
    }
    const refusUnite = raisonRefusUnite(d.unite) ?? (d.recette !== undefined ? this.refusRecette(d.typeProduit ?? produit.typeProduit, d.recette) : null);
    if (refusUnite) throw erreur(400, refusUnite);
    const champs: Doc = { ...d };
    // Lot 6.3 : fiche normalisée comme au serveur ; un produit qui cesse d'être un plat la perd.
    if (d.recette !== undefined) champs.recette = Array.isArray(d.recette) ? normaliserRecette(d.recette) : null;
    else if ((d.typeProduit ?? produit.typeProduit) !== "PLAT" && produit.recette != null) champs.recette = null;
    if (d.nomColis !== undefined || d.piecesParColis !== undefined) {
      Object.assign(
        champs,
        this.conditionnement(d.nomColis !== undefined ? d.nomColis : produit.nomColis, d.piecesParColis !== undefined ? d.piecesParColis : produit.piecesParColis)
      );
    }
    for (const cle of ["prix", "seuilAlerte", "prixAchat"]) if (champs[cle] !== undefined && champs[cle] !== null) champs[cle] = String(champs[cle]);
    const maj = this.touche("Produit", { ...produit, ...champs });
    await this.agir([this.ecrire("Produit", maj)], this.modification("Produit", produit, d));
    return maj;
  }

  /** Lot 6.3 : même contrôle de la fiche technique que le serveur (matières de l'hôtel connues sur l'appareil). */
  private refusRecette(typeProduit: string, recette: unknown): string | null {
    if (recette === undefined || recette === null) return null;
    const lignes = (Array.isArray(recette) ? recette : []).map((l: any) => ({ produitId: String(l?.produitId ?? ""), quantite: Number(l?.quantite) }));
    return raisonRefusRecette(typeProduit, lignes, lignes.map((l) => ({ id: l.produitId, typeProduit: this.s.obtenir("Produit", l.produitId)?.typeProduit ?? null })));
  }

  /**
   * Lot 6.3 : variations de stock de la fiche technique d'un plat (sens 1 = la cuisine consomme, -1 = retour), au point de la cuisine.
   * Négatif permis (comme au serveur). Le serveur refait le calcul à la synchronisation : en cas de doute, il a raison.
   */
  private variationsRecette(plat: Doc, quantite: number, sens: 1 | -1, cuisine: string | null, dejaModifies = new Map<string, Doc>()) {
    const ecritures: OperationMagasin[] = [];
    const touche: NonNullable<Operation["touche"]> = [];
    for (const l of consommationTheorique(plat.recette, quantite)) {
      const matiere = dejaModifies.get(l.produitId) ?? this.s.obtenir("Produit", l.produitId);
      if (!matiere) continue;
      const v = this.varierStock(matiere, cuisine, -sens * l.quantite);
      dejaModifies.set(l.produitId, v.produitMaj);
      ecritures.push(...v.ecritures);
      touche.push(...v.touche);
    }
    return { ecritures, touche };
  }

  /**
   * Variation du stock d'un produit à un emplacement (lot 2.2), comme le serveur (stock.service.ts) : comptoir principal (null) = le total
   * seul ; autre emplacement = sa ligne StockEmplacement (créée à 0 si absente, même identifiant que le serveur) ET le total.
   */
  private varierStock(
    produit: Doc,
    emplacement: string | null,
    delta: number
  ): { avant: number; produitMaj: Doc; ecritures: OperationMagasin[]; touche: NonNullable<Operation["touche"]> } {
    const total = this.touche("Produit", { ...produit, stockActuel: String(arrondiQuantite(Number(produit.stockActuel) + delta)) });
    if (emplacement === null) {
      return { avant: Number(produit.stockActuel), produitMaj: total, ecritures: [this.ecrire("Produit", total)], touche: [{ entiteType: "Produit", id: produit.id }] };
    }
    const id = idStockEmplacement(produit.id, emplacement);
    const ligne = this.s.obtenir("StockEmplacement", id);
    const avant = ligne ? Number(ligne.quantite) : 0;
    const maj = ligne
      ? this.touche("StockEmplacement", { ...ligne, quantite: String(arrondiQuantite(avant + delta)) })
      : this.base({ id, produitId: produit.id, pointDeVenteId: emplacement, quantite: String(arrondiQuantite(delta)) });
    return {
      avant,
      produitMaj: total,
      ecritures: [this.ecrire("StockEmplacement", maj), this.ecrire("Produit", total)],
      touche: [{ entiteType: "StockEmplacement", id }, { entiteType: "Produit", id: produit.id }],
    };
  }

  async creerMouvementStock(d: { produitId: string; type: "ENTREE" | "PERTE" | "AJUSTEMENT"; quantite: number; motif?: string; pointDeVenteId?: string; categorie?: "MOISIE" | "CASSE" }) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON", "COMPTABLE", "MAGASINIER");
    const refus = raisonRefusMouvementStock(u.role, d.type);
    if (refus) throw erreur(403, refus);
    const produit = this.v.produit(d.produitId);
    if (!produit) throw erreur(404, `Aucun produit trouvé avec l'identifiant ${d.produitId}.`);
    const quantite = Number(d.quantite);
    if (!Number.isFinite(quantite)) throw erreur(400, "La quantité est invalide.");
    if ((d.type === "ENTREE" || d.type === "PERTE") && quantite <= 0) throw erreur(400, `La quantité doit être positive pour ${d.type === "ENTREE" ? "une entrée de stock" : "un mouvement PERTE (le sens est déjà porté par le type)"}.`);
    const delta = d.type === "ENTREE" ? quantite : d.type === "PERTE" ? -quantite : quantite;
    // Emplacement : un vendeur ne touche qu'à SON comptoir (même message que le serveur) ; les autres choisissent, défaut = principal.
    const vendeur = roleAffecteAUnPointDeVente(u.role);
    if (vendeur && d.pointDeVenteId && d.pointDeVenteId !== (u.pointDeVenteId ?? u.pointDeVentePrincipalId)) throw erreur(403, MESSAGE_EMPLACEMENT_VENDEUR);
    const emplacement = emplacementVise(vendeur ? undefined : d.pointDeVenteId, u);
    const variation = this.varierStock(produit, emplacement, delta);
    if (variation.avant + delta < 0) throw erreur(409, `Stock insuffisant pour "${produit.nom}" : ${variation.avant} en stock, ${Math.abs(delta)} demandé(s).`);
    const categorie = d.type === "PERTE" && (d.categorie === "MOISIE" || d.categorie === "CASSE") ? d.categorie : null;
    const mouvement = this.base({ id: uuid(), produitId: produit.id, quantite: String(quantite), type: d.type, motif: d.motif ?? null, createdBy: u.userId, pointDeVenteId: emplacement, categorie, fermetureId: null });
    await this.agir(
      [this.ecrire("MouvementStock", mouvement), ...variation.ecritures],
      this.creation(
        "MouvementStock",
        mouvement,
        { produitId: d.produitId, type: d.type, quantite, motif: d.motif, ...(d.pointDeVenteId && !vendeur ? { pointDeVenteId: d.pointDeVenteId } : {}), ...(categorie ? { categorie } : {}) },
        variation.touche
      )
    );
    return { ...mouvement, produit: variation.produitMaj };
  }

  // =============================================================== Approvisionnement (lot 2.3)
  // Mêmes règles et mêmes messages que apps/api/src/approvisionnement (packages/regles). Les lignes du journal (MouvementStock) sont écrites
  // par le serveur et arrivent à la synchronisation ; ici, seuls le document et le stock changent, protégés jusqu'à confirmation.

  /** Articles cités, avec les mêmes refus que le serveur (inconnu, plat). */
  private articles(lignes: readonly { produitId: string; quantite: number }[]): Doc[] {
    const refus = raisonRefusLignes(lignes.map((l) => ({ produitId: l.produitId, quantite: Number(l.quantite) })));
    if (refus) throw erreur(400, refus);
    return lignes.map((l) => {
      const p = this.v.produit(l.produitId);
      if (!p) throw erreur(400, MESSAGE_ARTICLES_INCONNUS);
      if (p.typeProduit === "PLAT") throw erreur(400, MESSAGE_PLATS_SANS_STOCK);
      return p;
    });
  }

  /** Stock d'un article à un emplacement (null = principal : le total moins ce qui est rangé ailleurs, d'après ce que l'appareil connaît). */
  private disponible(produit: Doc, emplacement: string | null): number {
    if (emplacement !== null) return Number(this.s.obtenir("StockEmplacement", idStockEmplacement(produit.id, emplacement))?.quantite ?? 0);
    return stockDuPrincipal(produit.stockActuel, this.s.lister("StockEmplacement").filter((l) => l.produitId === produit.id));
  }

  private principal(): string | null {
    return this.ctx.utilisateur().pointDeVentePrincipalId ?? null;
  }

  /** Applique plusieurs variations de stock (une par article) et rassemble écritures et lignes protégées. */
  private variations(liste: { produit: Doc; emplacement: string | null; delta: number }[]) {
    const ecritures: OperationMagasin[] = [];
    const touche: NonNullable<Operation["touche"]> = [];
    for (const { produit, emplacement, delta } of liste) {
      if (delta === 0) continue;
      const v = this.varierStock(produit, emplacement, delta);
      ecritures.push(...v.ecritures);
      touche.push(...v.touche);
    }
    return { ecritures, touche };
  }

  async creerTransfert(d: { sourceId: string; destinationId: string; demandeId?: string; note?: string; lignes: { produitId: string; quantite: number }[] }) {
    const u = this.ctx.utilisateur();
    if (!peutEnvoyer(u.role)) throw erreur(403, MESSAGE_ENVOI_RESERVE);
    const produits = this.articles(d.lignes);
    if (d.sourceId === d.destinationId) throw erreur(400, MESSAGE_MEME_POINT);
    const demande = d.demandeId ? this.s.obtenir("DemandeStock", d.demandeId) : undefined;
    if (demande && demande.statut !== "EN_ATTENTE") throw erreur(409, MESSAGE_DEMANDE_DEJA_TRAITEE);
    if (demande && demande.pointDeVenteId !== d.destinationId) throw erreur(400, MESSAGE_DEMANDE_AUTRE_DESTINATION);
    const depart = emplacementDuPoint(d.sourceId, this.principal());
    const lignes = d.lignes.map((l, i) => ({ produitId: produits[i].id, nom: produits[i].nom, quantiteEnvoyee: arrondiQuantite(Number(l.quantite)), quantiteRecue: null }));
    for (let i = 0; i < lignes.length; i++) {
      const dispo = this.disponible(produits[i], depart);
      if (dispo - lignes[i].quantiteEnvoyee < 0) throw erreur(409, messageStockInsuffisant(produits[i].nom, dispo, lignes[i].quantiteEnvoyee));
    }
    const { ecritures, touche } = this.variations(lignes.map((l, i) => ({ produit: produits[i], emplacement: depart, delta: -l.quantiteEnvoyee })));
    const maintenant = iso(this.ctx.maintenant());
    const transfert = this.base({
      id: uuid(), sourceId: d.sourceId, destinationId: d.destinationId, demandeId: d.demandeId ?? null, lignes, statut: "ENVOYE", note: texte(d.note) || null,
      envoyeParId: u.userId, envoyeParNom: u.nom, recuParNom: null, recuLe: null, motifEcart: null, annuleParNom: null, annuleLe: null, motifAnnulation: null,
    });
    if (demande) {
      ecritures.push(this.ecrire("DemandeStock", this.touche("DemandeStock", { ...demande, statut: "SERVIE", transfertId: transfert.id, traiteeParNom: u.nom, traiteeLe: maintenant })));
      touche.push({ entiteType: "DemandeStock", id: demande.id });
    }
    const payload = { sourceId: d.sourceId, destinationId: d.destinationId, ...(d.demandeId ? { demandeId: d.demandeId } : {}), ...(texte(d.note) ? { note: texte(d.note) } : {}), lignes: d.lignes };
    await this.agir([this.ecrire("TransfertStock", transfert), ...ecritures], this.creation("TransfertStock", transfert, payload, touche));
    return transfert;
  }

  async recevoirTransfert(id: string, d: { lignes?: { produitId: string; quantiteRecue: number }[]; motif?: string } = {}) {
    const u = this.ctx.utilisateur();
    const t = this.s.obtenir("TransfertStock", id);
    if (!t) throw erreur(404, MESSAGE_ENVOI_INCONNU);
    if (t.statut !== "ENVOYE") throw erreur(409, MESSAGE_TRANSFERT_DEJA_TRAITE);
    if (!peutRecevoir(u.role, u, t.destinationId)) throw erreur(403, MESSAGE_RECEPTION_AUTRE_POINT);
    const recues = Object.fromEntries((d.lignes ?? []).map((l) => [l.produitId, Number(l.quantiteRecue)]));
    const refus = raisonRefusReception(t.lignes, recues, d.motif);
    if (refus) throw erreur(400, refus);
    const apres = lignesRecues(t.lignes as { produitId: string; quantiteEnvoyee: number }[], recues);
    const manque = manquesTransfert(apres).length > 0;
    const arrivee = emplacementDuPoint(t.destinationId, this.principal());
    const { ecritures, touche } = this.variations(
      apres.flatMap((l) => {
        const produit = this.v.produit(l.produitId);
        return produit ? [{ produit, emplacement: arrivee, delta: l.quantiteRecue }] : [];
      })
    );
    const maj = this.touche("TransfertStock", {
      ...t, statut: "RECU", lignes: apres, recuParId: u.userId, recuParNom: u.nom, recuLe: iso(this.ctx.maintenant()), motifEcart: manque ? texte(d.motif) : null,
    });
    touche.push({ entiteType: "TransfertStock", id: t.id });
    const payload = { transfertId: t.id, action: "RECEVOIR", ...(d.lignes?.length ? { lignes: d.lignes } : {}), ...(texte(d.motif) ? { motif: texte(d.motif) } : {}) };
    await this.agir([this.ecrire("TransfertStock", maj), ...ecritures], { entiteType: "ActionTransfert", localId: uuid(), operation: "CREATE", payload, touche });
    return maj;
  }

  async annulerTransfert(id: string, motifSaisi: string) {
    const u = this.ctx.utilisateur();
    if (!peutEnvoyer(u.role)) throw erreur(403, MESSAGE_ANNULATION_ENVOI_RESERVEE);
    const motif = texte(motifSaisi);
    if (!motif) throw erreur(400, MESSAGE_MOTIF_OBLIGATOIRE);
    const t = this.s.obtenir("TransfertStock", id);
    if (!t) throw erreur(404, MESSAGE_ENVOI_INCONNU);
    if (t.statut !== "ENVOYE") throw erreur(409, MESSAGE_TRANSFERT_DEJA_TRAITE);
    const depart = emplacementDuPoint(t.sourceId, this.principal());
    const { ecritures, touche } = this.variations(
      (t.lignes as { produitId: string; quantiteEnvoyee: number }[]).flatMap((l) => {
        const produit = this.v.produit(l.produitId);
        return produit ? [{ produit, emplacement: depart, delta: l.quantiteEnvoyee }] : [];
      })
    );
    const maj = this.touche("TransfertStock", { ...t, statut: "ANNULE", annuleParNom: u.nom, annuleLe: iso(this.ctx.maintenant()), motifAnnulation: motif });
    touche.push({ entiteType: "TransfertStock", id: t.id });
    const demande = t.demandeId ? this.s.obtenir("DemandeStock", t.demandeId) : undefined;
    if (demande && demande.statut === "SERVIE" && demande.transfertId === t.id) {
      ecritures.push(this.ecrire("DemandeStock", this.touche("DemandeStock", { ...demande, statut: "EN_ATTENTE", transfertId: null, traiteeParNom: null, traiteeLe: null })));
      touche.push({ entiteType: "DemandeStock", id: demande.id });
    }
    await this.agir([this.ecrire("TransfertStock", maj), ...ecritures], { entiteType: "ActionTransfert", localId: uuid(), operation: "CREATE", payload: { transfertId: t.id, action: "ANNULER", motif }, touche });
    return maj;
  }

  async creerDemandeStock(d: { pointDeVenteId: string; note?: string; lignes: { produitId: string; quantite: number }[] }) {
    const u = this.ctx.utilisateur();
    const interdit = raisonRefusDemande(u.role, u, d.pointDeVenteId);
    if (interdit) throw erreur(403, interdit);
    const produits = this.articles(d.lignes);
    const demande = this.base({
      id: uuid(), pointDeVenteId: d.pointDeVenteId, note: texte(d.note) || null, statut: "EN_ATTENTE", demandeParId: u.userId, demandeParNom: u.nom,
      traiteeParNom: null, traiteeLe: null, motifRefus: null, transfertId: null,
      lignes: d.lignes.map((l, i) => ({ produitId: produits[i].id, nom: produits[i].nom, quantite: arrondiQuantite(Number(l.quantite)) })),
    });
    const payload = { pointDeVenteId: d.pointDeVenteId, ...(texte(d.note) ? { note: texte(d.note) } : {}), lignes: d.lignes };
    await this.agir([this.ecrire("DemandeStock", demande)], this.creation("DemandeStock", demande, payload));
    return demande;
  }

  private demandeEnAttente(id: string): Doc {
    const demande = this.s.obtenir("DemandeStock", id);
    if (!demande) throw erreur(404, MESSAGE_DEMANDE_INCONNUE);
    if (demande.statut !== "EN_ATTENTE") throw erreur(409, MESSAGE_DEMANDE_DEJA_TRAITEE);
    return demande;
  }

  async refuserDemandeStock(id: string, motifSaisi: string) {
    const u = this.ctx.utilisateur();
    if (!peutEnvoyer(u.role)) throw erreur(403, MESSAGE_REFUS_RESERVE);
    const motif = texte(motifSaisi);
    if (!motif) throw erreur(400, MESSAGE_MOTIF_OBLIGATOIRE);
    const demande = this.demandeEnAttente(id);
    const maj = this.touche("DemandeStock", { ...demande, statut: "REFUSEE", motifRefus: motif, traiteeParNom: u.nom, traiteeLe: iso(this.ctx.maintenant()) });
    await this.agir([this.ecrire("DemandeStock", maj)], {
      entiteType: "ActionDemande", localId: uuid(), operation: "CREATE", payload: { demandeId: demande.id, action: "REFUSER", motif }, touche: [{ entiteType: "DemandeStock", id: demande.id }],
    });
    return maj;
  }

  async annulerDemandeStock(id: string) {
    const u = this.ctx.utilisateur();
    const demande = this.s.obtenir("DemandeStock", id);
    if (!demande) throw erreur(404, MESSAGE_DEMANDE_INCONNUE);
    if (!peutAnnulerDemande(u.role, u, demande.pointDeVenteId)) throw erreur(403, MESSAGE_ANNULATION_DEMANDE_RESERVEE);
    this.demandeEnAttente(id);
    const maj = this.touche("DemandeStock", { ...demande, statut: "ANNULEE", traiteeParNom: u.nom, traiteeLe: iso(this.ctx.maintenant()) });
    await this.agir([this.ecrire("DemandeStock", maj)], {
      entiteType: "ActionDemande", localId: uuid(), operation: "CREATE", payload: { demandeId: demande.id, action: "ANNULER" }, touche: [{ entiteType: "DemandeStock", id: demande.id }],
    });
    return maj;
  }

  async creerLivraison(d: { fournisseurId?: string; pointDeVenteId: string; reference?: string; note?: string; lignes: { produitId: string; quantite: number; colis?: number; prixAchatUnitaire?: number }[] }) {
    const u = this.ctx.utilisateur();
    if (!peutEnregistrerAchat(u.role)) throw erreur(403, MESSAGE_LIVRAISON_RESERVEE);
    // Lot 6.2 : le restaurant enregistre seulement ses achats de matières, livrés chez lui (comme le serveur).
    const refusAchat = raisonRefusLivraison(u.role, { pointDeVenteId: u.pointDeVenteId, pointDeVentePrincipalId: this.principal() }, d.pointDeVenteId,
      d.lignes.map((l) => ({ typeProduit: this.s.obtenir("Produit", l.produitId)?.typeProduit ?? null })));
    if (refusAchat) throw erreur(403, refusAchat);
    const produits = this.articles(d.lignes);
    const fournisseur = d.fournisseurId ? this.s.obtenir("Fournisseur", d.fournisseurId) : undefined;
    if (d.fournisseurId && !fournisseur) throw erreur(400, MESSAGE_FOURNISSEUR_INCONNU);
    const arrivee = emplacementDuPoint(d.pointDeVenteId, this.principal());
    const lignes = d.lignes.map((l, i) => ({
      produitId: produits[i].id, nom: produits[i].nom, quantite: arrondiQuantite(Number(l.quantite)), colis: l.colis ?? null,
      prixAchatUnitaire: l.prixAchatUnitaire === undefined || l.prixAchatUnitaire === null ? null : String(Math.round(Number(l.prixAchatUnitaire) * 10000) / 10000),
      devise: produits[i].devise,
    }));
    const { ecritures, touche } = this.variations(lignes.map((l, i) => ({ produit: produits[i], emplacement: arrivee, delta: l.quantite })));
    const livraison = this.base({
      id: uuid(), fournisseurId: d.fournisseurId ?? null, fournisseurNom: fournisseur?.nom ?? null, pointDeVenteId: d.pointDeVenteId, reference: texte(d.reference).slice(0, 80) || null,
      note: texte(d.note) || null, lignes, statut: "ENREGISTREE", creeParId: u.userId, creeParNom: u.nom, valideeParNom: null, valideeLe: null,
    });
    await this.agir([this.ecrire("LivraisonStock", livraison), ...ecritures], this.creation("LivraisonStock", livraison, { ...d }, touche));
    return livraison;
  }

  // =============================================================== Clients

  async modifierClient(id: string, d: Record<string, any>) {
    exigerRole(this.ctx.utilisateur(), "RECEPTIONNISTE", "PATRON");
    const client = this.s.obtenir("Client", id);
    if (!client) throw erreur(404, `Aucun client trouvé avec l'identifiant ${id}.`);
    const maj = this.touche("Client", { ...client, ...d });
    await this.agir([this.ecrire("Client", maj)], this.modification("Client", client, d));
    return this.v.clientAvecSejours(maj);
  }

  // =============================================================== Réservations

  private verifierAbsenceDeConflit(chambreId: string, arrivee: string, depart: string, sauf?: string) {
    const conflit = this.s
      .lister("Reservation")
      .some((r) => r.chambreId === chambreId && r.id !== sauf && (STATUTS_OCCUPANTS as readonly string[]).includes(r.statut) && sechevauchent({ dateArrivee: arrivee, dateDepart: depart }, r));
    if (conflit) throw erreur(409, "Cette chambre est déjà réservée sur une partie de cette période. Choisissez d'autres dates ou une autre chambre.");
  }

  async creerReservation(d: Record<string, any>) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "RECEPTIONNISTE", "PATRON");
    exigerOperationnel(u);
    if (Boolean(d.clientId) === Boolean(d.client)) throw erreur(400, "Fournir soit clientId (client existant), soit client (nouveau client), jamais les deux ni aucun des deux.");
    const arrivee = new Date(d.dateArrivee), depart = new Date(d.dateDepart);
    if (Number.isNaN(arrivee.getTime()) || Number.isNaN(depart.getTime())) throw erreur(400, "Les dates sont invalides.");
    if (arrivee >= depart) throw erreur(400, "La date de départ doit être postérieure à la date d'arrivée.");
    const chambre = this.v.chambre(d.chambreId);
    if (!chambre) throw erreur(404, `Aucune chambre trouvée avec l'identifiant ${d.chambreId}.`);
    if (d.clientId && !this.v.client(d.clientId)) throw erreur(404, `Aucun client trouvé avec l'identifiant ${d.clientId}.`);
    const chambreId = chambre.id;
    this.verifierAbsenceDeConflit(chambreId, iso(arrivee), iso(depart));
    if (d.acompte !== undefined && Number(d.acompte) > acompteMaximal(Number(chambre.prixParNuit), arrivee, depart) + 0.005) throw erreur(400, MESSAGE_ACOMPTE_TROP_ELEVE);

    const ecritures: OperationMagasin[] = [];
    let client = d.clientId ? this.v.client(d.clientId)! : null;
    if (!client) {
      const c = d.client;
      if (!texte(c?.nom)) throw erreur(400, "Le nom du client est obligatoire.");
      client = this.base({ id: uuid(), nom: texte(c.nom), telephone: c.telephone ?? null, email: c.email ?? null, typePiece: c.typePiece ?? null, numeroPiece: c.numeroPiece ?? null, notes: null });
      ecritures.push(this.ecrire("Client", client));
    }
    const installer = d.installerImmediatement === true;
    const reservation = this.base({
      id: uuid(), chambreId, clientId: client.id, dateArrivee: iso(arrivee), dateDepart: iso(depart), acompte: String(d.acompte ?? 0), note: d.note ?? null,
      statut: installer ? "EN_COURS" : "CONFIRMEE", origine: "RECEPTION",
      // Le lien de suivi n'existe qu'une fois la réservation enregistrée par le serveur (c'est lui qui crée le secret) : vide d'ici là.
      arriveeLe: installer ? this.ctx.maintenant().toISOString() : null, departLe: null,
      jetonSuivi: "", heureArriveePrevue: null, demandeClient: null, preEnregistreLe: null, reponseReception: null, annuleLe: null, motifAnnulation: null, createdBy: u.userId,
    });
    ecritures.push(this.ecrire("Reservation", reservation));
    const touche: Operation["touche"] = [];
    if (installer) {
      ecritures.push(this.ecrire("Chambre", this.touche("Chambre", { ...chambre, statut: "OCCUPEE" })));
      touche.push({ entiteType: "Chambre", id: chambreId });
    }
    const payload: Record<string, unknown> = {
      chambreId, dateArrivee: d.dateArrivee, dateDepart: d.dateDepart, acompte: d.acompte, note: d.note, installerImmediatement: installer || undefined,
      ...(d.clientId ? { clientId: client.id } : { client: d.client, clientLocalId: client.id }),
    };
    await this.agir(ecritures, this.creation("Reservation", reservation, payload, touche));
    return this.v.reservation(reservation);
  }

  async modifierReservation(id: string, d: Record<string, any>) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "RECEPTIONNISTE", "PATRON");
    exigerOperationnel(u);
    const r = this.s.obtenir("Reservation", id);
    if (!r) throw erreur(404, `Aucune réservation trouvée avec l'identifiant ${id}.`);
    if (r.statut === "ANNULEE" || r.statut === "TERMINEE") throw erreur(409, `Impossible de modifier une réservation ${r.statut === "ANNULEE" ? "annulée" : "déjà terminée"}.`);
    const arrivee = d.dateArrivee ? new Date(d.dateArrivee).toISOString() : r.dateArrivee;
    const depart = d.dateDepart ? new Date(d.dateDepart).toISOString() : r.dateDepart;
    if (new Date(arrivee) >= new Date(depart)) throw erreur(400, "La date de départ doit être postérieure à la date d'arrivée.");
    // Même règle que le serveur (packages/regles) : acompte figé à la hausse après l'arrivée, tout figé une fois le séjour encaissé.
    const facture = this.v.factureDeReservation(r.id);
    const refus = refusModificationSejour({
      statut: r.statut,
      acompteActuel: Number(r.acompte),
      acompteVoulu: d.acompte !== undefined ? Number(d.acompte) : undefined,
      datesChangent: new Date(arrivee).getTime() !== new Date(r.dateArrivee).getTime() || new Date(depart).getTime() !== new Date(r.dateDepart).getTime(),
      dejaEncaisse: !!facture && !facture.annuleLe,
    });
    if (refus) throw erreur(409, refus);
    if (d.dateArrivee || d.dateDepart) this.verifierAbsenceDeConflit(r.chambreId, arrivee, depart, r.id);
    const champs: Doc = { dateArrivee: arrivee, dateDepart: depart };
    const chambreDeLaReservation = this.v.chambre(r.chambreId);
    const acompteVoulu = d.acompte !== undefined ? Number(d.acompte) : Number(r.acompte);
    if (chambreDeLaReservation && acompteVoulu > acompteMaximal(Number(chambreDeLaReservation.prixParNuit), arrivee, depart) + 0.005) throw erreur(400, MESSAGE_ACOMPTE_TROP_ELEVE);
    if (d.acompte !== undefined) champs.acompte = String(d.acompte);
    if (d.note !== undefined) champs.note = d.note;
    if (d.reponseReception !== undefined) champs.reponseReception = d.reponseReception;
    const maj = this.touche("Reservation", { ...r, ...champs });
    await this.agir([this.ecrire("Reservation", maj)], this.modification("Reservation", r, d));
    return this.v.reservation(maj);
  }

  private async ordreReservation(id: string, action: "CONFIRMER" | "ANNULER" | "CHECK_IN" | "CHECK_OUT", motif?: string) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "RECEPTIONNISTE", "PATRON");
    if (action !== "ANNULER") exigerOperationnel(u);
    const r = this.s.obtenir("Reservation", id);
    if (!r) throw erreur(404, `Aucune réservation trouvée avec l'identifiant ${id}.`);
    const chambre = this.v.chambre(r.chambreId);
    const maintenant = iso(this.ctx.maintenant());
    const ecritures: OperationMagasin[] = [];
    const touche: Operation["touche"] = [{ entiteType: "Reservation", id: r.id }];
    let maj: Doc;
    let chambreMaj: Doc | undefined;

    if (action === "CONFIRMER") {
      if (r.statut !== "EN_ATTENTE") throw erreur(409, `Cette réservation ne peut pas être confirmée (statut actuel : ${r.statut}). Seule une demande EN_ATTENTE peut être validée.`);
      this.verifierAbsenceDeConflit(r.chambreId, r.dateArrivee, r.dateDepart, r.id);
      maj = this.touche("Reservation", { ...r, statut: "CONFIRMEE" });
    } else if (action === "ANNULER") {
      if (r.statut === "ANNULEE") throw erreur(409, "Cette réservation est déjà annulée.");
      if (r.statut === "TERMINEE") throw erreur(409, "Impossible d'annuler une réservation déjà terminée.");
      if (!texte(motif)) throw erreur(400, "Le motif d'annulation est obligatoire (traçabilité, section 17).");
      maj = this.touche("Reservation", { ...r, statut: "ANNULEE", annuleLe: maintenant, motifAnnulation: texte(motif) });
    } else if (action === "CHECK_IN") {
      if (r.statut !== "CONFIRMEE") throw erreur(409, `Cette réservation ne peut pas être enregistrée en arrivée (statut actuel : ${r.statut}). Seule une réservation CONFIRMEE peut faire l'objet d'un check-in.`);
      maj = this.touche("Reservation", { ...r, statut: "EN_COURS", arriveeLe: maintenant });
      chambreMaj = chambre && this.touche("Chambre", { ...chambre, statut: "OCCUPEE" });
    } else {
      if (r.statut !== "EN_COURS") throw erreur(409, `Cette réservation ne peut pas être enregistrée en départ (statut actuel : ${r.statut}). Seule une réservation EN_COURS (client déjà arrivé) peut faire l'objet d'un check-out.`);
      maj = this.touche("Reservation", { ...r, statut: "TERMINEE", departLe: maintenant });
      chambreMaj = chambre && this.touche("Chambre", { ...chambre, statut: "NETTOYAGE" });
    }
    ecritures.push(this.ecrire("Reservation", maj));
    if (chambreMaj) {
      ecritures.push(this.ecrire("Chambre", chambreMaj));
      touche.push({ entiteType: "Chambre", id: chambreMaj.id });
    }
    const ordre = { id: uuid() };
    await this.agir(ecritures, { entiteType: "ActionReservation", localId: ordre.id, operation: "CREATE", payload: { reservationId: r.id, action, ...(motif ? { motif: texte(motif) } : {}) }, touche });
    return { maj, chambre: chambreMaj };
  }

  async confirmerReservation(id: string) {
    const { maj } = await this.ordreReservation(id, "CONFIRMER");
    return this.v.reservation(maj);
  }

  async annulerReservation(id: string, motif: string) {
    const { maj } = await this.ordreReservation(id, "ANNULER", motif);
    return maj;
  }

  async checkIn(id: string) {
    const { maj, chambre } = await this.ordreReservation(id, "CHECK_IN");
    return { reservationId: maj.id, statutReservation: "EN_COURS", chambre };
  }

  async checkOut(id: string) {
    const { maj, chambre } = await this.ordreReservation(id, "CHECK_OUT");
    return { reservationId: maj.id, statutReservation: "TERMINEE", chambre };
  }

  // =============================================================== Numéros de reçus provisoires

  /** Réserve `n` numéros provisoires (compteur du jour sur cet appareil) ; l'écriture du compteur part avec l'action. */
  private numerosProvisoires(n: number): { numeros: string[]; ecriture: OperationMagasin } {
    const jour = jourCompact(this.ctx.maintenant());
    const cle = `compteurRecu:${jour}`;
    const depart = this.s.lireMeta<number>(cle) ?? 0;
    const numeros = Array.from({ length: n }, (_, i) => numeroRecuProvisoire(this.ctx.codePoste(), jour, depart + i + 1));
    return { numeros, ecriture: { type: "ecrire", collection: "_meta", id: cle, valeur: { id: cle, valeur: depart + n } } };
  }

  private cdfParUsd(): number | undefined {
    const taux = this.s.lireMeta<{ valeur: { cdfParUsd: string } | null }>("cache:tauxActuel")?.valeur;
    return taux ? Number(taux.cdfParUsd) : undefined;
  }

  // =============================================================== Facturation d'un séjour

  async creerFacture(d: { reservationId: string; modePaiement: string; deviseRegleeParClient?: string; montantRegleParClient?: number; deviseRenduChoisie?: string }) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "RECEPTIONNISTE", "PATRON");
    exigerOperationnel(u);
    if (d.modePaiement === "FACTURE_CHAMBRE") throw erreur(400, "Une facture de séjour se règle en espèces ou en mobile money.");
    const r = this.s.obtenir("Reservation", d.reservationId);
    if (!r) throw erreur(404, `Aucune réservation trouvée avec l'identifiant ${d.reservationId}.`);
    const chambre = this.v.chambre(r.chambreId);
    if (!chambre) throw erreur(404, "La chambre de cette réservation est introuvable sur cet appareil.");
    if (this.v.factureDeReservation(r.id)) throw erreur(409, "Cette réservation a déjà une facture. Utilisez l'annulation si elle est erronée.");
    if (r.statut !== "EN_COURS" && r.statut !== "TERMINEE") {
      throw erreur(409, `Impossible de facturer une réservation ${r.statut} : le client doit être arrivé (check-in) avant de pouvoir être facturé.`);
    }
    const ventesLiees = this.s.lister("VenteCafeteria").filter((x) => x.reservationLieeId === r.id && !x.annuleLe);
    const t = totauxFactureSejour({
      prixParNuit: Number(chambre.prixParNuit), deviseChambre: chambre.devise, dateArrivee: r.dateArrivee, dateDepart: r.dateDepart, acompte: Number(r.acompte),
      consommations: ventesLiees.map((x) => ({ montantTotalUSD: Number(x.montantTotalUSD), montantTotalCDF: Number(x.montantTotalCDF) })),
    });
    const croise = d.deviseRegleeParClient !== undefined || d.montantRegleParClient !== undefined;
    if (croise && t.montantTotalUSD > 0 && t.montantTotalCDF > 0) {
      throw erreur(400, "Cette facture mélange un montant dû en USD et en CDF (chambre + consommations cafétaria) : le paiement croisé automatique n'est pas supporté pour un total mixte (section 9.4). Réglez chaque devise séparément.");
    }
    let encaissement;
    try {
      encaissement = calculerEncaissement({
        montantDu: t.montantDu, deviseDue: t.deviseDue, deviseRegleeParClient: d.deviseRegleeParClient as any, montantRegleParClient: d.montantRegleParClient,
        deviseRenduChoisie: d.deviseRenduChoisie as any, cdfParUsd: this.cdfParUsd(),
      });
    } catch (e) {
      if (e instanceof ErreurRegle) throw erreur(400, e.message);
      throw e;
    }
    const { numeros, ecriture } = this.numerosProvisoires(1);
    const facture = this.base({
      id: uuid(), reservationId: r.id, montantChambre: String(t.montantChambre), deviseChambre: t.deviseChambre, montantTotalUSD: String(t.montantTotalUSD), montantTotalCDF: String(t.montantTotalCDF),
      modePaiement: d.modePaiement, deviseRegleeParClient: d.deviseRegleeParClient ?? null, montantRegleParClient: d.montantRegleParClient !== undefined ? String(d.montantRegleParClient) : null,
      tauxChangeApplique: encaissement.tauxChangeApplique !== undefined ? String(encaissement.tauxChangeApplique) : null,
      deviseMonnaieRendue: encaissement.deviseMonnaieRendue ?? null, montantMonnaieRendue: encaissement.montantMonnaieRendue !== undefined ? String(encaissement.montantMonnaieRendue) : null,
      numeroRecu: numeros[0], numeroProvisoire: numeros[0], imprimeLe: null, annuleLe: null, motifAnnulation: null,
      createdBy: this.ctx.utilisateur().userId, // qui encaisse (comme le serveur, 19/10/2026)
    });
    await this.agir(
      [this.ecrire("Facture", facture), ecriture],
      this.creation("Facture", facture, { reservationId: r.id, modePaiement: d.modePaiement, deviseRegleeParClient: d.deviseRegleeParClient, montantRegleParClient: d.montantRegleParClient, deviseRenduChoisie: d.deviseRenduChoisie, numeroProvisoire: numeros[0] }, [{ entiteType: "Reservation", id: r.id }])
    );
    return this.v.facture(facture);
  }

  // =============================================================== Cafétaria

  private compteOuvert(compteId: string): Doc {
    const c = this.s.obtenir("CompteCafeteria", compteId);
    if (!c) throw erreur(404, `Aucun compte cafétaria trouvé avec l'identifiant ${compteId}.`);
    if (c.statut === "ANNULE") throw erreur(409, MESSAGE_COMPTE_ANNULE);
    if (c.statut !== "OUVERT") throw erreur(409, "Ce compte cafétaria est déjà fermé (encaissé).");
    return c;
  }

  async ouvrirCompteCafeteria(d: { tableOuNom: string; nomPremierSousCompte?: string }) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    if (!texte(d.tableOuNom)) throw erreur(400, "Le nom de la table ou du client est obligatoire.");
    const compte = this.base({ id: uuid(), tableOuNom: texte(d.tableOuNom), statut: "OUVERT", origine: null, contactClient: null, noteClient: null, ouvertPar: u.userId, ouvertLe: iso(this.ctx.maintenant()), fermeLe: null });
    const premier = this.base({ id: uuid(), compteId: compte.id, nom: texte(d.nomPremierSousCompte) || "Personne 1", payeLe: null });
    await this.agir(
      [this.ecrire("CompteCafeteria", compte), this.ecrire("SousCompte", premier)],
      this.creation("CompteCafeteria", compte, { tableOuNom: compte.tableOuNom, nomPremierSousCompte: d.nomPremierSousCompte, premierSousCompteLocalId: premier.id })
    );
    return this.v.compte(compte);
  }

  async ajouterSousCompte(compteId: string, nom: string) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    const compte = this.compteOuvert(compteId);
    if (!texte(nom)) throw erreur(400, "Le nom de la personne est obligatoire.");
    const sc = this.base({ id: uuid(), compteId: compte.id, nom: texte(nom), payeLe: null });
    await this.agir([this.ecrire("SousCompte", sc)], this.creation("SousCompte", sc, { compteId: compte.id, nom: sc.nom }));
    return { ...sc, lignes: [] };
  }

  /** `options.cuisine` (lot 6.3) : emplacement où la cuisine prend ses matières (emplacementCuisine), connu par la liste des points. */
  async ajouterLigne(compteId: string, d: { sousCompteId: string; produitId: string; quantite: number }, options: { cuisine?: string | null } = {}) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    const compte = this.compteOuvert(compteId);
    const sc = this.s.obtenir("SousCompte", d.sousCompteId);
    if (!sc || sc.compteId !== compte.id) throw erreur(404, `Le sous-compte ${d.sousCompteId} n'appartient pas au compte ${compteId}.`);
    if (sc.payeLe) throw erreur(409, `${sc.nom} a déjà réglé sa part : on ne peut plus lui ajouter de consommation.`);
    const produit = this.v.produit(d.produitId);
    if (!produit) throw erreur(404, `Aucun produit trouvé avec l'identifiant ${d.produitId}.`);
    if (!produit.actif) throw erreur(409, `Le produit "${produit.nom}" n'est plus disponible à la vente.`);
    if (!estVendable(produit)) throw erreur(400, MESSAGE_MATIERE_NON_VENDUE);
    const quantite = Number(d.quantite);
    if (!(quantite > 0)) throw erreur(400, "La quantité doit être positive.");
    const estPlat = produit.typeProduit === "PLAT";
    // Lot 2.2 : le vendeur d'un comptoir autre que le principal vend dans le stock de SON comptoir (comme cafeteria.service.ts).
    const emplacement = emplacementSepare(u);
    let stock: { ecritures: OperationMagasin[]; touche: NonNullable<Operation["touche"]> } | undefined;
    if (!estPlat) {
      const variation = this.varierStock(produit, emplacement, -quantite);
      if (variation.avant - quantite < 0) throw erreur(409, `Stock insuffisant pour "${produit.nom}" : ${variation.avant} en stock, ${quantite} demandé(s).`);
      stock = variation;
    } else if (produit.portionsDisponibles != null) {
      if (produit.portionsDisponibles < quantite) throw erreur(409, `Plus assez de portions de "${produit.nom}" pour cette commande (épuisé ou presque).`);
      const produitMaj = this.touche("Produit", { ...produit, portionsDisponibles: produit.portionsDisponibles - quantite });
      stock = { ecritures: [this.ecrire("Produit", produitMaj)], touche: [{ entiteType: "Produit", id: produit.id }] };
    }
    if (estPlat) {
      const recette = this.variationsRecette(produit, quantite, 1, options.cuisine ?? null);
      if (recette.ecritures.length) stock = { ecritures: [...(stock?.ecritures ?? []), ...recette.ecritures], touche: [...(stock?.touche ?? []), ...recette.touche] };
    }
    const ligne = this.base({
      id: uuid(), sousCompteId: sc.id, produitId: produit.id, quantite: String(quantite), prixUnitaire: produit.prix, devise: produit.devise,
      statut: estPlat && u.cuisineActivee ? "EN_ATTENTE" : "SERVI", prisEnChargeA: null, pretA: null, note: null, pointDeVenteId: estPlat ? null : emplacement,
    });
    await this.agir(
      [this.ecrire("LigneCommande", ligne), ...(stock?.ecritures ?? [])],
      this.creation("LigneCommande", ligne, { compteId: compte.id, sousCompteId: sc.id, produitId: produit.id, quantite }, stock?.touche)
    );
    return this.v.ligneAvecProduit(ligne);
  }

  /** Annule un compte créé par erreur (19/10/2026) : mêmes règles et messages que le serveur (raisonRefusAnnulationCompte). Le
   * compte passe ANNULE, les articles retournent en stock et les portions des plats sont rendues, dans UNE action locale. */
  async annulerCompte(compteId: string, motif?: string | null, options: { cuisine?: string | null } = {}) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    const compte = this.s.obtenir("CompteCafeteria", compteId);
    if (!compte) throw erreur(404, `Aucun compte cafétaria trouvé avec l'identifiant ${compteId}.`);
    const sousComptes = this.v.sousComptes(compte.id);
    const ventes = this.s.lister("VenteCafeteria").filter((v) => v.compteId === compte.id);
    const refus = raisonRefusAnnulationCompte({ statut: compte.statut, sousComptes, ventes });
    if (refus) throw erreur(409, refus);

    // Par produit ET par comptoir (lot 2.2) : chaque article revient au comptoir qui l'a vendu, comme au serveur.
    const parProduit = new Map<string, { produitId: string; emplacement: string | null; quantite: number }>();
    for (const l of sousComptes.flatMap((sc) => sc.lignes)) {
      const cle = `${l.produitId}|${l.pointDeVenteId ?? ""}`;
      const courant = parProduit.get(cle) ?? { produitId: l.produitId, emplacement: l.pointDeVenteId ?? null, quantite: 0 };
      courant.quantite += Number(l.quantite);
      parProduit.set(cle, courant);
    }
    const ecritures: OperationMagasin[] = [];
    const touche: NonNullable<Operation["touche"]> = [{ entiteType: "CompteCafeteria", id: compte.id }];
    // Un même produit vendu à deux comptoirs : le total doit cumuler les deux retours (on relit le document déjà modifié).
    const produitsModifies = new Map<string, Doc>();
    for (const { produitId, emplacement, quantite } of parProduit.values()) {
      const p = produitsModifies.get(produitId) ?? this.s.obtenir("Produit", produitId);
      if (!p) continue;
      if (p.typeProduit === "PLAT") {
        // Lot 6.3 : les matières de la fiche technique reviennent à la cuisine, comme au serveur.
        const recette = this.variationsRecette(p, quantite, -1, options.cuisine ?? null, produitsModifies);
        ecritures.push(...recette.ecritures);
        touche.push(...recette.touche);
        // Plat « cuisiné à la commande » (portions illimitées) : rien à rendre.
        if (p.portionsDisponibles == null) continue;
        const maj = this.touche("Produit", { ...p, portionsDisponibles: Number(p.portionsDisponibles) + quantite });
        produitsModifies.set(produitId, maj);
        ecritures.push(this.ecrire("Produit", maj));
        touche.push({ entiteType: "Produit", id: produitId });
      } else {
        const variation = this.varierStock(p, emplacement, quantite);
        produitsModifies.set(produitId, variation.produitMaj);
        ecritures.push(...variation.ecritures);
        touche.push(...variation.touche);
      }
    }
    const raison = texte(motif) || null;
    const annule = this.touche("CompteCafeteria", { ...compte, statut: "ANNULE", annuleLe: iso(this.ctx.maintenant()), annulePar: u.userId, motifAnnulation: raison });
    ecritures.unshift(this.ecrire("CompteCafeteria", annule));
    await this.agir(ecritures, { entiteType: "ActionCompte", localId: uuid(), operation: "CREATE", payload: { compteId: compte.id, action: "ANNULER", motif: raison }, touche });
    return this.v.compte(annule);
  }

  /** « Terminer la table » (11/11/2026) : mêmes règles et messages que le serveur (raisonRefusFermetureCompte). Le compte passe FERME, en une action locale. */
  async fermerCompte(compteId: string) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    const compte = this.s.obtenir("CompteCafeteria", compteId);
    if (!compte) throw erreur(404, `Aucun compte cafétaria trouvé avec l'identifiant ${compteId}.`);
    const refus = raisonRefusFermetureCompte({ statut: compte.statut, sousComptes: this.v.sousComptes(compte.id) });
    if (refus) throw erreur(409, refus);
    const ferme = this.touche("CompteCafeteria", { ...compte, statut: "FERME", fermeLe: iso(this.ctx.maintenant()) });
    await this.agir([this.ecrire("CompteCafeteria", ferme)], { entiteType: "ActionCompte", localId: uuid(), operation: "CREATE", payload: { compteId: compte.id, action: "FERMER" }, touche: [{ entiteType: "CompteCafeteria", id: compte.id }] });
    return this.v.compte(ferme);
  }

  async majStatutLigne(ligneId: string, statut: "EN_PREPARATION" | "PRET" | "SERVI") {
    const u = this.ctx.utilisateur();
    // Lot 6.1 : la cuisine (RESTAURANT) fait avancer les plats, comme sur le serveur.
    exigerRole(u, "CAFETARIA", "PATRON", "RESTAURANT");
    const ligne = this.s.obtenir("LigneCommande", ligneId);
    if (!ligne) throw erreur(404, `Aucune ligne trouvée avec l'identifiant ${ligneId}.`);
    const ordre = ["EN_ATTENTE", "EN_PREPARATION", "PRET", "SERVI"];
    if (ordre.indexOf(statut) <= ordre.indexOf(ligne.statut)) throw erreur(409, `Cette ligne est déjà "${ligne.statut}" : le statut ne peut qu'avancer.`);
    const maintenant = iso(this.ctx.maintenant());
    const maj = this.touche("LigneCommande", { ...ligne, statut, ...(statut === "EN_PREPARATION" ? { prisEnChargeA: maintenant } : {}), ...(statut === "PRET" ? { pretA: maintenant } : {}) });
    await this.agir([this.ecrire("LigneCommande", maj)], { entiteType: "ActionLigne", localId: uuid(), operation: "CREATE", payload: { ligneId: ligne.id, statut }, touche: [{ entiteType: "LigneCommande", id: ligne.id }] });
    return this.v.ligneAvecProduit(maj);
  }

  async encaisserCompte(compteId: string, d: { mode: string; modePaiement: string; sousCompteId?: string; nombrePersonnes?: number; reservationLieeId?: string; deviseRegleeParClient?: string; montantRegleParClient?: number; deviseRenduChoisie?: string; gardeOuvert?: boolean;
    /** Lot 5.1 : vente à crédit — le client ; identifiant de la créance (repris par le serveur). */
    credit?: { nom: string; telephone: string };
    /** Plafonds des comptoirs connus (dernière liste lue) : jamais envoyés, ils servent au contrôle local du plafond. */
    plafonds?: readonly { id: string; plafondCreditUSD?: string | number | null; plafondCreditCDF?: string | number | null }[];
  }) {
    const u = this.ctx.utilisateur();
    exigerRole(u, "CAFETARIA", "PATRON");
    exigerOperationnel(u);
    const compte = this.compteOuvert(compteId);
    const tous = this.v.sousComptes(compte.id);
    const restants = tous.filter((sc) => !sc.payeLe);
    const lignes = restants.flatMap((sc) => sc.lignes);
    if (lignes.length === 0) throw erreur(400, "Impossible d'encaisser un compte sans aucune ligne de commande à régler.");
    let personne: Doc | undefined;
    if (d.mode === "UNE_PERSONNE") {
      if (!d.sousCompteId) throw erreur(400, "sousCompteId est obligatoire pour un encaissement UNE_PERSONNE.");
      personne = restants.find((sc) => sc.id === d.sousCompteId);
      if (!personne) {
        if (tous.find((sc) => sc.id === d.sousCompteId)?.payeLe) throw erreur(409, "Cette personne a déjà réglé sa part.");
        throw erreur(404, `Le sous-compte ${d.sousCompteId} n'appartient pas au compte ${compteId}.`);
      }
      if (personne.lignes.length === 0) throw erreur(400, `${personne.nom} n'a aucune consommation à régler.`);
    }
    if (d.modePaiement === "FACTURE_CHAMBRE" && !d.reservationLieeId) throw erreur(400, "reservationLieeId est obligatoire pour un règlement FACTURE_CHAMBRE.");
    const liee = d.reservationLieeId ? this.s.obtenir("Reservation", d.reservationLieeId) : undefined;
    if (d.reservationLieeId && !liee) throw erreur(404, `Aucune réservation trouvée avec l'identifiant ${d.reservationLieeId}.`);
    if (liee && d.modePaiement === "FACTURE_CHAMBRE" && (liee.statut !== "EN_COURS" || this.v.factureDeReservation(liee.id))) throw erreur(409, "Le règlement FACTURE_CHAMBRE exige un séjour en cours qui n'a pas encore été facturé.");
    const croise = d.deviseRegleeParClient !== undefined || d.montantRegleParClient !== undefined;
    if (croise && d.mode !== "GROUPE" && d.mode !== "UNE_PERSONNE") throw erreur(400, "Le paiement croisé n'est calculé que pour les modes d'encaissement GROUPE et UNE_PERSONNE dans cette version. Encaissez chaque vente séparément pour PAR_SOUS_COMPTE ou PARTAGE_EGAL.");
    if (d.mode === "PARTAGE_EGAL" && !d.nombrePersonnes) throw erreur(400, "nombrePersonnes est obligatoire pour un encaissement PARTAGE_EGAL.");
    if (!["GROUPE", "UNE_PERSONNE", "PAR_SOUS_COMPTE", "PARTAGE_EGAL"].includes(d.mode)) throw erreur(400, `Mode d'encaissement inconnu : ${d.mode}.`);

    const reglees = personne ? [personne] : restants.filter((sc) => sc.lignes.length > 0);
    // Lot 5.1 : vente à crédit — mêmes contrôles et messages que le serveur ; le plafond du comptoir se contrôle ICI (le serveur ne l'oppose
    // pas à une vente déjà faite sans connexion). L'encours du client = ses créances ouvertes connues de l'appareil, retrouvées par téléphone.
    const credit = d.modePaiement === "CREDIT";
    const telephone = credit ? normaliserTelephone(d.credit?.telephone) : "";
    if (credit) {
      const refus = raisonRefusEncaissementCredit(d) ?? raisonRefusClientCredit(d.credit);
      if (refus) throw erreur(400, refus);
      const lgs = reglees.flatMap((sc) => sc.lignes);
      const m = sommerParDevise(lgs as any);
      const pointId = lgs.find((l: Doc) => l.pointDeVenteId)?.pointDeVenteId ?? this.principal();
      const plafond = d.plafonds?.find((p) => p.id === pointId);
      const ouvertes = this.s.lister("Creance").filter((c) => c.statut === "OUVERTE" && c.clientTelephone === telephone).map((c) => ({ ...c, clientId: telephone }));
      const depasse = raisonRefusPlafond(encoursClient(ouvertes as any, telephone), { USD: m.usd, CDF: m.cdf }, plafond);
      if (depasse) throw erreur(400, depasse);
    }
    const maintenant = iso(this.ctx.maintenant());
    const vente = (montants: { usd: number; cdf: number }, extra: Doc, numero: string): Doc =>
      this.base({
        id: uuid(), compteId: compte.id, sousCompteId: null, montantTotalUSD: String(montants.usd), montantTotalCDF: String(montants.cdf), modePaiement: d.modePaiement,
        deviseRegleeParClient: null, montantRegleParClient: null, tauxChangeApplique: null, deviseMonnaieRendue: null, montantMonnaieRendue: null,
        reservationLieeId: d.reservationLieeId ?? null, numeroRecu: numero, numeroProvisoire: numero, imprimeLe: null, annuleLe: null, motifAnnulation: null, createdBy: u.userId, ...extra,
      });

    const groupe = (lgs: Doc[], sousCompteId?: string): Doc => {
      const m = sommerParDevise(lgs as any);
      if (m.usd > 0 && m.cdf > 0 && croise) throw erreur(400, "Ce compte mélange des articles en USD et en CDF : le paiement croisé automatique n'est pas supporté pour un total mixte (section 9.4). Réglez en espèces classiques ou par mobile money.");
      let enc;
      try {
        enc = calculerEncaissement({ montantDu: m.usd > 0 ? m.usd : m.cdf, deviseDue: m.usd > 0 ? "USD" : "CDF", deviseRegleeParClient: d.deviseRegleeParClient as any, montantRegleParClient: d.montantRegleParClient, deviseRenduChoisie: d.deviseRenduChoisie as any, cdfParUsd: this.cdfParUsd() });
      } catch (e) {
        if (e instanceof ErreurRegle) throw erreur(400, e.message);
        throw e;
      }
      return vente(m, {
        sousCompteId: sousCompteId ?? null, deviseRegleeParClient: d.deviseRegleeParClient ?? null, montantRegleParClient: d.montantRegleParClient !== undefined ? String(d.montantRegleParClient) : null,
        tauxChangeApplique: enc.tauxChangeApplique !== undefined ? String(enc.tauxChangeApplique) : null, deviseMonnaieRendue: enc.deviseMonnaieRendue ?? null,
        montantMonnaieRendue: enc.montantMonnaieRendue !== undefined ? String(enc.montantMonnaieRendue) : null,
      }, "");
    };

    // Les ventes à créer (sans numéro), selon le mode.
    let brouillons: Doc[];
    if (d.mode === "GROUPE") brouillons = [groupe(restants.flatMap((sc) => sc.lignes))];
    else if (d.mode === "UNE_PERSONNE") brouillons = [groupe(personne!.lignes, personne!.id)];
    else if (d.mode === "PAR_SOUS_COMPTE") brouillons = restants.filter((sc) => sc.lignes.length > 0).map((sc) => vente(sommerParDevise(sc.lignes as any), {}, ""));
    else {
      const m = sommerParDevise(lignes as any);
      const n = Number(d.nombrePersonnes);
      const usd = repartirEnParts(m.usd, 2, n), cdf = repartirEnParts(m.cdf, 0, n);
      brouillons = Array.from({ length: n }, (_, i) => vente({ usd: usd[i], cdf: cdf[i] }, {}, ""));
    }
    const { numeros, ecriture } = this.numerosProvisoires(brouillons.length);
    // Lot 3 : le comptoir du reçu = celui des articles réglés, comme au serveur (null = principal) ; aucune fermeture encore.
    const pointDuRecu = reglees.flatMap((sc) => sc.lignes).find((l: Doc) => l.pointDeVenteId)?.pointDeVenteId ?? null;
    const ventes: Doc[] = brouillons.map((b, i) => ({ ...b, numeroRecu: numeros[i], numeroProvisoire: numeros[i], pointDeVenteId: pointDuRecu, fermetureId: null }));

    const ecritures: OperationMagasin[] = [...ventes.map((x) => this.ecrire("VenteCafeteria", x)), ecriture];
    let creanceId: string | undefined;
    if (credit) {
      // La créance locale (même identifiant qu'au serveur) : visible tout de suite dans la liste ; la version du serveur la remplace ensuite.
      const v = ventes[0];
      const connu = this.s.lister("ClientCredit").find((c) => c.telephone === telephone);
      const nom = connu?.nom ?? d.credit!.nom.trim().slice(0, 120);
      creanceId = uuid();
      ecritures.push(this.ecrire("Creance", this.base({
        id: creanceId, clientId: connu?.id ?? null, clientNom: nom, clientTelephone: telephone, origine: "VENTE", venteId: v.id, numeroRecu: v.numeroRecu,
        pointDeVenteId: v.pointDeVenteId ?? this.principal(), libelle: `Reçu ${v.numeroRecu} — ${compte.tableOuNom}`, montantUSD: v.montantTotalUSD, montantCDF: v.montantTotalCDF,
        payeUSD: "0", payeCDF: "0", statut: "OUVERTE", accordeeParId: u.userId, accordeeParNom: u.nom ?? null, soldeeLe: null,
        historique: [{ action: "ACCORDEE", par: u.nom ?? "", le: maintenant }],
      })));
    }
    const touche: Operation["touche"] = [{ entiteType: "CompteCafeteria", id: compte.id }];
    for (const sc of reglees) {
      const { lignes: _l, ...brut } = sc;
      ecritures.push(this.ecrire("SousCompte", this.touche("SousCompte", { ...brut, payeLe: maintenant })));
      touche.push({ entiteType: "SousCompte", id: sc.id });
    }
    const ids = new Set(reglees.map((sc) => sc.id));
    const resteADevoir = restants.some((sc) => sc.lignes.length > 0 && !ids.has(sc.id));
    // « Il paie et il reste » (gardeOuvert) : la part est réglée, la table reste ouverte pour la suite.
    if (!resteADevoir && !d.gardeOuvert) ecritures.push(this.ecrire("CompteCafeteria", this.touche("CompteCafeteria", { ...compte, statut: "FERME", fermeLe: maintenant })));

    await this.agir(ecritures, {
      entiteType: "VenteCafeteria", localId: ventes[0].id, operation: "CREATE", touche,
      payload: {
        compteId: compte.id, mode: d.mode, modePaiement: d.modePaiement, sousCompteId: d.sousCompteId, nombrePersonnes: d.nombrePersonnes, reservationLieeId: d.reservationLieeId,
        deviseRegleeParClient: d.deviseRegleeParClient, montantRegleParClient: d.montantRegleParClient, deviseRenduChoisie: d.deviseRenduChoisie, gardeOuvert: d.gardeOuvert,
        ...(credit ? { credit: { nom: d.credit!.nom.trim(), telephone: d.credit!.telephone }, creanceId } : {}),
        ventesLocalIds: ventes.map((x) => x.id), numerosProvisoires: numeros,
      },
    });
    return ventes;
  }

  // =============================================================== Fermeture de journée (lot 3)
  // Mêmes calculs et mêmes messages que apps/api/src/fermetures (packages/regles). Le serveur refait la fiche à la synchronisation avec ses
  // propres données ; sa version (tirée ensuite) remplace celle-ci. Ici : le document, et le stock corrigé par le comptage.

  /** La journée en cours d'un point d'après le miroir : ce qui n'est dans aucune fermeture et qui est arrivé après la dernière. */
  journeeDuPoint(pointDeVenteId: string) {
    const emplacement = emplacementDuPoint(pointDeVenteId, this.principal());
    const derniere = this.s
      .lister("FermetureJournee")
      .filter((f) => f.pointDeVenteId === pointDeVenteId && f.statut === "FERMEE")
      .sort((a, b) => String(b.fin).localeCompare(String(a.fin)))[0];
    const debut: string = derniere?.fin ?? iso(debutPremiereJournee(this.ctx.maintenant()));
    const dedans = (x: Doc) => (x.pointDeVenteId ?? null) === emplacement && dansLaJournee(x, debut);
    const lignes = pointageDuJour(
      // Lot 6.3 : les matières premières aussi (le restaurant compte sa viande), comme au serveur.
      this.s.lister("Produit").filter((p) => p.typeProduit === "ARTICLE" || p.typeProduit === "MATIERE").map((p) => ({ id: p.id, nom: p.nom, prix: p.prix, devise: p.devise })),
      (id) => {
        const p = this.s.obtenir("Produit", id);
        return p ? this.disponible(p, emplacement) : 0;
      },
      [
        ...this.s.lister("MouvementStock").filter(dedans).map((m) => ({ produitId: m.produitId, type: m.type, quantite: m.quantite, categorie: m.categorie ?? null })),
        // Une vente faite sur cet appareil et pas encore envoyée n'a pas encore son mouvement (le serveur l'écrit à la synchronisation) :
        // sa ligne de commande en tient lieu jusque-là.
        ...this.s
          .lister("LigneCommande")
          .filter((l) => dedans(l) && this.s.creationEnAttente(l.id))
          .map((l) => ({ produitId: l.produitId, type: "SORTIE_VENTE", quantite: l.quantite, categorie: null })),
      ],
    );
    const ventes = this.s.lister("VenteCafeteria").filter(dedans);
    const comptesOuverts = this.s
      .lister("CompteCafeteria")
      .filter((c) => c.statut === "OUVERT")
      .filter((c) => this.v.sousComptes(c.id).some((sc) => !sc.payeLe && sc.lignes.some((l: Doc) => (l.pointDeVenteId ?? null) === emplacement)))
      .map((c) => String(c.tableOuNom));
    // Lot 5.2 : les crédits payés à ce comptoir pendant la journée (ils portent le vrai comptoir, même pour le principal).
    const paiements = this.s
      .lister("PaiementCreance")
      .filter((x) => x.pointDeVenteId === pointDeVenteId && dansLaJournee(x, debut))
      .map((x) => ({ modePaiement: String(x.modePaiement), montantUSD: x.montantUSD, montantCDF: x.montantCDF }));
    return { debut, lignes, ventes, comptesOuverts, paiements };
  }

  async fermerJournee(d: { pointDeVenteId: string; comptages?: ComptageArticle[]; especesUSD?: number; especesCDF?: number; motif?: string }) {
    const u = this.ctx.utilisateur();
    const refus = raisonRefusFermeture(u.role, u, d.pointDeVenteId);
    if (refus) throw erreur(403, refus);
    if (!d.pointDeVenteId) throw erreur(400, MESSAGE_POINT_FERMETURE_INCONNU);
    const comptages = (d.comptages ?? []).map((c) => ({
      produitId: c.produitId,
      ...(c.compte !== undefined && c.compte !== null ? { compte: Number(c.compte) } : {}),
      ...(c.moisie ? { moisie: Number(c.moisie) } : {}),
      ...(c.casse ? { casse: Number(c.casse) } : {}),
    }));
    const refusComptage = raisonRefusComptage(comptages);
    if (refusComptage) throw erreur(400, refusComptage);
    const etat = this.journeeDuPoint(d.pointDeVenteId);
    if (etat.comptesOuverts.length > 0) throw erreur(409, messageComptesOuverts(etat.comptesOuverts));
    const { lignes, corrections } = appliquerComptage(etat.lignes, comptages);
    const especes = { USD: Number(d.especesUSD ?? 0), CDF: Number(d.especesCDF ?? 0) };
    const argent = argentDeLaJournee(etat.ventes as never, lignes, especes, etat.paiements);
    const motif = texte(d.motif);
    const refusArgent = raisonRefusArgent(argent, especes, motif);
    if (refusArgent) throw erreur(400, refusArgent);

    const emplacement = emplacementDuPoint(d.pointDeVenteId, this.principal());
    const { ecritures, touche } = this.variations(
      corrections.flatMap((c) => {
        const produit = this.v.produit(c.produitId);
        return produit ? [{ produit, emplacement, delta: arrondiQuantite(c.ecart - c.moisie - c.casse) }] : [];
      })
    );
    const fermeture = this.base({
      id: uuid(),
      pointDeVenteId: d.pointDeVenteId,
      debut: etat.debut,
      fin: iso(this.ctx.maintenant()),
      statut: "FERMEE",
      fermeeParId: u.userId,
      fermeeParNom: u.nom,
      lignes,
      argent,
      motifDifference: aUneDifference(argent) ? motif : null,
      rouverteParNom: null,
      rouverteLe: null,
      motifReouverture: null,
    });
    const payload = {
      pointDeVenteId: d.pointDeVenteId,
      ...(comptages.length ? { comptages } : {}),
      especesUSD: especes.USD,
      especesCDF: especes.CDF,
      ...(motif ? { motif } : {}),
    };
    await this.agir([this.ecrire("FermetureJournee", fermeture), ...ecritures], this.creation("FermetureJournee", fermeture, payload, touche));
    return fermeture;
  }

  // =============================================================== Paiement d'un crédit (lot 5.2)
  // Mêmes règles et messages que apps/api/src/credits (packages/regles). L'argent entre dans la journée de CE comptoir.

  async payerCreance(creanceId: string, d: { montantUSD?: number; montantCDF?: number; modePaiement: string; referencePaiement?: string }) {
    const u = this.ctx.utilisateur();
    exigerOperationnel(u);
    const c = this.s.obtenir("Creance", creanceId);
    if (!c) throw erreur(404, "Ce crédit n'existe pas dans votre hôtel.");
    const refusRole = raisonRefusRolePaiementCreance(u.role, u, c.pointDeVenteId);
    if (refusRole) throw erreur(403, refusRole);
    const montant = { USD: Number(d.montantUSD ?? 0), CDF: Math.round(Number(d.montantCDF ?? 0)) };
    const refus = raisonRefusPaiementCreance(c as any, montant, d.modePaiement);
    if (refus) throw erreur(400, refus);
    const apres = apresPaiement(c as any, montant);
    const reste = resteDu({ ...(c as any), statut: "OUVERTE", payeUSD: apres.payeUSD, payeCDF: apres.payeCDF });
    const le = iso(this.ctx.maintenant());
    const historique = [
      ...(Array.isArray(c.historique) ? c.historique : []),
      { action: "PAIEMENT", par: u.nom ?? "", le, USD: montant.USD, CDF: montant.CDF },
      ...(apres.soldee ? [{ action: "SOLDEE", par: u.nom ?? "", le }] : []),
    ];
    const creance = this.touche("Creance", { ...c, payeUSD: String(apres.payeUSD), payeCDF: String(apres.payeCDF), statut: apres.statut, ...(apres.soldee ? { soldeeLe: le } : {}), historique });
    const point = roleAffecteAUnPointDeVente(u.role) ? (u.pointDeVenteId ?? u.pointDeVentePrincipalId ?? null) : (c.pointDeVenteId ?? this.principal());
    const reference = d.modePaiement === "CASH" ? null : texte(d.referencePaiement).slice(0, 60) || null;
    const paiement = this.base({
      id: uuid(), creanceId, clientNom: c.clientNom, pointDeVenteId: point, montantUSD: String(montant.USD), montantCDF: String(montant.CDF), modePaiement: d.modePaiement,
      referencePaiement: reference, recuParId: u.userId, recuParNom: u.nom ?? "", resteUSD: String(reste.USD), resteCDF: String(reste.CDF), le, fermetureId: null,
    });
    await this.agir(
      [this.ecrire("Creance", creance), this.ecrire("PaiementCreance", paiement)],
      this.creation("PaiementCreance", paiement, { creanceId, montantUSD: montant.USD, montantCDF: montant.CDF, modePaiement: d.modePaiement, ...(reference ? { referencePaiement: reference } : {}), id: paiement.id, le }, [
        { entiteType: "Creance", id: creanceId },
      ]),
    );
    return paiement;
  }

  // =============================================================== Dépenses

  /** Lot 4.2 : avec une caisse centrale, une DEMANDE à valider ; sinon payée d'emblée (comme avant). Mêmes règles que le serveur. */
  async creerDepense(d: { date: string; motif: string; montant: number; devise: string; departement?: string }) {
    const u = this.ctx.utilisateur();
    if (u.role === "PATRON") throw erreur(403, MESSAGE_PATRON_DEPENSE);
    const dep = departementDeDepense(u.role, d.departement);
    if ("erreur" in dep) throw erreur(403, dep.erreur);
    this.controlerChampsDepense(d);
    const statut = statutInitialDepense(u.organisation?.caisseCentraleActive);
    const le = iso(this.ctx.maintenant());
    const depense = this.base({
      id: uuid(), departement: dep.departement, date: `${d.date}T00:00:00.000Z`, motif: texte(d.motif), montant: String(Math.round(Number(d.montant) * 100) / 100),
      devise: d.devise, creeParId: u.userId, creeParNom: u.nom, annulee: false, annuleeLe: null, statut,
      pointDeVenteId: roleAffecteAUnPointDeVente(u.role) ? (u.pointDeVenteId ?? u.pointDeVentePrincipalId ?? null) : null,
      valideParId: null, valideParNom: null, valideLe: null, motifRefus: null, payeeParId: null, payeeParNom: null, payeeLe: null, justificatif: null,
      historique: [{ action: statut === "DEMANDEE" ? "DEMANDEE" : "SAISIE", par: u.nom, le }],
    });
    const payload = { date: d.date, motif: d.motif, montant: d.montant, devise: d.devise, ...(d.departement && (u.role === "COMPTABLE" || u.role === "CAISSIER") ? { departement: d.departement } : {}) };
    await this.agir([this.ecrire("Depense", depense)], this.creation("Depense", depense, payload));
    return { ...depense, date: d.date };
  }

  /** Une dépense existante à la portée de cette personne : son département ; pour le comptable et la caisse, celles qu'ils ont saisies. */
  private depenseALaPortee(u: { role: string; userId: string }, dep: Doc): boolean {
    const departement = u.role === "RECEPTIONNISTE" ? "RECEPTION" : u.role === "CAFETARIA" || u.role === "RESTAURANT" || u.role === "MAGASINIER" ? "CAFETERIA" : null;
    return departement ? dep.departement === departement : dep.creeParId === u.userId;
  }

  private controlerChampsDepense(d: Partial<{ date: string; motif: string; montant: number; devise: string }>) {
    if (d.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw erreur(400, "La date doit être au format AAAA-MM-JJ.");
    if (d.motif !== undefined && (texte(d.motif).length < 3 || texte(d.motif).length > 200)) throw erreur(400, "Le motif doit faire entre 3 et 200 caractères.");
    if (d.montant !== undefined && !(Number(d.montant) > 0)) throw erreur(400, "Le montant doit être supérieur à zéro.");
    if (d.devise !== undefined && d.devise !== "USD" && d.devise !== "CDF") throw erreur(400, "La devise doit être USD ou CDF.");
  }

  async modifierDepense(id: string, d: Partial<{ date: string; motif: string; montant: number; devise: string; annulee: boolean }>) {
    const u = this.ctx.utilisateur();
    if (u.role === "PATRON") throw erreur(403, MESSAGE_PATRON_DEPENSE);
    const dep = this.s.obtenir("Depense", id);
    if (!dep) throw erreur(404, "Dépense introuvable.");
    if (!this.depenseALaPortee(u, dep)) throw erreur(403, "Cette dépense appartient à un autre département.");
    if (dep.annulee) throw erreur(400, "Cette dépense est annulée : elle ne peut plus être modifiée.");
    const figee = raisonRefusModificationDepense(dep.statut ?? "PAYEE", d.annulee === true && Object.keys(d).length === 1, !!dep.payeeLe);
    if (figee) throw erreur(400, figee);
    this.controlerChampsDepense(d);
    if (d.annulee !== undefined && d.annulee !== true) throw erreur(400, "Une annulation est définitive.");
    const champs: Doc = {};
    if (d.date !== undefined) champs.date = `${d.date}T00:00:00.000Z`;
    if (d.motif !== undefined) champs.motif = texte(d.motif);
    if (d.montant !== undefined) champs.montant = String(Math.round(Number(d.montant) * 100) / 100);
    if (d.devise !== undefined) champs.devise = d.devise;
    if (d.annulee) Object.assign(champs, { annulee: true, annuleeLe: iso(this.ctx.maintenant()) });
    champs.historique = [...(Array.isArray(dep.historique) ? dep.historique : []), { action: d.annulee ? "ANNULEE" : "MODIFIEE", par: u.nom, le: iso(this.ctx.maintenant()) }];
    const maj = this.touche("Depense", { ...dep, ...champs });
    await this.agir([this.ecrire("Depense", maj)], this.modification("Depense", dep, d as Record<string, unknown>));
    return { ...maj, date: String(maj.date).slice(0, 10) };
  }

  // =============================================================== Caisse centrale (lot 4.1)

  private exigerCaisse() {
    const u = this.ctx.utilisateur();
    if (!peutTenirCaisse(u.role, u.rolesPresents ?? ["PATRON", u.role])) throw erreur(403, MESSAGE_CAISSE_RESERVEE);
    return u;
  }

  /** La caisse confirme l'argent compté ; mêmes règles que le serveur (motif s'il y a un écart). */
  /** Lot 4.3 : mode de paiement et n° de transaction, contrôlés contre la liste de l'hôtel (même règle que le serveur). */
  private paiement(d: { modePaiement?: string; referencePaiement?: string }) {
    const refus = raisonRefusModePaiement(d.modePaiement, d.referencePaiement, this.ctx.utilisateur().organisation?.modesPaiement ?? null);
    if (refus) throw erreur(400, refus);
    const mode = texte(d.modePaiement).slice(0, 30) || null;
    const reference = texte(d.referencePaiement).slice(0, 80) || null;
    return { doc: { modePaiement: mode, referencePaiement: reference }, payload: { ...(mode ? { modePaiement: mode } : {}), ...(reference ? { referencePaiement: reference } : {}) } };
  }

  async recevoirVersement(id: string, d: { recuUSD?: number; recuCDF?: number; motif?: string; modePaiement?: string; referencePaiement?: string }) {
    const u = this.exigerCaisse();
    const v = this.s.obtenir("VersementCaisse", id);
    if (!v) throw erreur(404, MESSAGE_VERSEMENT_INCONNU);
    if (v.statut === "RECU") throw erreur(409, MESSAGE_VERSEMENT_DEJA_RECU);
    if (v.statut === "ANNULE") throw erreur(409, MESSAGE_VERSEMENT_ANNULE);
    const attendu = { USD: Number(v.attenduUSD ?? 0), CDF: Number(v.attenduCDF ?? 0) };
    const recu = { USD: Number(d.recuUSD ?? 0), CDF: Number(d.recuCDF ?? 0) };
    const motif = texte(d.motif) || null;
    const refus = raisonRefusReceptionVersement(attendu, { USD: d.recuUSD ?? null, CDF: d.recuCDF ?? null }, motif);
    if (refus) throw erreur(400, refus);
    const paiement = this.paiement(d);
    const ecart = ecartVersement(attendu, recu);
    const le = iso(this.ctx.maintenant());
    const maj = this.touche("VersementCaisse", {
      ...v,
      statut: "RECU",
      recuUSD: String(recu.USD),
      recuCDF: String(recu.CDF),
      motifEcart: ecart.USD || ecart.CDF ? motif : null,
      recuParId: u.userId,
      recuParNom: u.nom,
      recuLe: le,
      ...paiement.doc,
      historique: [...(Array.isArray(v.historique) ? v.historique : []), { action: "RECU", par: u.nom, le, recuUSD: recu.USD, recuCDF: recu.CDF, motif }],
    });
    const payload = { versementId: v.id, action: "RECEVOIR", recuUSD: recu.USD, recuCDF: recu.CDF, ...(motif ? { motif } : {}), ...paiement.payload };
    await this.agir([this.ecrire("VersementCaisse", maj)], { entiteType: "ActionVersement", localId: uuid(), operation: "CREATE", payload, touche: [{ entiteType: "VersementCaisse", id: v.id }] });
    return maj;
  }

  async annulerReceptionVersement(id: string, motifSaisi: string) {
    const u = this.exigerCaisse();
    const motif = texte(motifSaisi);
    if (!motif) throw erreur(400, MESSAGE_MOTIF_ANNULATION_RECEPTION);
    const v = this.s.obtenir("VersementCaisse", id);
    if (!v) throw erreur(404, MESSAGE_VERSEMENT_INCONNU);
    if (v.statut !== "RECU") throw erreur(409, MESSAGE_VERSEMENT_PAS_RECU);
    const le = iso(this.ctx.maintenant());
    const maj = this.touche("VersementCaisse", {
      ...v,
      statut: v.fermetureId ? "A_RECEVOIR" : "ANNULE",
      recuUSD: null,
      recuCDF: null,
      motifEcart: null,
      recuParId: null,
      recuParNom: null,
      recuLe: null,
      viseParId: null,
      viseParNom: null,
      viseLe: null,
      historique: [...(Array.isArray(v.historique) ? v.historique : []), { action: "RECEPTION_ANNULEE", par: u.nom, le, recuUSD: Number(v.recuUSD ?? 0), recuCDF: Number(v.recuCDF ?? 0), motif }],
    });
    await this.agir([this.ecrire("VersementCaisse", maj)], {
      entiteType: "ActionVersement", localId: uuid(), operation: "CREATE", payload: { versementId: v.id, action: "ANNULER_RECEPTION", motif }, touche: [{ entiteType: "VersementCaisse", id: v.id }],
    });
    return maj;
  }

  /** Entrée directe de la caisse (logement, location d'espace, autre) : reçue d'emblée. */
  async creerVersement(d: { source: "RECEPTION" | "ESPACE" | "AUTRE"; libelle: string; remisParNom?: string; pointDeVenteId?: string; recuUSD?: number; recuCDF?: number; modePaiement?: string; referencePaiement?: string }) {
    const u = this.exigerCaisse();
    const refus = raisonRefusNouveauVersement(d);
    if (refus) throw erreur(400, refus);
    const paiement = this.paiement(d);
    const recu = { USD: Number(d.recuUSD ?? 0), CDF: Number(d.recuCDF ?? 0) };
    const le = iso(this.ctx.maintenant());
    const versement = this.base({
      id: uuid(), source: d.source, pointDeVenteId: d.pointDeVenteId ?? null, fermetureId: null, libelle: texte(d.libelle).slice(0, 200),
      attenduUSD: String(recu.USD), attenduCDF: String(recu.CDF), recuUSD: String(recu.USD), recuCDF: String(recu.CDF), motifEcart: null, statut: "RECU",
      remisParNom: texte(d.remisParNom) || null, recuParId: u.userId, recuParNom: u.nom, recuLe: le, numeroBon: null, ...paiement.doc,
      historique: [{ action: "RECU", par: u.nom, le, recuUSD: recu.USD, recuCDF: recu.CDF, motif: null }], creeParId: u.userId, creeParNom: u.nom,
    });
    const payload = {
      source: d.source, libelle: versement.libelle, recuUSD: recu.USD, recuCDF: recu.CDF,
      ...(versement.remisParNom ? { remisParNom: versement.remisParNom } : {}), ...(d.pointDeVenteId ? { pointDeVenteId: d.pointDeVenteId } : {}),
      ...paiement.payload,
    };
    await this.agir([this.ecrire("VersementCaisse", versement)], this.creation("VersementCaisse", versement, payload));
    return versement;
  }

  /** Lot 4.4 : clôture de la caisse — attendu = solde du livre sur l'appareil (le serveur le recalcule sur ses données à la synchronisation). */
  async cloturerCaisse(d: { compteUSD: number; compteCDF: number; motif?: string }) {
    const u = this.exigerCaisse();
    const maintenant = this.ctx.maintenant();
    const jour = jourDeLubumbashi(maintenant);
    if (this.s.lister("ClotureCaisse").some((c) => c.jour === jour)) throw erreur(409, MESSAGE_CLOTURE_DEJA_FAITE);
    const mouvements = [
      ...mouvementsDesVersements(this.s.lister("VersementCaisse") as never),
      ...sortiesDesDepenses(this.s.lister("Depense") as never),
      ...mouvementsDesClotures(this.s.lister("ClotureCaisse") as never),
    ];
    const attendu = attenduDeLaCaisse(mouvements, maintenant);
    const compte = { USD: Number(d.compteUSD), CDF: Number(d.compteCDF) };
    const motif = texte(d.motif).slice(0, 300) || null;
    const refus = raisonRefusCloture(attendu, { USD: d.compteUSD ?? null, CDF: d.compteCDF ?? null }, motif);
    if (refus) throw erreur(400, refus);
    const ecart = ecartCloture(attendu, compte);
    const le = iso(maintenant);
    const cloture = this.base({
      id: uuid(), jour, le,
      attenduUSD: String(attendu.USD), attenduCDF: String(attendu.CDF), compteUSD: String(compte.USD), compteCDF: String(compte.CDF),
      ecartUSD: String(ecart.USD), ecartCDF: String(ecart.CDF), motif: ecart.USD || ecart.CDF ? motif : null,
      clotureParId: u.userId, clotureParNom: u.nom,
    });
    const payload = { compteUSD: compte.USD, compteCDF: compte.CDF, le, ...(motif ? { motif } : {}) };
    await this.agir([this.ecrire("ClotureCaisse", cloture)], this.creation("ClotureCaisse", cloture, payload));
    return cloture;
  }

  /** Lot 4.3 : le comptable (à défaut le patron) vise le bon d'entrée. Le numéro du bon, lui, ne vient que du serveur. */
  async viserVersement(id: string) {
    const u = this.ctx.utilisateur();
    const v = this.s.obtenir("VersementCaisse", id);
    if (!v) throw erreur(404, MESSAGE_VERSEMENT_INCONNU);
    const refus = raisonRefusVisa({ role: u.role, userId: u.userId, recuParId: v.recuParId, statut: v.statut, viseParNom: v.viseParNom, rolesPresents: u.rolesPresents ?? ["PATRON", u.role] });
    if (refus) throw erreur(refus === MESSAGE_BON_PAS_A_VISER ? 409 : 403, refus);
    const le = iso(this.ctx.maintenant());
    const maj = this.touche("VersementCaisse", {
      ...v,
      viseParId: u.userId,
      viseParNom: u.nom,
      viseLe: le,
      historique: [...(Array.isArray(v.historique) ? v.historique : []), { action: "VISE", par: u.nom, le }],
    });
    await this.agir([this.ecrire("VersementCaisse", maj)], {
      entiteType: "ActionVersement", localId: uuid(), operation: "CREATE", payload: { versementId: v.id, action: "VISER" }, touche: [{ entiteType: "VersementCaisse", id: v.id }],
    });
    return maj;
  }

  // =============================================================== Dépenses et pertes validées (lot 4.2)
  // Mêmes règles et mêmes messages que apps/api/src/validations (packages/regles/validations.ts).

  private seuils() {
    const o = this.ctx.utilisateur().organisation;
    return { seuilApprobationUSD: o?.seuilApprobationUSD ?? null, seuilApprobationCDF: o?.seuilApprobationCDF ?? null };
  }

  private presents(): string[] {
    const u = this.ctx.utilisateur();
    return u.rolesPresents ?? ["PATRON", u.role];
  }

  private exigerValidation(auteurId: string, montant: unknown, devise: string, refus = false) {
    const u = this.ctx.utilisateur();
    const r = raisonRefusValidation({ role: u.role, userId: u.userId, auteurId, montant: String(montant), devise, seuils: this.seuils(), rolesPresents: this.presents(), refus });
    if (r) throw erreur(403, r);
    return u;
  }

  private actionDepense(dep: Doc, champs: Doc, payload: Record<string, unknown>) {
    const maj = this.touche("Depense", { ...dep, ...champs });
    return this.agir([this.ecrire("Depense", maj)], { entiteType: "ActionDepense", localId: uuid(), operation: "CREATE", payload: { depenseId: dep.id, ...payload }, touche: [{ entiteType: "Depense", id: dep.id }] }).then(() => ({
      ...maj,
      date: String(maj.date).slice(0, 10),
    }));
  }

  async validerDepense(id: string) {
    const dep = this.s.obtenir("Depense", id);
    if (!dep) throw erreur(404, "Dépense introuvable.");
    if (dep.statut !== "DEMANDEE" || dep.annulee) throw erreur(409, MESSAGE_DEPENSE_PAS_A_VALIDER);
    const u = this.exigerValidation(dep.creeParId, dep.montant, dep.devise);
    const le = iso(this.ctx.maintenant());
    return this.actionDepense(dep, { statut: "VALIDEE", valideParId: u.userId, valideParNom: u.nom, valideLe: le, historique: [...(Array.isArray(dep.historique) ? dep.historique : []), { action: "VALIDEE", par: u.nom, le }] }, { action: "VALIDER" });
  }

  async refuserDepense(id: string, motifSaisi: string) {
    const motif = texte(motifSaisi).slice(0, 300);
    if (motif.length < 3) throw erreur(400, MESSAGE_MOTIF_REFUS);
    const dep = this.s.obtenir("Depense", id);
    if (!dep) throw erreur(404, "Dépense introuvable.");
    if (dep.statut !== "DEMANDEE" || dep.annulee) throw erreur(409, MESSAGE_DEPENSE_PAS_A_VALIDER);
    const u = this.exigerValidation(dep.creeParId, dep.montant, dep.devise, true);
    const le = iso(this.ctx.maintenant());
    return this.actionDepense(
      dep,
      { statut: "REFUSEE", valideParId: u.userId, valideParNom: u.nom, valideLe: le, motifRefus: motif, historique: [...(Array.isArray(dep.historique) ? dep.historique : []), { action: "REFUSEE", par: u.nom, le, motif }] },
      { action: "REFUSER", motif }
    );
  }

  /** La caisse paie une dépense validée : elle devient une sortie du livre de caisse. */
  async payerDepense(id: string, d: { payeA?: string; modePaiement?: string; referencePaiement?: string } = {}) {
    const u = this.exigerCaisse();
    const dep = this.s.obtenir("Depense", id);
    if (!dep) throw erreur(404, "Dépense introuvable.");
    if (dep.statut !== "VALIDEE" || dep.annulee) throw erreur(409, MESSAGE_DEPENSE_PAS_A_PAYER);
    const paiement = this.paiement(d);
    const payeA = texte(d.payeA).slice(0, 120) || null;
    const le = iso(this.ctx.maintenant());
    return this.actionDepense(
      dep,
      { statut: "PAYEE", payeeParId: u.userId, payeeParNom: u.nom, payeeLe: le, payeA, ...paiement.doc, historique: [...(Array.isArray(dep.historique) ? dep.historique : []), { action: "PAYEE", par: u.nom, le }] },
      { action: "PAYER", ...(payeA ? { payeA } : {}), ...paiement.payload }
    );
  }

  /** Déclarer une perte : rien ne bouge dans le stock avant la validation. */
  async declarerPerte(d: { produitId: string; quantite: number; categorie: string; motif: string; pointDeVenteId?: string }) {
    const u = this.ctx.utilisateur();
    if (!peutDeclarerPerte(u.role)) throw erreur(403, MESSAGE_ROLE_PERTE);
    const refus = raisonRefusDeclarationPerte(d);
    if (refus) throw erreur(400, refus);
    const produit = this.v.produit(d.produitId);
    if (!produit || produit.typeProduit === "PLAT") throw erreur(400, MESSAGE_PRODUIT_PERTE);
    const vendeur = roleAffecteAUnPointDeVente(u.role);
    if (vendeur && d.pointDeVenteId && d.pointDeVenteId !== (u.pointDeVenteId ?? u.pointDeVentePrincipalId)) throw erreur(403, MESSAGE_EMPLACEMENT_VENDEUR);
    const pointDeVenteId = emplacementVise(vendeur ? undefined : d.pointDeVenteId, u);
    const quantite = Number(d.quantite);
    const le = iso(this.ctx.maintenant());
    const perte = this.base({
      id: uuid(), produitId: produit.id, produitNom: produit.nom, pointDeVenteId, quantite: String(quantite), categorie: d.categorie, motif: texte(d.motif),
      valeur: String(valeurPerte(quantite, produit.prixAchat, produit.prix, produit.devise)), devise: produit.devise, statut: "DECLAREE",
      declareParId: u.userId, declareParNom: u.nom, valideParId: null, valideParNom: null, valideLe: null, motifRefus: null, mouvementId: null,
      historique: [{ action: "DECLAREE", par: u.nom, le }],
    });
    const payload = { produitId: d.produitId, quantite, categorie: d.categorie, motif: perte.motif, ...(d.pointDeVenteId && !vendeur ? { pointDeVenteId: d.pointDeVenteId } : {}) };
    await this.agir([this.ecrire("DeclarationPerte", perte)], this.creation("DeclarationPerte", perte, payload));
    return perte;
  }

  /** Valider une perte : le stock de l'endroit baisse tout de suite sur l'appareil (le serveur écrit la ligne du journal). */
  async validerPerte(id: string) {
    const p = this.s.obtenir("DeclarationPerte", id);
    if (!p) throw erreur(404, "Perte introuvable.");
    if (p.statut !== "DECLAREE") throw erreur(409, MESSAGE_PERTE_PAS_A_VALIDER);
    const u = this.exigerValidation(p.declareParId, p.valeur, p.devise);
    const produit = this.v.produit(p.produitId);
    if (!produit) throw erreur(404, `Aucun produit trouvé avec l'identifiant ${p.produitId}.`);
    const quantite = Number(p.quantite);
    const variation = this.varierStock(produit, p.pointDeVenteId ?? null, -quantite);
    if (variation.avant - quantite < 0) throw erreur(409, `Stock insuffisant pour "${produit.nom}" : ${variation.avant} en stock, ${quantite} demandé(s).`);
    const le = iso(this.ctx.maintenant());
    const maj = this.touche("DeclarationPerte", { ...p, statut: "VALIDEE", valideParId: u.userId, valideParNom: u.nom, valideLe: le, historique: [...(Array.isArray(p.historique) ? p.historique : []), { action: "VALIDEE", par: u.nom, le }] });
    await this.agir([this.ecrire("DeclarationPerte", maj), ...variation.ecritures], {
      entiteType: "ActionPerte", localId: uuid(), operation: "CREATE", payload: { perteId: p.id, action: "VALIDER" }, touche: [{ entiteType: "DeclarationPerte", id: p.id }, ...variation.touche],
    });
    return maj;
  }

  async refuserPerte(id: string, motifSaisi: string) {
    const motif = texte(motifSaisi).slice(0, 300);
    if (motif.length < 3) throw erreur(400, MESSAGE_MOTIF_REFUS);
    const p = this.s.obtenir("DeclarationPerte", id);
    if (!p) throw erreur(404, "Perte introuvable.");
    if (p.statut !== "DECLAREE") throw erreur(409, MESSAGE_PERTE_PAS_A_VALIDER);
    const u = this.exigerValidation(p.declareParId, p.valeur, p.devise, true);
    const le = iso(this.ctx.maintenant());
    const maj = this.touche("DeclarationPerte", { ...p, statut: "REFUSEE", valideParId: u.userId, valideParNom: u.nom, valideLe: le, motifRefus: motif, historique: [...(Array.isArray(p.historique) ? p.historique : []), { action: "REFUSEE", par: u.nom, le, motif }] });
    await this.agir([this.ecrire("DeclarationPerte", maj)], {
      entiteType: "ActionPerte", localId: uuid(), operation: "CREATE", payload: { perteId: p.id, action: "REFUSER", motif }, touche: [{ entiteType: "DeclarationPerte", id: p.id }],
    });
    return maj;
  }
}
