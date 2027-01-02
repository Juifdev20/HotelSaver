import { acomptesEncaisses, argentDeLaJournee, emplacementSepare, repartitionDuStock, idStockEmplacement, pointDuVendeur, roleAffecteAUnPointDeVente, emplacementCuisine } from "@hotel-chicago/regles";
import {
  ClientApi,
  ErreurApi,
  type ClientAvecSejours,
  type DonneesChambre,
  type DonneesFacture,
  type DonneesModificationChambre,
  type DonneesModificationClient,
  type DonneesModificationProduit,
  type DonneesModificationReservation,
  type DonneesMouvementStock,
  type DonneesDemandeStock,
  type DonneesLivraison,
  type DonneesFermeture,
  type DonneesReceptionVersement,
  type DonneesVersement,
  type DonneesPaiementDepense,
  type DonneesClotureCaisse,
  type DonneesPlafondCredit,
  type DonneesPaiementCreance,
  type DonneesPerte,
  type PreparationFermeture,
  type DonneesTransfert,
  type DonneesOuvrirCompte,
  type DonneesProduit,
  type DonneesReservation,
  type FiltresChambres,
  type FiltresProduits,
  type FiltresReservations,
  type JourneeReception,
  type ReservationAnnulee,
  type ResultatCheckInOut,
  type TauxChange,
  type VenteAnnulee,
} from "@hotel-chicago/api-client";
import type {
  VersementCaisse,
  ClotureCaisse,
  ClientCredit,
  Creance,
  PaiementCreance,
  ReglagesCredits,
  SejourNonPaye,
  DeclarationPerte,
  DemandeStock,
  Fournisseur,
  LivraisonStock,
  FermetureJournee,
  PointDeVente,
  TransfertStock,
  Chambre,
  CompteCafeteria,
  CreerDepense,
  Depense,
  Facture,
  FiltresDepenses,
  LigneCommande,
  MenuDuJour,
  ModifierDepense,
  MouvementStock,
  Occupation,
  Produit,
  ProduitPopulaire,
  ProfilConnecte,
  RecetteDuJour,
  Reservation,
  SousCompte,
  StatutCompte,
  StatutLigne,
  VenteCafeteria,
  VentesRecentes,
} from "@hotel-chicago/types";
import { erreur, type Contexte } from "./contexte";
import { Ecritures } from "./ecritures";
import { debutJourneeHotel, jourDe } from "./vues";

type Doc = Record<string, any>;

const TTL_CACHE_MS = 60_000;
const nombre = (v: unknown) => Number(v ?? 0);
const comparer = (champ: string) => (a: Doc, b: Doc) => String(a[champ] ?? "").localeCompare(String(b[champ] ?? ""));

/** Contexte complet du client hors ligne. */
export interface ContexteClient extends Contexte {
  /** La première synchronisation complète de CET hôtel sur CET appareil a-t-elle eu lieu ? Sinon il n'y a rien de local à lire. */
  amorce(): boolean;
}

/**
 * Client de l'API « d'abord sur l'appareil » : mêmes méthodes, mêmes formes de réponse que `ClientApi`, mais
 *  - les LECTURES viennent du miroir local (instantané, identique avec ou sans réseau, y compris ce qui n'est pas encore envoyé) ;
 *  - les ÉCRITURES s'appliquent au miroir et partent dans la file d'envoi (voir Ecritures) ;
 *  - ce qui n'a de sens qu'en ligne (rapports PDF, utilisateurs, site public, images, annulation d'un reçu, taux de change…) reste
 *    un appel serveur classique, qui échoue proprement hors connexion.
 * Tant que le poste n'a jamais synchronisé cet hôtel, les lectures passent par le serveur (le miroir est vide).
 */
export class ClientHorsLigne extends ClientApi {
  private readonly ecritures: Ecritures;

  constructor(baseUrl: string | string[], getAccessToken: () => string | null | Promise<string | null>, private readonly ctx: ContexteClient) {
    super(baseUrl, getAccessToken);
    this.ecritures = new Ecritures(ctx);
  }

  private get s() {
    return this.ctx.stockage;
  }

  private get v() {
    return this.ctx.vues;
  }

  private local(): boolean {
    return this.ctx.amorce();
  }

  private aucuneDonneeLocale(): ErreurApi {
    return new ErreurApi(0, "Cet appareil n'a pas encore reçu les données de l'hôtel. Connectez-le à Internet pour la première synchronisation.");
  }

  // ================================================================== Cache de lecture (données qui ne sont pas dans le miroir)

  private async avecCache<T>(cle: string, appel: () => Promise<T>, ttlMs = TTL_CACHE_MS): Promise<T> {
    const cleMeta = `cache:${cle}`;
    const entree = this.s.lireMeta<{ valeur: T; le: number }>(cleMeta);
    if (entree && this.ctx.maintenant().getTime() - entree.le < ttlMs) return entree.valeur;
    try {
      const valeur = await appel();
      await this.s.ecrireMeta(cleMeta, { valeur, le: this.ctx.maintenant().getTime() });
      return valeur;
    } catch (e) {
      // Hors connexion : la dernière valeur connue vaut mieux qu'un écran vide. Toute autre erreur (droits, serveur) est réelle.
      if (entree && e instanceof ErreurApi && e.statusCode === 0) return entree.valeur;
      throw e;
    }
  }

  /** Relit auprès du serveur les données mises en cache (profil, taux, menu) : à appeler après une synchronisation réussie. */
  async rechauffer(): Promise<void> {
    await Promise.allSettled([this.avecCacheForce(this.cleProfil(), () => super.moi()), this.avecCacheForce("tauxActuel", () => super.tauxActuel()), this.avecCacheForce("menuDuJour", () => super.menuDuJour())]);
  }

  private async avecCacheForce<T>(cle: string, appel: () => Promise<T>): Promise<void> {
    await this.s.ecrireMeta(`cache:${cle}`, { valeur: await appel(), le: this.ctx.maintenant().getTime() });
  }

  /** Le profil en cache est celui de CET utilisateur : la base locale est partagée par tous les comptes d'un poste, et un employé hors ligne ne doit jamais recevoir le profil (donc les droits) du patron. */
  private cleProfil(): string {
    return `moi:${this.ctx.utilisateur().userId}`;
  }

  override async moi(): Promise<ProfilConnecte> {
    const courant = this.ctx.utilisateur().userId;
    const profil = await this.avecCache(this.cleProfil(), () => super.moi(), 20_000);
    // Garde-fou : même si une ancienne entrée traînait, on ne renvoie jamais le profil de quelqu'un d'autre.
    return profil.userId === courant ? profil : super.moi();
  }

  /** Les réglages de l'hôtel changent le profil (suivi cuisine, patron qui opère…) : on le relit tout de suite. */
  override async modifierReglagesHotel(donnees: Parameters<ClientApi["modifierReglagesHotel"]>[0]) {
    const reglages = await super.modifierReglagesHotel(donnees);
    const entree = this.s.lireMeta<{ valeur: unknown; le: number }>("cache:moi");
    if (entree) await this.s.ecrireMeta("cache:moi", { ...entree, le: 0 });
    return reglages;
  }

  /** Chiffres du mois : calculés par le serveur (mêmes fonctions que les rapports PDF). Hors ligne : dernière valeur connue. */
  override async recetteDuMois(mois: string) {
    return this.avecCache(`recetteDuMois:${mois}`, () => super.recetteDuMois(mois), 60_000);
  }

  override async tauxActuel(): Promise<TauxChange | null> {
    return this.avecCache("tauxActuel", () => super.tauxActuel(), 5 * 60_000);
  }

  override async menuDuJour(): Promise<MenuDuJour | null> {
    return this.avecCache("menuDuJour", () => super.menuDuJour(), 5 * 60_000);
  }

  // ================================================================== Actions réservées à la connexion (le miroir suit tout de suite)

  /** Retire du miroir une ligne que le serveur vient de supprimer (sans attendre la pierre tombale du prochain pull). */
  private async retirerLocalement(entite: "Chambre" | "Produit", id: string): Promise<void> {
    await this.s.magasin.supprimer(entite, this.s.resoudreAlias(id));
  }

  private exigerEnregistre(id: string, quoi: string): string {
    if (this.s.creationEnAttente(id)) throw erreur(409, `${quoi} n'est pas encore enregistré sur le serveur : attendez la synchronisation.`);
    return this.s.resoudreAlias(id);
  }

  override async supprimerChambre(id: string): Promise<void> {
    const reel = this.exigerEnregistre(id, "Cette chambre");
    await super.supprimerChambre(reel);
    await this.retirerLocalement("Chambre", reel);
  }

  override async supprimerProduit(id: string): Promise<void> {
    const reel = this.exigerEnregistre(id, "Ce produit");
    await super.supprimerProduit(reel);
    await this.retirerLocalement("Produit", reel);
  }

  override async associerCodeBarres(id: string, codeBarres: string | null): Promise<Produit> {
    const produit = await super.associerCodeBarres(this.exigerEnregistre(id, "Ce produit"), codeBarres);
    await this.s.appliquerLignesServeur("Produit", [produit]);
    return produit;
  }

  /** Annuler un reçu renverse de l'argent : il faut l'état réel du serveur (donc la connexion) et un reçu déjà enregistré. */
  override async annulerFacture(id: string, motif: string): Promise<Facture> {
    const facture = await super.annulerFacture(this.exigerEnregistre(id, "Ce reçu"), motif);
    await this.s.appliquerLignesServeur("Facture", [facture]);
    return facture;
  }

  override async annulerVenteCafeteria(id: string, motif: string, remettreEnStock = true): Promise<VenteAnnulee> {
    const reponse = await super.annulerVenteCafeteria(this.exigerEnregistre(id, "Ce reçu"), motif, remettreEnStock);
    // Le stock remis à jour par le serveur arrive par la prochaine réception ; ici on ne garde que le reçu lui-même.
    const { articlesRemisEnStock: _a, infoStock: _i, ...vente } = reponse as VenteAnnulee & { articlesRemisEnStock?: unknown; infoStock?: unknown };
    await this.s.appliquerLignesServeur("VenteCafeteria", [vente as VenteCafeteria]);
    return reponse;
  }

  override async creerTauxChange(cdfParUsd: number): Promise<TauxChange> {
    const taux = await super.creerTauxChange(cdfParUsd);
    await this.s.ecrireMeta("cache:tauxActuel", { valeur: taux, le: this.ctx.maintenant().getTime() });
    return taux;
  }

  override async definirMenuDuJour(items: Parameters<ClientApi["definirMenuDuJour"]>[0]): Promise<MenuDuJour> {
    const menu = await super.definirMenuDuJour(items);
    await this.s.ecrireMeta("cache:menuDuJour", { valeur: menu, le: this.ctx.maintenant().getTime() });
    return menu;
  }

  override async supprimerItemMenuDuJour(itemId: string): Promise<void> {
    await super.supprimerItemMenuDuJour(itemId);
    const entree = this.s.lireMeta<{ valeur: MenuDuJour | null; le: number }>("cache:menuDuJour");
    if (entree?.valeur) {
      await this.s.ecrireMeta("cache:menuDuJour", { ...entree, valeur: { ...entree.valeur, items: entree.valeur.items.filter((i) => i.id !== itemId) } });
    }
  }

  // ================================================================== Chambres

  override async listerChambres(filtres: FiltresChambres = {}): Promise<Chambre[]> {
    if (!this.local()) return super.listerChambres(filtres);
    return this.s
      .lister("Chambre")
      .filter((c) => (!filtres.statut || c.statut === filtres.statut) && (!filtres.type || c.type === filtres.type))
      .sort(comparer("numero"));
  }

  override async modifierStatutChambre(id: string, statut: string): Promise<Chambre> {
    return this.ecritures.modifierChambre(id, { statut }) as Promise<Chambre>;
  }

  override async creerChambre(donnees: DonneesChambre): Promise<Chambre> {
    return this.ecritures.creerChambre(donnees) as Promise<Chambre>;
  }

  override async modifierChambre(id: string, donnees: DonneesModificationChambre): Promise<Chambre> {
    return this.ecritures.modifierChambre(id, donnees) as Promise<Chambre>;
  }

  // ================================================================== Réservations, clients, factures

  override async listerReservations(filtres: FiltresReservations = {}): Promise<Reservation[]> {
    if (!this.local()) return super.listerReservations(filtres);
    const plage = Boolean(filtres.du && filtres.au);
    const du = filtres.du ? new Date(filtres.du).getTime() : 0;
    const au = filtres.au ? new Date(filtres.au).getTime() : 0;
    return this.v
      .reservations()
      .filter((r) => {
        if (filtres.statut ? r.statut !== filtres.statut : plage && r.statut === "ANNULEE") return false;
        if (filtres.chambreId && r.chambreId !== filtres.chambreId) return false;
        if (plage && !(new Date(r.dateArrivee).getTime() < au && new Date(r.dateDepart).getTime() > du)) return false;
        return true;
      })
      .sort((a, b) => (plage ? 1 : -1) * String(a.dateArrivee).localeCompare(String(b.dateArrivee))) as unknown as Reservation[];
  }

  override async obtenirReservation(id: string): Promise<Reservation> {
    if (!this.local()) return super.obtenirReservation(id);
    const r = this.s.obtenir("Reservation", id);
    if (!r) throw erreur(404, `Aucune réservation trouvée avec l'identifiant ${id}.`);
    return this.v.reservation(r) as unknown as Reservation;
  }

  override async creerReservation(donnees: DonneesReservation): Promise<Reservation> {
    return this.ecritures.creerReservation(donnees) as unknown as Reservation;
  }

  override async modifierReservation(id: string, donnees: DonneesModificationReservation): Promise<Reservation> {
    return this.ecritures.modifierReservation(id, donnees) as unknown as Reservation;
  }

  override async confirmerReservation(id: string): Promise<Reservation> {
    return this.ecritures.confirmerReservation(id) as unknown as Reservation;
  }

  override async annulerReservation(id: string, motif: string): Promise<ReservationAnnulee> {
    return (await this.ecritures.annulerReservation(id, motif)) as unknown as ReservationAnnulee;
  }

  override async checkIn(reservationId: string): Promise<ResultatCheckInOut> {
    return (await this.ecritures.checkIn(reservationId)) as unknown as ResultatCheckInOut;
  }

  override async checkOut(reservationId: string): Promise<ResultatCheckInOut> {
    return (await this.ecritures.checkOut(reservationId)) as unknown as ResultatCheckInOut;
  }

  override async listerClients(q?: string): Promise<ClientAvecSejours[]> {
    if (!this.local()) return super.listerClients(q);
    const terme = q?.trim().toLowerCase();
    return this.v.clientsAvecSejours(
      this.s
        .lister("Client")
        .filter((c) => !terme || String(c.nom).toLowerCase().includes(terme) || String(c.telephone ?? "").includes(terme))
        .sort(comparer("nom"))
    ) as unknown as ClientAvecSejours[];
  }

  override async obtenirClient(id: string): Promise<ClientAvecSejours> {
    if (!this.local()) return super.obtenirClient(id);
    const c = this.s.obtenir("Client", id);
    if (!c) throw erreur(404, `Aucun client trouvé avec l'identifiant ${id}.`);
    return this.v.clientAvecSejours(c) as unknown as ClientAvecSejours;
  }

  override async modifierClient(id: string, donnees: DonneesModificationClient): Promise<ClientAvecSejours> {
    return (await this.ecritures.modifierClient(id, donnees)) as unknown as ClientAvecSejours;
  }

  override async listerFactures(reservationId?: string): Promise<Facture[]> {
    if (!this.local()) return super.listerFactures(reservationId);
    return this.s
      .lister("Facture")
      .filter((f) => !reservationId || f.reservationId === reservationId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((f) => this.v.facture(f)) as unknown as Facture[];
  }

  override async obtenirFacture(id: string): Promise<Facture> {
    if (!this.local()) return super.obtenirFacture(id);
    const f = this.s.obtenir("Facture", id);
    if (!f) throw erreur(404, `Aucune facture trouvée avec l'identifiant ${id}.`);
    return this.v.facture(f) as unknown as Facture;
  }

  override async creerFacture(donnees: DonneesFacture): Promise<Facture> {
    return (await this.ecritures.creerFacture(donnees)) as unknown as Facture;
  }

  // ================================================================== Produits, stock

  override async listerProduits(filtres: FiltresProduits = {}): Promise<Produit[]> {
    if (!this.local()) return super.listerProduits(filtres);
    // Lot 2.2 : un vendeur d'un comptoir autre que le principal voit le stock de SON comptoir (comme GET /produits au serveur).
    const emplacement = emplacementSepare(this.ctx.utilisateur());
    return this.s
      .lister("Produit")
      .filter((p) => (!filtres.categorie || p.categorie === filtres.categorie) && (filtres.actif === undefined || p.actif === filtres.actif))
      .map((p) => (emplacement ? { ...p, stockActuel: String(this.s.obtenir("StockEmplacement", idStockEmplacement(p.id, emplacement))?.quantite ?? "0") } : p))
      .sort((a, b) => String(a.categorie).localeCompare(String(b.categorie)) || String(a.nom).localeCompare(String(b.nom)));
  }

  override async creerProduit(donnees: DonneesProduit): Promise<Produit> {
    return this.ecritures.creerProduit(donnees) as Promise<Produit>;
  }

  override async modifierProduit(id: string, donnees: DonneesModificationProduit): Promise<Produit> {
    return this.ecritures.modifierProduit(id, donnees) as Promise<Produit>;
  }

  override async listerMouvementsStock(produitId?: string): Promise<MouvementStock[]> {
    if (!this.local()) return super.listerMouvementsStock(produitId);
    return this.s
      .lister("MouvementStock")
      .filter((m) => !produitId || m.produitId === produitId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((m) => ({ ...m, produit: this.v.produit(m.produitId) ?? null })) as unknown as MouvementStock[];
  }

  override async creerMouvementStock(donnees: DonneesMouvementStock): Promise<MouvementStock> {
    return (await this.ecritures.creerMouvementStock(donnees)) as unknown as MouvementStock;
  }

  // ================================================================== Approvisionnement (lot 2.3)

  /** Les points de vente ne sont pas dans le miroir : dernière liste connue, pour travailler sans connexion (et nommer départ et arrivée). */
  /** Lot 2.4 : la répartition se calcule sur l'appareil (même fonction que le serveur), donc aussi sans connexion. */
  override async repartitionStock(): ReturnType<ClientApi["repartitionStock"]> {
    if (!this.local()) return super.repartitionStock();
    const pointsDeVente = (await this.listerPointsDeVente())
      .filter((p) => p.actif)
      .map((p) => ({ id: p.id, nom: p.nom, type: p.type, principal: !!p.principal }));
    const produits = this.s
      .lister("Produit")
      .filter((p) => p.actif && (p.typeProduit === "ARTICLE" || p.typeProduit === "MATIERE"))
      .sort((a, b) => String(a.categorie).localeCompare(String(b.categorie)) || String(a.nom).localeCompare(String(b.nom)))
      .map((p) => ({ id: String(p.id), nom: String(p.nom), categorie: String(p.categorie), stockActuel: String(p.stockActuel) }));
    const lignes = this.s.lister("StockEmplacement").map((l) => ({ produitId: String(l.produitId), pointDeVenteId: String(l.pointDeVenteId), quantite: String(l.quantite) }));
    return { pointsDeVente, produits: repartitionDuStock(pointsDeVente, produits, lignes) };
  }

  override async listerPointsDeVente(): Promise<PointDeVente[]> {
    return this.avecCache("pointsDeVente", () => super.listerPointsDeVente(), 5 * 60_000);
  }

  /** Un vendeur ne voit que ce qui concerne SON point (comme le serveur). */
  private pointSiVendeur(): string | null | undefined {
    const u = this.ctx.utilisateur();
    return roleAffecteAUnPointDeVente(u.role) ? pointDuVendeur(u) : undefined;
  }

  private recents(collection: "TransfertStock" | "DemandeStock" | "LivraisonStock", garder: (d: Doc) => boolean = () => true): Doc[] {
    return this.s
      .lister(collection)
      .filter(garder)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 300);
  }

  override async listerTransferts(): Promise<TransfertStock[]> {
    if (!this.local()) return super.listerTransferts();
    const point = this.pointSiVendeur();
    return this.recents("TransfertStock", (t) => point === undefined || t.sourceId === point || t.destinationId === point) as unknown as TransfertStock[];
  }

  override async listerDemandesStock(): Promise<DemandeStock[]> {
    if (!this.local()) return super.listerDemandesStock();
    const point = this.pointSiVendeur();
    return this.recents("DemandeStock", (d) => point === undefined || d.pointDeVenteId === point) as unknown as DemandeStock[];
  }

  override async listerLivraisons(): Promise<LivraisonStock[]> {
    if (!this.local()) return super.listerLivraisons();
    return this.recents("LivraisonStock") as unknown as LivraisonStock[];
  }

  override async listerFournisseurs(): Promise<Fournisseur[]> {
    if (!this.local()) return super.listerFournisseurs();
    const locaux = this.s.lister("Fournisseur");
    // Hôtel sans la fonction MAGASIN (rien de synchronisé) : la liste du serveur.
    if (locaux.length === 0) return super.listerFournisseurs();
    return locaux
      .map((f) => ({ id: f.id, nom: f.nom, telephone: f.telephone ?? null, note: f.note ?? null, actif: f.actif !== false }))
      .sort((a, b) => Number(b.actif) - Number(a.actif) || a.nom.localeCompare(b.nom));
  }

  override async creerTransfert(donnees: DonneesTransfert): Promise<TransfertStock> {
    return (await this.ecritures.creerTransfert(donnees)) as unknown as TransfertStock;
  }

  override async recevoirTransfert(id: string, donnees: { lignes?: { produitId: string; quantiteRecue: number }[]; motif?: string }): Promise<TransfertStock> {
    return (await this.ecritures.recevoirTransfert(id, donnees)) as unknown as TransfertStock;
  }

  override async annulerTransfert(id: string, motif: string): Promise<TransfertStock> {
    return (await this.ecritures.annulerTransfert(id, motif)) as unknown as TransfertStock;
  }

  override async creerDemandeStock(donnees: DonneesDemandeStock): Promise<DemandeStock> {
    return (await this.ecritures.creerDemandeStock(donnees)) as unknown as DemandeStock;
  }

  override async refuserDemandeStock(id: string, motif: string): Promise<DemandeStock> {
    return (await this.ecritures.refuserDemandeStock(id, motif)) as unknown as DemandeStock;
  }

  override async annulerDemandeStock(id: string): Promise<DemandeStock> {
    return (await this.ecritures.annulerDemandeStock(id)) as unknown as DemandeStock;
  }

  override async creerLivraison(donnees: DonneesLivraison): Promise<LivraisonStock> {
    return (await this.ecritures.creerLivraison(donnees)) as unknown as LivraisonStock;
  }

  /** Valider les prix change les prix d'achat des produits : en ligne seulement, sur une livraison déjà enregistrée au serveur. */
  override async validerLivraison(id: string): Promise<LivraisonStock> {
    const livraison = await super.validerLivraison(this.exigerEnregistre(id, "Cette livraison"));
    await this.s.appliquerLignesServeur("LivraisonStock", [livraison]);
    return livraison;
  }

  // ================================================================== Fermeture de journée (lot 3)

  override async listerFermetures(pointDeVenteId?: string): Promise<FermetureJournee[]> {
    if (!this.local()) return super.listerFermetures(pointDeVenteId);
    const vendeur = this.pointSiVendeur();
    const point = vendeur !== undefined ? (vendeur ?? "__aucun__") : pointDeVenteId;
    return this.s
      .lister("FermetureJournee")
      .filter((f) => !point || f.pointDeVenteId === point)
      .sort((a, b) => String(b.fin).localeCompare(String(a.fin)))
      .slice(0, 200) as unknown as FermetureJournee[];
  }

  /** La fiche de la journée en cours, calculée sur l'appareil (aussi sans connexion). */
  override async preparerFermeture(pointDeVenteId: string): Promise<PreparationFermeture> {
    if (!this.local()) return super.preparerFermeture(pointDeVenteId);
    const etat = this.ecritures.journeeDuPoint(pointDeVenteId);
    return { pointDeVenteId, debut: etat.debut, lignes: etat.lignes, argent: argentDeLaJournee(etat.ventes as never, [], {}, etat.paiements), comptesOuverts: etat.comptesOuverts };
  }

  override async fermerJournee(donnees: DonneesFermeture): Promise<FermetureJournee> {
    return (await this.ecritures.fermerJournee(donnees)) as unknown as FermetureJournee;
  }

  /** En ligne seulement (comptable, patron) : la journée rouverte et le stock rétabli arrivent ensuite par la synchronisation. */
  override async rouvrirFermeture(id: string, motif: string): Promise<FermetureJournee> {
    const f = await super.rouvrirFermeture(this.exigerEnregistre(id, "Cette fermeture"), motif);
    await this.s.appliquerLignesServeur("FermetureJournee", [f]);
    this.ctx.declencher();
    return f;
  }

  // ─────────────────────────────────────────────────────────── Caisse centrale (lot 4.1) : tout marche sans connexion

  override async listerVersements(statut?: "A_RECEVOIR" | "RECU" | "ANNULE"): Promise<VersementCaisse[]> {
    if (!this.local()) return super.listerVersements(statut);
    const vendeur = this.pointSiVendeur();
    const point = vendeur !== undefined ? (vendeur ?? "__aucun__") : undefined;
    return this.s
      .lister("VersementCaisse")
      .filter((v) => (!statut || v.statut === statut) && (!point || v.pointDeVenteId === point))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 2000) as unknown as VersementCaisse[];
  }

  override async recevoirVersement(id: string, donnees: DonneesReceptionVersement): Promise<VersementCaisse> {
    return (await this.ecritures.recevoirVersement(id, donnees)) as unknown as VersementCaisse;
  }

  override async annulerReceptionVersement(id: string, motif: string): Promise<VersementCaisse> {
    return (await this.ecritures.annulerReceptionVersement(id, motif)) as unknown as VersementCaisse;
  }

  override async creerVersement(donnees: DonneesVersement): Promise<VersementCaisse> {
    return (await this.ecritures.creerVersement(donnees)) as unknown as VersementCaisse;
  }

  override async listerCloturesCaisse(): Promise<ClotureCaisse[]> {
    if (!this.local()) return super.listerCloturesCaisse();
    return this.s.lister("ClotureCaisse").sort((a, b) => String(b.le).localeCompare(String(a.le))).slice(0, 400) as unknown as ClotureCaisse[];
  }

  override async cloturerCaisse(donnees: DonneesClotureCaisse): Promise<ClotureCaisse> {
    return (await this.ecritures.cloturerCaisse(donnees)) as unknown as ClotureCaisse;
  }

  override async viserVersement(id: string): Promise<VersementCaisse> {
    return (await this.ecritures.viserVersement(id)) as unknown as VersementCaisse;
  }

  // ─────────────────────────────────────────────────────────── Dépenses et pertes validées (lot 4.2)
  // La pièce justificative (photo) part en ligne seulement : joindreJustificatif / lienJustificatif ne sont pas surchargés.

  override async listerDepensesEnCours(statut?: "DEMANDEE" | "VALIDEE" | "PAYEE"): Promise<Depense[]> {
    if (!this.local()) return super.listerDepensesEnCours(statut);
    return this.s
      .lister("Depense")
      .filter((d) => !d.annulee && (statut === "PAYEE" ? d.statut === "PAYEE" && !!d.payeeLe : statut ? d.statut === statut : d.statut === "DEMANDEE" || d.statut === "VALIDEE"))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map((d) => ({ ...d, date: jourDe(d.date) })) as unknown as Depense[];
  }

  override async validerDepense(id: string): Promise<Depense> {
    return (await this.ecritures.validerDepense(id)) as unknown as Depense;
  }

  override async refuserDepense(id: string, motif: string): Promise<Depense> {
    return (await this.ecritures.refuserDepense(id, motif)) as unknown as Depense;
  }

  override async payerDepense(id: string, donnees: DonneesPaiementDepense = {}): Promise<Depense> {
    return (await this.ecritures.payerDepense(id, donnees)) as unknown as Depense;
  }

  override async listerPertes(statut?: "DECLAREE" | "VALIDEE" | "REFUSEE"): Promise<DeclarationPerte[]> {
    if (!this.local()) return super.listerPertes(statut);
    const u = this.ctx.utilisateur();
    const tout = u.role === "PATRON" || u.role === "COMPTABLE";
    return this.s
      .lister("DeclarationPerte")
      .filter((p) => (tout || p.declareParId === u.userId) && (!statut || p.statut === statut))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 500) as unknown as DeclarationPerte[];
  }

  override async declarerPerte(donnees: DonneesPerte): Promise<DeclarationPerte> {
    return (await this.ecritures.declarerPerte(donnees)) as unknown as DeclarationPerte;
  }

  override async validerPerte(id: string): Promise<DeclarationPerte> {
    return (await this.ecritures.validerPerte(id)) as unknown as DeclarationPerte;
  }

  override async refuserPerte(id: string, motif: string): Promise<DeclarationPerte> {
    return (await this.ecritures.refuserPerte(id, motif)) as unknown as DeclarationPerte;
  }

  override async stockBas(): Promise<Produit[]> {
    if (!this.local()) return super.stockBas();
    return this.s
      .lister("Produit")
      .filter((p) => p.actif && nombre(p.stockActuel) <= nombre(p.seuilAlerte))
      .sort(comparer("nom"));
  }

  // ================================================================== Cafétaria

  override async listerComptesCafeteria(statut?: StatutCompte): Promise<CompteCafeteria[]> {
    if (!this.local()) return super.listerComptesCafeteria(statut);
    return this.v.comptes(
      this.s
        .lister("CompteCafeteria")
        .filter((c) => !statut || c.statut === statut)
        .sort((a, b) => String(b.ouvertLe).localeCompare(String(a.ouvertLe)))
    ) as unknown as CompteCafeteria[];
  }

  override async obtenirCompteCafeteria(id: string): Promise<CompteCafeteria> {
    if (!this.local()) return super.obtenirCompteCafeteria(id);
    const c = this.s.obtenir("CompteCafeteria", id);
    if (!c) throw erreur(404, `Aucun compte cafétaria trouvé avec l'identifiant ${id}.`);
    return this.v.compte(c) as unknown as CompteCafeteria;
  }

  override async trouverCompteParReference(reference: string): Promise<CompteCafeteria> {
    if (!this.local()) return super.trouverCompteParReference(reference);
    const ref = reference.trim().toLowerCase();
    if (!/^[0-9a-f]{4,32}$/.test(ref)) throw erreur(400, "Référence invalide — elle se trouve sur le ticket du client (ex. E6A5E231).");
    const correspondants = this.s
      .lister("CompteCafeteria")
      .filter((c) => c.origine === "SITE_PUBLIC" && String(c.id).startsWith(ref))
      .sort((a, b) => String(b.ouvertLe).localeCompare(String(a.ouvertLe)));
    const ouvert = correspondants.find((c) => c.statut === "OUVERT");
    if (!ouvert) {
      if (correspondants.length > 0) throw erreur(409, "Cette commande a déjà été réglée.");
      throw erreur(404, "Aucune commande web trouvée avec cette référence.");
    }
    return this.v.compte(ouvert) as unknown as CompteCafeteria;
  }

  override async ouvrirCompteCafeteria(donnees: DonneesOuvrirCompte): Promise<CompteCafeteria> {
    return (await this.ecritures.ouvrirCompteCafeteria(donnees)) as unknown as CompteCafeteria;
  }

  override async ajouterSousCompte(compteId: string, nom: string): Promise<SousCompte> {
    return (await this.ecritures.ajouterSousCompte(compteId, nom)) as unknown as SousCompte;
  }

  override async ajouterLigne(compteId: string, donnees: { sousCompteId: string; produitId: string; quantite: number }): Promise<LigneCommande> {
    return (await this.ecritures.ajouterLigne(compteId, donnees, { cuisine: await this.emplacementCuisine(donnees.produitId) })) as unknown as LigneCommande;
  }

  override async annulerCompteCafeteria(compteId: string, motif?: string | null): Promise<CompteCafeteria> {
    return (await this.ecritures.annulerCompte(compteId, motif, { cuisine: await this.emplacementCuisine() })) as unknown as CompteCafeteria;
  }

  /** Lot 6.3 : où la cuisine prend ses matières (liste des points connue, celle du cache sans connexion) ; seulement utile pour un plat avec fiche. */
  private async emplacementCuisine(produitId?: string): Promise<string | null> {
    if (produitId) {
      const p = this.s.obtenir("Produit", produitId);
      if (!p || p.typeProduit !== "PLAT" || !Array.isArray(p.recette) || p.recette.length === 0) return null;
    }
    const points = await this.listerPointsDeVente().catch(() => [] as PointDeVente[]);
    return emplacementCuisine(points, this.ctx.utilisateur().pointDeVentePrincipalId ?? null);
  }

  override async fermerCompteCafeteria(compteId: string): Promise<CompteCafeteria> {
    return (await this.ecritures.fermerCompte(compteId)) as unknown as CompteCafeteria;
  }

  override async encaisserCompte(compteId: string, donnees: Parameters<ClientApi["encaisserCompte"]>[1]): Promise<VenteCafeteria[]> {
    // Lot 5.1 : pour un crédit, le plafond du comptoir vient de la dernière liste des points de vente connue (sans connexion : celle du cache).
    const plafonds = donnees.modePaiement === "CREDIT" ? await this.listerPointsDeVente().catch(() => [] as PointDeVente[]) : undefined;
    return (await this.ecritures.encaisserCompte(compteId, { ...(donnees as any), plafonds })) as unknown as VenteCafeteria[];
  }

  // ─────────────────────────────────────────────────────────── Crédits (lot 5)

  override async listerCreances(statut?: string): Promise<Creance[]> {
    if (!this.local()) return super.listerCreances(statut);
    return this.s
      .lister("Creance")
      .filter((c) => !statut || c.statut === statut)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) as unknown as Creance[];
  }

  override async payerCreance(creanceId: string, donnees: DonneesPaiementCreance): Promise<PaiementCreance> {
    return (await this.ecritures.payerCreance(creanceId, donnees)) as unknown as PaiementCreance;
  }

  override async listerPaiementsCreances(creanceId?: string): Promise<PaiementCreance[]> {
    if (!this.local()) return super.listerPaiementsCreances(creanceId);
    return this.s
      .lister("PaiementCreance")
      .filter((x) => !creanceId || x.creanceId === creanceId)
      .sort((a, b) => String(b.le).localeCompare(String(a.le))) as unknown as PaiementCreance[];
  }

  /** Lot 5.3 : en ligne (règle du serveur) ; la réponse met à jour la créance locale tout de suite. */
  override async relancerCreance(creanceId: string, donnees: Parameters<ClientApi["relancerCreance"]>[1]): Promise<Creance> {
    const c = await super.relancerCreance(this.exigerEnregistre(creanceId, "Ce crédit"), donnees);
    await this.s.appliquerLignesServeur("Creance", [c as any]);
    return c;
  }

  /** Lues sur le serveur (réservations et factures de tout l'hôtel) ; sans connexion, la dernière liste connue. */
  override async listerSejoursNonPayes(): Promise<SejourNonPaye[]> {
    return this.avecCache("sejoursNonPayes", () => super.listerSejoursNonPayes(), 60_000);
  }

  override async lireReglagesCredits(): Promise<ReglagesCredits> {
    return this.avecCache("reglagesCredits", () => super.lireReglagesCredits(), 5 * 60_000);
  }

  override async modifierReglagesCredits(donnees: ReglagesCredits): Promise<ReglagesCredits> {
    const r = await super.modifierReglagesCredits(donnees);
    await this.avecCacheForce("reglagesCredits", async () => r);
    return r;
  }

  override async listerClientsCredit(): Promise<ClientCredit[]> {
    if (!this.local()) return super.listerClientsCredit();
    return this.s.lister("ClientCredit").sort((a, b) => String(a.nom).localeCompare(String(b.nom), "fr")) as unknown as ClientCredit[];
  }

  /** En ligne seulement (réglage du comptable) ; la liste des points de vente en cache est relue pour que le nouveau plafond serve aussitôt. */
  override async modifierPlafondCredit(pointDeVenteId: string, donnees: DonneesPlafondCredit) {
    const r = await super.modifierPlafondCredit(pointDeVenteId, donnees);
    await this.avecCacheForce("pointsDeVente", () => super.listerPointsDeVente()).catch(() => undefined);
    return r;
  }

  override async majStatutLigne(ligneId: string, statut: StatutLigne): Promise<LigneCommande> {
    return (await this.ecritures.majStatutLigne(ligneId, statut as any)) as unknown as LigneCommande;
  }

  override async listerVentesCafeteria(reservationLieeId?: string): Promise<VenteCafeteria[]> {
    if (!this.local()) return super.listerVentesCafeteria(reservationLieeId);
    return this.s
      .lister("VenteCafeteria")
      .filter((v) => !reservationLieeId || v.reservationLieeId === reservationLieeId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))) as unknown as VenteCafeteria[];
  }

  /** Commandes actives pour la cuisine, groupées par compte (mêmes règles que le serveur). */
  override async lignesPourCuisine(): Promise<unknown[]> {
    if (!this.local()) return super.lignesPourCuisine();
    if (!this.ctx.utilisateur().cuisineActivee) return [];
    const comptes = new Map<string, { compteId: string; tableOuNom: string; ouvertLe: string; pointDeVenteId: string | null; origine: string | null; lignes: Doc[] }>();
    const lignes = this.s
      .lister("LigneCommande")
      .filter((l) => l.statut === "EN_ATTENTE" || l.statut === "EN_PREPARATION")
      .sort(comparer("createdAt"));
    for (const l of lignes) {
      const sc = this.s.obtenir("SousCompte", l.sousCompteId);
      const compte = sc && this.s.obtenir("CompteCafeteria", sc.compteId);
      if (!sc || sc.payeLe || !compte || compte.statut !== "OUVERT") continue;
      if (!comptes.has(compte.id)) {
        comptes.set(compte.id, { compteId: compte.id, tableOuNom: compte.tableOuNom, ouvertLe: compte.ouvertLe, pointDeVenteId: l.pointDeVenteId ?? null, origine: compte.origine ?? null, lignes: [] });
      }
      comptes.get(compte.id)!.lignes.push({ ...l, produit: this.v.produit(l.produitId) ?? null, sousCompte: { ...sc, compte: { id: compte.id, tableOuNom: compte.tableOuNom, ouvertLe: compte.ouvertLe } } });
    }
    return [...comptes.values()];
  }

  override async produitsPopulaires(): Promise<ProduitPopulaire[]> {
    if (!this.local()) return super.produitsPopulaires();
    const debut = debutJourneeHotel(this.ctx.maintenant()).toISOString();
    const parProduit = new Map<string, number>();
    for (const l of this.s.lister("LigneCommande")) {
      if (String(l.createdAt) >= debut) parProduit.set(l.produitId, (parProduit.get(l.produitId) ?? 0) + nombre(l.quantite));
    }
    return [...parProduit.entries()].map(([produitId, quantite]) => ({ produitId, quantite })).sort((a, b) => b.quantite - a.quantite).slice(0, 30);
  }

  // ================================================================== Dépenses

  override async listerDepenses(filtres: FiltresDepenses): Promise<Depense[]> {
    if (!this.local()) return super.listerDepenses(filtres);
    const u = this.ctx.utilisateur();
    // Lot 4.2 : comptoir, restaurant, magasin → cafétéria ; réception → réception ; patron, comptable, caisse → tout l'hôtel (filtre facultatif).
    const departement =
      u.role === "CAFETARIA" || u.role === "RESTAURANT" || u.role === "MAGASINIER" ? "CAFETERIA" : u.role === "RECEPTIONNISTE" ? "RECEPTION" : filtres.departement;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(filtres.du) || !/^\d{4}-\d{2}-\d{2}$/.test(filtres.au)) throw erreur(400, "Les dates doivent être au format AAAA-MM-JJ.");
    if (filtres.au < filtres.du) throw erreur(400, "La date de fin précède la date de début.");
    return this.s
      .lister("Depense")
      .filter((d) => (!departement || d.departement === departement) && (!filtres.statut || (d.statut ?? "PAYEE") === filtres.statut) && jourDe(d.date) >= filtres.du && jourDe(d.date) <= filtres.au)
      .sort((a, b) => jourDe(b.date).localeCompare(jourDe(a.date)) || String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((d) => ({ ...d, date: jourDe(d.date) })) as unknown as Depense[];
  }

  override async creerDepense(donnees: CreerDepense): Promise<Depense> {
    return (await this.ecritures.creerDepense(donnees)) as unknown as Depense;
  }

  override async modifierDepense(id: string, donnees: ModifierDepense): Promise<Depense> {
    return (await this.ecritures.modifierDepense(id, donnees)) as unknown as Depense;
  }

  // ================================================================== Tableaux de bord (calculés sur le miroir, ventes non envoyées incluses)

  override async occupation(): Promise<Occupation> {
    if (!this.local()) return super.occupation();
    const chambres = this.s.lister("Chambre");
    const total = chambres.length;
    const n = (statut: string) => chambres.filter((c) => c.statut === statut).length;
    return { total, libres: n("LIBRE"), occupees: n("OCCUPEE"), reservees: n("RESERVEE"), enNettoyage: n("NETTOYAGE"), tauxOccupationPourcent: total === 0 ? 0 : Math.round((n("OCCUPEE") / total) * 1000) / 10 };
  }

  private sommer(a: { montantUSD: number; montantCDF: number }, b: { montantUSD: number; montantCDF: number }) {
    return { montantUSD: a.montantUSD + b.montantUSD, montantCDF: a.montantCDF + b.montantCDF };
  }

  private recette(lignes: Doc[]): { montantUSD: number; montantCDF: number } {
    return lignes.reduce<{ montantUSD: number; montantCDF: number }>(
      (acc, l) => ({ montantUSD: acc.montantUSD + nombre(l.montantTotalUSD), montantCDF: acc.montantCDF + nombre(l.montantTotalCDF) }),
      { montantUSD: 0, montantCDF: 0 }
    );
  }

  /** Factures du jour visibles par l'utilisateur (la réception ne voit que ses propres encaissements). */
  /** Qui a encaissé : `createdBy` (19/10/2026) ; une facture plus ancienne encore sans ce champ dans le miroir retombe sur
   * l'auteur de la réservation (même reprise que la migration serveur). */
  private encaisseePar(f: Doc): unknown {
    return f.createdBy ?? this.s.obtenir("Reservation", f.reservationId)?.createdBy;
  }

  private facturesVisibles(depuis: string, jusqua?: string): Doc[] {
    const u = this.ctx.utilisateur();
    return this.s.lister("Facture").filter((f) => {
      if (f.annuleLe || String(f.createdAt) < depuis || (jusqua && String(f.createdAt) >= jusqua)) return false;
      return u.role === "PATRON" || this.encaisseePar(f) === u.userId;
    });
  }

  /** Acomptes pris à la réception sur la plage — même règle que le serveur (`acomptesEncaisses` dans packages/regles). */
  private acomptesVisibles(depuis: string, jusqua?: string): { montantUSD: number; montantCDF: number } {
    const u = this.ctx.utilisateur();
    return acomptesEncaisses(
      this.s.lister("Reservation").map((r) => ({
        acompte: nombre(r.acompte),
        devise: (this.v.chambre(r.chambreId)?.devise === "CDF" ? "CDF" : "USD") as "USD" | "CDF",
        statut: String(r.statut),
        origine: String(r.origine),
        creePar: String(r.createdBy),
        creeLe: String(r.createdAt),
        annulee: Boolean(r.annuleLe),
      })),
      { debut: depuis, fin: jusqua },
      u.role === "PATRON" ? null : u.userId
    );
  }

  private ventesVisibles(depuis: string, jusqua?: string): Doc[] {
    const u = this.ctx.utilisateur();
    return this.s.lister("VenteCafeteria").filter((v) => !v.annuleLe && String(v.createdAt) >= depuis && (!jusqua || String(v.createdAt) < jusqua) && (u.role === "PATRON" || v.createdBy === u.userId));
  }

  override async recetteDuJour(): Promise<RecetteDuJour> {
    if (!this.local()) return super.recetteDuJour();
    const u = this.ctx.utilisateur();
    const debut = debutJourneeHotel(this.ctx.maintenant()).toISOString();
    const chambres = u.role !== "CAFETARIA" ? this.sommer(this.recette(this.facturesVisibles(debut)), this.acomptesVisibles(debut)) : undefined;
    const cafeteria = u.role !== "RECEPTIONNISTE" ? this.recette(this.ventesVisibles(debut)) : undefined;
    return {
      chambres,
      cafeteria,
      total: { montantUSD: (chambres?.montantUSD ?? 0) + (cafeteria?.montantUSD ?? 0), montantCDF: (chambres?.montantCDF ?? 0) + (cafeteria?.montantCDF ?? 0) },
    };
  }

  override async ventesRecentes(limite = 6): Promise<VentesRecentes> {
    if (!this.local()) return super.ventesRecentes(limite);
    const u = this.ctx.utilisateur();
    const recents = (l: Doc[]) => l.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limite);
    const factures =
      u.role !== "CAFETARIA"
        ? recents(this.s.lister("Facture").filter((f) => u.role === "PATRON" || this.encaisseePar(f) === u.userId)).map((f) => this.v.facture(f))
        : [];
    const ventesCafeteria = u.role !== "RECEPTIONNISTE" ? recents(this.s.lister("VenteCafeteria").filter((x) => u.role === "PATRON" || x.createdBy === u.userId)) : [];
    return { factures, ventesCafeteria } as unknown as VentesRecentes;
  }

  override async journeeReception(): Promise<JourneeReception> {
    if (!this.local()) return super.journeeReception();
    const debut = debutJourneeHotel(this.ctx.maintenant());
    const fin = new Date(debut.getTime() + 24 * 3_600_000);
    const d = debut.toISOString(), f = fin.toISOString();
    const dans = (valeur: string) => String(valeur) >= d && String(valeur) < f;
    const resume = (r: Doc) => ({ statut: r.statut, client: { nom: this.v.client(r.clientId)?.nom ?? "" }, chambre: { numero: this.v.chambre(r.chambreId)?.numero ?? "" } });
    const reservations = this.s.lister("Reservation");
    const arrivees = reservations.filter((r) => dans(r.dateArrivee) && r.statut !== "ANNULEE");
    const departs = reservations.filter((r) => dans(r.dateDepart) && (r.statut === "EN_COURS" || r.statut === "TERMINEE"));
    const factures = this.facturesVisibles(d, f);
    const ventes = this.ventesVisibles(d, f);
    const rc = this.sommer(this.recette(factures), this.acomptesVisibles(d, f)), rf = this.recette(ventes);
    return {
      date: d,
      recette: {
        chambres: { ...rc, nombreFactures: factures.length },
        cafeteria: { ...rf, nombreVentes: ventes.length },
        total: { montantUSD: rc.montantUSD + rf.montantUSD, montantCDF: rc.montantCDF + rf.montantCDF },
      },
      arrivees: { effectuees: arrivees.filter((r) => r.statut === "EN_COURS" || r.statut === "TERMINEE").map(resume), restantes: arrivees.filter((r) => r.statut === "EN_ATTENTE" || r.statut === "CONFIRMEE").map(resume) },
      departs: { effectues: departs.filter((r) => r.statut === "TERMINEE").map(resume), restants: departs.filter((r) => r.statut === "EN_COURS").map(resume) },
      chambres: await this.occupation(),
      comptesCafeteriaOuverts: this.s.lister("CompteCafeteria").filter((c) => c.statut === "OUVERT").length,
    };
  }
}
