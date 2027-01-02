import { CreditsService } from "../credits/credits.service";
import { PayerCreanceDto } from "../credits/dto/payer-creance.dto";
import { BadRequestException, ConflictException, HttpException, Inject, Injectable, Logger } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import { Role, UtilisateurAuthentifie, peutOperer } from "@hotel-chicago/types";
import { MESSAGE_PATRON_NON_OPERANT } from "../common/guards/roles.guard";
import { PRISMA } from "../prisma/prisma.module";
import { ChambresService } from "../chambres/chambres.service";
import { ReservationsService } from "../reservations/reservations.service";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { ProduitsService } from "../produits/produits.service";
import { StockService } from "../stock/stock.service";
import { CafeteriaService } from "../cafeteria/cafeteria.service";
import { DepensesService } from "../depenses/depenses.service";
import { FacturesService } from "../factures/factures.service";
import { ClientsService } from "../clients/clients.service";
import { ModifierClientDto } from "../clients/dto/modifier-client.dto";
import { CreateReservationDto } from "../reservations/dto/create-reservation.dto";
import { UpdateReservationDto } from "../reservations/dto/update-reservation.dto";
import { CreateChambreDto } from "../chambres/dto/create-chambre.dto";
import { UpdateChambreDto } from "../chambres/dto/update-chambre.dto";
import { CreateProduitDto } from "../produits/dto/create-produit.dto";
import { UpdateProduitDto } from "../produits/dto/update-produit.dto";
import { CreateMouvementDto } from "../stock/dto/create-mouvement.dto";
import { OuvrirCompteDto } from "../cafeteria/dto/ouvrir-compte.dto";
import { AjouterSousCompteDto } from "../cafeteria/dto/ajouter-sous-compte.dto";
import { AjouterLigneDto } from "../cafeteria/dto/ajouter-ligne.dto";
import { CreerDepenseDto } from "../depenses/dto/creer-depense.dto";
import { ModifierDepenseDto } from "../depenses/dto/modifier-depense.dto";
import { CreateFactureDto } from "../factures/dto/create-facture.dto";
import { EncaisserCompteDto } from "../cafeteria/dto/encaisser-compte.dto";
import { MajStatutLigneDto } from "../cafeteria/dto/maj-statut-ligne.dto";
import { ConflitTransitoireException } from "../common/conflit-transitoire.exception";
import { ApprovisionnementService } from "../approvisionnement/approvisionnement.service";
import { CaisseService } from "../caisse/caisse.service";
import { CloturerCaisseDto, CreerVersementDto, RecevoirVersementDto } from "../caisse/dto/versement.dto";
import { ActionDemandeDto, ActionTransfertDto, CreerDemandeDto, CreerLivraisonDto, CreerTransfertDto } from "../approvisionnement/dto/approvisionnement.dto";
import { FermeturesService } from "../fermetures/fermetures.service";
import { FermerJourneeDto } from "../fermetures/dto/fermeture.dto";
import { departementDesDepenses } from "../common/departement";
import { ValidationsService } from "../validations/validations.service";
import { DeclarerPerteDto, PayerDepenseDto } from "../validations/dto/validations.dto";
import { ACCESSEUR_PRISMA, ACTIONS_RESERVATION, ENTITES_PULL, EntitePull, EntitePush, TypeOperationPush } from "./entites-synchronisables";
import { SyncPushDto } from "./dto/sync-push.dto";
import { PushOperationDto } from "./dto/push-operation.dto";
import { SyncPullQueryDto } from "./dto/sync-pull.query.dto";

interface EntiteCree {
  id: string;
  syncVersion: number;
  /** Enfants créés implicitement par le CREATE parent (ex. le premier
   * sous-compte d'un CompteCafeteria, le client inline d'une Reservation),
   * renvoyés pour que le miroir local remplisse leur `remoteId` sans
   * attendre le prochain pull. EntitePull (pas EntitePush) : un enfant
   * peut être une entité non poussable directement (Client, Phase 16). */
  enfants?: { entiteType: EntitePull; localId: string; remoteId: string; syncVersion?: number }[];
}

interface ConfigEntite {
  rolesCreate: Role[];
  rolesUpdate: Role[];
  create: (payload: Record<string, unknown>, currentUser: UtilisateurAuthentifie) => Promise<EntiteCree>;
  /** Absent = pas de mise à jour possible via sync pour ce type (ex: MouvementStock,
   * LigneCommande — journaux immuables ; CompteCafeteria — la fermeture passe
   * obligatoirement par /cafeteria/comptes/:id/encaisser, jamais un passthrough générique). */
  update?: (id: string, payload: Record<string, unknown>, currentUser: UtilisateurAuthentifie) => Promise<EntiteCree>;
}

interface ResultatOperation {
  localId: string;
  remoteId?: string;
  syncVersion?: number;
  statut: "SYNCED" | "CONFLICT" | "ERROR";
  message?: string;
  /** ERROR seulement : panne passagère (base injoignable, opération déjà en cours) — l'appareil doit RÉESSAYER sans
   * compter un échec. Absent/false = refus définitif (règle métier) : après quelques essais, décision humaine. */
  temporaire?: boolean;
  donneesServeur?: unknown;
  enfants?: { entiteType: EntitePull; localId: string; remoteId: string; syncVersion?: number }[];
}

/** Lecture (GET /sync/pull) — mêmes permissions que les endpoints GET directs de chaque module. */
const ROLES_LECTURE: Record<EntitePull, Role[]> = {
  Chambre: [Role.RECEPTIONNISTE, Role.PATRON],
  Reservation: [Role.RECEPTIONNISTE, Role.PATRON],
  Client: [Role.RECEPTIONNISTE, Role.PATRON],
  Facture: [Role.RECEPTIONNISTE, Role.PATRON],
  Produit: [Role.CAFETARIA, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.RESTAURANT],
  MouvementStock: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
  // Lot 6.1 : la cuisine lit les commandes de tous les comptoirs (écran Cuisine calculé sur l'appareil, hors ligne compris).
  CompteCafeteria: [Role.CAFETARIA, Role.PATRON, Role.RESTAURANT],
  SousCompte: [Role.CAFETARIA, Role.PATRON, Role.RESTAURANT],
  LigneCommande: [Role.CAFETARIA, Role.PATRON, Role.RESTAURANT],
  // Lot 3 : le comptable et le restaurant lisent aussi les reçus (fiche de fermeture calculée sur l'appareil).
  VenteCafeteria: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE],
  // Lot 4.2 : tous les services saisissent ; le comptable valide, la caisse paie (ils lisent tout l'hôtel).
  Depense: [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.CAISSIER, Role.PATRON],
  DeclarationPerte: [Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.PATRON],
  StockEmplacement: [Role.CAFETARIA, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.RESTAURANT],
  TransfertStock: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
  DemandeStock: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
  // Lot 6.2 : le restaurant reçoit ses achats directs (filtrés sur son point, FILTRE_LECTURE).
  LivraisonStock: [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.RESTAURANT],
  // La caisse voit les fermetures (elle recevra les versements au lot 4).
  FermetureJournee: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.CAISSIER],
  // Caisse centrale (lot 4.1) : la caisse, le comptable, le patron ; le vendeur voit les versements de son point.
  VersementCaisse: [Role.CAISSIER, Role.COMPTABLE, Role.PATRON, Role.CAFETARIA, Role.RESTAURANT],
  // Lot 4.4 : clôtures de la caisse centrale.
  ClotureCaisse: [Role.CAISSIER, Role.COMPTABLE, Role.PATRON],
  // Lot 5.1 : crédits (le vendeur voit les créances de son comptoir).
  ClientCredit: [Role.CAFETARIA, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.PATRON],
  Creance: [Role.CAFETARIA, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.PATRON],
  PaiementCreance: [Role.CAFETARIA, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.PATRON],
  Fournisseur: [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.RESTAURANT],
};

/** Fonction d'abonnement qu'exige chaque entité (les dépenses, communes aux deux services, n'en exigent aucune). Un appareil dont la formule ne
 * l'ouvre pas ne reçoit rien de cette entité et ne peut pas en écrire — même chose que les routes HTTP marquées @Fonction. */
const FONCTION_PAR_ENTITE: Partial<Record<TypeOperationPush | EntitePull, string>> = {
  Chambre: "RECEPTION",
  Reservation: "RECEPTION",
  ActionReservation: "RECEPTION",
  Client: "RECEPTION",
  Facture: "RECEPTION",
  Produit: "CAFETERIA",
  MouvementStock: "CAFETERIA",
  StockEmplacement: "CAFETERIA",
  CompteCafeteria: "CAFETERIA",
  SousCompte: "CAFETERIA",
  LigneCommande: "CAFETERIA",
  VenteCafeteria: "CAFETERIA",
  ActionCompte: "CAFETERIA",
  // Approvisionnement (lot 2.3) : fonction MAGASIN, comme les routes /approvisionnement.
  TransfertStock: "MAGASIN",
  DemandeStock: "MAGASIN",
  LivraisonStock: "MAGASIN",
  ActionTransfert: "MAGASIN",
  ActionDemande: "MAGASIN",
  Fournisseur: "MAGASIN",
  // Fermeture de journée (lot 3) : fonction CAFETERIA, comme les routes /fermetures.
  FermetureJournee: "CAFETERIA",
  VersementCaisse: "CAISSE_CENTRALE",
  ActionVersement: "CAISSE_CENTRALE",
  ClotureCaisse: "CAISSE_CENTRALE",
  ClientCredit: "CAFETERIA",
  Creance: "CAFETERIA",
  PaiementCreance: "CAFETERIA",
  // Lot 4.2 : les pertes touchent au stock de la cafétéria ; les dépenses (validées ou non) n'exigent aucune fonction.
  DeclarationPerte: "CAFETERIA",
  ActionPerte: "CAFETERIA",
};

const ouverte = (currentUser: UtilisateurAuthentifie, entite: string): boolean => {
  const requise = (FONCTION_PAR_ENTITE as Record<string, string | undefined>)[entite];
  // `fonctions` absent = ancien contexte (tests, outils) : pas de restriction. Le profil réel d'un utilisateur en contient toujours.
  return !requise || !currentUser.fonctions || currentUser.fonctions.includes(requise);
};

/** Filtre de lecture supplémentaire par entité, au-delà de l'hôtel : un
 * réceptionniste ne doit pas recevoir les dépenses de la cafétaria (et
 * inversement) ; le patron reçoit tout. */
const FILTRE_LECTURE: Partial<Record<EntitePull, (user: UtilisateurAuthentifie) => Record<string, unknown>>> = {
  Depense: (user) => {
    const departement = departementDesDepenses(user.role);
    return departement ? { departement } : {};
  },
  // Le comptable et le patron valident toutes les pertes ; les autres ne reçoivent que les leurs.
  DeclarationPerte: (user) => (user.role === Role.PATRON || user.role === Role.COMPTABLE ? {} : { declareParId: user.userId }),
  // Un vendeur ne reçoit que le stock de SON comptoir (aucun s'il vend sur le principal : son stock est le total du produit).
  StockEmplacement: (user) =>
    user.role === Role.CAFETARIA || user.role === Role.RESTAURANT ? { pointDeVenteId: user.pointDeVenteId ?? "__aucun__" } : {},
  // Un vendeur ne reçoit que les envois et les demandes de SON point (le principal s'il n'est affecté nulle part), comme GET /approvisionnement.
  TransfertStock: (user) => {
    const point = pointVendeur(user);
    return point ? { OR: [{ sourceId: point }, { destinationId: point }] } : {};
  },
  DemandeStock: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
  LivraisonStock: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
  FermetureJournee: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
  VersementCaisse: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
  Creance: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
  PaiementCreance: (user) => {
    const point = pointVendeur(user);
    return point ? { pointDeVenteId: point } : {};
  },
};

/** Point de vente d'un vendeur (« __aucun__ » s'il n'en a pas) ; null pour les autres rôles, qui voient tout. */
function pointVendeur(user: UtilisateurAuthentifie): string | null {
  if (user.role !== Role.CAFETARIA && user.role !== Role.RESTAURANT) return null;
  return user.pointDeVenteId ?? user.pointDeVentePrincipalId ?? "__aucun__";
}

/** Opérations du quotidien (séparation des tâches) : la synchronisation applique la même règle que les routes
 * HTTP marquées @Operationnel — sinon le patron les contournerait en passant par l'écriture hors ligne. */
const ENTITES_OPERATIONNELLES: ReadonlySet<TypeOperationPush> = new Set<TypeOperationPush>([
  "Reservation", "CompteCafeteria", "SousCompte", "LigneCommande", "Facture", "VenteCafeteria", "ActionReservation", "ActionCompte", "PaiementCreance",
]);

/** Champs du payload qui désignent une autre ligne. Hors ligne, l'appareil ne connaît parfois que l'identifiant LOCAL d'une
 * ligne créée plus tôt dans la même file (réservation puis check-in puis facture…) : le serveur le remplace par le vrai. */
const CLES_REFERENCE = ["chambreId", "clientId", "reservationId", "reservationLieeId", "compteId", "sousCompteId", "produitId", "ligneId", "transfertId", "demandeId", "versementId", "depenseId", "perteId", "creanceId"] as const;

/** Une réservation « EN_COURS » plus ancienne que ça vient d'un traitement interrompu (serveur arrêté en plein travail). */
const DELAI_RESERVATION_PERIMEE_MS = 2 * 60_000;
/** Marge de relecture : un pull repart un peu AVANT le moment du serveur, au cas où une transaction longue n'aurait validé
 * une ligne qu'après le passage du pull précédent. Les écritures locales sont des « upsert » : relire est sans danger. */
const RECOUVREMENT_PULL_MS = 5_000;
const LIMITE_PULL_DEFAUT = 1000;
/** Écritures qui s'additionnent : leur date doit être celle de l'appareil, pas celle de l'envoi (hors ligne : des heures plus tard). */
const ENTITES_HORODATEES: ReadonlySet<EntitePush> = new Set<EntitePush>(["MouvementStock", "LigneCommande", "Reservation"]);
const FENETRE_HORODATAGE_MS = 30 * 24 * 3_600_000;
/** Une dépense que cette personne peut modifier : son département ; pour le comptable et la caisse, celles qu'ils ont saisies (lot 4.2). */
function depenseALaPortee(user: UtilisateurAuthentifie, d: { departement: string; creeParId: string }): boolean {
  const departement = departementDesDepenses(user.role);
  return departement ? d.departement === departement : d.creeParId === user.userId;
}

/** Codes Prisma d'une panne passagère (connexion perdue, délai dépassé, conflit d'écriture à rejouer). */
const CODES_PRISMA_PASSAGERS = new Set(["P1001", "P1002", "P1008", "P1017", "P2024", "P2034"]);

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);
  private readonly config: Record<TypeOperationPush, ConfigEntite>;

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly chambresService: ChambresService,
    private readonly reservationsService: ReservationsService,
    private readonly produitsService: ProduitsService,
    private readonly stockService: StockService,
    private readonly cafeteriaService: CafeteriaService,
    private readonly depensesService: DepensesService,
    private readonly facturesService: FacturesService,
    private readonly clientsService: ClientsService,
    private readonly notifications: NotificationsService,
    private readonly approvisionnement: ApprovisionnementService,
    private readonly fermetures: FermeturesService,
    private readonly caisse: CaisseService,
    private readonly validations: ValidationsService,
    private readonly credits: CreditsService
  ) {
    // Chaque entité délègue à son service métier existant plutôt qu'à un
    // passthrough Prisma générique : ça réutilise gratuitement toute la
    // validation et les effets de bord déjà en place (ex. LigneCommande décrémente
    // le stock via CafeteriaService.ajouterLigne — un simple `create()` générique
    // casserait cet invariant), et garantit que la sync ne peut jamais faire plus
    // que ce que l'endpoint direct équivalent permettrait déjà.
    this.config = {
      Chambre: {
        rolesCreate: [Role.PATRON],
        rolesUpdate: [Role.RECEPTIONNISTE, Role.PATRON],
        // Tout payload de /sync/push est validé comme le corps HTTP équivalent (liste blanche des champs : un appareil ne peut jamais
        // écrire hotelId, id ou syncVersion, ni envoyer un type inattendu).
        create: async (payload, currentUser) => this.chambresService.create(await this.valider(CreateChambreDto, payload), currentUser.hotelId),
        update: async (id, payload, currentUser) => this.chambresService.update(id, await this.valider(UpdateChambreDto, payload), currentUser),
      },
      Reservation: {
        rolesCreate: [Role.RECEPTIONNISTE, Role.PATRON],
        rolesUpdate: [Role.RECEPTIONNISTE, Role.PATRON],
        create: async (payload, currentUser) => {
          // Même validation que POST /reservations (dates, identifiants) : le payload de /sync/push ne passe pas par le ValidationPipe.
          const dto = await this.valider(CreateReservationDto, payload);
          const cree = await this.reservationsService.create(dto, currentUser).catch((e: unknown) => this.signalerChambrePrise(e, currentUser.hotelId, dto.chambreId, dto.client?.nom));
          // Un client inline (payload.client, nouveau client) est créé
          // implicitement côté serveur — même mécanisme que le premier
          // sous-compte cafétaria : si l'appareil a envoyé l'id local de sa
          // ligne Client optimiste, le mapping évite le doublon au pull.
          const clientLocalId = (payload as { clientLocalId?: string }).clientLocalId;
          if (!clientLocalId || !cree.client) return cree;
          return {
            ...cree,
            enfants: [
              { entiteType: "Client" as const, localId: clientLocalId, remoteId: cree.client.id, syncVersion: cree.client.syncVersion },
            ],
          };
        },
        update: async (id, payload, currentUser) =>
          this.reservationsService.update(id, await this.valider(UpdateReservationDto, payload), currentUser.hotelId, currentUser),
      },
      Produit: {
        // Fixer les prix : patron et comptable (lot 2, 31/12/2026), comme PATCH /produits/:id.
        rolesCreate: [Role.PATRON, Role.COMPTABLE],
        rolesUpdate: [Role.PATRON, Role.COMPTABLE],
        create: async (payload, currentUser) => this.produitsService.create(await this.valider(CreateProduitDto, payload), currentUser.hotelId),
        update: async (id, payload, currentUser) =>
          this.produitsService.update(id, await this.valider(UpdateProduitDto, payload), currentUser.hotelId, {
            userId: currentUser.userId,
            nom: currentUser.nom,
          }),
      },
      MouvementStock: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
        rolesUpdate: [],
        create: async (payload, currentUser) =>
          this.stockService.create(await this.valider(CreateMouvementDto, payload), currentUser.userId, currentUser.hotelId, currentUser.role, currentUser),
      },
      CompteCafeteria: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const cree = await this.cafeteriaService.ouvrirCompte(await this.valider(OuvrirCompteDto, payload), currentUser);
          // ouvrirCompte crée aussi le premier sous-compte côté serveur : si
          // le client a envoyé l'id local de ce sous-compte, on renvoie le
          // mapping — sinon le miroir local garderait un enfant fantôme sans
          // remoteId, doublé au prochain pull (bug constaté le 27/09/2026).
          const premier = cree.sousComptes?.[0];
          const localIdPremier = (payload as { premierSousCompteLocalId?: string }).premierSousCompteLocalId;
          if (!premier || !localIdPremier) return cree;
          return {
            ...cree,
            enfants: [{ entiteType: "SousCompte" as const, localId: localIdPremier, remoteId: premier.id, syncVersion: premier.syncVersion }],
          };
        },
      },
      SousCompte: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const { compteId, ...reste } = payload as { compteId?: string };
          if (!compteId) {
            throw new BadRequestException("compteId est obligatoire dans le payload pour SousCompte.");
          }
          return this.cafeteriaService.ajouterSousCompte(compteId, await this.valider(AjouterSousCompteDto, reste), currentUser.hotelId);
        },
      },
      LigneCommande: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const { compteId, ...reste } = payload as { compteId?: string };
          if (!compteId) {
            throw new BadRequestException("compteId est obligatoire dans le payload pour LigneCommande.");
          }
          const dto = await this.valider(AjouterLigneDto, reste);
          // Une vente faite hors ligne a déjà eu lieu : le stock du serveur peut devenir négatif plutôt que de refuser la ligne.
          return this.cafeteriaService.ajouterLigne(compteId, dto, currentUser, { horsLigne: true });
        },
      },
      // Jamais le patron : il consulte les dépenses, il ne les saisit pas.
      Depense: {
        rolesCreate: [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.CAISSIER],
        rolesUpdate: [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.CAISSIER],
        create: async (payload, currentUser) => this.depensesService.creer(await this.valider(CreerDepenseDto, payload), currentUser),
        update: async (id, payload, currentUser) => this.depensesService.modifier(id, await this.valider(ModifierDepenseDto, payload), currentUser),
      },
      Client: {
        rolesCreate: [],
        rolesUpdate: [Role.RECEPTIONNISTE, Role.PATRON],
        create: () => {
          throw new BadRequestException("Un client se crée avec sa réservation.");
        },
        update: async (id, payload, currentUser) => {
          const dto = await this.valider(ModifierClientDto, payload);
          const client = await this.clientsService.update(id, dto, currentUser.hotelId);
          return { id: client.id, syncVersion: client.syncVersion };
        },
      },
      // Encaissements : l'appareil n'envoie que l'intention ; totaux, taux de change et numéro de reçu définitif sont recalculés ici.
      Facture: {
        rolesCreate: [Role.RECEPTIONNISTE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const dto = await this.valider(CreateFactureDto, payload);
          const facture = await this.facturesService.create(dto, currentUser.hotelId, { numeroProvisoire: texteCourt(payload.numeroProvisoire), createdBy: currentUser.userId });
          return { id: facture.id, syncVersion: facture.syncVersion };
        },
      },
      VenteCafeteria: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const compteId = texteCourt(payload.compteId);
          if (!compteId) throw new BadRequestException("compteId est obligatoire pour encaisser un compte.");
          const dto = await this.valider(EncaisserCompteDto, payload);
          const ventesLocalIds = listeTextes(payload.ventesLocalIds);
          const ventes = await this.cafeteriaService.encaisser(compteId, dto, currentUser, { numerosProvisoires: listeTextes(payload.numerosProvisoires), horsLigne: true });
          const [premiere, ...autres] = ventes;
          // Plusieurs reçus (un par personne, ou partage égal) : le premier porte l'opération, les autres reviennent en « enfants ».
          const enfants = autres.flatMap((v, i) =>
            ventesLocalIds[i + 1] ? [{ entiteType: "VenteCafeteria" as const, localId: ventesLocalIds[i + 1], remoteId: v.id, syncVersion: v.syncVersion }] : []
          );
          return { id: premiere.id, syncVersion: premiere.syncVersion, enfants };
        },
      },
      // Approvisionnement (lot 2.3) : mêmes services et mêmes règles que les routes /approvisionnement. Un envoi fait sans connexion a déjà
      // eu lieu : le stock du départ peut devenir négatif sur le serveur plutôt que de perdre l'envoi.
      TransfertStock: {
        rolesCreate: [Role.MAGASINIER, Role.PATRON, Role.COMPTABLE],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const t = await this.approvisionnement.creerTransfert(await this.valider(CreerTransfertDto, payload), currentUser, { horsLigne: true });
          return { id: t.id, syncVersion: t.syncVersion };
        },
      },
      DemandeStock: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const d = await this.approvisionnement.creerDemande(await this.valider(CreerDemandeDto, payload), currentUser);
          return { id: d.id, syncVersion: d.syncVersion };
        },
      },
      LivraisonStock: {
        rolesCreate: [Role.MAGASINIER, Role.PATRON, Role.COMPTABLE, Role.RESTAURANT],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const l = await this.approvisionnement.creerLivraison(await this.valider(CreerLivraisonDto, payload), currentUser);
          return { id: l.id, syncVersion: l.syncVersion };
        },
      },
      // Fermeture de journée (lot 3) : déjà faite sur l'appareil ; le serveur refait la fiche avec ses données et l'enregistre quoi qu'il voie.
      FermetureJournee: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const f = await this.fermetures.fermer(await this.valider(FermerJourneeDto, payload), currentUser, { horsLigne: true });
          return { id: f.id, syncVersion: f.syncVersion };
        },
      },
      // Caisse centrale (lot 4.1) : entrée directe de la caisse ; ordre « recevoir » / « annuler la réception » d'un versement.
      VersementCaisse: {
        rolesCreate: [Role.CAISSIER, Role.COMPTABLE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const v = await this.caisse.creer(await this.valider(CreerVersementDto, payload), currentUser, { horsLigne: true });
          return { id: v.id, syncVersion: v.syncVersion };
        },
      },
      // Lot 5.2 : paiement d'un crédit reçu sans connexion (l'argent est déjà dans la caisse du comptoir).
      PaiementCreance: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const creanceId = texteCourt(payload.creanceId);
          if (!creanceId) throw new BadRequestException("creanceId est obligatoire pour payer un crédit.");
          const p = await this.credits.payer(currentUser, creanceId, await this.valider(PayerCreanceDto, payload), { horsLigne: true });
          return { id: p.id, syncVersion: p.syncVersion };
        },
      },
      ClotureCaisse: {
        rolesCreate: [Role.CAISSIER, Role.COMPTABLE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const c = await this.caisse.cloturer(await this.valider(CloturerCaisseDto, payload), currentUser, { horsLigne: true });
          return { id: c.id, syncVersion: c.syncVersion };
        },
      },
      ActionVersement: {
        rolesCreate: [Role.CAISSIER, Role.COMPTABLE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const versementId = texteCourt(payload.versementId);
          if (!versementId) throw new BadRequestException("versementId est obligatoire.");
          const action = payload.action;
          if (action === "RECEVOIR") {
            const v = await this.caisse.recevoir(versementId, await this.valider(RecevoirVersementDto, payload), currentUser, { horsLigne: true });
            return { id: versementId, syncVersion: v.syncVersion };
          }
          if (action === "ANNULER_RECEPTION") {
            const v = await this.caisse.annulerReception(versementId, texteCourt(payload.motif, 300), currentUser);
            return { id: versementId, syncVersion: v.syncVersion };
          }
          if (action === "VISER") {
            const v = await this.caisse.viser(versementId, currentUser, { horsLigne: true });
            return { id: versementId, syncVersion: v.syncVersion };
          }
          throw new BadRequestException("action doit être RECEVOIR, ANNULER_RECEPTION ou VISER.");
        },
      },
      // Lot 4.2 : valider / refuser (comptable, patron), payer (caisse) une dépense.
      ActionDepense: {
        rolesCreate: [Role.COMPTABLE, Role.CAISSIER, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const depenseId = texteCourt(payload.depenseId);
          if (!depenseId) throw new BadRequestException("depenseId est obligatoire.");
          const action = payload.action;
          const d =
            action === "VALIDER"
              ? await this.validations.validerDepense(depenseId, currentUser, { horsLigne: true })
              : action === "REFUSER"
                ? await this.validations.refuserDepense(depenseId, texteCourt(payload.motif, 300), currentUser)
                : action === "PAYER"
                  ? await this.validations.payerDepense(depenseId, currentUser, { horsLigne: true }, await this.valider(PayerDepenseDto, payload))
                  : null;
          if (!d) throw new BadRequestException("action doit être VALIDER, REFUSER ou PAYER.");
          return { id: depenseId, syncVersion: d.syncVersion };
        },
      },
      DeclarationPerte: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const p = await this.validations.declarerPerte(await this.valider(DeclarerPerteDto, payload), currentUser);
          return { id: p.id, syncVersion: p.syncVersion };
        },
      },
      ActionPerte: {
        rolesCreate: [Role.COMPTABLE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const perteId = texteCourt(payload.perteId);
          if (!perteId) throw new BadRequestException("perteId est obligatoire.");
          const p =
            payload.action === "VALIDER"
              ? await this.validations.validerPerte(perteId, currentUser, { horsLigne: true })
              : payload.action === "REFUSER"
                ? await this.validations.refuserPerte(perteId, texteCourt(payload.motif, 300), currentUser)
                : null;
          if (!p) throw new BadRequestException("action doit être VALIDER ou REFUSER.");
          return { id: perteId, syncVersion: p.syncVersion };
        },
      },
      ActionTransfert: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const transfertId = texteCourt(payload.transfertId);
          if (!transfertId) throw new BadRequestException("transfertId est obligatoire.");
          const dto = await this.valider(ActionTransfertDto, payload);
          const t =
            dto.action === "RECEVOIR"
              ? await this.approvisionnement.recevoirTransfert(transfertId, dto, currentUser)
              : await this.approvisionnement.annulerTransfert(transfertId, dto.motif, currentUser);
          return { id: transfertId, syncVersion: t.syncVersion };
        },
      },
      ActionDemande: {
        rolesCreate: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE, Role.MAGASINIER],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const demandeId = texteCourt(payload.demandeId);
          if (!demandeId) throw new BadRequestException("demandeId est obligatoire.");
          const dto = await this.valider(ActionDemandeDto, payload);
          const d =
            dto.action === "REFUSER"
              ? await this.approvisionnement.refuserDemande(demandeId, dto.motif, currentUser)
              : await this.approvisionnement.annulerDemande(demandeId, currentUser);
          return { id: demandeId, syncVersion: d.syncVersion };
        },
      },
      // Ordres (check-in, annulation…) : voir COMMANDES_PUSH.
      ActionReservation: {
        rolesCreate: [Role.RECEPTIONNISTE, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const reservationId = texteCourt(payload.reservationId);
          const action = payload.action;
          if (!reservationId) throw new BadRequestException("reservationId est obligatoire.");
          if (typeof action !== "string" || !(ACTIONS_RESERVATION as readonly string[]).includes(action)) {
            throw new BadRequestException(`action doit être l'une de : ${ACTIONS_RESERVATION.join(", ")}.`);
          }
          const { hotelId } = currentUser;
          if (action === "CONFIRMER") {
            await this.reservationsService.confirmer(reservationId, hotelId).catch(async (e: unknown) => {
              const r = await this.prisma.reservation.findUnique({ where: { id: reservationId, hotelId }, select: { chambreId: true, client: { select: { nom: true } } } });
              return this.signalerChambrePrise(e, hotelId, r?.chambreId, r?.client?.nom, reservationId);
            });
          }
          else if (action === "CHECK_IN") await this.reservationsService.checkIn(reservationId, hotelId);
          else if (action === "CHECK_OUT") await this.reservationsService.checkOut(reservationId, hotelId);
          else {
            const motif = typeof payload.motif === "string" ? payload.motif.trim() : "";
            if (!motif) throw new BadRequestException("Le motif d'annulation est obligatoire.");
            await this.reservationsService.annuler(reservationId, { motif: motif.slice(0, 500) }, hotelId, currentUser);
          }
          const apres = await this.prisma.reservation.findUnique({ where: { id: reservationId, hotelId }, select: { syncVersion: true } });
          return { id: reservationId, syncVersion: apres?.syncVersion ?? 1 };
        },
      },
      ActionLigne: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON, Role.RESTAURANT],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const ligneId = texteCourt(payload.ligneId);
          if (!ligneId) throw new BadRequestException("ligneId est obligatoire.");
          const dto = await this.valider(MajStatutLigneDto, payload);
          const ligne = await this.cafeteriaService.majStatutLigne(ligneId, dto, currentUser.hotelId);
          return { id: ligneId, syncVersion: ligne.syncVersion };
        },
      },
      // Annulation hors ligne d'un compte cafétaria créé par erreur (19/10/2026) : mêmes règles que la route HTTP.
      ActionCompte: {
        rolesCreate: [Role.CAFETARIA, Role.PATRON],
        rolesUpdate: [],
        create: async (payload, currentUser) => {
          const compteId = texteCourt(payload.compteId);
          if (!compteId) throw new BadRequestException("compteId est obligatoire.");
          if (payload.action === "FERMER") {
            // « Terminer la table » (11/11/2026) : un compte en partie payé, plus rien à régler.
            const ferme = await this.cafeteriaService.fermerCompte(compteId, currentUser);
            return { id: compteId, syncVersion: ferme.syncVersion };
          }
          if (payload.action !== "ANNULER") throw new BadRequestException("action doit être ANNULER ou FERMER.");
          const motif = typeof payload.motif === "string" ? payload.motif.trim().slice(0, 300) : null;
          const compte = await this.cafeteriaService.annulerCompte(compteId, currentUser, motif);
          return { id: compteId, syncVersion: compte.syncVersion };
        },
      },
    };
  }

  async push(dto: SyncPushDto, currentUser: UtilisateurAuthentifie) {
    const resultats: ResultatOperation[] = [];
    // Actions du lot qui n'ont pas abouti : celles qui en dépendent (même identifiant local cité dans leur payload) ne
    // sont pas tentées — « plus tard » si la panne est passagère, « refusée » si le parent l'est.
    const echecs = new Map<string, "temporaire" | "definitif">();
    // Modifications successives d'une même ligne dans ce lot (deux changements de statut d'une chambre faits hors ligne) : la
    // seconde a été faite SUR la première ; sa version de départ est donc celle qu'a produite la première, pas un conflit.
    const chaines = new Map<string, { baseOrigine: number; versionApres: number }>();
    // Séquentiel, jamais Promise.all : les opérations d'un même lot peuvent se
    // référencer entre elles dans l'ordre (ex. ouvrir un compte puis y ajouter
    // une ligne juste après), donc l'ordre chronologique d'arrivée doit être
    // respecté (section 10.2).
    for (const operation of dto.operations) {
      const parent = [...referencesDe(operation)].map((r) => echecs.get(r)).find(Boolean);
      let resultat: ResultatOperation;
      if (parent === "temporaire") {
        resultat = { ...this.erreur(operation, "En attente de l'action précédente, qui n'a pas encore pu être traitée."), temporaire: true };
      } else if (parent === "definitif") {
        resultat = this.erreur(operation, "Cette action dépend d'une action précédente qui a été refusée.");
      } else {
        resultat = await this.traiterOperation(operation, currentUser, chaines);
      }
      if (resultat.statut === "ERROR") echecs.set(operation.localId, resultat.temporaire ? "temporaire" : "definitif");
      resultats.push(resultat);
    }
    // `serveurLe` : l'heure du serveur, pour que l'appareil mesure le décalage de son horloge.
    return { resultats, serveurLe: new Date().toISOString() };
  }

  private async traiterOperation(
    operation: PushOperationDto,
    currentUser: UtilisateurAuthentifie,
    chaines: Map<string, { baseOrigine: number; versionApres: number }> = new Map()
  ): Promise<ResultatOperation> {
    const config = this.config[operation.entiteType];

    if (!ouverte(currentUser, operation.entiteType)) {
      return this.erreur(operation, "Cette fonction n'est pas incluse dans la formule de votre hôtel. Le patron peut passer à une formule supérieure dans Paramètres → Abonnement.");
    }

    // L'annulation d'une réservation reste ouverte au patron (comme la route HTTP, qui n'est pas @Operationnel).
    const operationnel = operation.entiteType === "ActionReservation" ? operation.payload?.action !== "ANNULER" : ENTITES_OPERATIONNELLES.has(operation.entiteType);
    if (operationnel && !peutOperer(currentUser)) {
      return this.erreur(operation, MESSAGE_PATRON_NON_OPERANT);
    }

    try {
      operation = await this.resoudreReferencesLocales(operation, currentUser.hotelId);
      if (operation.operation === "CREATE") {
        if (!config.rolesCreate.includes(currentUser.role)) {
          return this.erreur(operation, `Le rôle ${currentUser.role} ne peut pas créer une entité ${operation.entiteType}.`);
        }
        return await this.creerUneSeuleFois(operation, currentUser, config);
      }

      // UPDATE
      if (!config.update || config.rolesUpdate.length === 0) {
        return this.erreur(operation, `${operation.entiteType} ne peut pas être modifié via synchronisation.`);
      }
      if (!config.rolesUpdate.includes(currentUser.role)) {
        return this.erreur(operation, `Le rôle ${currentUser.role} ne peut pas modifier une entité ${operation.entiteType}.`);
      }
      if (!operation.remoteId) {
        return this.erreur(operation, "remoteId est obligatoire pour une opération UPDATE.");
      }
      if (operation.baseSyncVersion === undefined) {
        return this.erreur(operation, "baseSyncVersion est obligatoire pour une opération UPDATE.");
      }

      const accesseur = ACCESSEUR_PRISMA[operation.entiteType as EntitePull];
      const actuel = await (this.prisma as any)[accesseur].findUnique({
        where: { id: operation.remoteId, hotelId: currentUser.hotelId },
      });
      // Une dépense d'un autre département reste invisible (même réponse qu'une ligne inconnue) : sinon un conflit provoqué
      // volontairement en renverrait le contenu complet.
      if (!actuel || (operation.entiteType === "Depense" && !depenseALaPortee(currentUser, actuel))) {
        return this.erreur(operation, `Aucune ligne ${operation.entiteType} trouvée avec l'identifiant ${operation.remoteId}.`);
      }

      const chaine = chaines.get(operation.remoteId);
      const baseEffective = chaine && operation.baseSyncVersion === chaine.baseOrigine ? chaine.versionApres : operation.baseSyncVersion;
      if (actuel.syncVersion !== baseEffective) {
        // Un envoi rejoué (réponse perdue) retombe ici : la première fois a déjà appliqué ces valeurs et fait avancer
        // la version. Si le serveur contient DÉJÀ exactement ce que l'appareil veut écrire, ce n'est pas un conflit.
        if (valeursDejaAppliquees(actuel, operation.payload)) {
          return { localId: operation.localId, remoteId: operation.remoteId, syncVersion: actuel.syncVersion, statut: "SYNCED" };
        }
        // Le serveur gagne (section 10.4) : rien n'est appliqué, l'appareil doit
        // afficher un écran "Conflits à vérifier" avec les données serveur.
        return {
          localId: operation.localId,
          remoteId: operation.remoteId,
          syncVersion: actuel.syncVersion,
          statut: "CONFLICT",
          donneesServeur: actuel,
        };
      }

      const mis = await config.update(operation.remoteId, operation.payload, currentUser);
      chaines.set(operation.remoteId, { baseOrigine: chaine?.baseOrigine ?? operation.baseSyncVersion, versionApres: mis.syncVersion });
      return {
        localId: operation.localId,
        remoteId: operation.remoteId,
        syncVersion: mis.syncVersion,
        statut: "SYNCED",
      };
    } catch (error) {
      return this.erreurDepuisException(operation, error);
    }
  }

  /**
   * CREATE rejouable sans doublon. L'appareil réenvoie une opération dont il n'a pas reçu la réponse (coupure au mauvais
   * moment) : sans protection, une ligne de commande serait facturée deux fois, un mouvement de stock compté deux fois.
   * On RÉSERVE d'abord la clé (hôtel, type, identifiant local) ; si elle existe déjà et que la création est terminée,
   * on renvoie le résultat d'origine au lieu de recréer.
   */
  private async creerUneSeuleFois(operation: PushOperationDto, currentUser: UtilisateurAuthentifie, config: ConfigEntite): Promise<ResultatOperation> {
    const db = this.prisma as any;
    const cle = { hotelId: currentUser.hotelId, entiteType: operation.entiteType, localId: operation.localId };

    let reservation: { id: string };
    try {
      reservation = await db.syncCorrespondance.create({ data: { ...cle, statut: "EN_COURS" }, select: { id: true } });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
      const existante = await db.syncCorrespondance.findUnique({ where: { hotelId_entiteType_localId: cle } });
      if (existante?.statut === "SYNCED" && existante.remoteId) {
        return {
          localId: operation.localId,
          remoteId: existante.remoteId,
          syncVersion: existante.syncVersion ?? undefined,
          statut: "SYNCED",
          enfants: (existante.enfants as ResultatOperation["enfants"]) ?? undefined,
        };
      }
      if (existante && Date.now() - new Date(existante.updatedAt).getTime() < DELAI_RESERVATION_PERIMEE_MS) {
        return { ...this.erreur(operation, "Cette opération est déjà en cours de traitement : nouvel essai dans un instant."), temporaire: true };
      }
      // Traitement interrompu (serveur arrêté entre la création et son enregistrement) : on ne SAIT pas si l'élément existe.
      // Refus définitif plutôt que risquer un doublon d'argent ; la personne vérifie puis retire l'action.
      return this.erreur(
        operation,
        "Le résultat de cette opération est incertain (le serveur a été interrompu en la traitant). Vérifiez si elle apparaît déjà, puis retirez cette action."
      );
    }

    let cree: EntiteCree;
    try {
      cree = await config.create(operation.payload, currentUser);
    } catch (error) {
      // Rien (ou rien de sûr) n'a été créé : on libère la clé pour qu'un nouvel essai puisse repartir.
      await db.syncCorrespondance.deleteMany({ where: { id: reservation.id } }).catch(() => undefined);
      throw error;
    }

    try {
      await db.syncCorrespondance.update({
        where: { id: reservation.id },
        data: { statut: "SYNCED", remoteId: cree.id, syncVersion: cree.syncVersion, enfants: (cree.enfants as Prisma.InputJsonValue) ?? Prisma.JsonNull },
      });
    } catch (error) {
      this.logger.error(`Création ${operation.entiteType} ${cree.id} réussie mais non enregistrée pour la reprise : ${(error as Error).message}`);
    }

    // Les enfants créés en même temps (client inline, premier sous-compte, reçus supplémentaires) peuvent être cités par
    // la suite de la file : on retient aussi leur correspondance.
    if (cree.enfants?.length) {
      await db.syncCorrespondance
        .createMany({
          data: cree.enfants.map((e) => ({ hotelId: currentUser.hotelId, entiteType: e.entiteType, localId: e.localId, statut: "SYNCED", remoteId: e.remoteId, syncVersion: e.syncVersion ?? null })),
          skipDuplicates: true,
        })
        .catch((error: Error) => this.logger.warn(`Correspondance des enfants non enregistrée : ${error.message}`));
    }

    if (ENTITES_HORODATEES.has(operation.entiteType as EntitePush)) await this.appliquerHorodatageClient(operation, cree.id, currentUser.hotelId);

    return { localId: operation.localId, remoteId: cree.id, syncVersion: cree.syncVersion, statut: "SYNCED", enfants: cree.enfants };
  }

  /** Date une écriture à l'heure de l'appareil, bornée : jamais dans le futur, jamais plus de 30 jours en arrière. */
  private async appliquerHorodatageClient(operation: PushOperationDto, id: string, hotelId: string): Promise<void> {
    if (!operation.horodatageClient) return;
    const voulu = new Date(operation.horodatageClient).getTime();
    if (Number.isNaN(voulu)) return;
    const maintenant = Date.now();
    const borne = Math.min(Math.max(voulu, maintenant - FENETRE_HORODATAGE_MS), maintenant);
    try {
      await (this.prisma as any)[ACCESSEUR_PRISMA[operation.entiteType as EntitePull]].update({ where: { id, hotelId }, data: { createdAt: new Date(borne) } });
    } catch (error) {
      this.logger.warn(`Horodatage client non appliqué pour ${operation.entiteType} ${id} : ${(error as Error).message}`);
    }
  }

  /** Valide un payload avec les mêmes règles que la route HTTP équivalente (le payload de /sync/push n'est pas passé au
   * ValidationPipe) ; les champs inconnus (hotelId, id…) sont retirés. */
  /**
   * Une réservation faite SANS CONNEXION arrive au serveur alors que la chambre a été prise entre-temps (typiquement un acompte payé en ligne) :
   * le serveur la refuse (elle apparaît dans « Actions échouées » de l'appareil), et la réception et le patron sont prévenus pour proposer une autre
   * chambre ou d'autres dates au client. Relance toujours l'erreur d'origine.
   */
  private async signalerChambrePrise(erreur: unknown, hotelId: string, chambreId: string | undefined, client?: string, reservationId?: string): Promise<never> {
    if (erreur instanceof ConflictException && /déjà réservée|en cours de réservation/.test(String(erreur.message)) && chambreId) {
      try {
        const chambre = await this.prisma.chambre.findFirst({ where: { id: chambreId, hotelId }, select: { numero: true } });
        void this.notifications.emettre({
          hotelId,
          roles: [Role.RECEPTIONNISTE, Role.PATRON],
          ...messages.reservationHorsLigneRefusee({ chambre: chambre?.numero ?? "?", client, reservationId }),
        });
      } catch {
        // Le signalement ne doit jamais masquer le refus lui-même.
      }
    }
    throw erreur;
  }

  private async valider<T extends object>(Classe: new () => T, payload: Record<string, unknown>): Promise<T> {
    const instance = plainToInstance(Classe, payload);
    const erreurs = await validate(instance, { whitelist: true });
    if (erreurs.length > 0) {
      throw new BadRequestException(erreurs.flatMap((e) => Object.values(e.constraints ?? {})).join(" "));
    }
    return instance;
  }

  /**
   * Remplace les identifiants LOCAUX cités par une opération (créés plus tôt dans la file de l'appareil) par les vrais
   * identifiants serveur, d'après les créations déjà enregistrées pour CET hôtel. Un identifiant inconnu est laissé tel quel :
   * la règle métier de l'action répondra « introuvable ».
   */
  private async resoudreReferencesLocales(operation: PushOperationDto, hotelId: string): Promise<PushOperationDto> {
    const refs = referencesDe(operation);
    if (refs.size === 0) return operation;
    const lignes = await this.prisma.syncCorrespondance.findMany({
      where: { hotelId, localId: { in: [...refs] }, statut: "SYNCED", remoteId: { not: null } },
      select: { localId: true, remoteId: true },
    });
    if (lignes.length === 0) return operation;
    const vers = new Map(lignes.map((l) => [l.localId, l.remoteId!]));
    const payload = { ...operation.payload };
    for (const cle of CLES_REFERENCE) {
      const v = payload[cle];
      if (typeof v === "string" && vers.has(v)) payload[cle] = vers.get(v);
    }
    // Lignes d'un document d'approvisionnement (lot 2.3), comptages d'une fermeture (lot 3) : un article créé plus tôt dans la même file.
    for (const cle of ["lignes", "comptages"] as const) {
      if (!Array.isArray(payload[cle])) continue;
      payload[cle] = payload[cle].map((l: unknown) => {
        const ligne = l as { produitId?: unknown };
        return ligne && typeof ligne.produitId === "string" && vers.has(ligne.produitId) ? { ...ligne, produitId: vers.get(ligne.produitId) } : l;
      });
    }
    return { ...operation, payload, remoteId: operation.remoteId ? vers.get(operation.remoteId) ?? operation.remoteId : operation.remoteId };
  }

  private erreur(operation: PushOperationDto, message: string): ResultatOperation {
    return { localId: operation.localId, remoteId: operation.remoteId, statut: "ERROR", message };
  }

  /** Règle métier refusée (HttpException) = définitif ; panne de connexion ou de base = passager. */
  private erreurDepuisException(operation: PushOperationDto, error: unknown): ResultatOperation {
    const message = error instanceof Error ? error.message : "Erreur inconnue.";
    if (error instanceof ConflitTransitoireException) return { ...this.erreur(operation, message), temporaire: true };
    if (error instanceof HttpException) return this.erreur(operation, message);
    const passager =
      error instanceof Prisma.PrismaClientInitializationError ||
      error instanceof Prisma.PrismaClientUnknownRequestError ||
      (error instanceof Prisma.PrismaClientKnownRequestError && CODES_PRISMA_PASSAGERS.has(error.code));
    if (passager) this.logger.warn(`Panne passagère pendant la synchronisation (${operation.entiteType}) : ${message}`);
    if (!passager) this.logger.warn(`Opération refusée (${operation.entiteType}) : ${message}`);
    // Jamais le message brut d'une exception interne (Prisma : nom du modèle, requête, valeurs) : il part au journal du serveur.
    return {
      ...this.erreur(operation, passager ? "Le serveur est momentanément indisponible : nouvel essai automatique." : "Cette opération n'a pas pu être enregistrée par le serveur."),
      temporaire: passager || undefined,
    };
  }

  async pull(query: SyncPullQueryDto, currentUser: UtilisateurAuthentifie) {
    // Le moment du serveur est pris AVANT de lire : c'est lui (moins une marge), pas l'horloge de l'appareil, qui sert de
    // point de départ au prochain pull. Une horloge d'appareil en avance ferait manquer des changements.
    const debut = Date.now();
    const depuis = new Date(query.depuis);
    const limite = query.limite ?? LIMITE_PULL_DEFAUT;
    const entitesDemandees = query.entites
      ? (query.entites.split(",").map((e) => e.trim()) as EntitePull[])
      : [...ENTITES_PULL];

    const entitesAutorisees = entitesDemandees.filter((entite) => (ROLES_LECTURE[entite] ?? []).includes(currentUser.role) && ouverte(currentUser, entite));

    // En parallèle (08/10/2026) : chaque lecture coûte ~300 ms depuis Kasindi ;
    // en série, 11 entités faisaient ~3 s par synchronisation et retardaient
    // la caisse. Le pool `pg` (max 5) borne le nombre de requêtes simultanées.
    // `gte` + `take` : relire la dernière ligne d'une page est sans danger (upsert), alors que `gt` ferait sauter des
    // lignes partageant la même milliseconde à la frontière de deux pages.
    const lignes = await Promise.all(
      entitesAutorisees.map((entite) =>
        (this.prisma as any)[ACCESSEUR_PRISMA[entite]].findMany({
          where: { hotelId: currentUser.hotelId, updatedAt: { gte: depuis }, ...FILTRE_LECTURE[entite]?.(currentUser) },
          orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
          take: limite,
        }) as Promise<unknown[]>
      )
    );
    const resultat: Record<string, unknown> = {};
    const tronque: string[] = [];
    entitesAutorisees.forEach((entite, i) => {
      resultat[entite] = lignes[i];
      if (lignes[i].length >= limite) tronque.push(entite);
    });

    const suppressions = entitesAutorisees.length
      ? await this.prisma.suppression.findMany({
          where: { hotelId: currentUser.hotelId, entiteType: { in: entitesAutorisees }, createdAt: { gte: depuis } },
          orderBy: { createdAt: "asc" },
          take: 5000,
          select: { entiteType: true, entiteId: true, createdAt: true },
        })
      : [];

    return {
      ...resultat,
      _meta: {
        serveurLe: new Date().toISOString(),
        /** Où reprendre au prochain pull si rien n'est tronqué. */
        curseur: new Date(debut - RECOUVREMENT_PULL_MS).toISOString(),
        /** Types dont il reste des lignes à tirer (page pleine) : tirer encore avec le curseur propre à chaque type. */
        tronque,
        suppressions: suppressions.map((s: { entiteType: string; entiteId: string; createdAt: Date }) => ({ entiteType: s.entiteType, id: s.entiteId, supprimeLe: s.createdAt.toISOString() })),
      },
    };
  }
}

/** Vrai si `actuel` contient déjà toutes les valeurs que `payload` voudrait écrire (au moins une). */
export function valeursDejaAppliquees(actuel: Record<string, unknown>, payload: Record<string, unknown>): boolean {
  const cles = Object.keys(payload);
  if (cles.length === 0) return false;
  return cles.every((cle) => cle in actuel && memeValeur(actuel[cle], payload[cle]));
}

function memeValeur(a: unknown, b: unknown): boolean {
  if (a === null || a === undefined) return b === null || b === undefined;
  if (b === null || b === undefined) return false;
  if (a instanceof Date) return new Date(b as string).getTime() === a.getTime();
  // Decimal de Prisma (objet avec toNumber) contre nombre ou chaîne.
  if (typeof a === "object" && typeof (a as { toNumber?: unknown }).toNumber === "function") return Number(a) === Number(b);
  if (Array.isArray(a) || typeof a === "object") return JSON.stringify(a) === JSON.stringify(b);
  return a === b;
}

/** Texte non vide, borné (identifiants, numéros de reçu) ; autre chose = undefined. */
function texteCourt(valeur: unknown, max = 80): string | undefined {
  return typeof valeur === "string" && valeur.trim() !== "" ? valeur.trim().slice(0, max) : undefined;
}

function listeTextes(valeur: unknown, maxElements = 50): string[] {
  return Array.isArray(valeur) ? valeur.slice(0, maxElements).flatMap((v) => (texteCourt(v) ? [texteCourt(v)!] : [])) : [];
}

/** Identifiants (locaux ou serveur) cités par une opération : son propre `remoteId` et les champs de CLES_REFERENCE. */
function referencesDe(operation: PushOperationDto): Set<string> {
  const refs = new Set<string>();
  if (operation.remoteId) refs.add(operation.remoteId);
  for (const cle of CLES_REFERENCE) {
    const v = operation.payload?.[cle];
    if (typeof v === "string") refs.add(v);
  }
  for (const cle of ["lignes", "comptages"]) {
    const lignes = operation.payload?.[cle];
    if (Array.isArray(lignes)) for (const l of lignes) if (l && typeof (l as { produitId?: unknown }).produitId === "string") refs.add((l as { produitId: string }).produitId);
  }
  return refs;
}
