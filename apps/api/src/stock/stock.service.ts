import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  arrondiQuantite,
  emplacementVise,
  idStockEmplacement,
  MESSAGE_EMPLACEMENT_INCONNU,
  MESSAGE_EMPLACEMENT_VENDEUR,
  raisonRefusMouvementStock,
  roleAffecteAUnPointDeVente,
  repartitionDuStock,
  stockDuPrincipal,
  type PosteDeVente,
} from "@hotel-chicago/regles";
import { ConflitTransitoireException } from "../common/conflit-transitoire.exception";
import { Prisma, PrismaClient, Produit } from "@hotel-chicago/database";
import { Role, type RepartitionStock } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { SupabaseStorageService } from "../common/supabase-storage/supabase-storage.service";
import { messages } from "../notifications/messages";
import { CreateMouvementDto } from "./dto/create-mouvement.dto";
import { FindMouvementsQueryDto } from "./dto/find-mouvements.query.dto";
import { LancerInventaireDto } from "./dto/lancer-inventaire.dto";
import { TYPE_COMPTAGE, TYPE_RETOUR_VENTE, TYPE_TRANSFERT, TypeMouvement } from "./types-mouvement";
import { BrandingPdf } from "../rapports/pdf/commun";
import { genererPdfInventaire } from "../rapports/pdf/inventaire";

type ClientOuTransaction = PrismaClient | Prisma.TransactionClient;

export interface ParamsMouvement {
  hotelId: string;
  produitId: string;
  type: TypeMouvement;
  quantite: number;
  motif?: string;
  createdBy: string;
  /** Emplacement SÉPARÉ (comptoir B, magasin…) ; absent/null = comptoir principal (lot 2.2). */
  pointDeVenteId?: string | null;
  /** Lot 3 : genre d'une perte (MOISIE, CASSE). */
  categorie?: string | null;
}

/** Exécute `fn` dans une transaction : la sienne si `client` en est déjà une, une nouvelle sinon (stock d'un emplacement + total ensemble). */
function enTransaction<T>(client: ClientOuTransaction, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in client ? (client as PrismaClient).$transaction(fn, { timeout: 20_000, maxWait: 10_000 }) : fn(client);
}

@Injectable()
export class StockService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService,
    private readonly storage: SupabaseStorageService
  ) {}

  findAll(query: FindMouvementsQueryDto, hotelId: string) {
    return this.prisma.mouvementStock.findMany({
      take: 1000, // Plafond de sécurité : une liste n'est jamais illimitée (déni de service, mémoire).
      where: { hotelId, produitId: query.produitId },
      include: { produit: true },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Mouvement saisi à la main : la caisse ne fait que des ENTRÉES, PERTE et AJUSTEMENT sont réservés au patron et au comptable (18/10/2026,
   * lot 2). Emplacement (lot 2.2) : un vendeur ne touche qu'à SON comptoir ; les autres choisissent (défaut : comptoir principal).
   */
  async create(dto: CreateMouvementDto, createdBy: string, hotelId: string, role: string, poste: PosteDeVente = {}) {
    const refus = raisonRefusMouvementStock(role, dto.type);
    if (refus) throw new ForbiddenException(refus);
    const pointDeVenteId = await this.emplacementDuMouvement(hotelId, role, dto.pointDeVenteId, poste);
    return this.enregistrerMouvement(this.prisma, {
      hotelId,
      produitId: dto.produitId,
      type: dto.type,
      quantite: dto.quantite,
      motif: dto.motif,
      createdBy,
      pointDeVenteId,
      categorie: dto.type === "PERTE" ? (dto.categorie ?? null) : null,
    });
  }

  /** Emplacement réel d'un mouvement saisi : null = comptoir principal. Refuse un point inconnu, inactif ou d'un autre hôtel. */
  private async emplacementDuMouvement(hotelId: string, role: string, demande: string | null | undefined, poste: PosteDeVente): Promise<string | null> {
    if (roleAffecteAUnPointDeVente(role) && demande && demande !== (poste.pointDeVenteId ?? poste.pointDeVentePrincipalId)) {
      throw new ForbiddenException(MESSAGE_EMPLACEMENT_VENDEUR);
    }
    const vise = emplacementVise(roleAffecteAUnPointDeVente(role) ? undefined : demande, poste);
    if (demande || vise) {
      const id = demande ?? vise!;
      const point = await this.prisma.pointDeVente.findFirst({ where: { id, hotelId, actif: true }, select: { id: true } });
      if (!point) throw new BadRequestException(MESSAGE_EMPLACEMENT_INCONNU);
    }
    return vise;
  }

  /**
   * Répartition du stock entre les emplacements actifs (GET /stock/emplacements, lot 2.2) : le principal = total − les autres.
   * Articles actifs seulement (les plats n'ont pas de stock compté).
   */
  async repartition(hotelId: string): Promise<{ pointsDeVente: { id: string; nom: string; type: string; principal: boolean }[]; produits: RepartitionStock[] }> {
    const [hotel, points, produits, lignes] = await Promise.all([
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { pointDeVentePrincipalId: true } }),
      this.prisma.pointDeVente.findMany({ where: { hotelId, actif: true }, select: { id: true, nom: true, type: true }, orderBy: [{ ordre: "asc" }, { createdAt: "asc" }] }),
      this.prisma.produit.findMany({
        where: { hotelId, actif: true, typeProduit: { in: ["ARTICLE", "MATIERE"] } },
        select: { id: true, nom: true, categorie: true, stockActuel: true },
        orderBy: [{ categorie: "asc" }, { nom: "asc" }],
        take: 2000,
      }),
      this.prisma.stockEmplacement.findMany({ where: { hotelId }, select: { produitId: true, pointDeVenteId: true, quantite: true } }),
    ]);
    const principalId = hotel?.pointDeVentePrincipalId ?? null;
    const pointsDeVente = points.map((p) => ({ ...p, principal: p.id === principalId }));
    // Même calcul que l'appareil (tableau du magasin, hors ligne) : packages/regles.
    return { pointsDeVente, produits: repartitionDuStock(pointsDeVente, produits.map((p) => ({ ...p, stockActuel: p.stockActuel.toString() })), lignes.map((l) => ({ ...l, quantite: Number(l.quantite) }))) };
  }

  /**
   * Ne fait que vérifier et appliquer la variation de stock, sans créer la
   * ligne `MouvementStock` — extrait de `enregistrerMouvement` pour que
   * CafeteriaService puisse créer ce mouvement et la ligne de commande EN
   * PARALLÈLE une fois le stock validé, au lieu de 3 aller-retours séquentiels
   * vers une base à l'autre bout d'une connexion lente (service cafétaria
   * jugé trop lent en conditions réelles, 26/09/2026 — chaque aller-retour
   * réseau compte). `produitDejaCharge` évite une deuxième lecture quand
   * l'appelant a déjà le produit en main (cas de CafeteriaService.ajouterLigne,
   * qui le lit pour vérifier `actif` avant d'appeler ceci).
   *
   * N'utilise plus `$transaction(async tx => ...)` pour l'écriture (retiré le
   * 26/09/2026) : le pooler Supabase est coincé en mode "transaction" depuis
   * la panne du mode "session" du 25/09/2026 (voir DECISIONS.md), incompatible
   * avec les transactions interactives Prisma ("Transaction not found"
   * systématique). À la place, `updateMany` conditionné sur la valeur déjà lue
   * (`stockActuel` dans le WHERE) : si un mouvement concurrent a changé le
   * stock entre-temps, `count` vaut 0 et on relance une erreur métier plutôt
   * que d'écraser une valeur périmée — remplace l'isolation de la transaction
   * par une vérification optimiste.
   */
  async decrementerStock(
    client: ClientOuTransaction,
    params: Pick<ParamsMouvement, "hotelId" | "produitId" | "type" | "quantite" | "pointDeVenteId">,
    produitDejaCharge?: Pick<Produit, "nom" | "stockActuel"> & Partial<Pick<Produit, "seuilAlerte">>,
    options: { autoriserNegatif?: boolean } = {}
  ): Promise<void> {
    const produit =
      produitDejaCharge ?? (await client.produit.findUnique({ where: { id: params.produitId, hotelId: params.hotelId } }));
    if (!produit) {
      throw new NotFoundException(`Aucun produit trouvé avec l'identifiant ${params.produitId}.`);
    }

    let delta: number;
    switch (params.type) {
      case "ENTREE":
        if (params.quantite <= 0) {
          throw new BadRequestException("La quantité doit être positive pour une entrée de stock.");
        }
        delta = params.quantite;
        break;
      case "SORTIE_VENTE":
      case "PERTE":
        if (params.quantite <= 0) {
          throw new BadRequestException(
            `La quantité doit être positive pour un mouvement ${params.type} (le sens est déjà porté par le type).`
          );
        }
        delta = -params.quantite;
        break;
      case "AJUSTEMENT":
        delta = params.quantite;
        break;
    }

    if (params.pointDeVenteId) {
      await this.varierEmplacement(client, { ...params, pointDeVenteId: params.pointDeVenteId }, produit, delta, options);
      return;
    }

    const nouveauStock = Number(produit.stockActuel) + delta;
    // Une vente faite hors ligne a déjà eu lieu : on l'enregistre même si le stock du serveur est insuffisant (le stock devient
    // négatif, l'alerte de rupture part, le patron régularise) plutôt que de perdre la trace d'une vente encaissée.
    if (nouveauStock < 0 && !options.autoriserNegatif) {
      throw new ConflictException(
        `Stock insuffisant pour "${produit.nom}" : ${produit.stockActuel} en stock, ` +
          `${Math.abs(delta)} demandé(s).`
      );
    }

    const { count } = await client.produit.updateMany({
      where: { id: params.produitId, hotelId: params.hotelId, stockActuel: produit.stockActuel },
      data: { stockActuel: nouveauStock, syncVersion: { increment: 1 } },
    });
    if (count === 0) {
      throw new ConflitTransitoireException(`Le stock de "${produit.nom}" a changé entre-temps, réessayez.`);
    }

    this.alerterSiSeuilFranchi(params, produit, nouveauStock, delta);
  }

  /**
   * Variation du stock d'un emplacement SÉPARÉ (lot 2.2) : sa ligne (vérification optimiste, comme le total) ET le total du produit, dans
   * une même transaction. Une ligne absente vaut 0 (l'emplacement n'a encore rien reçu) ; elle est créée à la première entrée.
   */
  private async varierEmplacement(
    client: ClientOuTransaction,
    params: Pick<ParamsMouvement, "hotelId" | "produitId"> & { pointDeVenteId: string },
    produit: Pick<Produit, "nom"> & Partial<Pick<Produit, "seuilAlerte">>,
    delta: number,
    options: { autoriserNegatif?: boolean }
  ): Promise<void> {
    const id = idStockEmplacement(params.produitId, params.pointDeVenteId);
    const avant = await enTransaction(client, async (tx) => {
      const ligne = await tx.stockEmplacement.findUnique({ where: { id }, select: { quantite: true, hotelId: true } });
      if (ligne && ligne.hotelId !== params.hotelId) throw new NotFoundException(MESSAGE_EMPLACEMENT_INCONNU);
      const quantiteAvant = ligne ? Number(ligne.quantite) : 0;
      const nouveau = arrondiQuantite(quantiteAvant + delta);
      // Même règle et même message que le comptoir principal ; une vente faite hors ligne passe quand même (stock négatif, le patron régularise).
      if (nouveau < 0 && !options.autoriserNegatif) {
        throw new ConflictException(`Stock insuffisant pour "${produit.nom}" : ${quantiteAvant} en stock, ${Math.abs(delta)} demandé(s).`);
      }
      if (ligne) {
        const { count } = await tx.stockEmplacement.updateMany({
          where: { id, quantite: ligne.quantite },
          data: { quantite: nouveau, syncVersion: { increment: 1 } },
        });
        if (count === 0) throw new ConflitTransitoireException(`Le stock de "${produit.nom}" a changé entre-temps, réessayez.`);
      } else {
        await tx.stockEmplacement.create({ data: { id, hotelId: params.hotelId, produitId: params.produitId, pointDeVenteId: params.pointDeVenteId, quantite: nouveau } });
      }
      await tx.produit.updateMany({ where: { id: params.produitId, hotelId: params.hotelId }, data: { stockActuel: { increment: delta }, syncVersion: { increment: 1 } } });
      return quantiteAvant;
    }).catch((e: unknown) => {
      // Deux premières entrées simultanées au même emplacement : l'une crée la ligne, l'autre est rejouée.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflitTransitoireException(`Le stock de "${produit.nom}" a changé entre-temps, réessayez.`);
      throw e;
    });
    this.alerterSiSeuilFranchi(params, { nom: produit.nom, stockActuel: new Prisma.Decimal(avant), seuilAlerte: produit.seuilAlerte }, arrondiQuantite(avant + delta), delta);
  }

  /**
   * Remet des articles en stock à l'annulation d'un reçu cafétaria
   * (15/10/2026). Incrément atomique en base (pas de lecture préalable : deux
   * retours simultanés ne s'écrasent pas, et un retour ne peut jamais faire
   * passer le stock sous zéro) + mouvement `RETOUR_VENTE` pour l'audit et
   * l'inventaire. `syncVersion +1` : les téléphones reçoivent le nouveau stock.
   */
  async remettreEnStock(
    client: ClientOuTransaction,
    params: { hotelId: string; produitId: string; quantite: number; motif: string; createdBy: string; pointDeVenteId?: string | null }
  ): Promise<void> {
    if (params.quantite <= 0) return;
    // Lot 2.2 : l'article revient au comptoir qui l'avait vendu (incrément atomique de sa ligne, créée si besoin).
    if (params.pointDeVenteId) {
      const id = idStockEmplacement(params.produitId, params.pointDeVenteId);
      await client.stockEmplacement.upsert({
        where: { id },
        create: { id, hotelId: params.hotelId, produitId: params.produitId, pointDeVenteId: params.pointDeVenteId, quantite: params.quantite },
        update: { quantite: { increment: params.quantite }, syncVersion: { increment: 1 } },
      });
    }
    await client.produit.updateMany({
      where: { id: params.produitId, hotelId: params.hotelId },
      data: { stockActuel: { increment: params.quantite }, syncVersion: { increment: 1 } },
    });
    await client.mouvementStock.create({
      data: {
        hotelId: params.hotelId,
        produitId: params.produitId,
        quantite: params.quantite,
        type: TYPE_RETOUR_VENTE,
        motif: params.motif,
        createdBy: params.createdBy,
        pointDeVenteId: params.pointDeVenteId ?? null,
      },
    });
  }

  /**
   * Mouvement AUTOMATIQUE de l'approvisionnement (lot 2.3) : livraison (ENTREE), envoi et réception (TRANSFERT, quantité signée), manque à
   * l'arrivée (PERTE). Stock de l'emplacement + total, puis la ligne du journal. `pointDeVenteId` null = comptoir principal : une sortie du
   * principal ne peut pas puiser dans le stock rangé ailleurs (on contrôle SA part, pas le total).
   */
  async mouvementAutomatique(
    client: ClientOuTransaction,
    p: {
      hotelId: string;
      produitId: string;
      pointDeVenteId: string | null;
      /** Lot 6.3 : SORTIE_VENTE = consommation d'une fiche technique (matière prise par la cuisine). */
      type: "ENTREE" | "PERTE" | "SORTIE_VENTE" | typeof TYPE_TRANSFERT | typeof TYPE_COMPTAGE;
      quantite: number;
      motif: string;
      createdBy: string;
      autoriserNegatif?: boolean;
      /** Lot 3 : MOISIE / CASSE pour une perte. */
      categorie?: string | null;
      /** Lot 3 : fermeture de journée à laquelle ce mouvement appartient déjà. */
      fermetureId?: string | null;
    }
  ) {
    const delta = p.type === "PERTE" || p.type === "SORTIE_VENTE" ? -Math.abs(p.quantite) : p.type === "ENTREE" ? Math.abs(p.quantite) : p.quantite;
    if (delta === 0) return null;
    if (delta < 0 && p.pointDeVenteId === null && !p.autoriserNegatif) {
      const [produit, autres] = await Promise.all([
        client.produit.findUnique({ where: { id: p.produitId, hotelId: p.hotelId }, select: { nom: true, stockActuel: true } }),
        client.stockEmplacement.findMany({ where: { hotelId: p.hotelId, produitId: p.produitId }, select: { quantite: true } }),
      ]);
      if (!produit) throw new NotFoundException(`Aucun produit trouvé avec l'identifiant ${p.produitId}.`);
      const dispo = stockDuPrincipal(produit.stockActuel.toString(), autres.map((a) => ({ quantite: a.quantite.toString() })));
      if (dispo + delta < 0) throw new ConflictException(`Stock insuffisant pour "${produit.nom}" : ${dispo} en stock, ${Math.abs(delta)} demandé(s).`);
    }
    await this.decrementerStock(client, { hotelId: p.hotelId, produitId: p.produitId, type: "AJUSTEMENT", quantite: delta, pointDeVenteId: p.pointDeVenteId }, undefined, {
      autoriserNegatif: p.autoriserNegatif,
    });
    return client.mouvementStock.create({
      data: {
        hotelId: p.hotelId,
        produitId: p.produitId,
        quantite: p.type === TYPE_TRANSFERT || p.type === TYPE_COMPTAGE ? delta : Math.abs(delta),
        type: p.type,
        motif: p.motif.slice(0, 300),
        createdBy: p.createdBy,
        pointDeVenteId: p.pointDeVenteId,
        categorie: p.categorie ?? null,
        fermetureId: p.fermetureId ?? null,
      },
    });
  }

  /** Défait un décrément (compensation d'une vente dont la ligne n'a pas pu être écrite) : emplacement et total, sans mouvement d'audit. */
  async restaurer(client: ClientOuTransaction, params: { hotelId: string; produitId: string; quantite: number; pointDeVenteId?: string | null }): Promise<void> {
    if (params.pointDeVenteId) {
      await client.stockEmplacement.updateMany({
        where: { id: idStockEmplacement(params.produitId, params.pointDeVenteId), hotelId: params.hotelId },
        data: { quantite: { increment: params.quantite }, syncVersion: { increment: 1 } },
      });
    }
    await client.produit.updateMany({
      where: { id: params.produitId, hotelId: params.hotelId },
      data: { stockActuel: { increment: params.quantite }, syncVersion: { increment: 1 } },
    });
  }

  /**
   * Point UNIQUE par où passe toute variation de stock (ventes cafétaria, synchronisation, écran Stock) :
   * l'alerte part donc quel que soit le chemin. On alerte au FRANCHISSEMENT du seuil (de « au-dessus » à
   * « au seuil ou en dessous », puis à zéro), pas à chaque vente : pas de spam, et réarmée dès qu'un
   * réapprovisionnement remonte le stock au-dessus du seuil.
   */
  private alerterSiSeuilFranchi(
    params: Pick<ParamsMouvement, "hotelId" | "produitId">,
    produit: Pick<Produit, "nom" | "stockActuel"> & Partial<Pick<Produit, "seuilAlerte">>,
    nouveauStock: number,
    delta: number
  ): void {
    if (delta >= 0) return;
    const avant = Number(produit.stockActuel);
    const roles = [Role.CAFETARIA, Role.PATRON];

    if (nouveauStock === 0 && avant > 0) {
      void this.notifications.emettre({ hotelId: params.hotelId, roles, ...messages.stockEpuise({ produit: produit.nom, produitId: params.produitId }) });
      return;
    }
    const seuil = produit.seuilAlerte === undefined ? null : Number(produit.seuilAlerte);
    if (seuil !== null && nouveauStock > 0 && nouveauStock <= seuil && avant > seuil) {
      void this.notifications.emettre({
        hotelId: params.hotelId,
        roles,
        ...messages.stockBas({ produit: produit.nom, stock: nouveauStock, produitId: params.produitId }),
      });
    }
  }

  // ── Inventaire physique ────────────────────────────────────────────────────

  /**
   * Reconstitue le stock théorique à la fin de la période pour chaque produit
   * actif de l'hôtel : part du stockActuel courant puis annule les mouvements
   * postérieurs à dateFin (même algorithme que agregatCafeteria pour stockCloture).
   */
  async preparerInventaire(dateDebut: string, dateFin: string, hotelId: string) {
    const debut = new Date(dateDebut);
    const fin   = new Date(dateFin);
    if (Number.isNaN(debut.getTime()) || Number.isNaN(fin.getTime())) {
      throw new BadRequestException("Les dates de l'inventaire doivent être au format AAAA-MM-JJ.");
    }
    if (fin < debut || fin.getTime() - debut.getTime() > 400 * 24 * 3600 * 1000) {
      throw new BadRequestException("La période d'inventaire est invalide (fin avant début, ou plus de 13 mois).");
    }
    fin.setUTCHours(23, 59, 59, 999);

    const produits = await this.prisma.produit.findMany({
      // Les plats n'ont pas de stock compté (préparés à la commande) : ils
      // n'ont rien à faire dans un inventaire physique.
      where: { hotelId, actif: true, typeProduit: "ARTICLE" },
      select: { id: true, nom: true, categorie: true, prix: true, devise: true, prixAchat: true, stockActuel: true },
      orderBy: [{ categorie: "asc" }, { nom: "asc" }],
    });

    const mouvements = await this.prisma.mouvementStock.findMany({
      where: { hotelId, createdAt: { gte: debut } },
      select: { produitId: true, quantite: true, type: true, createdAt: true },
    });

    return produits.map((p) => {
      const mouvs = mouvements.filter((m) => m.produitId === p.id);
      let apresFin = 0;
      let entrees = 0, sortiesVentes = 0, pertes = 0, ajustements = 0;
      for (const m of mouvs) {
        const q    = Number(m.quantite);
        const signe = m.type === "ENTREE" || m.type === "AJUSTEMENT" || m.type === TYPE_RETOUR_VENTE || m.type === TYPE_TRANSFERT || m.type === TYPE_COMPTAGE ? 1 : -1;
        if (m.createdAt > fin) {
          apresFin += signe * q;
          continue;
        }
        if (m.type === "ENTREE")          entrees       += q;
        else if (m.type === "SORTIE_VENTE") sortiesVentes += q;
        // Retour d'un reçu annulé : la vente n'a pas eu lieu, les ventes nettes baissent.
        else if (m.type === TYPE_RETOUR_VENTE) sortiesVentes -= q;
        else if (m.type === "PERTE")      pertes        += q;
        else                               ajustements  += q;
      }
      const stockTheorique = Number(p.stockActuel) - apresFin;
      return {
        produitId:     p.id,
        nom:           p.nom,
        categorie:     p.categorie,
        prix:          String(p.prix),
        devise:        p.devise,
        prixAchat:     p.prixAchat != null ? String(p.prixAchat) : undefined,
        stockActuel:   String(p.stockActuel),
        stockTheorique,
        entrees,
        sortiesVentes,
        pertes,
        ajustements,
      };
    });
  }

  /** Crée l'inventaire en base, génère le PDF et l'enregistre dans Supabase Storage. */
  async creerInventaire(dto: LancerInventaireDto, createdBy: string, hotelId: string) {
    // Chaque produit compté doit appartenir à CET hôtel : sans ce contrôle, un identifiant de produit d'un autre hôtel
    // serait rattaché à l'inventaire et son nom, sa catégorie et son prix reviendraient dans la réponse et le PDF.
    const idsProduits = [...new Set(dto.items.map((item) => item.produitId))];
    const connus = await this.prisma.produit.count({ where: { hotelId, id: { in: idsProduits } } });
    if (connus !== idsProduits.length) {
      throw new BadRequestException("Un ou plusieurs produits de l'inventaire sont introuvables.");
    }
    const theoriques = await this.preparerInventaire(dto.dateDebut, dto.dateFin, hotelId);
    const mapTheo = new Map(theoriques.map((l) => [l.produitId, l]));

    // 1. Créer l'enregistrement + les items
    const inventaire = await this.prisma.inventairePhysique.create({
      data: {
        hotelId,
        dateDebut:  new Date(dto.dateDebut),
        dateFin:    new Date(dto.dateFin),
        titre:      dto.titre,
        createdBy,
        items: {
          create: dto.items.map((item) => {
            const theo = mapTheo.get(item.produitId)?.stockTheorique ?? 0;
            return {
              produitId:      item.produitId,
              stockTheorique: theo,
              stockPhysique:  item.stockPhysique,
              ecart:          item.stockPhysique - theo,
              note:           item.note,
            };
          }),
        },
      },
      include: { items: { include: { produit: true } } },
    });

    // 2. Branding de l'hôtel (sans logo — aucune dépendance sharp dans ce module)
    const hotel = await this.prisma.hotel.findUniqueOrThrow({
      where: { id: hotelId },
      include: { branding: true },
    });
    const palette  = hotel.branding?.palette as { light?: { navy?: string } } | null;
    const branding: BrandingPdf = {
      nom:       hotel.nom,
      adresse:   hotel.adresse,
      telephone: hotel.telephoneContact,
      logo:      null,
      couleur:   palette?.light?.navy ?? undefined,
    };

    // 3. Générer le PDF
    const lignesPdf = inventaire.items.map((item) => ({
      produit:        item.produit.nom,
      categorie:      item.produit.categorie,
      prix:           String(item.produit.prix),
      devise:         String(item.produit.devise),
      prixAchat:      item.produit.prixAchat != null ? String(item.produit.prixAchat) : null,
      stockTheorique: Number(item.stockTheorique),
      stockPhysique:  Number(item.stockPhysique),
      ecart:          Number(item.ecart),
      note:           item.note,
    }));
    const pdfBuffer = await genererPdfInventaire(
      {
        dateDebut:  dto.dateDebut,
        dateFin:    dto.dateFin,
        titre:      dto.titre,
        createdAt:  inventaire.createdAt.toISOString(),
        createdBy,
        lignes:     lignesPdf,
      },
      branding
    );

    // 4. Upload PDF + mise à jour pdfUrl
    const chemin = `${hotelId}/inventaires/${inventaire.id}.pdf`;
    await this.storage.envoyerRapportPdf(chemin, pdfBuffer);
    const pdfUrl = await this.storage.urlSigneeRapport(chemin, 3600); // 1 heure : le temps de l'ouvrir. Ensuite, /stock/inventaires/:id/pdf en redonne une.

    await this.prisma.inventairePhysique.update({
      where: { id: inventaire.id },
      data: { pdfUrl: chemin }, // on stocke le chemin, pas l'URL signée (elle expire)
    });

    return { ...inventaire, pdfUrl };
  }

  listerInventaires(hotelId: string) {
    return this.prisma.inventairePhysique.findMany({
      take: 200, // Plafond de sécurité : une liste n'est jamais illimitée (déni de service, mémoire).
      where: { hotelId },
      include: { items: { include: { produit: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Retourne une URL signée courte (5 min) pour télécharger le PDF d'un inventaire.
   * Le chemin stocké dans `pdfUrl` est le chemin relatif dans le bucket (pas l'URL complète).
   */
  async urlPdfInventaire(id: string, hotelId: string): Promise<string> {
    const inv = await this.prisma.inventairePhysique.findUnique({ where: { id, hotelId } });
    if (!inv) throw new NotFoundException(`Inventaire ${id} introuvable.`);
    if (!inv.pdfUrl) throw new NotFoundException("Le PDF de cet inventaire n'est pas disponible.");
    return this.storage.urlSigneeRapport(inv.pdfUrl);
  }

  /**
   * Cœur partagé de toute variation de stock : décrémente/incrémente puis
   * enregistre la ligne `MouvementStock`. Utilisé par `create()` ci-dessus
   * (écran Stock, pas un chemin à haute fréquence) ; CafeteriaService
   * n'appelle plus cette méthode directement (voir `decrementerStock`
   * ci-dessus) pour pouvoir paralléliser sa propre écriture.
   */
  async enregistrerMouvement(client: ClientOuTransaction, params: ParamsMouvement, produitDejaCharge?: Pick<Produit, "nom" | "stockActuel">) {
    await this.decrementerStock(client, params, produitDejaCharge);

    return client.mouvementStock.create({
      data: {
        hotelId: params.hotelId,
        produitId: params.produitId,
        quantite: params.quantite,
        type: params.type,
        motif: params.motif,
        createdBy: params.createdBy,
        pointDeVenteId: params.pointDeVenteId ?? null,
        categorie: params.categorie ?? null,
      },
    });
  }
}
