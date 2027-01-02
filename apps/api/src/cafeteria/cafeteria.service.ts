import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Devise, Prisma, PrismaClient, StatutLigne, TypeProduit } from "@hotel-chicago/database";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { StockService } from "../stock/stock.service";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import {
  MESSAGE_COMPTE_ANNULE,
  MESSAGE_COMPTE_DEJA_FERME,
  MESSAGE_CREANCE_PAYEE_ANNULATION,
  emplacementSepare,
  estVendable,
  MESSAGE_MATIERE_NON_VENDUE,
  consommationTheorique,
  emplacementCuisine,
  motifConsommation,
  encoursClient,
  normaliserTelephone,
  raisonRefusAnnulationCompte,
  raisonRefusClientCredit,
  raisonRefusEncaissementCredit,
  raisonRefusFermetureCompte,
  raisonRefusPlafond,
} from "@hotel-chicago/regles";
import { calculerEncaissement } from "../factures/encaissement.util";
import { repartirEnParts } from "./partage.util";
import { OuvrirCompteDto } from "./dto/ouvrir-compte.dto";
import { AjouterSousCompteDto } from "./dto/ajouter-sous-compte.dto";
import { AjouterLigneDto } from "./dto/ajouter-ligne.dto";
import { EncaisserCompteDto } from "./dto/encaisser-compte.dto";
import { FindComptesQueryDto } from "./dto/find-comptes.query.dto";
import { MajStatutLigneDto } from "./dto/maj-statut-ligne.dto";
import { DefinirMenuDuJourDto } from "./dto/definir-menu-du-jour.dto";

const INCLUDE_COMPTE_COMPLET = {
  sousComptes: { include: { lignes: { include: { produit: true } } } },
  ventes: true,
} satisfies Prisma.CompteCafeteriaInclude;

/** Reprises quand deux postes tirent le même numéro de reçu au même instant. */
const ESSAIS_NUMERO_RECU = 5;

export interface OptionsEncaissement {
  /** Numéros des reçus provisoires (TEMP-…) remis au client hors ligne, dans l'ordre des ventes créées. */
  numerosProvisoires?: string[];
  /** Lot 5 : l'encaissement a déjà eu lieu sur l'appareil (le plafond de crédit n'est plus opposé). */
  horsLigne?: boolean;
}

type CompteComplet = Prisma.CompteCafeteriaGetPayload<{ include: typeof INCLUDE_COMPTE_COMPLET }>;
type LigneAvecProduit = CompteComplet["sousComptes"][number]["lignes"][number];

/** Lot 3 : le comptoir d'un reçu = celui des articles réglés (le premier qui en a un) ; null = comptoir principal. */
function pointDesLignes(lignes: readonly { pointDeVenteId?: string | null }[]): string | null {
  return lignes.find((l) => l.pointDeVenteId)?.pointDeVenteId ?? null;
}

@Injectable()
export class CafeteriaService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly stockService: StockService,
    private readonly notifications: NotificationsService
  ) {}

  /**
   * Produits les plus ajoutés aux comptes depuis le début de la journée (fuseau de l'hôtel,
   * Africa/Lubumbashi = UTC+2 sans heure d'été) : l'écran « Ajouter » les met en tête.
   */
  async produitsPopulaires(hotelId: string, maintenant: Date = new Date()): Promise<{ produitId: string; quantite: number }[]> {
    const DECALAGE_MS = 2 * 60 * 60 * 1000;
    const jourMs = 24 * 60 * 60 * 1000;
    const local = maintenant.getTime() + DECALAGE_MS;
    const debut = new Date(local - (local % jourMs) - DECALAGE_MS);
    const lignes = await this.prisma.ligneCommande.groupBy({
      by: ["produitId"],
      where: { hotelId, createdAt: { gte: debut } },
      _sum: { quantite: true },
      orderBy: { _sum: { quantite: "desc" } },
      take: 30,
    });
    return lignes.map((l) => ({ produitId: l.produitId, quantite: Number(l._sum.quantite ?? 0) }));
  }

  findAllComptes(query: FindComptesQueryDto, hotelId: string) {
    return this.prisma.compteCafeteria.findMany({
      take: 500, // Plafond de sécurité : une liste n'est jamais illimitée (déni de service, mémoire).
      where: { hotelId, statut: query.statut },
      include: INCLUDE_COMPTE_COMPLET,
      orderBy: { ouvertLe: "desc" },
    });
  }

  async findOneCompte(id: string, hotelId: string): Promise<CompteComplet> {
    const compte = await this.prisma.compteCafeteria.findUnique({
      where: { id, hotelId },
      include: INCLUDE_COMPTE_COMPLET,
    });
    if (!compte) {
      throw new NotFoundException(`Aucun compte cafétaria trouvé avec l'identifiant ${id}.`);
    }
    return compte;
  }

  /**
   * Retrait d'une commande web : le client présente la référence courte de
   * son ticket (les 8 premiers caractères de l'id du compte, affichés sur la
   * confirmation du site et le ticket PDF). Uniquement les commandes
   * SITE_PUBLIC — un compte de comptoir n'a pas de référence à présenter.
   * Une fois la commande encaissée le compte passe FERME : la référence
   * devient obsolète (409), donc impossible de la réutiliser une deuxième
   * fois pour se faire servir gratuitement.
   */
  async trouverCompteParReference(reference: string, hotelId: string): Promise<CompteComplet> {
    const ref = reference.trim().toLowerCase();
    if (!/^[0-9a-f]{4,32}$/.test(ref)) {
      throw new BadRequestException("Référence invalide — elle se trouve sur le ticket du client (ex. E6A5E231).");
    }
    const correspondants = await this.prisma.compteCafeteria.findMany({
      where: { hotelId, origine: "SITE_PUBLIC", id: { startsWith: ref } },
      include: INCLUDE_COMPTE_COMPLET,
      orderBy: { ouvertLe: "desc" },
      take: 5,
    });
    const ouvert = correspondants.find((c) => c.statut === "OUVERT");
    if (ouvert) return ouvert;
    if (correspondants.length > 0) {
      throw new ConflictException("Cette commande a déjà été réglée et clôturée — la référence n'est plus valable.");
    }
    throw new NotFoundException("Aucune commande web ne correspond à cette référence.");
  }

  ouvrirCompte(dto: OuvrirCompteDto, currentUser: UtilisateurAuthentifie) {
    return this.prisma.compteCafeteria.create({
      data: {
        hotelId: currentUser.hotelId,
        tableOuNom: dto.tableOuNom,
        ouvertPar: currentUser.userId,
        // Une écriture imbriquée n'hérite PAS automatiquement du hotelId du
        // parent (constaté en lisant le SQL généré) : le sous-compte a besoin
        // du sien explicitement.
        sousComptes: { create: [{ hotelId: currentUser.hotelId, nom: dto.nomPremierSousCompte ?? "Personne 1" }] },
      },
      include: { sousComptes: true },
    });
  }

  async ajouterSousCompte(compteId: string, dto: AjouterSousCompteDto, hotelId: string) {
    const compte = await this.findOneCompte(compteId, hotelId);
    this.verifierCompteOuvert(compte);
    return this.prisma.sousCompte.create({ data: { hotelId, compteId, nom: dto.nom } });
  }

  async ajouterLigne(compteId: string, dto: AjouterLigneDto, currentUser: UtilisateurAuthentifie, options: { horsLigne?: boolean } = {}) {
    // Deux lectures indépendantes (aucune n'a besoin du résultat de l'autre) :
    // en parallèle plutôt que l'une après l'autre — chaque aller-retour
    // compte sur une connexion internet lente (voir DECISIONS.md, Phase 6).
    const [compte, produit] = await Promise.all([
      this.findOneCompte(compteId, currentUser.hotelId),
      this.prisma.produit.findUnique({ where: { id: dto.produitId, hotelId: currentUser.hotelId } }),
    ]);
    this.verifierCompteOuvert(compte);

    const sousCompte = compte.sousComptes.find((sc) => sc.id === dto.sousCompteId);
    if (!sousCompte) {
      throw new NotFoundException(`Le sous-compte ${dto.sousCompteId} n'appartient pas au compte ${compteId}.`);
    }
    if (sousCompte.payeLe) {
      throw new ConflictException(`${sousCompte.nom} a déjà réglé sa part : on ne peut plus lui ajouter de consommation.`);
    }

    if (!produit) {
      throw new NotFoundException(`Aucun produit trouvé avec l'identifiant ${dto.produitId}.`);
    }
    if (!produit.actif) {
      throw new ConflictException(`Le produit "${produit.nom}" n'est plus disponible à la vente.`);
    }
    // Lot 6.2 : une matière première (viande, huile…) sert à préparer les plats, elle ne se vend pas.
    if (!estVendable(produit)) throw new BadRequestException(MESSAGE_MATIERE_NON_VENDUE);

    // Pas de `$transaction(async tx => ...)` ici (retiré le 26/09/2026) : le
    // pooler Supabase est coincé en mode "transaction" depuis la panne du
    // mode "session" du 25/09/2026 (voir DECISIONS.md), incompatible avec les
    // transactions interactives Prisma. Le stock est vérifié/décrémenté AVANT
    // toute création (ordre important) : si le stock est insuffisant, on lève
    // avant de créer quoi que ce soit — jamais de ligne de commande orpheline
    // sans mouvement de stock correspondant. `produit` est réutilisé (déjà
    // chargé ci-dessus pour vérifier `actif`) pour épargner une deuxième
    // lecture — chaque aller-retour compte sur une connexion internet lente
    // (service jugé trop lent en conditions réelles, 26/09/2026).
    //
    // Un PLAT n'a pas de stock compté (on cuisine à la commande) : ni contrôle
    // ni décrément ni mouvement d'audit pour lui. Sauf si le patron a limité
    // les portions préparées (`portionsDisponibles`) : décrément conditionnel
    // — le WHERE `gte` garantit de ne jamais passer sous zéro (0 ligne
    // touchée = portions insuffisantes → 400, rien d'écrit).
    const estPlat = produit.typeProduit === TypeProduit.PLAT;
    // Lot 2.2 : un vendeur d'un comptoir autre que le principal vend dans le stock de SON comptoir (null = comptoir principal).
    const emplacement = emplacementSepare(currentUser);
    if (!estPlat) {
      await this.stockService.decrementerStock(
        this.prisma,
        { hotelId: currentUser.hotelId, produitId: dto.produitId, type: "SORTIE_VENTE", quantite: dto.quantite, pointDeVenteId: emplacement },
        produit,
        { autoriserNegatif: options.horsLigne }
      );
    } else if (produit.portionsDisponibles != null) {
      const { count } = await this.prisma.produit.updateMany({
        where: { id: produit.id, hotelId: currentUser.hotelId, portionsDisponibles: { gte: dto.quantite } },
        data: { portionsDisponibles: { decrement: dto.quantite } },
      });
      if (count === 0) {
        throw new ConflictException(
          `Plus assez de portions de "${produit.nom}" pour cette commande (épuisé ou presque).`
        );
      }
    }

    // Une fois le stock validé, le mouvement d'audit (articles seulement) et
    // la ligne de commande sont deux écritures indépendantes (aucune n'a
    // besoin du résultat de l'autre) : envoyées en parallèle plutôt que l'une
    // après l'autre.
    // Si l'une des deux écritures échoue APRÈS le décrément, le stock est remis (compensation) : sans cela une panne entre les deux laissait
    // du stock « vendu » sans ligne ni trace d'audit.
    const annulerDecrement = async () => {
      if (!estPlat) {
        await this.stockService
          .restaurer(this.prisma, { hotelId: currentUser.hotelId, produitId: dto.produitId, quantite: dto.quantite, pointDeVenteId: emplacement })
          .catch(() => undefined);
      } else if (produit.portionsDisponibles != null) {
        await this.prisma.produit
          .update({ where: { id: dto.produitId, hotelId: currentUser.hotelId }, data: { portionsDisponibles: { increment: dto.quantite } } })
          .catch(() => undefined);
      }
    };
    let ecrit: [unknown, Awaited<ReturnType<typeof this.prisma.ligneCommande.create>>];
    try {
      ecrit = await Promise.all([
      estPlat
        ? Promise.resolve(null)
        : this.prisma.mouvementStock.create({
            data: {
              hotelId: currentUser.hotelId,
              produitId: dto.produitId,
              quantite: dto.quantite,
              type: "SORTIE_VENTE",
              motif: `Vente cafétaria — compte "${compte.tableOuNom}"`,
              createdBy: currentUser.userId,
              pointDeVenteId: emplacement,
            },
          }),
      this.prisma.ligneCommande.create({
        data: {
          hotelId: currentUser.hotelId,
          sousCompteId: dto.sousCompteId,
          produitId: dto.produitId,
          quantite: dto.quantite,
          prixUnitaire: produit.prix,
          devise: produit.devise,
          pointDeVenteId: emplacement,
          // Seul un plat entre dans la file de production (quand la cuisine
          // interne est activée) ; un article de comptoir est servi dès la
          // vente — vendre une bière n'encombre pas l'écran du cuisinier.
          statut: estPlat && currentUser.cuisineActivee ? StatutLigne.EN_ATTENTE : StatutLigne.SERVI,
        },
        include: { produit: true },
      }),
    ]) as typeof ecrit;
    } catch (erreur) {
      await annulerDecrement();
      throw erreur;
    }

    // Lot 6.3 : la fiche technique du plat retire sa consommation théorique du stock de la cuisine (négatif permis : la cuisine a
    // cuisiné, l'écart se verra au comptage). Une panne ici ne fait jamais échouer la commande.
    if (estPlat) await this.consommerRecette(currentUser, produit, Number(dto.quantite), 1).catch(() => undefined);
    // Lot 6.1 : un plat qui entre dans la file de la cuisine prévient la cuisine (sans attendre : la vente n'en dépend pas).
    if (ecrit[1].statut === StatutLigne.EN_ATTENTE) {
      void this.notifierCuisine(currentUser, { plat: produit.nom, quantite: Number(dto.quantite), table: compte.tableOuNom, pointDeVenteId: emplacement });
    }
    return ecrit[1];
  }

  /**
   * Lot 6.3 : mouvement de la fiche technique d'un plat — `sens` 1 = la cuisine consomme (commande), -1 = les matières reviennent
   * (compte annulé par erreur). Au premier restaurant actif de l'hôtel, sinon au comptoir principal (emplacementCuisine).
   */
  private async consommerRecette(
    user: UtilisateurAuthentifie,
    plat: { nom: string; recette?: Prisma.JsonValue | null },
    quantite: number,
    sens: 1 | -1,
    client: Prisma.TransactionClient | PrismaClient = this.prisma
  ): Promise<void> {
    const lignes = consommationTheorique(plat.recette, quantite);
    if (lignes.length === 0) return;
    const [hotel, points] = await Promise.all([
      client.hotel.findUnique({ where: { id: user.hotelId }, select: { pointDeVentePrincipalId: true } }),
      client.pointDeVente.findMany({ where: { hotelId: user.hotelId, type: "RESTAURANT", actif: true }, select: { id: true, type: true, ordre: true } }),
    ]);
    const emplacement = emplacementCuisine(points, hotel?.pointDeVentePrincipalId ?? null);
    for (const l of lignes) {
      await this.stockService.mouvementAutomatique(client, {
        hotelId: user.hotelId,
        produitId: l.produitId,
        pointDeVenteId: emplacement,
        type: sens === 1 ? "SORTIE_VENTE" : "ENTREE",
        quantite: l.quantite,
        motif: sens === 1 ? motifConsommation(plat.nom, quantite) : `Annulation : ${motifConsommation(plat.nom, quantite)}`,
        createdBy: user.userId,
        autoriserNegatif: true,
      });
    }
  }

  /** Avertit le restaurant d'une nouvelle commande de plat, avec le comptoir qui commande. Ne lève jamais. */
  private async notifierCuisine(
    user: UtilisateurAuthentifie,
    p: { plat: string; quantite: number; table: string; pointDeVenteId: string | null }
  ): Promise<void> {
    try {
      // Le comptoir du vendeur (le principal s'il n'est affecté nulle part).
      const pointId = p.pointDeVenteId ?? user.pointDeVenteId ?? user.pointDeVentePrincipalId ?? null;
      const point = pointId ? await this.prisma.pointDeVente.findFirst({ where: { id: pointId, hotelId: user.hotelId }, select: { nom: true } }) : null;
      await this.notifications.emettre({
        hotelId: user.hotelId,
        roles: [Role.RESTAURANT],
        ...messages.commandeCuisine({ plat: p.plat, quantite: p.quantite, table: p.table, comptoir: point?.nom ?? null }),
      });
    } catch {
      // Une notification ratée ne fait jamais échouer la commande.
    }
  }

  /** Avertit le comptoir qui a commandé que son plat est prêt (ses vendeurs seulement). Ne lève jamais. */
  private async notifierPlatPret(ligneId: string, hotelId: string): Promise<void> {
    try {
      const ligne = await this.prisma.ligneCommande.findFirst({
        where: { id: ligneId, hotelId },
        select: {
          quantite: true,
          pointDeVenteId: true,
          produit: { select: { nom: true } },
          sousCompte: { select: { compte: { select: { id: true, tableOuNom: true } } } },
          hotel: { select: { pointDeVentePrincipalId: true } },
        },
      });
      if (!ligne) return;
      await this.notifications.emettre({
        hotelId,
        roles: [Role.CAFETARIA],
        pointDeVenteId: ligne.pointDeVenteId ?? ligne.hotel.pointDeVentePrincipalId ?? null,
        cleDedup: `plat-pret:${ligneId}`,
        ...messages.platPret({ plat: ligne.produit.nom, quantite: Number(ligne.quantite), table: ligne.sousCompte.compte.tableOuNom, compteId: ligne.sousCompte.compte.id }),
      });
    } catch {
      // Une notification ratée ne fait jamais échouer le changement de statut.
    }
  }

  async encaisser(compteId: string, dto: EncaisserCompteDto, currentUser: UtilisateurAuthentifie, options: OptionsEncaissement = {}) {
    // Deux postes qui encaissent au même instant peuvent tirer le même numéro de reçu : la contrainte d'unicité refuse
    // l'un des deux ENTIER (la transaction est annulée, aucune part n'est marquée payée) et on repart avec les suivants.
    for (let essai = 1; ; essai++) {
      try {
        return await this.encaisserUneFois(compteId, dto, currentUser, options);
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002" || essai >= ESSAIS_NUMERO_RECU) throw error;
      }
    }
  }

  private async encaisserUneFois(compteId: string, dto: EncaisserCompteDto, currentUser: UtilisateurAuthentifie, options: OptionsEncaissement) {
    const compteComplet = await this.findOneCompte(compteId, currentUser.hotelId);
    this.verifierCompteOuvert(compteComplet);

    // Une personne qui a déjà réglé SA part (encaissement individuel) n'est plus à encaisser :
    // GROUPE / PAR_SOUS_COMPTE / PARTAGE_EGAL ne portent que sur ce qui reste dû.
    const compte = { ...compteComplet, sousComptes: compteComplet.sousComptes.filter((sc) => !sc.payeLe) };
    const toutesLesLignes = compte.sousComptes.flatMap((sc) => sc.lignes);
    if (toutesLesLignes.length === 0) {
      throw new BadRequestException("Impossible d'encaisser un compte sans aucune ligne de commande à régler.");
    }

    let personne: (typeof compte.sousComptes)[number] | undefined;
    if (dto.mode === "UNE_PERSONNE") {
      if (!dto.sousCompteId) throw new BadRequestException("sousCompteId est obligatoire pour un encaissement UNE_PERSONNE.");
      personne = compte.sousComptes.find((sc) => sc.id === dto.sousCompteId);
      if (!personne) {
        const dejaPayee = compteComplet.sousComptes.find((sc) => sc.id === dto.sousCompteId)?.payeLe;
        if (dejaPayee) throw new ConflictException("Cette personne a déjà réglé sa part.");
        throw new NotFoundException(`Le sous-compte ${dto.sousCompteId} n'appartient pas au compte ${compteId}.`);
      }
      if (personne.lignes.length === 0) {
        throw new BadRequestException(`${personne.nom} n'a aucune consommation à régler.`);
      }
    }

    if (dto.modePaiement === "FACTURE_CHAMBRE" && !dto.reservationLieeId) {
      throw new BadRequestException("reservationLieeId est obligatoire pour un règlement FACTURE_CHAMBRE.");
    }
    if (dto.reservationLieeId) {
      const reservation = await this.prisma.reservation.findUnique({
        where: { id: dto.reservationLieeId, hotelId: currentUser.hotelId },
        include: { facture: { select: { id: true } } },
      });
      if (!reservation) {
        throw new NotFoundException(`Aucune réservation trouvée avec l'identifiant ${dto.reservationLieeId}.`);
      }
      // Rattacher une consommation à un séjour déjà facturé, annulé ou terminé ne serait jamais refacturé : argent perdu.
      if (dto.modePaiement === "FACTURE_CHAMBRE" && (reservation.statut !== "EN_COURS" || reservation.facture)) {
        throw new ConflictException("Le règlement FACTURE_CHAMBRE exige un séjour en cours qui n'a pas encore été facturé.");
      }
    }

    const paiementCroiseDemande = dto.deviseRegleeParClient !== undefined || dto.montantRegleParClient !== undefined;
    if (paiementCroiseDemande && dto.mode !== "GROUPE" && dto.mode !== "UNE_PERSONNE") {
      throw new BadRequestException(
        "Le paiement croisé n'est calculé que pour les modes d'encaissement GROUPE et UNE_PERSONNE dans cette version. " +
          "Encaissez chaque vente séparément pour PAR_SOUS_COMPTE ou PARTAGE_EGAL."
      );
    }

    if (dto.mode === "PARTAGE_EGAL" && !dto.nombrePersonnes) {
      throw new BadRequestException("nombrePersonnes est obligatoire pour un encaissement PARTAGE_EGAL.");
    }

    const { hotelId, userId } = currentUser;

    // Lot 5 : vente à crédit — client obligatoire ; plafond du comptoir (pas opposé à une vente déjà faite sans connexion).
    const credit = dto.modePaiement === "CREDIT";
    let clientExistant: { id: string } | null = null;
    // Le comptoir de la créance : toujours un vrai point (le principal si les articles n'en portent pas), pour que son vendeur la voie.
    let pointCredit: string | null = null;
    if (credit) {
      const refus = raisonRefusEncaissementCredit(dto) ?? raisonRefusClientCredit(dto.credit);
      if (refus) throw new BadRequestException(refus);
      clientExistant = await this.prisma.clientCredit.findUnique({ where: { hotelId_telephone: { hotelId, telephone: normaliserTelephone(dto.credit!.telephone) } }, select: { id: true } });
      const lignesReglees = personne ? personne.lignes : toutesLesLignes;
      const pointId = pointDesLignes(lignesReglees) ?? (await this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { pointDeVentePrincipalId: true } }))?.pointDeVentePrincipalId ?? null;
      pointCredit = pointId;
      if (!options.horsLigne) {
        const { usd, cdf } = this.sommerParDevise(lignesReglees);
        const point = pointId ? await this.prisma.pointDeVente.findFirst({ where: { id: pointId, hotelId }, select: { plafondCreditUSD: true, plafondCreditCDF: true } }) : null;
        if (point && clientExistant && (point.plafondCreditUSD !== null || point.plafondCreditCDF !== null)) {
          const ouvertes = await this.prisma.creance.findMany({ where: { hotelId, clientId: clientExistant.id, statut: "OUVERTE" } });
          const lues = ouvertes.map((c) => ({ statut: c.statut, clientId: c.clientId, montantUSD: c.montantUSD.toString(), montantCDF: c.montantCDF.toString(), payeUSD: c.payeUSD.toString(), payeCDF: c.payeCDF.toString() }));
          const depasse = raisonRefusPlafond(encoursClient(lues, clientExistant.id), { USD: usd, CDF: cdf }, { plafondCreditUSD: point.plafondCreditUSD?.toString(), plafondCreditCDF: point.plafondCreditCDF?.toString() });
          if (depasse) throw new BadRequestException(depasse);
        } else if (point && !clientExistant) {
          const depasse = raisonRefusPlafond({ USD: 0, CDF: 0 }, { USD: usd, CDF: cdf }, { plafondCreditUSD: point.plafondCreditUSD?.toString(), plafondCreditCDF: point.plafondCreditCDF?.toString() });
          if (depasse) throw new BadRequestException(depasse);
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      // Les personnes réglées par cet encaissement : une seule (UNE_PERSONNE) ou toutes celles qui ont des lignes.
      const reglees = personne ? [personne] : compte.sousComptes.filter((sc) => sc.lignes.length > 0);
      // Même compare-and-swap que pour le compte, au niveau de la personne : deux postes qui encaissent
      // la même personne en même temps ne génèrent pas deux reçus.
      const maintenant = new Date();
      for (const sc of reglees) {
        const marque = await tx.sousCompte.updateMany({
          where: { id: sc.id, hotelId, payeLe: null },
          data: { payeLe: maintenant, syncVersion: { increment: 1 } },
        });
        if (marque.count === 0) {
          throw new ConflictException(`${sc.nom} a déjà réglé sa part — probablement encaissée entre-temps depuis un autre poste.`);
        }
      }

      // Le compte se ferme quand plus personne n'a de consommation à régler (compare-and-swap atomique : ferme
      // le compte SEULEMENT s'il est encore OUVERT, dans la même transaction que la création des ventes —
      // deux appels concurrents à /encaisser passeraient sinon la vérification faite AVANT la transaction
      // et généreraient des ventes en double ; trouvé en testant contre la vraie base).
      const idsRegles = new Set(reglees.map((sc) => sc.id));
      const resteADevoir = compte.sousComptes.some((sc) => sc.lignes.length > 0 && !idsRegles.has(sc.id));
      // « Il paie et il reste » (gardeOuvert) : la part est réglée mais la table reste ouverte pour la suite.
      if (!resteADevoir && !dto.gardeOuvert) {
        const fermeture = await tx.compteCafeteria.updateMany({
          where: { id: compteId, hotelId, statut: "OUVERT" },
          data: { statut: "FERME", fermeLe: maintenant, syncVersion: { increment: 1 } },
        });
        if (fermeture.count === 0) {
          throw new ConflictException(
            "Ce compte cafétaria est déjà fermé (encaissé) — probablement encaissé entre-temps depuis un autre poste."
          );
        }
      }

      // Chaque ligne réglée est rattachée au reçu qui la couvre (15/10/2026) :
      // c'est ce qui permet de remettre les articles en stock si le reçu est
      // annulé. PARTAGE_EGAL : toutes les lignes vont au premier reçu du lot.
      let ventes: Awaited<ReturnType<typeof this.creerVenteGroupe>>[];
      const rattachements: { venteId: string; lignes: { id: string }[] }[] = [];
      switch (dto.mode) {
        case "GROUPE":
          ventes = [await this.creerVenteGroupe(tx, compte, toutesLesLignes, dto, hotelId, userId, undefined, options.numerosProvisoires?.[0])];
          rattachements.push({ venteId: ventes[0].id, lignes: toutesLesLignes });
          break;
        case "UNE_PERSONNE":
          ventes = [await this.creerVenteGroupe(tx, compte, personne!.lignes, dto, hotelId, userId, personne!.id, options.numerosProvisoires?.[0])];
          rattachements.push({ venteId: ventes[0].id, lignes: personne!.lignes });
          break;
        case "PAR_SOUS_COMPTE": {
          ventes = await this.creerVentesParSousCompte(tx, compte, dto, hotelId, userId, options.numerosProvisoires);
          // Même filtre et même ordre que creerVentesParSousCompte : un reçu par personne.
          const personnes = compte.sousComptes.filter((sc) => sc.lignes.length > 0);
          personnes.forEach((sc, i) => ventes[i] && rattachements.push({ venteId: ventes[i].id, lignes: sc.lignes }));
          break;
        }
        case "PARTAGE_EGAL":
          if (!dto.nombrePersonnes) {
            throw new BadRequestException("nombrePersonnes est obligatoire pour un encaissement PARTAGE_EGAL.");
          }
          ventes = await this.creerVentesPartageEgal(tx, compte, toutesLesLignes, dto, dto.nombrePersonnes, hotelId, userId, options.numerosProvisoires);
          rattachements.push({ venteId: ventes[0].id, lignes: toutesLesLignes });
          break;
        default:
          throw new BadRequestException(`Mode d'encaissement inconnu : ${dto.mode}.`);
      }
      for (const { venteId, lignes } of rattachements) {
        if (lignes.length === 0) continue;
        await tx.ligneCommande.updateMany({
          where: { id: { in: lignes.map((l) => l.id) }, hotelId },
          data: { venteId },
        });
      }
      // Lot 5 : la créance naît avec le reçu, dans la même transaction (fiche du client créée ou mise à jour).
      if (credit) {
        const v = ventes[0];
        const telephone = normaliserTelephone(dto.credit!.telephone);
        const nom = dto.credit!.nom.trim().slice(0, 120);
        const client = await tx.clientCredit.upsert({
          where: { hotelId_telephone: { hotelId, telephone } },
          create: { hotelId, nom, telephone },
          update: {},
        });
        const libre = dto.creanceId ? !(await tx.creance.findUnique({ where: { id: dto.creanceId }, select: { id: true } })) : false;
        await tx.creance.create({
          data: {
            ...(libre ? { id: dto.creanceId } : {}),
            hotelId, clientId: client.id, clientNom: client.nom, clientTelephone: client.telephone,
            origine: "VENTE", venteId: v.id, numeroRecu: v.numeroRecu, pointDeVenteId: v.pointDeVenteId ?? pointCredit,
            libelle: `Reçu ${v.numeroRecu} — ${compte.tableOuNom}`,
            montantUSD: v.montantTotalUSD, montantCDF: v.montantTotalCDF,
            accordeeParId: userId, accordeeParNom: currentUser.nom,
            historique: [{ action: "ACCORDEE", par: currentUser.nom, le: maintenant.toISOString() }],
          },
        });
      }
      return ventes;
    });
  }

  /**
   * Annule un reçu. `remettreEnStock` (vrai par défaut, case cochée dans
   * l'écran — 15/10/2026) : les articles rattachés au reçu reviennent en
   * stock (mouvement RETOUR_VENTE) et les plats retrouvent leurs portions.
   * Le patron décoche quand les articles ont été consommés ou cassés.
   */
  async annulerVente(id: string, motif: string, hotelId: string, par?: UtilisateurAuthentifie, remettreEnStock = true) {
    const vente = await this.prisma.venteCafeteria.findUnique({ where: { id, hotelId } });
    if (!vente) {
      throw new NotFoundException(`Aucune vente trouvée avec l'identifiant ${id}.`);
    }
    if (vente.annuleLe) {
      throw new ConflictException("Cette vente est déjà annulée.");
    }
    // Lot 5 : un reçu à crédit dont le client a déjà payé une partie ne s'annule plus.
    const creance = vente.modePaiement === "CREDIT" ? await this.prisma.creance.findFirst({ where: { hotelId, venteId: id } }) : null;
    if (creance && (Number(creance.payeUSD) > 0 || Number(creance.payeCDF) > 0)) throw new ConflictException(MESSAGE_CREANCE_PAYEE_ANNULATION);
    // Compare-and-swap : deux annulations simultanées ne remettent pas deux fois le stock.
    const { count } = await this.prisma.venteCafeteria.updateMany({
      where: { id, hotelId, annuleLe: null },
      data: { annuleLe: new Date(), motifAnnulation: motif, syncVersion: { increment: 1 } },
    });
    if (count === 0) {
      throw new ConflictException("Cette vente est déjà annulée.");
    }
    const annulee = await this.prisma.venteCafeteria.findUniqueOrThrow({ where: { id, hotelId } });
    if (creance) {
      await this.prisma.creance.updateMany({
        where: { id: creance.id, hotelId, statut: "OUVERTE" },
        data: {
          statut: "ANNULEE",
          historique: [...(Array.isArray(creance.historique) ? (creance.historique as Prisma.InputJsonValue[]) : []), { action: "ANNULEE", par: par?.nom ?? "", le: new Date().toISOString(), motif }],
          syncVersion: { increment: 1 },
        },
      });
    }
    const retour = remettreEnStock
      ? await this.remettreArticlesEnStock(vente, hotelId, par?.userId ?? vente.createdBy)
      : { articlesRemisEnStock: [], infoStock: "Articles laissés hors stock (case décochée)." };
    // Seul le patron peut annuler une vente encaissée (matrice 9.3) : il est alors l'auteur, et n'a rien à apprendre de sa propre action.
    if (par?.role !== Role.PATRON) {
      void this.notifications.emettre({
        hotelId,
        roles: [Role.PATRON],
        ...messages.recuAnnule({ numeroRecu: vente.numeroRecu, motif, par: par?.nom }),
      });
    }
    return { ...annulee, ...retour };
  }

  /** Articles du reçu annulé → stock (ARTICLE) ou portions (PLAT). PARTAGE_EGAL :
   * seulement à l'annulation de la dernière part du lot. Reçu d'avant le
   * 15/10/2026 (aucune ligne rattachée) : rien à remettre automatiquement. */
  private async remettreArticlesEnStock(
    vente: { id: string; numeroRecu: string; lotEncaissement: string | null },
    hotelId: string,
    auteur: string
  ): Promise<{ articlesRemisEnStock: { nom: string; quantite: number }[]; infoStock: string | null }> {
    let venteDesLignes = vente.id;
    if (vente.lotEncaissement) {
      const partsRestantes = await this.prisma.venteCafeteria.count({
        where: { hotelId, lotEncaissement: vente.lotEncaissement, annuleLe: null },
      });
      if (partsRestantes > 0) {
        return {
          articlesRemisEnStock: [],
          infoStock: `Partage en ${partsRestantes + 1} parts : les articles reviendront en stock à l'annulation de la dernière part (${partsRestantes} restante${partsRestantes > 1 ? "s" : ""}).`,
        };
      }
      const premiere = await this.prisma.venteCafeteria.findFirst({
        where: { hotelId, lotEncaissement: vente.lotEncaissement },
        orderBy: { numeroRecu: "asc" },
        select: { id: true },
      });
      if (premiere) venteDesLignes = premiere.id;
    }

    const lignes = await this.prisma.ligneCommande.findMany({
      where: { hotelId, venteId: venteDesLignes },
      include: { produit: true },
    });
    if (lignes.length === 0) {
      return {
        articlesRemisEnStock: [],
        infoStock: "Articles non rattachés à ce reçu (vente antérieure au 15/10/2026) : remettez-les en stock depuis l'écran Stock.",
      };
    }

    // Par produit ET par comptoir (lot 2.2) : chaque article revient au comptoir qui l'a vendu.
    const parProduit = new Map<string, { produitId: string; pointDeVenteId: string | null; nom: string; quantite: number; type: string; portions: number | null }>();
    for (const ligne of lignes) {
      const cle = `${ligne.produitId}|${ligne.pointDeVenteId ?? ""}`;
      const courant = parProduit.get(cle) ?? {
        produitId: ligne.produitId,
        pointDeVenteId: ligne.pointDeVenteId ?? null,
        nom: ligne.produit.nom,
        quantite: 0,
        type: ligne.produit.typeProduit,
        portions: ligne.produit.portionsDisponibles,
      };
      courant.quantite += Number(ligne.quantite);
      parProduit.set(cle, courant);
    }

    const remis: { nom: string; quantite: number }[] = [];
    for (const p of parProduit.values()) {
      const produitId = p.produitId;
      if (p.type === TypeProduit.PLAT) {
        // Plat « cuisiné à la commande » (portions illimitées) : rien à remettre.
        if (p.portions == null) continue;
        await this.prisma.produit.updateMany({
          where: { id: produitId, hotelId },
          data: { portionsDisponibles: { increment: p.quantite }, syncVersion: { increment: 1 } },
        });
      } else {
        await this.stockService.remettreEnStock(this.prisma, {
          hotelId,
          produitId,
          quantite: p.quantite,
          motif: `Annulation reçu ${vente.numeroRecu}`,
          createdBy: auteur,
          pointDeVenteId: p.pointDeVenteId,
        });
      }
      remis.push({ nom: p.nom, quantite: p.quantite });
    }
    return { articlesRemisEnStock: remis, infoStock: null };
  }

  /**
   * « Terminer la table » (11/11/2026) : le client a payé une partie (encaissement « il reste ») puis s'en va sans commander d'autre. Ferme le
   * compte s'il ne reste rien à régler (voir raisonRefusFermetureCompte). Compare-and-swap OUVERT → FERME : un double clic ou deux postes ne
   * le ferment qu'une fois.
   */
  async fermerCompte(compteId: string, currentUser: UtilisateurAuthentifie) {
    const compte = await this.findOneCompte(compteId, currentUser.hotelId);
    const refus = raisonRefusFermetureCompte(compte);
    if (refus) throw new ConflictException(refus);
    const { count } = await this.prisma.compteCafeteria.updateMany({
      where: { id: compteId, hotelId: currentUser.hotelId, statut: "OUVERT" },
      data: { statut: "FERME", fermeLe: new Date(), syncVersion: { increment: 1 } },
    });
    if (count === 0) throw new ConflictException(MESSAGE_COMPTE_DEJA_FERME);
    return this.findOneCompte(compteId, currentUser.hotelId);
  }

  /**
   * Annule un compte créé par erreur (19/10/2026) — seulement si RIEN n'y est encaissé (aucune part payée, aucun reçu valide) :
   * sinon il faut annuler le reçu (annulerVente). Jamais d'effacement : le compte passe ANNULE (trace : qui, quand, motif) et
   * disparaît des comptes ouverts ; ses articles ARTICLE retournent en stock et les portions des PLATS sont rendues. Compare-and-swap
   * OUVERT → ANNULE dans la transaction : deux postes ou un double clic ne rendent jamais deux fois le stock. Le patron est prévenu
   * quand c'est un employé qui annule (comme pour un reçu annulé).
   */
  async annulerCompte(compteId: string, currentUser: UtilisateurAuthentifie, motif?: string | null) {
    const compte = await this.findOneCompte(compteId, currentUser.hotelId);
    const refus = raisonRefusAnnulationCompte(compte);
    if (refus) throw new ConflictException(refus);
    const raison = motif?.trim() || null;

    // Par produit ET par comptoir (lot 2.2) : chaque article revient au comptoir qui l'a vendu.
    const parProduit = new Map<string, { produitId: string; pointDeVenteId: string | null; nom: string; quantite: number; type: string; portions: number | null; recette: Prisma.JsonValue | null }>();
    for (const ligne of compte.sousComptes.flatMap((sc) => sc.lignes)) {
      const cle = `${ligne.produitId}|${ligne.pointDeVenteId ?? ""}`;
      const courant = parProduit.get(cle) ?? {
        produitId: ligne.produitId,
        pointDeVenteId: ligne.pointDeVenteId ?? null,
        nom: ligne.produit.nom,
        quantite: 0,
        type: ligne.produit.typeProduit,
        portions: ligne.produit.portionsDisponibles,
        recette: ligne.produit.recette ?? null,
      };
      courant.quantite += Number(ligne.quantite);
      parProduit.set(cle, courant);
    }

    const annule = await this.prisma.$transaction(
      async (tx) => {
        const { count } = await tx.compteCafeteria.updateMany({
          where: { id: compteId, hotelId: currentUser.hotelId, statut: "OUVERT" },
          data: { statut: "ANNULE", annuleLe: new Date(), annulePar: currentUser.userId, motifAnnulation: raison, syncVersion: { increment: 1 } },
        });
        if (count === 0) throw new ConflictException(MESSAGE_COMPTE_ANNULE);
        for (const p of parProduit.values()) {
          const produitId = p.produitId;
          if (p.type === TypeProduit.PLAT) {
            // Lot 6.3 : compte créé par erreur — les matières de la fiche technique reviennent à la cuisine (fiche actuelle du plat).
            await this.consommerRecette(currentUser, { nom: p.nom, recette: p.recette }, p.quantite, -1, tx);
            // Plat « cuisiné à la commande » (portions illimitées) : rien à rendre.
            if (p.portions == null) continue;
            await tx.produit.updateMany({ where: { id: produitId, hotelId: currentUser.hotelId }, data: { portionsDisponibles: { increment: p.quantite }, syncVersion: { increment: 1 } } });
          } else {
            await this.stockService.remettreEnStock(tx, {
              hotelId: currentUser.hotelId,
              produitId,
              quantite: p.quantite,
              motif: `Annulation du compte « ${compte.tableOuNom} »`,
              createdBy: currentUser.userId,
              pointDeVenteId: p.pointDeVenteId,
            });
          }
        }
        return tx.compteCafeteria.findUniqueOrThrow({ where: { id: compteId }, include: INCLUDE_COMPTE_COMPLET });
      },
      { timeout: 30_000, maxWait: 10_000 }
    );

    const articles = [...parProduit.values()].reduce((n, p) => n + p.quantite, 0);
    if (currentUser.role !== Role.PATRON) {
      void this.notifications.emettre({
        hotelId: currentUser.hotelId,
        roles: [Role.PATRON],
        ...messages.compteCafeteriaAnnule({ tableOuNom: compte.tableOuNom, par: currentUser.nom, motif: raison, articles }),
      });
    }
    return { ...annule, articlesRemisEnStock: [...parProduit.values()].map((p) => ({ nom: p.nom, quantite: p.quantite })) };
  }

  findAllVentes(hotelId: string, reservationLieeId?: string) {
    return this.prisma.venteCafeteria.findMany({
      take: 500, // Plafond de sécurité : une liste n'est jamais illimitée (déni de service, mémoire).
      where: { hotelId, reservationLieeId },
      orderBy: { createdAt: "desc" },
    });
  }

  // ---------------------------------------------------------------------
  // Privé
  // ---------------------------------------------------------------------

  private verifierCompteOuvert(compte: { statut: string }) {
    if (compte.statut === "ANNULE") throw new ConflictException(MESSAGE_COMPTE_ANNULE);
    if (compte.statut !== "OUVERT") {
      throw new ConflictException("Ce compte cafétaria est déjà fermé (encaissé).");
    }
  }

  private sommerParDevise(lignes: LigneAvecProduit[]) {
    return lignes.reduce(
      (acc, ligne) => {
        const montant = Number(ligne.quantite) * Number(ligne.prixUnitaire);
        if (ligne.devise === Devise.USD) acc.usd += montant;
        else acc.cdf += montant;
        return acc;
      },
      { usd: 0, cdf: 0 }
    );
  }

  /**
   * CAF-YYYYMMDD-#### (section 11.3). Basé sur le PLUS GRAND numéro déjà
   * utilisé aujourd'hui, jamais sur un COUNT() de lignes : un `count()` (la
   * première version de cette méthode) suppose une séquence sans trou, ce qui
   * est faux dès qu'un trou existe déjà (trouvé en testant PARTAGE_EGAL contre
   * la vraie base : un bug de comptage antérieur avait laissé les numéros
   * 0001, 0002, 0003, 0005, 0007 avec des trous en 0004/0006 — `count()`
   * valait 5, produisait ensuite "0006" PUIS "0007", qui existait déjà →
   * violation de contrainte unique au lieu d'un numéro libre). Chercher le
   * MAX existant reste correct même en présence de trous. Numéroté par hôtel
   * (Phase 2) : `numeroRecu` n'est plus unique que combiné à `hotelId`.
   */
  private async genererNumeroRecu(tx: Prisma.TransactionClient, hotelId: string): Promise<string> {
    const aaaammjj = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const prefixe = `CAF-${aaaammjj}-`;
    const dernier = await tx.venteCafeteria.findFirst({
      where: { hotelId, numeroRecu: { startsWith: prefixe } },
      orderBy: { numeroRecu: "desc" },
      select: { numeroRecu: true },
    });
    const dernierNumero = dernier ? parseInt(dernier.numeroRecu.slice(prefixe.length), 10) : 0;
    return `${prefixe}${String(dernierNumero + 1).padStart(4, "0")}`;
  }

  private async creerVenteGroupe(
    tx: Prisma.TransactionClient,
    compte: { id: string },
    lignes: LigneAvecProduit[],
    dto: EncaisserCompteDto,
    hotelId: string,
    createdBy: string,
    sousCompteId?: string,
    numeroProvisoire?: string
  ) {
    const { usd, cdf } = this.sommerParDevise(lignes);

    if (usd > 0 && cdf > 0 && (dto.deviseRegleeParClient !== undefined || dto.montantRegleParClient !== undefined)) {
      throw new BadRequestException(
        "Ce compte mélange des articles en USD et en CDF : le paiement croisé automatique n'est pas " +
          "supporté pour un total mixte (section 9.4). Réglez en espèces classiques ou par mobile money."
      );
    }

    const deviseDue: Devise = usd > 0 ? Devise.USD : Devise.CDF;
    const dernierTaux = await tx.tauxChange.findFirst({ where: { hotelId }, orderBy: { createdAt: "desc" } });

    const encaissement = calculerEncaissement({
      montantDu: usd > 0 ? usd : cdf,
      deviseDue,
      deviseRegleeParClient: dto.deviseRegleeParClient,
      montantRegleParClient: dto.montantRegleParClient,
      deviseRenduChoisie: dto.deviseRenduChoisie,
      cdfParUsd: dernierTaux ? Number(dernierTaux.cdfParUsd) : undefined,
    });

    return tx.venteCafeteria.create({
      data: {
        hotelId,
        compteId: compte.id,
        sousCompteId,
        montantTotalUSD: usd,
        montantTotalCDF: cdf,
        modePaiement: dto.modePaiement,
        deviseRegleeParClient: dto.deviseRegleeParClient,
        montantRegleParClient: dto.montantRegleParClient,
        tauxChangeApplique: encaissement.tauxChangeApplique,
        deviseMonnaieRendue: encaissement.deviseMonnaieRendue,
        montantMonnaieRendue: encaissement.montantMonnaieRendue,
        reservationLieeId: dto.reservationLieeId,
        createdBy,
        pointDeVenteId: pointDesLignes(lignes),
        numeroRecu: await this.genererNumeroRecu(tx, hotelId),
        numeroProvisoire,
      },
    });
  }

  private async creerVentesParSousCompte(
    tx: Prisma.TransactionClient,
    compte: CompteComplet,
    dto: EncaisserCompteDto,
    hotelId: string,
    createdBy: string,
    numerosProvisoires?: string[]
  ) {
    const sousComptesAvecLignes = compte.sousComptes.filter((sc) => sc.lignes.length > 0);
    const ventes = [];
    for (let i = 0; i < sousComptesAvecLignes.length; i++) {
      const { usd, cdf } = this.sommerParDevise(sousComptesAvecLignes[i].lignes);
      ventes.push(
        await tx.venteCafeteria.create({
          data: {
            hotelId,
            compteId: compte.id,
            montantTotalUSD: usd,
            montantTotalCDF: cdf,
            modePaiement: dto.modePaiement,
            reservationLieeId: dto.reservationLieeId,
            createdBy,
            pointDeVenteId: pointDesLignes(sousComptesAvecLignes[i].lignes),
            numeroRecu: await this.genererNumeroRecu(tx, hotelId),
            numeroProvisoire: numerosProvisoires?.[i],
          },
        })
      );
    }
    return ventes;
  }

  private async creerVentesPartageEgal(
    tx: Prisma.TransactionClient,
    compte: { id: string },
    lignes: LigneAvecProduit[],
    dto: EncaisserCompteDto,
    n: number,
    hotelId: string,
    createdBy: string,
    numerosProvisoires?: string[]
  ) {
    const { usd, cdf } = this.sommerParDevise(lignes);
    const partsUSD = repartirEnParts(usd, 2, n);
    const partsCDF = repartirEnParts(cdf, 0, n);
    // Toutes les parts d'un même partage : le stock ne revient qu'à
    // l'annulation de la dernière (voir annulerVente).
    const lotEncaissement = crypto.randomUUID();

    const ventes = [];
    for (let i = 0; i < n; i++) {
      ventes.push(
        await tx.venteCafeteria.create({
          data: {
            hotelId,
            compteId: compte.id,
            montantTotalUSD: partsUSD[i],
            montantTotalCDF: partsCDF[i],
            modePaiement: dto.modePaiement,
            reservationLieeId: dto.reservationLieeId,
            lotEncaissement,
            createdBy,
            pointDeVenteId: pointDesLignes(lignes),
            numeroRecu: await this.genererNumeroRecu(tx, hotelId),
            numeroProvisoire: numerosProvisoires?.[i],
          },
        })
      );
    }
    return ventes;
  }

  // ---------------------------------------------------------------------------
  // Statut de ligne (cycle de vie cuisine)
  // ---------------------------------------------------------------------------

  /**
   * Met à jour le statut d'une ligne de commande.
   * Règles : EN_ATTENTE → EN_PREPARATION → PRET → SERVI (ordre croissant obligatoire).
   * Horodate automatiquement `prisEnChargeA` et `pretA`.
   */
  async majStatutLigne(ligneId: string, dto: MajStatutLigneDto, hotelId: string) {
    const ligne = await this.prisma.ligneCommande.findUnique({ where: { id: ligneId, hotelId } });
    if (!ligne) throw new NotFoundException(`Ligne de commande introuvable.`);

    const ordre: StatutLigne[] = [StatutLigne.EN_ATTENTE, StatutLigne.EN_PREPARATION, StatutLigne.PRET, StatutLigne.SERVI];
    const actuel = ordre.indexOf(ligne.statut as StatutLigne);
    const prochain = ordre.indexOf(dto.statut as unknown as StatutLigne);
    if (prochain <= actuel) {
      throw new BadRequestException(`Impossible de passer de « ${ligne.statut} » à « ${dto.statut} » : l'ordre doit être croissant.`);
    }

    const maj = await this.prisma.ligneCommande.update({
      where: { id: ligneId },
      data: {
        statut: dto.statut as unknown as StatutLigne,
        prisEnChargeA: dto.statut === "EN_PREPARATION" ? new Date() : undefined,
        pretA:         dto.statut === "PRET"           ? new Date() : undefined,
        syncVersion:   { increment: 1 },
      },
      include: { produit: true },
    });
    // Lot 6.1 : « Prêt » prévient le comptoir qui a commandé.
    if (maj.statut === StatutLigne.PRET) void this.notifierPlatPret(ligneId, hotelId);
    return maj;
  }

  /**
   * Lignes actives pour l'écran de cuisine : EN_ATTENTE et EN_PREPARATION,
   * groupées par compte, triées du plus ancien au plus récent. Renvoie une
   * liste vide si l'hôtel n'a pas activé le suivi cuisine (vente au comptoir).
   */
  async lignesPourCuisine(currentUser: UtilisateurAuthentifie) {
    if (!currentUser.cuisineActivee) return [];
    const { hotelId } = currentUser;
    const lignes = await this.prisma.ligneCommande.findMany({
      where: {
        hotelId,
        statut: { in: [StatutLigne.EN_ATTENTE, StatutLigne.EN_PREPARATION] },
        sousCompte: { payeLe: null, compte: { statut: "OUVERT" } },
      },
      include: {
        produit: true,
        sousCompte: {
          include: { compte: { select: { id: true, tableOuNom: true, ouvertLe: true, origine: true } } },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    const parCompte = new Map<string, {
      compteId: string;
      tableOuNom: string;
      ouvertLe: Date;
      /** Lot 6.1 : comptoir qui a commandé (null = comptoir principal) et origine (« SITE_PUBLIC » = commande du site). */
      pointDeVenteId: string | null;
      origine: string | null;
      lignes: typeof lignes;
    }>();

    for (const ligne of lignes) {
      const { compte } = ligne.sousCompte;
      if (!parCompte.has(compte.id)) {
        parCompte.set(compte.id, {
          compteId: compte.id, tableOuNom: compte.tableOuNom, ouvertLe: compte.ouvertLe,
          pointDeVenteId: ligne.pointDeVenteId ?? null, origine: compte.origine ?? null, lignes: [],
        });
      }
      parCompte.get(compte.id)!.lignes.push(ligne);
    }

    return Array.from(parCompte.values());
  }

  // ---------------------------------------------------------------------------
  // Menu du jour
  // ---------------------------------------------------------------------------

  /** Retourne le menu du jour actif pour la date en cours (fuseau Africa/Lubumbashi). */
  async menuDuJour(hotelId: string) {
    const dateLocale = this.dateLocaleAujourdhui();
    return this.prisma.menuDuJour.findUnique({
      where: { hotelId_date: { hotelId, date: dateLocale } },
      include: { items: { include: { produit: true } } },
    });
  }

  /**
   * Définit (crée ou remplace) le menu du jour.
   * Upsert : si un menu existe déjà pour aujourd'hui, ses items sont remplacés.
   */
  async definirMenuDuJour(dto: DefinirMenuDuJourDto, currentUser: UtilisateurAuthentifie) {
    const hotelId = currentUser.hotelId;
    const dateLocale = this.dateLocaleAujourdhui();

    const produits = await this.prisma.produit.findMany({
      where: { id: { in: dto.items.map((i) => i.produitId) }, hotelId, actif: true },
    });
    if (produits.length !== dto.items.length) {
      throw new NotFoundException("Un ou plusieurs produits sont introuvables ou inactifs.");
    }

    const existant = await this.prisma.menuDuJour.findUnique({ where: { hotelId_date: { hotelId, date: dateLocale } } });

    if (existant) {
      await this.prisma.menuDuJourItem.deleteMany({ where: { menuId: existant.id } });
      await this.prisma.menuDuJourItem.createMany({
        data: dto.items.map((item) => ({
          id: crypto.randomUUID(),
          menuId: existant.id,
          produitId: item.produitId,
          prixSpecial: item.prixSpecial ?? null,
          deviseSpeciale: item.deviseSpeciale ?? null,
        })),
      });
      return this.prisma.menuDuJour.findUnique({
        where: { id: existant.id },
        include: { items: { include: { produit: true } } },
      });
    }

    return this.prisma.menuDuJour.create({
      data: {
        id: crypto.randomUUID(),
        hotelId,
        date: dateLocale,
        createdBy: currentUser.userId,
        items: {
          create: dto.items.map((item) => ({
            id: crypto.randomUUID(),
            produitId: item.produitId,
            prixSpecial: item.prixSpecial ?? null,
            deviseSpeciale: item.deviseSpeciale ?? null,
          })),
        },
      },
      include: { items: { include: { produit: true } } },
    });
  }

  /** Supprime un item du menu du jour. */
  async supprimerItemMenu(itemId: string, hotelId: string) {
    const item = await this.prisma.menuDuJourItem.findUnique({
      where: { id: itemId },
      include: { menu: { select: { hotelId: true } } },
    });
    if (!item || item.menu.hotelId !== hotelId) throw new NotFoundException("Item introuvable.");
    await this.prisma.menuDuJourItem.delete({ where: { id: itemId } });
    return { ok: true };
  }

  private dateLocaleAujourdhui(): Date {
    const DECALAGE_MS = 2 * 60 * 60 * 1000;
    const maintenant = new Date(Date.now() + DECALAGE_MS);
    return new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate());
  }
}
