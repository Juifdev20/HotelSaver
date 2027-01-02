import {
  ApercuPaiement,
  ContratLicenceVue,
  DemandePaiementAbonnement,
  EtatAbonnement,
  ModifierReglagesPaiementEnLigne,
  RemboursementVue,
  AcompteEnLignePersonnel,
  ReglagesPaiementEnLigne,
  TraiterRemboursement,
  PaiementAbonnementVue,
  VueAbonnement,
  Chambre,
  Client,
  CompteCafeteria,
  Devise,
  Facture,
  InventairePhysique,
  LigneCommande,
  LignePreparationInventaire,
  MenuDuJour,
  ModePaiement,
  MouvementStock,
  CoupuresAlertesStock,
  ListeNotifications,
  EtatPushNotifications,
  ResultatTestPush,
  ProduitPopulaire,
  Occupation,
  Produit,
  ProfilConnecte,
  RapportMensuel,
  DepartementRapport,
  GuideDisponible,
  TypeGuide,
  CreerDepense,
  Depense,
  FiltresDepenses,
  ModifierDepense,
  RecetteDuJour,
  RecetteDuMois,
  Reservation,
  Role,
  SiteHotelEditable,
  SousCompte,
  StatutChambre,
  StatutCompte,
  StatutLigne,
  StatutReservation,
  UsageImage,
  UtilisateurAuthentifie,
  OrganisationHotel,
  PointDeVente,
  TypePointDeVente,
  Fournisseur,
  CatalogueEspaces,
  Espace,
  TypeActivite,
  OptionEspace,
  TarifEspace,
  ReservationEspace,
  ChangementPrix,
  RepartitionStock,
  TransfertStock,
  DemandeStock,
  LivraisonStock,
  FermetureJournee,
  VersementCaisse,
  ClotureCaisse,
  ClientCredit,
  Creance,
  PaiementCreance,
  ReglagesCredits,
  SejourNonPaye,
  DeclarationPerte,
  ArgentFermeture,
  LigneFermeture,
  VenteCafeteria,
  VentesRecentes,
} from "@hotel-chicago/types";

/** Signal d'annulation après `ms` millisecondes. `AbortSignal.timeout` n'existe pas partout (anciens moteurs mobiles). */
function signalAvecDelai(ms: number): AbortSignal | undefined {
  try {
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
    if (typeof AbortController !== "undefined") {
      const controleur = new AbortController();
      setTimeout(() => controleur.abort(), ms);
      return controleur.signal;
    }
  } catch {
    // pas de délai plutôt qu'un échec de la requête
  }
  return undefined;
}

export class ErreurApi extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    /** Code métier renvoyé par le serveur (ex. « ABONNEMENT_BLOQUE » sur une réponse 402). */
    public readonly code?: string
  ) {
    super(message);
    this.name = "ErreurApi";
  }
}

export interface FiltresChambres {
  statut?: string;
  type?: string;
}

export interface FiltresProduits {
  categorie?: string;
  actif?: boolean;
}

/** Champs de apps/api/src/produits/dto/create-produit.dto.ts. */
/** Réponse de POST /cafeteria/ventes/:id/annuler (15/10/2026). */
export interface VenteAnnulee extends VenteCafeteria {
  articlesRemisEnStock: { nom: string; quantite: number }[];
  /** Pourquoi rien n'a été remis en stock (case décochée, reçu ancien, partage pas fini). */
  infoStock: string | null;
}

export interface DonneesProduit {
  nom: string;
  categorie: string;
  prix: number;
  devise: Devise;
  /** Plat préparé ou article de comptoir (défaut ARTICLE côté API). */
  typeProduit?: "ARTICLE" | "PLAT" | "MATIERE";
  photo?: string;
  stockActuel?: number;
  seuilAlerte?: number;
  prixAchat?: number;
  /** Opt-in site public : visible/commandable sur la page « Cuisine ». */
  commandableEnLigne?: boolean;
  /** Description affichée sur la page publique. */
  description?: string;
  /** PLAT : portions préparées (absent = illimité). */
  portionsDisponibles?: number;
  /** ARTICLE : code-barres (fabricant ou EAN-13 interne). */
  codeBarres?: string;
  /** Conditionnement d'achat (lot 2) : nom du colis et pièces par colis (2 à 1000). */
  nomColis?: string | null;
  piecesParColis?: number | null;
  /** Lot 6.2 : unité (kg, L…) ; null = à la pièce. */
  unite?: string | null;
  /** Lot 6.3 : fiche technique d'un plat (vide ou null = aucune). */
  recette?: { produitId: string; quantite: number }[] | null;
}

/** Champs de apps/api/src/produits/dto/update-produit.dto.ts (stockActuel
 * volontairement absent — seul le module Stock peut changer la quantité). */
export interface DonneesModificationProduit {
  nom?: string;
  categorie?: string;
  prix?: number;
  devise?: Devise;
  typeProduit?: "ARTICLE" | "PLAT" | "MATIERE";
  /** null retire la photo. */
  photo?: string | null;
  seuilAlerte?: number;
  prixAchat?: number;
  actif?: boolean;
  commandableEnLigne?: boolean;
  /** Conditionnement d'achat (lot 2) ; piecesParColis null = acheté à la pièce. */
  nomColis?: string | null;
  piecesParColis?: number | null;
  /** Lot 6.2 : unité (kg, L…) ; null = à la pièce. */
  unite?: string | null;
  /** Lot 6.3 : fiche technique d'un plat (vide ou null = aucune). */
  recette?: { produitId: string; quantite: number }[] | null;
  description?: string;
  /** PLAT : portions préparées ; null = repasser en illimité. */
  portionsDisponibles?: number | null;
  /** ARTICLE : code-barres ; null = retirer le code. */
  codeBarres?: string | null;
}

/** SORTIE_VENTE exclu : généré automatiquement par une ligne de commande
 * cafétaria, jamais saisi directement (voir stock.service.ts). */
export interface DonneesMouvementStock {
  produitId: string;
  type: "ENTREE" | "PERTE" | "AJUSTEMENT";
  quantite: number;
  motif?: string;
  /** Emplacement (lot 2.2) : absent = celui du vendeur, ou le comptoir principal. Un vendeur ne peut viser que le sien. */
  pointDeVenteId?: string;
  /** Lot 3 : genre de perte (MOISIE, CASSE) ; absent = autre perte. */
  categorie?: "MOISIE" | "CASSE";
}

export interface DonneesOuvrirCompte {
  tableOuNom: string;
  nomPremierSousCompte?: string;
}

export interface DonneesAjouterLigne {
  sousCompteId: string;
  produitId: string;
  quantite: number;
}

/** UNE_PERSONNE : règle la part d'une seule personne (reçu individuel), le compte reste ouvert pour les
 * autres. GROUPE : règle tout ce qui reste à payer. PAR_SOUS_COMPTE/PARTAGE_EGAL existent côté API
 * mais pas encore ici. */
/** Détail du règlement en espèces (montant remis, devise remise, devise du rendu), recontrôlé par le serveur. */
export interface DetailReglementEspeces {
  deviseRegleeParClient?: Devise;
  montantRegleParClient?: number;
  deviseRenduChoisie?: Devise;
}

export type DonneesEncaissement = (
  | ({ mode: "GROUPE"; modePaiement: ModePaiement } & DetailReglementEspeces)
  | ({ mode: "UNE_PERSONNE"; modePaiement: ModePaiement; sousCompteId: string } & DetailReglementEspeces)
) & {
  /** « Il paie et il reste » : la part est encaissée, la table reste ouverte pour la suite (11/11/2026). */
  gardeOuvert?: boolean;
  /** Lot 5.1 : vente à crédit (modePaiement CREDIT) — le client qui doit payer plus tard. */
  credit?: { nom: string; telephone: string };
  /** Identifiant de la créance créée hors ligne (le serveur le reprend s'il est libre). */
  creanceId?: string;
};

/** Lot 5.2 : le client paie son crédit (au moins un montant ; n° de transaction pour le Mobile Money). */
export interface DonneesPaiementCreance {
  montantUSD?: number;
  montantCDF?: number;
  modePaiement: "CASH" | "MOBILE_MONEY";
  referencePaiement?: string;
}

/** Lot 5.1 : plafond de crédit d'un comptoir (null = aucun plafond). */
export interface DonneesPlafondCredit {
  plafondCreditUSD: number | null;
  plafondCreditCDF: number | null;
}

export interface FiltresReservations {
  statut?: StatutReservation;
  chambreId?: string;
  /** Plage planning [du, au) : réservations qui chevauchent la fenêtre. */
  du?: string;
  au?: string;
}

/** Champs de apps/api/src/reservations/dto/create-reservation.dto.ts —
 * `clientId` (client existant) XOR `client` (nouveau, créé inline). */
export interface DonneesReservation {
  chambreId: string;
  clientId?: string;
  client?: { nom: string; telephone?: string; email?: string; typePiece?: string; numeroPiece?: string };
  dateArrivee: string;
  dateDepart: string;
  acompte?: number;
  note?: string;
  /** Walk-in : la réservation naît EN_COURS et la chambre passe OCCUPEE. */
  installerImmediatement?: boolean;
}

/** Champs de apps/api/src/reservations/dto/update-reservation.dto.ts. */
export interface DonneesModificationReservation {
  dateArrivee?: string;
  dateDepart?: string;
  acompte?: number;
  note?: string;
  /** Message visible par le client sur sa page de suivi « Ma réservation ». */
  reponseReception?: string;
}

/** Champs de apps/api/src/clients/dto/modifier-client.dto.ts. */
export interface DonneesModificationClient {
  nom?: string;
  telephone?: string;
  email?: string;
  typePiece?: string;
  numeroPiece?: string;
  notes?: string;
}

/** GET /dashboard/journee-reception — remise de poste (heure de Lubumbashi). */
export interface JourneeReception {
  date: string;
  recette: {
    chambres: { montantUSD: number; montantCDF: number; nombreFactures: number };
    cafeteria: { montantUSD: number; montantCDF: number; nombreVentes: number };
    total: { montantUSD: number; montantCDF: number };
  };
  arrivees: { effectuees: ReservationResume[]; restantes: ReservationResume[] };
  departs: { effectues: ReservationResume[]; restants: ReservationResume[] };
  chambres: Occupation;
  comptesCafeteriaOuverts: number;
}

interface ReservationResume {
  statut: StatutReservation;
  client: { nom: string };
  chambre: { numero: string };
}

/** Corps de POST /reservations/:id/annuler — ligne plate, sans `include`
 * (contrairement à findAll/findOne qui incluent chambre/client/facture). */
export type ReservationAnnulee = Omit<Reservation, "chambre" | "client" | "facture">;

/** GET /clients — le client et tout son historique de séjours. */
export interface ClientAvecSejours extends Client {
  createdAt: string;
  reservations: Reservation[];
}

/** GET/POST /taux-change — une ligne d'historique (1 USD = cdfParUsd CDF). */
export interface TauxChange {
  id: string;
  cdfParUsd: string;
  definiPar: string;
  createdAt: string;
}

/** Champs de apps/api/src/chambres/dto/create-chambre.dto.ts (PATRON). */
export interface DonneesChambre {
  numero: string;
  type: string;
  prixParNuit: number;
  devise: Devise;
  statut?: StatutChambre;
  photos?: string[];
}

/** Champs de update-chambre.dto.ts — tous optionnels, le filtrage par rôle
 * (RECEPTIONNISTE : statut/photos uniquement) est fait côté serveur. */
export type DonneesModificationChambre = Partial<DonneesChambre>;

/** Champs de apps/api/src/factures/dto/create-facture.dto.ts. */
export interface DonneesFacture {
  reservationId: string;
  modePaiement: ModePaiement;
  deviseRegleeParClient?: Devise;
  montantRegleParClient?: number;
  deviseRenduChoisie?: Devise;
}

/** Réponse de POST /reservations/:id/check-in et .../check-out — pas un
 * objet Reservation complet, voir reservations.service.ts. */
export interface ResultatCheckInOut {
  reservationId: string;
  statutReservation: StatutReservation;
  chambre: Chambre;
}

/** Réponse de GET/POST/PATCH /utilisateurs — jamais supabaseAuthId (voir
 * apps/api/src/utilisateurs/utilisateurs.service.ts, SELECTION). */
export interface Utilisateur {
  id: string;
  nom: string;
  email: string | null;
  /** Numéro de connexion « +243XXXXXXXXX » (null : compte antérieur au 15/10/2026). */
  telephone: string | null;
  role: Role;
  actif: boolean;
  /** Point de vente où travaille le compte (vendeur : son comptoir). Null pour les autres postes. Absent : ancien serveur. */
  pointDeVenteId?: string | null;
  createdAt: string;
}

/** Une ligne de GET /utilisateurs/reinitialisations (27/12/2026) : qui a changé le mot de passe de quel compte. Jamais le mot de passe.
 * `source` : PATRON (le patron), SUPER_ADMIN (le support HotelSaver) ou LIEN_EMAIL (la personne elle-même, par le lien reçu par e-mail). */
export interface ReinitialisationMotDePasse {
  id: string;
  source: "PATRON" | "SUPER_ADMIN" | "LIEN_EMAIL";
  cibleNom: string;
  cibleRole: Role;
  auteurNom: string;
  createdAt: string;
}

/** Champs de apps/api/src/utilisateurs/dto/create-utilisateur.dto.ts. */
export interface DonneesCreationUtilisateur {
  nom: string;
  /** Identifiant de connexion (obligatoire depuis le 15/10/2026). */
  telephone: string;
  /** Optionnel : sert seulement à « mot de passe oublié ». */
  email?: string;
  motDePasse: string;
  role: Role;
  /** Comptoir du vendeur (obligatoire si l'hôtel en a plusieurs ; choisi d'office s'il n'y en a qu'un). */
  pointDeVenteId?: string;
}

/** Champs de apps/api/src/utilisateurs/dto/update-utilisateur.dto.ts —
 * tous optionnels (nom/telephone/email/motDePasse/actif), au moins un requis.
 * `email: ""` retire l'e-mail. */
export type DonneesModificationUtilisateur = Partial<
  Pick<DonneesCreationUtilisateur, "nom" | "telephone" | "email" | "motDePasse">
> & {
  actif?: boolean;
  /** Nouveau point de vente du compte (vendeur : un autre comptoir). */
  pointDeVenteId?: string | null;
};

/** Réglages de l'hôtel modifiables par le patron (PATCH /hotel/reglages). */
export type ReglagesHotel = { patronPeutOperer: boolean; cuisineActivee: boolean; commandeWebActivee: boolean } & OrganisationHotel;
/** Ce qu'on envoie pour changer les réglages : les seuils d'approbation (lot 4.2) partent en nombre, null = aucun seuil. */
export type ModificationReglagesHotel = Partial<Omit<ReglagesHotel, "seuilApprobationUSD" | "seuilApprobationCDF">> & {
  seuilApprobationUSD?: number | null;
  seuilApprobationCDF?: number | null;
};

/** Déclarer une perte ou une casse (lot 4.2). */
export interface DonneesPerte {
  produitId: string;
  quantite: number;
  categorie: "MOISIE" | "CASSE" | "AUTRE";
  motif: string;
  /** Le magasin choisit l'endroit ; un vendeur déclare pour son comptoir. */
  pointDeVenteId?: string;
}

// ---------------------------------------------------------------------
// Synchronisation hors-ligne (apps/api/src/sync/)
// ---------------------------------------------------------------------

/** Lot 2.3 : corps des créations d'approvisionnement (quantités en pièces). */
export interface DonneesTransfert {
  sourceId: string;
  destinationId: string;
  demandeId?: string;
  note?: string;
  lignes: { produitId: string; quantite: number }[];
}

export interface DonneesDemandeStock {
  pointDeVenteId: string;
  note?: string;
  lignes: { produitId: string; quantite: number }[];
}

export interface DonneesLivraison {
  fournisseurId?: string;
  pointDeVenteId: string;
  reference?: string;
  note?: string;
  lignes: { produitId: string; quantite: number; colis?: number; prixAchatUnitaire?: number }[];
}

/** Fermer la journée d'un point de vente (lot 3) : comptage (vide = stock attendu confirmé), espèces remises, motif s'il y a une différence. */
export interface DonneesFermeture {
  pointDeVenteId: string;
  comptages?: { produitId: string; compte?: number; moisie?: number; casse?: number }[];
  especesUSD?: number;
  especesCDF?: number;
  motif?: string;
}

/** Fiche de la journée en cours, avant comptage (GET /fermetures/preparer, ou calculée sur l'appareil). */
export interface PreparationFermeture {
  pointDeVenteId: string;
  debut: string | null;
  lignes: Omit<LigneFermeture, "sfCompte" | "ecart">[];
  /** Sans comptage ni espèces remises : ce que la journée a encaissé. */
  argent: ArgentFermeture;
  /** Tables encore ouvertes à ce point : la journée ne se ferme pas tant qu'elles le restent. */
  comptesOuverts: string[];
}

/** Caisse centrale (lot 4.1) : ce que la caisse a compté (motif obligatoire s'il diffère de l'annonce). */
export interface DonneesReceptionVersement {
  recuUSD?: number;
  recuCDF?: number;
  motif?: string;
  /** Lot 4.3 : mode de paiement de la liste de l'hôtel (absent = espèces) ; n° de transaction exigé hors espèces. */
  modePaiement?: string;
  referencePaiement?: string;
}

/** Lot 4.4 : clôture de la caisse centrale — l'argent compté, dans les deux devises (0 permis). */
export interface DonneesClotureCaisse {
  compteUSD: number;
  compteCDF: number;
  motif?: string;
}

/** Lot 4.3 : payer une dépense — à qui (absent = l'auteur), par quel mode, avec quel n° de transaction. */
export interface DonneesPaiementDepense {
  payeA?: string;
  modePaiement?: string;
  referencePaiement?: string;
}

/** Une entrée enregistrée directement par la caisse (logement, location d'espace, autre) : reçue d'emblée. */
export interface DonneesVersement extends DonneesReceptionVersement {
  source: "RECEPTION" | "ESPACE" | "AUTRE";
  libelle: string;
  remisParNom?: string;
  pointDeVenteId?: string;
}

/** Miroir exact de apps/api/src/sync/entites-synchronisables.ts. */
export const ENTITES_PUSH = [
  "Chambre",
  "Reservation",
  "Produit",
  "MouvementStock",
  "CompteCafeteria",
  "SousCompte",
  "LigneCommande",
  "Depense",
  "Facture",
  "VenteCafeteria",
  "Client",
  "TransfertStock",
  "DemandeStock",
  "LivraisonStock",
  "FermetureJournee",
  "VersementCaisse",
  "DeclarationPerte",
  "ClotureCaisse",
  "PaiementCreance",
] as const;
export type EntitePush = (typeof ENTITES_PUSH)[number];

/** Ordres qui font évoluer une ligne existante (check-in, annulation, avancement en cuisine) : jamais lus, seulement envoyés. */
export const COMMANDES_PUSH = ["ActionReservation", "ActionLigne", "ActionCompte", "ActionTransfert", "ActionDemande", "ActionVersement", "ActionDepense", "ActionPerte"] as const;
export type CommandePush = (typeof COMMANDES_PUSH)[number];
export type TypeOperationPush = EntitePush | CommandePush;
export const ACTIONS_RESERVATION = ["CONFIRMER", "ANNULER", "CHECK_IN", "CHECK_OUT"] as const;
export type ActionReservation = (typeof ACTIONS_RESERVATION)[number];

/** Lues seulement : `StockEmplacement` (lot 2.2) change par les ventes et les mouvements, jamais directement. Miroir de entites-synchronisables.ts. */
export const ENTITES_PULL = [...ENTITES_PUSH, "StockEmplacement", "Fournisseur", "ClientCredit", "Creance"] as const;
export type EntitePull = (typeof ENTITES_PULL)[number];

/** Un élément de `SyncPushDto.operations` (apps/api/src/sync/dto). */
export interface OperationPush {
  entiteType: TypeOperationPush;
  localId: string;
  remoteId?: string;
  operation: "CREATE" | "UPDATE";
  payload: Record<string, unknown>;
  /** Requis pour UPDATE — la valeur de `syncVersion` lue localement avant la
   * modification, comparée à celle du serveur pour détecter un conflit. */
  baseSyncVersion?: number;
  /** Heure de l'appareil au moment de l'action (ISO) : le serveur date ainsi les écritures qui s'additionnent
   * (mouvements de stock, lignes de commande) à leur vraie heure même envoyées plus tard. Borné côté serveur. */
  horodatageClient?: string;
}

/** Réponse de POST /sync/push : un résultat par opération, plus l'heure du serveur (mesure du décalage d'horloge). */
export interface ReponsePush {
  resultats: ResultatOperation[];
  serveurLe?: string;
}

/** Un élément de la réponse de POST /sync/push, un par opération envoyée,
 * dans le même ordre. Sur CONFLICT, `donneesServeur` est la ligne complète
 * telle qu'elle est actuellement en base — le serveur n'a rien appliqué. */
export interface ResultatOperation {
  localId: string;
  remoteId?: string;
  syncVersion?: number;
  statut: "SYNCED" | "CONFLICT" | "ERROR";
  message?: string;
  /** ERROR seulement : panne passagère (serveur ou base momentanément indisponible, opération déjà en cours). À
   * réessayer plus tard SANS compter un échec ; absent = refus définitif. */
  temporaire?: boolean;
  donneesServeur?: unknown;
  /** Entités enfants créées implicitement par un CREATE parent (ex. le
   * premier sous-compte d'un CompteCafeteria) — le miroir local doit y
   * chercher le remoteId à rattacher à ses propres lignes optimistes, sans
   * attendre le prochain pull (sinon doublon + enfants fantômes, bug du
   * 27/09/2026). */
  enfants?: EnfantCree[];
}

/** Mapping localId→remoteId d'une entité enfant créée implicitement par un
 * CREATE parent. EntitePull (pas EntitePush) : un enfant peut être une
 * entité non poussable directement (Client créé inline dans une
 * Reservation, Phase 16). */
export interface EnfantCree {
  entiteType: EntitePull;
  localId: string;
  remoteId: string;
  syncVersion?: number;
}

/** GET /sync/pull — une entrée par type d'entité demandé (ou tous ceux
 * autorisés pour le rôle si `entites` est omis), lignes brutes (pas
 * d'`include` : pas de sous-comptes/lignes imbriqués pour CompteCafeteria). */
export type ReponsePull = Partial<Record<EntitePull, unknown[]>> & { _meta?: MetaPull };

export interface MetaPull {
  /** Heure du serveur à la réponse. */
  serveurLe: string;
  /** Point de départ du prochain pull si rien n'est tronqué (heure du serveur moins une marge de relecture). */
  curseur: string;
  /** Types dont la page était pleine : il reste probablement des lignes à tirer (reprendre au dernier updatedAt). */
  tronque: EntitePull[];
  /** Éléments supprimés côté serveur depuis `depuis` — à retirer du miroir local. */
  suppressions: { entiteType: EntitePull; id: string; supprimeLe: string }[];
}

/**
 * Client HTTP typé pour l'API NestJS (jamais pour Supabase Auth lui-même —
 * voir supabase-auth.ts). `getAccessToken` est une fonction, pas une valeur
 * figée à la construction : le jeton change au fil du temps (rafraîchi), et
 * l'appelant (apps/desktop) reste seul responsable de le stocker/rafraîchir.
 *
 * `baseUrl` accepte une liste : chaque requête tente la dernière URL qui a
 * répondu puis les autres — indispensable sur mobile où le même serveur est
 * joignable par le câble USB (adb reverse → 127.0.0.1) ET par le Wi-Fi (IP
 * locale du PC, qui change avec le réseau). Le basculement ne se fait que
 * sur une erreur RÉSEAU (fetch qui jette), jamais sur une réponse HTTP —
 * une 4xx/5xx vient du bon serveur, aucune autre URL ne répondrait mieux.
 */
export class ClientApi {
  /** URL prioritaire : dernière qui a répondu (réessayée en premier). */
  private urlCourante: string;
  private readonly urls: string[];

  constructor(
    baseUrl: string | string[],
    /** Peut renvoyer une promesse : au démarrage instantané de l'app mobile, le jeton d'accès arrive quelques
     * instants après l'ouverture ; les requêtes l'attendent au lieu d'échouer. */
    private readonly getAccessToken: () => string | null | Promise<string | null>
  ) {
    this.urls = (Array.isArray(baseUrl) ? baseUrl : [baseUrl]).filter(Boolean);
    if (this.urls.length === 0) throw new Error("ClientApi : au moins une URL de base est requise.");
    this.urlCourante = this.urls[0];
  }

  /** URL qui répond actuellement — pour construire des liens (images, …). */
  get urlBase(): string {
    return this.urlCourante;
  }

  async moi(): Promise<ProfilConnecte> {
    return this.requete<ProfilConnecte>("/auth/me");
  }

  async listerChambres(filtres: FiltresChambres = {}): Promise<Chambre[]> {
    const params = new URLSearchParams(
      Object.fromEntries(Object.entries(filtres).filter(([, v]) => v !== undefined)) as Record<string, string>
    ).toString();
    return this.requete<Chambre[]>(`/chambres${params ? `?${params}` : ""}`);
  }

  async modifierStatutChambre(id: string, statut: string): Promise<Chambre> {
    return this.requete<Chambre>(`/chambres/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ statut }),
    });
  }

  /** PATRON uniquement côté API (RolesGuard). */
  async creerChambre(donnees: DonneesChambre): Promise<Chambre> {
    return this.requete<Chambre>("/chambres", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** PATRON : tous champs ; RECEPTIONNISTE : statut/photos uniquement (le
   * contrôle par rôle est dans ChambresService.update, section 9.3). */
  async modifierChambre(id: string, donnees: DonneesModificationChambre): Promise<Chambre> {
    return this.requete<Chambre>(`/chambres/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** PATRON uniquement — DELETE réel (les chambres ne sont pas une donnée
   * financière ; l'API refuse si des réservations y sont rattachées). */
  async supprimerChambre(id: string): Promise<void> {
    return this.requete<void>(`/chambres/${id}`, { method: "DELETE" });
  }

  /**
   * PATRON — envoie une image (le serveur la redimensionne et la convertit en
   * WebP) et renvoie son URL publique. `corps` est un `FormData` avec le champ
   * `fichier` : un `File` côté navigateur/Electron, `{ uri, name, type }` côté
   * React Native — c'est l'appelant qui le construit, ce paquet reste neutre.
   */
  async televerserImage(corps: FormData, usage: UsageImage): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/media/images?usage=${usage}`, { method: "POST", body: corps });
  }

  /** PATRON — retire une image du stockage (URL de son propre hôtel seulement). */
  async supprimerImage(url: string): Promise<void> {
    await this.requete<unknown>("/media/images", { method: "DELETE", body: JSON.stringify({ url }) });
  }

  /** PATRON — coordonnées + contenu du site public de l'hôtel. */
  async obtenirSiteHotel(): Promise<SiteHotelEditable> {
    return this.requete<SiteHotelEditable>("/hotel-site");
  }

  /** PATRON — n'envoyer que les champs modifiés. */
  async modifierSiteHotel(donnees: Partial<SiteHotelEditable>): Promise<SiteHotelEditable> {
    return this.requete<SiteHotelEditable>("/hotel-site", { method: "PUT", body: JSON.stringify(donnees) });
  }

  // ---- Notifications ----

  /** Notifications de MON hôtel destinées à MON rôle ; `depuis` (ISO) = seulement les plus récentes. */
  async listerNotifications(options: { depuis?: string; limite?: number } = {}): Promise<ListeNotifications> {
    const params = new URLSearchParams();
    if (options.depuis) params.set("depuis", options.depuis);
    if (options.limite) params.set("limite", String(options.limite));
    const requete = params.toString();
    return this.requete<ListeNotifications>(`/notifications${requete ? `?${requete}` : ""}`);
  }

  /** Les alertes de stock que j'ai coupées (la voix et la notification sonore ne les annoncent plus pour moi). */
  async listerCoupuresAlertesStock(): Promise<CoupuresAlertesStock> {
    return this.requete<CoupuresAlertesStock>("/notifications/alertes-stock/coupures");
  }

  /** Coupe l'alerte d'un produit (ou toutes si `produitId` est absent), pour moi seul. */
  async couperAlerteStock(produitId?: string): Promise<CoupuresAlertesStock> {
    return this.requete<CoupuresAlertesStock>("/notifications/alertes-stock/coupures", { method: "POST", body: JSON.stringify(produitId ? { produitId } : {}) });
  }

  async reactiverAlerteStock(produitId?: string): Promise<CoupuresAlertesStock> {
    return this.requete<CoupuresAlertesStock>("/notifications/alertes-stock/coupures", { method: "DELETE", body: JSON.stringify(produitId ? { produitId } : {}) });
  }

  async marquerNotificationLue(id: string): Promise<void> {
    await this.requete<unknown>(`/notifications/${id}/lue`, { method: "POST" });
  }

  /** Efface une notification de MA liste. */
  async effacerNotification(id: string): Promise<void> {
    await this.requete<unknown>(`/notifications/${encodeURIComponent(id)}`, { method: "DELETE", body: "{}" });
  }

  /** « Tout effacer » : vide MA liste (les autres personnes gardent la leur). */
  async effacerToutesNotifications(): Promise<{ effacees: number }> {
    return this.requete<{ effacees: number }>("/notifications", { method: "DELETE", body: "{}" });
  }

  async marquerToutesNotificationsLues(): Promise<void> {
    await this.requete<unknown>("/notifications/lues", { method: "POST" });
  }

  /** Enregistre ce téléphone (jeton FCM) au nom de l'utilisateur connecté. */
  async enregistrerAppareilPush(jeton: string, plateforme: "android" | "ios"): Promise<void> {
    await this.requete<unknown>("/notifications/appareils", { method: "POST", body: JSON.stringify({ jeton, plateforme }) });
  }

  /** Diagnostic des notifications téléphone fermé : le serveur est-il prêt, ce téléphone est-il enregistré ? */
  async etatPushNotifications(jeton?: string): Promise<EtatPushNotifications> {
    return this.requete<EtatPushNotifications>(`/notifications/push/etat${jeton ? `?jeton=${encodeURIComponent(jeton)}` : ""}`);
  }

  /** Envoie une notification de test à MES téléphones. */
  async testerPushNotifications(): Promise<ResultatTestPush> {
    return this.requete<ResultatTestPush>("/notifications/push/test", { method: "POST" });
  }

  /** À appeler à la déconnexion / au changement de profil : sans cela l'alerte d'un compte s'afficherait chez le suivant. */
  async retirerAppareilPush(jeton: string): Promise<void> {
    await this.requete<unknown>("/notifications/appareils", { method: "DELETE", body: JSON.stringify({ jeton }) });
  }

  /** Vrai si le serveur de l'hôtel répond — et c'est bien lui (pas un autre
   * service sur la même adresse, ex. un autre projet sur le port 3000). */
  async estJoignable(): Promise<boolean> {
    try {
      const sante = await this.requete<{ service?: string }>("/health");
      return sante.service === "hotel-chicago-api";
    } catch {
      return false;
    }
  }

  async recetteDuJour(): Promise<RecetteDuJour> {
    return this.requete<RecetteDuJour>("/dashboard/recette-du-jour");
  }

  async occupation(): Promise<Occupation> {
    return this.requete<Occupation>("/dashboard/occupation");
  }

  async stockBas(): Promise<Produit[]> {
    return this.requete<Produit[]>("/dashboard/stock-bas");
  }

  async ventesRecentes(limite = 6): Promise<VentesRecentes> {
    return this.requete<VentesRecentes>(`/dashboard/ventes-recentes?limite=${limite}`);
  }

  /** Recette d'un mois « AAAA-MM » — mêmes agrégats que le rapport PDF du mois. */
  async recetteDuMois(mois: string): Promise<RecetteDuMois> {
    return this.requete<RecetteDuMois>(`/dashboard/recette-du-mois?mois=${mois}`);
  }

  // ---------------------------------------------------------------------
  // Rapports mensuels PDF (cafétaria, réception) — remis au patron
  // ---------------------------------------------------------------------

  /** Génère (ou régénère) le rapport d'un département pour un mois.
   * Réservé au personnel de ce département — ou au patron si l'hôtel a
   * activé « le patron peut aussi opérer ». */
  async genererRapport(departement: DepartementRapport, mois: string): Promise<RapportMensuel> {
    return this.requete<RapportMensuel>("/rapports", {
      method: "POST",
      body: JSON.stringify({ departement, mois }),
    });
  }

  async listerRapports(mois?: string, departement?: DepartementRapport): Promise<RapportMensuel[]> {
    const params = new URLSearchParams();
    if (mois) params.set("mois", mois);
    if (departement) params.set("departement", departement);
    const requete = params.toString();
    return this.requete<RapportMensuel[]>(`/rapports${requete ? `?${requete}` : ""}`);
  }

  /** URL signée courte (5 min) pour ouvrir le PDF — visionneuse du téléphone
   * ou `shell.openExternal` côté desktop. */
  async urlRapport(id: string): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/rapports/${id}/telecharger`);
  }

  /** Guides d'utilisation PDF permis à ce compte (le patron tous, le personnel celui de son poste). */
  async listerGuides(): Promise<GuideDisponible[]> {
    return this.requete<GuideDisponible[]>("/guides");
  }

  /** Lien signé de 5 minutes vers la dernière version d'un guide (à ouvrir tout de suite). */
  async lienGuide(guide: TypeGuide): Promise<{ url: string; expireDans: number }> {
    return this.requete<{ url: string; expireDans: number }>(`/guides/${guide}/lien`);
  }

  // ---------------------------------------------------------------------
  // Dépenses par département — saisies par la réception et la cafétaria,
  // consultées par le patron (le département vient du rôle, côté serveur).
  // ---------------------------------------------------------------------

  async listerDepenses(filtres: FiltresDepenses): Promise<Depense[]> {
    return this.requete<Depense[]>(`/depenses?${ClientApi.parametresDepenses(filtres)}`);
  }

  async creerDepense(donnees: CreerDepense): Promise<Depense> {
    return this.requete<Depense>("/depenses", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Correction, ou annulation définitive avec `{ annulee: true }`. */
  async modifierDepense(id: string, donnees: ModifierDepense): Promise<Depense> {
    return this.requete<Depense>(`/depenses/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** URL signée courte (5 min) du PDF des dépenses de la période. */
  async urlPdfDepenses(filtres: FiltresDepenses): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/depenses/pdf?${ClientApi.parametresDepenses(filtres)}`);
  }

  private static parametresDepenses(filtres: FiltresDepenses): string {
    const params = new URLSearchParams({ du: filtres.du, au: filtres.au });
    if (filtres.departement) params.set("departement", filtres.departement);
    if (filtres.statut) params.set("statut", filtres.statut);
    return params.toString();
  }

  // ---------------------------------------------------------------------
  // Cafétaria — comptes et ventes
  // ---------------------------------------------------------------------

  async listerComptesCafeteria(statut?: StatutCompte): Promise<CompteCafeteria[]> {
    return this.requete<CompteCafeteria[]>(`/cafeteria/comptes${statut ? `?statut=${statut}` : ""}`);
  }

  async obtenirCompteCafeteria(id: string): Promise<CompteCafeteria> {
    return this.requete<CompteCafeteria>(`/cafeteria/comptes/${id}`);
  }

  /** Commande web retrouvée par sa référence courte (8 caractères du ticket).
   * 404 si inconnue, 409 si déjà réglée — la référence devient obsolète. */
  async trouverCompteParReference(reference: string): Promise<CompteCafeteria> {
    return this.requete<CompteCafeteria>(`/cafeteria/comptes/par-reference/${encodeURIComponent(reference.trim())}`);
  }

  async ouvrirCompteCafeteria(donnees: DonneesOuvrirCompte): Promise<CompteCafeteria> {
    return this.requete<CompteCafeteria>("/cafeteria/comptes", {
      method: "POST",
      body: JSON.stringify(donnees),
    });
  }

  async ajouterSousCompte(compteId: string, nom: string): Promise<SousCompte> {
    return this.requete<SousCompte>(`/cafeteria/comptes/${compteId}/sous-comptes`, {
      method: "POST",
      body: JSON.stringify({ nom }),
    });
  }

  /** PATRON : autorise (ou non) le patron à réaliser lui-même les opérations du quotidien (séparation des tâches). */
  async modifierReglagesHotel(donnees: ModificationReglagesHotel): Promise<ReglagesHotel> {
    return this.requete<ReglagesHotel>("/hotel/reglages", { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** Points de vente de l'hôtel (comptoirs, restaurant, magasin) — lecture par tout le personnel. */
  async listerPointsDeVente(): Promise<PointDeVente[]> {
    return this.requete<PointDeVente[]>("/points-de-vente");
  }

  /** PATRON : nouveau point de vente (comptoir par défaut). */
  async creerPointDeVente(donnees: { nom: string; type?: TypePointDeVente }): Promise<PointDeVente> {
    return this.requete<PointDeVente>("/points-de-vente", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** PATRON : renommer, réordonner, désactiver ou réactiver un point de vente (jamais de suppression). */
  async modifierPointDeVente(id: string, donnees: { nom?: string; actif?: boolean; ordre?: number }): Promise<PointDeVente> {
    return this.requete<PointDeVente>(`/points-de-vente/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  // ---------------------------------------------------------------- location d'espaces (lot 7.1, en ligne)

  /** Tout le catalogue : espaces et leur grille, types d'activité, options, acompte. */
  async catalogueEspaces(): Promise<CatalogueEspaces> {
    return this.requete<CatalogueEspaces>("/espaces/catalogue");
  }

  async creerEspace(donnees: { nom: string; description?: string | null; capacite?: number | null; tarifs?: TarifEspace[]; ordre?: number }): Promise<Espace> {
    return this.requete<Espace>("/espaces", { method: "POST", body: JSON.stringify(donnees) });
  }

  async modifierEspace(id: string, donnees: { nom?: string; description?: string | null; capacite?: number | null; tarifs?: TarifEspace[]; ordre?: number; actif?: boolean }): Promise<Espace> {
    return this.requete<Espace>(`/espaces/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  async creerTypeActivite(nom: string): Promise<TypeActivite> {
    return this.requete<TypeActivite>("/espaces/activites", { method: "POST", body: JSON.stringify({ nom }) });
  }

  async modifierTypeActivite(id: string, donnees: { nom?: string; actif?: boolean }): Promise<TypeActivite> {
    return this.requete<TypeActivite>(`/espaces/activites/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  async creerOptionEspace(donnees: { nom: string; prix: number; devise: "USD" | "CDF"; parInvite?: boolean }): Promise<OptionEspace> {
    return this.requete<OptionEspace>("/espaces/options", { method: "POST", body: JSON.stringify(donnees) });
  }

  async modifierOptionEspace(id: string, donnees: { nom?: string; prix?: number; devise?: "USD" | "CDF"; parInvite?: boolean; actif?: boolean }): Promise<OptionEspace> {
    return this.requete<OptionEspace>(`/espaces/options/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  async reglerEspaces(acomptePourcent: number): Promise<{ acomptePourcent: number }> {
    return this.requete<{ acomptePourcent: number }>("/espaces/reglages", { method: "PATCH", body: JSON.stringify({ acomptePourcent }) });
  }

  /** Lot 7.2 : réservations qui touchent la période (calendrier). */
  async listerReservationsEspaces(filtre: { du?: string; au?: string } = {}): Promise<ReservationEspace[]> {
    const q = new URLSearchParams();
    if (filtre.du) q.set("du", filtre.du);
    if (filtre.au) q.set("au", filtre.au);
    const s = q.toString();
    return this.requete<ReservationEspace[]>(`/espaces/reservations${s ? `?${s}` : ""}`);
  }

  async reservationEspace(id: string): Promise<ReservationEspace> {
    return this.requete<ReservationEspace>(`/espaces/reservations/${id}`);
  }

  async reserverEspace(donnees: {
    espaceId: string;
    typeActiviteId: string;
    clientNom: string;
    clientTelephone?: string | null;
    debut: string;
    fin: string;
    invites: number;
    optionIds?: string[];
    montantConvenu?: number | null;
    motifAjustement?: string | null;
    note?: string | null;
  }): Promise<ReservationEspace> {
    return this.requete<ReservationEspace>("/espaces/reservations", { method: "POST", body: JSON.stringify(donnees) });
  }

  async annulerReservationEspace(id: string, motif: string): Promise<ReservationEspace> {
    return this.requete<ReservationEspace>(`/espaces/reservations/${id}/annuler`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  /** Acompte ou solde encaissé par la caisse : une entrée de la caisse centrale (bon d'entrée). */
  async payerReservationEspace(id: string, donnees: { montant: number; modePaiement?: string; referencePaiement?: string }): Promise<ReservationEspace> {
    return this.requete<ReservationEspace>(`/espaces/reservations/${id}/payer`, { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Fournisseurs de l'hôtel (patron, comptable, magasin) — lot 2. */
  async listerFournisseurs(): Promise<Fournisseur[]> {
    return this.requete<Fournisseur[]>("/fournisseurs");
  }

  async creerFournisseur(donnees: { nom: string; telephone?: string | null; note?: string | null }): Promise<Fournisseur> {
    return this.requete<Fournisseur>("/fournisseurs", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Renommer, corriger le téléphone ou la note, désactiver/réactiver (jamais de suppression). */
  async modifierFournisseur(id: string, donnees: { nom?: string; telephone?: string | null; note?: string | null; actif?: boolean }): Promise<Fournisseur> {
    return this.requete<Fournisseur>(`/fournisseurs/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** Patron et comptable : les 100 derniers changements de prix (vente et achat) d'un produit, du plus récent au plus ancien. */
  async historiquePrixProduit(produitId: string): Promise<ChangementPrix[]> {
    return this.requete<ChangementPrix[]>(`/produits/${produitId}/historique-prix`);
  }

  /** Suppression du compte du patron et de son hôtel (PATRON) : ce qui reste à faire avant — liste vide = possible maintenant. */
  async etatSuppressionHotel(): Promise<{ hotelNom: string; obstacles: string[] }> {
    return this.requete<{ hotelNom: string; obstacles: string[] }>("/hotel/suppression");
  }

  /** Supprime définitivement l'hôtel et tous ses comptes (PATRON), avec la raison du départ et le nom de l'hôtel retapé. */
  async supprimerHotel(demande: { raison: string; commentaire?: string; confirmationNom: string }): Promise<{ supprime: true }> {
    return this.requete<{ supprime: true }>("/hotel/suppression", { method: "POST", body: JSON.stringify(demande) });
  }

  /** Produits les plus ajoutés aux comptes aujourd'hui (du plus au moins demandé). */
  async produitsPopulaires(): Promise<ProduitPopulaire[]> {
    return this.requete<ProduitPopulaire[]>("/cafeteria/produits-populaires");
  }

  async ajouterLigne(compteId: string, donnees: DonneesAjouterLigne): Promise<LigneCommande> {
    return this.requete<LigneCommande>(`/cafeteria/comptes/${compteId}/lignes`, {
      method: "POST",
      body: JSON.stringify(donnees),
    });
  }

  /** Annule un compte créé par erreur (rien d'encaissé) ; ses articles retournent en stock (19/10/2026). */
  async annulerCompteCafeteria(compteId: string, motif?: string | null): Promise<CompteCafeteria> {
    return this.requete<CompteCafeteria>(`/cafeteria/comptes/${compteId}/annuler`, { method: "POST", body: JSON.stringify({ motif: motif ?? undefined }) });
  }

  /** « Terminer la table » : ferme un compte déjà en partie payé, quand il ne reste rien à régler (11/11/2026). */
  async fermerCompteCafeteria(compteId: string): Promise<CompteCafeteria> {
    return this.requete<CompteCafeteria>(`/cafeteria/comptes/${compteId}/fermer`, { method: "POST" });
  }

  async encaisserCompte(compteId: string, donnees: DonneesEncaissement): Promise<VenteCafeteria[]> {
    return this.requete<VenteCafeteria[]>(`/cafeteria/comptes/${compteId}/encaisser`, {
      method: "POST",
      body: JSON.stringify(donnees),
    });
  }

  /** PATRON uniquement côté API — pas encore d'écran mobile qui l'appelle. */
  /** `remettreEnStock` (défaut : oui) : les articles du reçu reviennent en stock.
   * La réponse dit lesquels, ou pourquoi rien n'a été remis (reçu ancien, partage). */
  async annulerVenteCafeteria(id: string, motif: string, remettreEnStock = true): Promise<VenteAnnulee> {
    return this.requete<VenteAnnulee>(`/cafeteria/ventes/${id}/annuler`, {
      method: "POST",
      body: JSON.stringify({ motif, remettreEnStock }),
    });
  }

  // ---------------------------------------------------------------------
  // Menu (produits)
  // ---------------------------------------------------------------------

  async listerProduits(filtres: FiltresProduits = {}): Promise<Produit[]> {
    const params = new URLSearchParams(
      Object.fromEntries(Object.entries(filtres).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))
    ).toString();
    return this.requete<Produit[]>(`/produits${params ? `?${params}` : ""}`);
  }

  /** PATRON uniquement côté API (RolesGuard) — CAFETARIA en lecture seule. */
  async creerProduit(donnees: DonneesProduit): Promise<Produit> {
    return this.requete<Produit>("/produits", { method: "POST", body: JSON.stringify(donnees) });
  }

  async modifierProduit(id: string, donnees: DonneesModificationProduit): Promise<Produit> {
    return this.requete<Produit>(`/produits/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** Associe (ou retire avec null) le code-barres d'un article — ouvert à la
   * cafétaria, qui ne peut rien modifier d'autre sur le produit. 409 si le
   * code est déjà pris par un autre produit de l'hôtel. */
  async associerCodeBarres(id: string, codeBarres: string | null): Promise<Produit> {
    return this.requete<Produit>(`/produits/${id}/code-barres`, { method: "PATCH", body: JSON.stringify({ codeBarres }) });
  }

  async supprimerProduit(id: string): Promise<void> {
    return this.requete<void>(`/produits/${id}`, { method: "DELETE" });
  }

  // ---------------------------------------------------------------------
  // Stock
  // ---------------------------------------------------------------------

  async listerMouvementsStock(produitId?: string): Promise<MouvementStock[]> {
    return this.requete<MouvementStock[]>(`/stock${produitId ? `?produitId=${produitId}` : ""}`);
  }

  /** Lot 2.2 : stock de chaque article dans chaque point de vente actif (patron, comptable, magasin). En ligne seulement. */
  async repartitionStock(): Promise<{ pointsDeVente: { id: string; nom: string; type: string; principal: boolean }[]; produits: RepartitionStock[] }> {
    return this.requete("/stock/emplacements");
  }

  // ── Approvisionnement (lot 2.3) ────────────────────────────────────────

  async listerTransferts(): Promise<TransfertStock[]> {
    return this.requete<TransfertStock[]>("/approvisionnement/transferts");
  }

  async creerTransfert(donnees: DonneesTransfert): Promise<TransfertStock> {
    return this.requete<TransfertStock>("/approvisionnement/transferts", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** `lignes` : seulement les articles où la quantité comptée diffère de l'envoi ; `motif` obligatoire s'il manque quelque chose. */
  async recevoirTransfert(id: string, donnees: { lignes?: { produitId: string; quantiteRecue: number }[]; motif?: string }): Promise<TransfertStock> {
    return this.requete<TransfertStock>(`/approvisionnement/transferts/${id}/recevoir`, { method: "POST", body: JSON.stringify(donnees) });
  }

  async annulerTransfert(id: string, motif: string): Promise<TransfertStock> {
    return this.requete<TransfertStock>(`/approvisionnement/transferts/${id}/annuler`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async listerDemandesStock(): Promise<DemandeStock[]> {
    return this.requete<DemandeStock[]>("/approvisionnement/demandes");
  }

  async creerDemandeStock(donnees: DonneesDemandeStock): Promise<DemandeStock> {
    return this.requete<DemandeStock>("/approvisionnement/demandes", { method: "POST", body: JSON.stringify(donnees) });
  }

  async refuserDemandeStock(id: string, motif: string): Promise<DemandeStock> {
    return this.requete<DemandeStock>(`/approvisionnement/demandes/${id}/refuser`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async annulerDemandeStock(id: string): Promise<DemandeStock> {
    return this.requete<DemandeStock>(`/approvisionnement/demandes/${id}/annuler`, { method: "POST", body: JSON.stringify({}) });
  }

  async listerLivraisons(): Promise<LivraisonStock[]> {
    return this.requete<LivraisonStock[]>("/approvisionnement/livraisons");
  }

  async creerLivraison(donnees: DonneesLivraison): Promise<LivraisonStock> {
    return this.requete<LivraisonStock>("/approvisionnement/livraisons", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Comptable ou patron : les prix d'achat saisis deviennent ceux des produits (historisés). En ligne seulement. */
  async validerLivraison(id: string): Promise<LivraisonStock> {
    return this.requete<LivraisonStock>(`/approvisionnement/livraisons/${id}/valider`, { method: "POST", body: JSON.stringify({}) });
  }

  // ── Fermeture de journée (lot 3)

  async listerFermetures(pointDeVenteId?: string): Promise<FermetureJournee[]> {
    return this.requete<FermetureJournee[]>(`/fermetures${pointDeVenteId ? `?pointDeVenteId=${encodeURIComponent(pointDeVenteId)}` : ""}`);
  }

  async preparerFermeture(pointDeVenteId: string): Promise<PreparationFermeture> {
    return this.requete<PreparationFermeture>(`/fermetures/preparer?pointDeVenteId=${encodeURIComponent(pointDeVenteId)}`);
  }

  async fermerJournee(donnees: DonneesFermeture): Promise<FermetureJournee> {
    return this.requete<FermetureJournee>("/fermetures", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Comptable ou patron : rouvre la dernière fermeture d'un point (motif obligatoire). En ligne seulement. */
  async rouvrirFermeture(id: string, motif: string): Promise<FermetureJournee> {
    return this.requete<FermetureJournee>(`/fermetures/${id}/rouvrir`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  // ─────────────────────────────────────────────────────────── Caisse centrale (lot 4.1)

  async listerVersements(statut?: "A_RECEVOIR" | "RECU" | "ANNULE"): Promise<VersementCaisse[]> {
    return this.requete<VersementCaisse[]>(`/caisse/versements${statut ? `?statut=${statut}` : ""}`);
  }

  async recevoirVersement(id: string, donnees: DonneesReceptionVersement): Promise<VersementCaisse> {
    return this.requete<VersementCaisse>(`/caisse/versements/${id}/recevoir`, { method: "POST", body: JSON.stringify(donnees) });
  }

  async annulerReceptionVersement(id: string, motif: string): Promise<VersementCaisse> {
    return this.requete<VersementCaisse>(`/caisse/versements/${id}/annuler-reception`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async creerVersement(donnees: DonneesVersement): Promise<VersementCaisse> {
    return this.requete<VersementCaisse>("/caisse/versements", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Lot 4.4 : clôtures de la caisse centrale (une par jour). */
  async listerCloturesCaisse(): Promise<ClotureCaisse[]> {
    return this.requete<ClotureCaisse[]>("/caisse/clotures");
  }

  /** Lot 4.4 : la caisse clôture la journée avec l'argent compté (motif obligatoire s'il y a un écart). */
  async cloturerCaisse(donnees: DonneesClotureCaisse): Promise<ClotureCaisse> {
    return this.requete<ClotureCaisse>("/caisse/clotures", { method: "POST", body: JSON.stringify(donnees) });
  }

  // ─────────────────────────────────────────────────────────── Crédits (lot 5)

  /** Lot 5.1 : créances (un vendeur ne voit que celles de son comptoir). */
  async listerCreances(statut?: string): Promise<Creance[]> {
    return this.requete<Creance[]>(`/credits/creances${statut ? `?statut=${encodeURIComponent(statut)}` : ""}`);
  }

  /** Lot 5.1 : fiches des clients à crédit (pour les retrouver quand ils reviennent). */
  async listerClientsCredit(): Promise<ClientCredit[]> {
    return this.requete<ClientCredit[]>("/credits/clients");
  }

  /** Lot 5.2 : le client paie tout ou partie de son crédit, au comptoir. */
  async payerCreance(creanceId: string, donnees: DonneesPaiementCreance): Promise<PaiementCreance> {
    return this.requete<PaiementCreance>(`/credits/creances/${creanceId}/payer`, { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Lot 5.2 : paiements reçus (ou ceux d'un crédit). */
  async listerPaiementsCreances(creanceId?: string): Promise<PaiementCreance[]> {
    return this.requete<PaiementCreance[]>(`/credits/paiements${creanceId ? `?creanceId=${encodeURIComponent(creanceId)}` : ""}`);
  }

  /** Lot 5.3 : noter une relance du client (appel, SMS, visite, autre). */
  async relancerCreance(creanceId: string, donnees: { moyen: "APPEL" | "SMS" | "VISITE" | "AUTRE"; note?: string }): Promise<Creance> {
    return this.requete<Creance>(`/credits/creances/${creanceId}/relancer`, { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Lot 5.3 : séjours terminés sans facture (comptable, caisse, patron, réception). */
  async listerSejoursNonPayes(): Promise<SejourNonPaye[]> {
    return this.requete<SejourNonPaye[]>("/credits/sejours");
  }

  async lireReglagesCredits(): Promise<ReglagesCredits> {
    return this.requete<ReglagesCredits>("/credits/reglages");
  }

  /** Lot 5.3 : délai d'alerte des crédits en retard (comptable, patron) ; null = pas d'alerte. */
  async modifierReglagesCredits(donnees: ReglagesCredits): Promise<ReglagesCredits> {
    return this.requete<ReglagesCredits>("/credits/reglages", { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** Lot 5.1 : plafond de crédit d'un comptoir (comptable, patron). */
  async modifierPlafondCredit(pointDeVenteId: string, donnees: DonneesPlafondCredit): Promise<Pick<PointDeVente, "id" | "plafondCreditUSD" | "plafondCreditCDF">> {
    return this.requete<Pick<PointDeVente, "id" | "plafondCreditUSD" | "plafondCreditCDF">>(`/credits/plafonds/${pointDeVenteId}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** Lot 4.3 : visa du bon d'entrée (comptable, à défaut patron). */
  async viserVersement(id: string): Promise<VersementCaisse> {
    return this.requete<VersementCaisse>(`/caisse/versements/${id}/viser`, { method: "POST", body: "{}" });
  }

  // ─────────────────────────────────────────────────────────── Dépenses et pertes validées (lot 4.2)

  /** Dépenses à valider et à payer (sans statut : les deux), sans période. Comptable, patron, caisse. */
  async listerDepensesEnCours(statut?: "DEMANDEE" | "VALIDEE" | "PAYEE"): Promise<Depense[]> {
    return this.requete<Depense[]>(`/validations/depenses${statut ? `?statut=${statut}` : ""}`);
  }

  async validerDepense(id: string): Promise<Depense> {
    return this.requete<Depense>(`/validations/depenses/${id}/valider`, { method: "POST", body: "{}" });
  }

  async refuserDepense(id: string, motif: string): Promise<Depense> {
    return this.requete<Depense>(`/validations/depenses/${id}/refuser`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async payerDepense(id: string, donnees: DonneesPaiementDepense = {}): Promise<Depense> {
    return this.requete<Depense>(`/validations/depenses/${id}/payer`, { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Photo de la pièce justificative (en ligne seulement). `corps` : FormData avec le champ `fichier`, comme `televerserImage`. */
  async joindreJustificatif(id: string, corps: FormData): Promise<Depense> {
    return this.requete<Depense>(`/validations/depenses/${id}/justificatif`, { method: "POST", body: corps });
  }

  /** Lien de 5 minutes vers la photo de la pièce justificative. */
  async lienJustificatif(id: string): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/validations/depenses/${id}/justificatif`);
  }

  async listerPertes(statut?: "DECLAREE" | "VALIDEE" | "REFUSEE"): Promise<DeclarationPerte[]> {
    return this.requete<DeclarationPerte[]>(`/validations/pertes${statut ? `?statut=${statut}` : ""}`);
  }

  async declarerPerte(donnees: DonneesPerte): Promise<DeclarationPerte> {
    return this.requete<DeclarationPerte>("/validations/pertes", { method: "POST", body: JSON.stringify(donnees) });
  }

  async validerPerte(id: string): Promise<DeclarationPerte> {
    return this.requete<DeclarationPerte>(`/validations/pertes/${id}/valider`, { method: "POST", body: "{}" });
  }

  async refuserPerte(id: string, motif: string): Promise<DeclarationPerte> {
    return this.requete<DeclarationPerte>(`/validations/pertes/${id}/refuser`, { method: "POST", body: JSON.stringify({ motif }) });
  }

  async creerMouvementStock(donnees: DonneesMouvementStock): Promise<MouvementStock> {
    return this.requete<MouvementStock>("/stock", { method: "POST", body: JSON.stringify(donnees) });
  }

  /** Reconstitue les stocks théoriques sur la période pour lancer l'évaluateur d'inventaire. */
  async preparerInventaire(dateDebut: string, dateFin: string): Promise<LignePreparationInventaire[]> {
    return this.requete<LignePreparationInventaire[]>(`/stock/inventaire/preparer?debut=${dateDebut}&fin=${dateFin}`);
  }

  /** Enregistre un inventaire physique et génère son PDF. */
  async creerInventaire(dto: {
    dateDebut: string;
    dateFin: string;
    titre?: string;
    items: Array<{ produitId: string; stockPhysique: number; note?: string }>;
  }): Promise<InventairePhysique> {
    return this.requete<InventairePhysique>("/stock/inventaires", { method: "POST", body: JSON.stringify(dto) });
  }

  /** Liste l'historique des inventaires physiques. */
  async listerInventaires(): Promise<InventairePhysique[]> {
    return this.requete<InventairePhysique[]>("/stock/inventaires");
  }

  /** URL signée (5 min) pour télécharger le PDF d'un inventaire. */
  async urlInventaire(id: string): Promise<{ url: string }> {
    return this.requete<{ url: string }>(`/stock/inventaires/${id}/telecharger`);
  }

  // ---------------------------------------------------------------------
  // Réservations et facturation (RECEPTIONNISTE + PATRON uniquement)
  // ---------------------------------------------------------------------

  async listerReservations(filtres: FiltresReservations = {}): Promise<Reservation[]> {
    const params = new URLSearchParams(
      Object.fromEntries(Object.entries(filtres).filter(([, v]) => v !== undefined)) as Record<string, string>
    ).toString();
    return this.requete<Reservation[]>(`/reservations${params ? `?${params}` : ""}`);
  }

  async obtenirReservation(id: string): Promise<Reservation> {
    return this.requete<Reservation>(`/reservations/${id}`);
  }

  async creerReservation(donnees: DonneesReservation): Promise<Reservation> {
    return this.requete<Reservation>("/reservations", { method: "POST", body: JSON.stringify(donnees) });
  }

  async modifierReservation(id: string, donnees: DonneesModificationReservation): Promise<Reservation> {
    return this.requete<Reservation>(`/reservations/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  async confirmerReservation(id: string): Promise<Reservation> {
    return this.requete<Reservation>(`/reservations/${id}/confirmer`, { method: "POST" });
  }

  async annulerReservation(id: string, motif: string): Promise<ReservationAnnulee> {
    return this.requete<ReservationAnnulee>(`/reservations/${id}/annuler`, {
      method: "POST",
      body: JSON.stringify({ motif }),
    });
  }

  async checkIn(reservationId: string): Promise<ResultatCheckInOut> {
    return this.requete<ResultatCheckInOut>(`/reservations/${reservationId}/check-in`, { method: "POST" });
  }

  async checkOut(reservationId: string): Promise<ResultatCheckInOut> {
    return this.requete<ResultatCheckInOut>(`/reservations/${reservationId}/check-out`, { method: "POST" });
  }

  async listerFactures(reservationId?: string): Promise<Facture[]> {
    return this.requete<Facture[]>(`/factures${reservationId ? `?reservationId=${reservationId}` : ""}`);
  }

  /** PATRON côté matrice 9.3 (l'API autorise aussi RECEPTIONNISTE, voir
   * factures.controller.ts) — l'UI n'expose l'annulation qu'au patron. */
  async annulerFacture(id: string, motif: string): Promise<Facture> {
    return this.requete<Facture>(`/factures/${id}/annuler`, {
      method: "POST",
      body: JSON.stringify({ motif }),
    });
  }

  // ---------------------------------------------------------------------
  // Clients (répertoire) et taux de change
  // ---------------------------------------------------------------------

  async listerClients(q?: string): Promise<ClientAvecSejours[]> {
    return this.requete<ClientAvecSejours[]>(`/clients${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  }

  async obtenirClient(id: string): Promise<ClientAvecSejours> {
    return this.requete<ClientAvecSejours>(`/clients/${id}`);
  }

  /** PATCH /clients/:id — fiche complète (pièce d'identité, notes). */
  async modifierClient(id: string, donnees: DonneesModificationClient): Promise<ClientAvecSejours> {
    return this.requete<ClientAvecSejours>(`/clients/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  /** GET /dashboard/journee-reception — remise de poste réception. */
  async journeeReception(): Promise<JourneeReception> {
    return this.requete<JourneeReception>("/dashboard/journee-reception");
  }

  /** Taux du jour en vigueur, ou null si le patron n'en a jamais saisi —
   * l'écran d'encaissement s'en sert pour l'aperçu du paiement croisé. */
  async tauxActuel(): Promise<TauxChange | null> {
    return this.requete<TauxChange | null>("/taux-change/actuel");
  }

  /** PATRON uniquement côté API. */
  async listerTauxChange(): Promise<TauxChange[]> {
    return this.requete<TauxChange[]>("/taux-change");
  }

  async creerTauxChange(cdfParUsd: number): Promise<TauxChange> {
    return this.requete<TauxChange>("/taux-change", {
      method: "POST",
      body: JSON.stringify({ cdfParUsd }),
    });
  }

  async creerFacture(donnees: DonneesFacture): Promise<Facture> {
    return this.requete<Facture>("/factures", { method: "POST", body: JSON.stringify(donnees) });
  }

  async obtenirFacture(id: string): Promise<Facture> {
    return this.requete<Facture>(`/factures/${id}`);
  }

  /** Consommations cafétaria facturées sur le séjour (paiement
   * FACTURE_CHAMBRE) — utilisé pour les lister sur le reçu chambre. */
  async listerVentesCafeteria(reservationLieeId?: string): Promise<VenteCafeteria[]> {
    return this.requete<VenteCafeteria[]>(
      `/cafeteria/ventes${reservationLieeId ? `?reservationLieeId=${reservationLieeId}` : ""}`
    );
  }

  /** PATCH /cafeteria/lignes/:id/statut — avance le statut d'une ligne (cuisine). */
  async majStatutLigne(ligneId: string, statut: StatutLigne): Promise<LigneCommande> {
    return this.requete<LigneCommande>(`/cafeteria/lignes/${ligneId}/statut`, {
      method: "PATCH",
      body: JSON.stringify({ statut }),
    });
  }

  /** GET /cafeteria/cuisine — commandes actives pour l'écran de cuisine. */
  async lignesPourCuisine(): Promise<unknown[]> {
    return this.requete<unknown[]>("/cafeteria/cuisine");
  }

  /** GET /cafeteria/menu-du-jour — menu actif aujourd'hui, null si non défini. */
  async menuDuJour(): Promise<MenuDuJour | null> {
    return this.requete<MenuDuJour | null>("/cafeteria/menu-du-jour");
  }

  /** PUT /cafeteria/menu-du-jour — définit le menu du jour (crée ou remplace). */
  async definirMenuDuJour(items: Array<{ produitId: string; prixSpecial?: number; deviseSpeciale?: string }>): Promise<MenuDuJour> {
    return this.requete<MenuDuJour>("/cafeteria/menu-du-jour", {
      method: "PUT",
      body: JSON.stringify({ items }),
    });
  }

  /** DELETE /cafeteria/menu-du-jour/items/:itemId — retire un produit du menu du jour. */
  async supprimerItemMenuDuJour(itemId: string): Promise<void> {
    await this.requete<void>(`/cafeteria/menu-du-jour/items/${itemId}`, { method: "DELETE" });
  }

  // ---------------------------------------------------------------------
  // Utilisateurs (PATRON uniquement côté API)
  // ---------------------------------------------------------------------

  async listerUtilisateurs(): Promise<Utilisateur[]> {
    return this.requete<Utilisateur[]>("/utilisateurs");
  }

  /** Historique des mots de passe réinitialisés dans l'hôtel (100 dernières, patron uniquement). */
  async listerReinitialisationsMotDePasse(): Promise<ReinitialisationMotDePasse[]> {
    return this.requete<ReinitialisationMotDePasse[]>("/utilisateurs/reinitialisations");
  }

  async creerUtilisateur(donnees: DonneesCreationUtilisateur): Promise<Utilisateur> {
    return this.requete<Utilisateur>("/utilisateurs", { method: "POST", body: JSON.stringify(donnees) });
  }

  async changerStatutUtilisateur(id: string, actif: boolean): Promise<Utilisateur> {
    return this.requete<Utilisateur>(`/utilisateurs/${id}`, { method: "PATCH", body: JSON.stringify({ actif }) });
  }

  /** Modification complète d'un compte (Phase 16) : nom, email, mot de
   * passe et/ou actif — le serveur propage email/mot de passe à Supabase
   * Auth (rotation des identifiants quand un employé part). */
  async modifierUtilisateur(id: string, donnees: DonneesModificationUtilisateur): Promise<Utilisateur> {
    return this.requete<Utilisateur>(`/utilisateurs/${id}`, { method: "PATCH", body: JSON.stringify(donnees) });
  }

  // ---------------------------------------------------------------------
  // Synchronisation hors-ligne
  // ---------------------------------------------------------------------

  /** Un seul appel peut mélanger plusieurs types d'entités, traités dans
   * l'ordre du tableau. Ne rejette jamais sur un `ERROR`/`CONFLICT`
   * individuel — seule une vraie erreur réseau/HTTP lève. */
  async syncPush(operations: OperationPush[]): Promise<ReponsePush> {
    return this.requete<ReponsePush>("/sync/push", {
      method: "POST",
      body: JSON.stringify({ operations }),
    });
  }

  /** `depuis` : horodatage ISO du dernier pull réussi (capturé côté client
   * avant l'appel précédent, pas dérivé des lignes reçues — voir MoteurSync).
   * `entites` omis = tous les types autorisés pour le rôle courant. */
  async syncPull(depuis: string, entites?: EntitePull[], limite?: number): Promise<ReponsePull> {
    const params = new URLSearchParams({ depuis });
    if (entites && entites.length > 0) params.set("entites", entites.join(","));
    if (limite) params.set("limite", String(limite));
    return this.requete<ReponsePull>(`/sync/pull?${params.toString()}`);
  }

  /** État de l'abonnement de l'hôtel, formules et prix (ouvert même quand l'abonnement a expiré). Historique réservé au patron. */
  async abonnement(): Promise<VueAbonnement> {
    return this.requete<VueAbonnement>("/abonnement");
  }

  /** Lance un paiement d'abonnement par Mobile Money : le téléphone du patron reçoit une demande de confirmation. PATRON uniquement. */
  async payerAbonnement(demande: DemandePaiementAbonnement): Promise<PaiementAbonnementVue> {
    return this.requete<PaiementAbonnementVue>("/abonnement/paiements", { method: "POST", body: JSON.stringify(demande) });
  }

  /** État d'un paiement d'abonnement (le serveur revérifie auprès de ScanLinkPay tant qu'il est en attente), avec l'état d'abonnement à jour. */
  async paiementAbonnement(id: string): Promise<{ paiement: PaiementAbonnementVue; etat: EtatAbonnement }> {
    return this.requete(`/abonnement/paiements/${encodeURIComponent(id)}`);
  }

  /** Prix, commission ScanLinkPay et total débité pour un achat d'abonnement, AVANT de payer. PATRON. */
  async apercuAbonnement(formule: string, mois: number, devise: "USD" | "CDF", objet: "ABONNEMENT" | "MAINTENANCE" = "ABONNEMENT"): Promise<ApercuPaiement> {
    const q = new URLSearchParams({ formule, mois: String(mois), devise, ...(objet === "MAINTENANCE" ? { objet } : {}) });
    return this.requete<ApercuPaiement>(`/abonnement/apercu?${q.toString()}`);
  }

  /** Contrat de la licence en cours (texte exact, empreinte, état d'acceptation) ; null sans licence. PATRON. */
  async contratLicence(): Promise<ContratLicenceVue | null> {
    return (await this.requete<ContratLicenceVue | null>("/abonnement/contrat")) ?? null;
  }

  /** Le patron accepte le contrat qu'il vient de lire (`empreinte` = celle reçue avec le texte). PATRON. */
  async accepterContratLicence(licenceId: string, empreinte: string): Promise<ContratLicenceVue | null> {
    return (await this.requete<ContratLicenceVue | null>("/abonnement/contrat/accepter", { method: "POST", body: JSON.stringify({ licenceId, empreinte }) })) ?? null;
  }

  /** Le compte ScanLinkPay de l'hôtel et la règle d'acompte en ligne. PATRON. */
  async reglagesPaiementEnLigne(): Promise<ReglagesPaiementEnLigne> {
    return this.requete<ReglagesPaiementEnLigne>("/hotel/paiement-en-ligne");
  }

  async modifierReglagesPaiementEnLigne(dto: ModifierReglagesPaiementEnLigne): Promise<ReglagesPaiementEnLigne> {
    return this.requete<ReglagesPaiementEnLigne>("/hotel/paiement-en-ligne", { method: "PATCH", body: JSON.stringify(dto) });
  }

  /** Acomptes payés en ligne à rembourser ou à conserver. PATRON. */
  async listerRemboursements(statut?: "A_FAIRE" | "EFFECTUE" | "CONSERVE"): Promise<RemboursementVue[]> {
    return this.requete<RemboursementVue[]>(`/remboursements${statut ? `?statut=${statut}` : ""}`);
  }

  /** Les acomptes déjà payés en ligne (réservations récentes) : repère « Payé en ligne » des listes et du détail. Réception et patron. */
  async acomptesPayesEnLigne(): Promise<AcompteEnLignePersonnel[]> {
    return this.requete<AcompteEnLignePersonnel[]>("/acomptes-en-ligne");
  }

  async nombreRemboursementsAFaire(): Promise<number> {
    return (await this.requete<{ nombre: number }>("/remboursements/a-faire")).nombre;
  }

  async traiterRemboursement(id: string, dto: TraiterRemboursement): Promise<RemboursementVue> {
    return this.requete<RemboursementVue>(`/remboursements/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dto) });
  }

  /** Change MON mot de passe (l'ancien est revérifié ; mes autres sessions sont coupées). */
  async changerMotDePasse(motDePasseActuel: string, nouveauMotDePasse: string): Promise<void> {
    await this.requete<{ ok: true }>("/auth/mot-de-passe", { method: "POST", body: JSON.stringify({ motDePasseActuel, nouveauMotDePasse }) });
  }

  /**
   * PATRON — passe au compte (réception, cafétaria) d'un utilisateur de son hôtel sans mot de passe : le serveur ouvre une vraie session pour ce
   * compte. Renvoie les jetons de CE compte ; les applications les gardent en mémoire seulement (« visite ») et reviennent au patron au
   * redémarrage ou à « Revenir à mon compte ».
   */
  async basculerVersCompte(utilisateurId: string): Promise<{ accessToken: string; refreshToken: string; expiresAt: number }> {
    const r = await this.requete<{ access_token: string; refresh_token: string; expires_in: number }>("/auth/basculer", {
      method: "POST",
      body: JSON.stringify({ utilisateurId }),
    });
    return { accessToken: r.access_token, refreshToken: r.refresh_token, expiresAt: Math.floor(Date.now() / 1000) + r.expires_in };
  }

  protected async requete<T>(chemin: string, options: RequestInit = {}): Promise<T> {
    const token = await this.getAccessToken();
    // Un FormData fixe lui-même son Content-Type (avec la frontière multipart).
    const estFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
    const enTetes = {
      ...(estFormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    };

    // La dernière URL gagnante d'abord, puis les candidates : un câble USB
    // ou un changement de Wi-Fi ne laissent jamais l'app sans serveur tant
    // qu'AU MOINS une route fonctionne.
    const candidates = [this.urlCourante, ...this.urls.filter((u) => u !== this.urlCourante)];
    let reponse: Response | null = null;
    for (const url of candidates) {
      try {
        // Délai maximum : sans lui, une connexion « captive » (Wi-Fi sans internet) ferait attendre l'écran indéfiniment.
        reponse = await fetch(`${url}${chemin}`, { signal: signalAvecDelai(estFormData ? 120_000 : 30_000), ...options, headers: enTetes });
        this.urlCourante = url;
        break;
      } catch {
        // Réseau mort sur cette URL — on tente la suivante.
      }
    }
    if (!reponse) {
      // statusCode 0 = aucune réponse reçue (internet coupé, serveur injoignable) —
      // distinct d'une vraie erreur HTTP, pour que l'appelant puisse le traiter à part.
      throw new ErreurApi(
        0,
        "Impossible de joindre le serveur de l'hôtel. Vérifiez la connexion internet puis réessayez."
      );
    }

    if (!reponse.ok) {
      const corps = await reponse.json().catch(() => ({}));
      const code = typeof (corps as { code?: unknown })?.code === "string" ? (corps as { code: string }).code : undefined;
      throw new ErreurApi(reponse.status, messageErreurHttp(reponse.status, corps), code);
    }

    // Corps vide possible sans 204 : NestJS sérialise `null`/`undefined` en
    // réponse vide (ex. GET /taux-change/actuel avant toute saisie, ou un
    // DELETE qui retourne void) — `reponse.json()` lèverait « JSON Parse
    // error: Unexpected end of input ».
    try {
      return await reponse.json();
    } catch {
      return undefined as T;
    }
  }
}


/**
 * Phrase en français pour l'utilisateur à partir de la réponse d'erreur du serveur. Les messages métier du serveur (déjà en français,
 * ex. « Cette chambre est déjà réservée… ») sont gardés ; la liste des erreurs de validation est jointe ; sans message exploitable, on
 * dit quelque chose d'humain selon le code — jamais « Erreur 500 sur /factures/… ».
 */
export function messageErreurHttp(statut: number, corps: unknown): string {
  const brut = (corps as { message?: unknown } | null)?.message;
  const texte = Array.isArray(brut) ? brut.filter((m) => typeof m === "string").join(" ") : typeof brut === "string" ? brut : "";
  const technique = /^(internal server error|bad request|unauthorized|forbidden|not found|conflict|service unavailable|bad gateway)$/i.test(texte.trim()) || /prisma|invocation|stack|undefined|ECONN/i.test(texte);
  if (texte && !technique) return texte;
  if (statut === 400 || statut === 422) return "Les informations saisies sont incomplètes ou incorrectes.";
  if (statut === 401) return "Votre session a pris fin. Reconnectez-vous.";
  if (statut === 402) return "L'abonnement de l'hôtel a expiré. Le patron peut le renouveler depuis Paramètres → Abonnement.";
  if (statut === 403) return "Vous n'avez pas le droit d'effectuer cette action.";
  if (statut === 404) return "Élément introuvable. Il a peut-être été supprimé.";
  if (statut === 409) return "Cette action n'est plus possible : les données ont changé entre-temps. Actualisez puis réessayez.";
  if (statut === 413) return "Le fichier envoyé est trop volumineux.";
  if (statut === 429) return "Trop de demandes en peu de temps. Patientez un instant puis réessayez.";
  if (statut >= 500) return "Le serveur rencontre un problème. Réessayez dans un instant.";
  return "Une erreur est survenue. Réessayez.";
}
