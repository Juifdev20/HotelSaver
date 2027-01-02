import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import { Role, type CatalogueEspaces, type Espace, type ModeTarifEspace, type OptionEspace, type ReservationEspace, type TypeActivite, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import {
  MESSAGE_MOTIF_ANNULATION_ESPACE,
  MESSAGE_RESERVATION_ANNULEE,
  MESSAGE_RESERVATION_DEJA_ANNULEE,
  MESSAGE_RESERVATION_ESPACE_INACTIF,
  MESSAGE_RESERVATION_RESERVEE,
  MESSAGE_RESERVATION_SANS_PRIX,
  MESSAGE_TARIF_ACTIVITE,
  estBaisseDePrix,
  etatPaiementEspace,
  libellePaiementEspace,
  libellePeriode,
  messageConflit,
  peutFaire,
  prixLocation,
  raisonRefusAjustement,
  raisonRefusPaiementEspace,
  raisonRefusReservation,
  responsableDe,
  PRIX_MAX_ESPACE,
  arrondir,
  lireTarifs,
  normaliserTarifs,
  raisonRefusAcompte,
  raisonRefusCapacite,
  raisonRefusTarifs,
  type TarifEspace,
} from "@hotel-chicago/regles";
import { PRISMA } from "../prisma/prisma.module";
import { CaisseService } from "../caisse/caisse.service";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import {
  CreerActiviteDto,
  CreerEspaceDto,
  CreerOptionDto,
  CreerReservationEspaceDto,
  PayerReservationEspaceDto,
  ModifierActiviteDto,
  ModifierEspaceDto,
  ModifierOptionDto,
  ReglagesEspacesDto,
} from "./dto/espaces.dto";

/** Garde-fous : un catalogue n'est jamais illimité. */
export const MAX_ESPACES = 100;
export const MAX_ACTIVITES = 50;
export const MAX_OPTIONS = 100;

export const MESSAGE_PRIX_OPTION = "Le prix de l'option doit être un nombre positif.";
export const MESSAGE_OPTION_INCONNUE = "Une option choisie n'existe plus ou est désactivée.";
export const MESSAGE_ESPACE_INCONNU = "Cet espace n'existe pas.";
export const MESSAGE_RESERVATION_INCONNUE = "Cette réservation n'existe pas.";
/** Une liste de réservations n'est jamais illimitée. */
export const MAX_RESERVATIONS_LISTE = 500;

const SEL_ESPACE = { id: true, nom: true, description: true, capacite: true, tarifs: true, ordre: true, actif: true } satisfies Prisma.EspaceSelect;
const SEL_ACTIVITE = { id: true, nom: true, actif: true } satisfies Prisma.TypeActiviteSelect;
const SEL_OPTION = { id: true, nom: true, prix: true, devise: true, parInvite: true, actif: true } satisfies Prisma.OptionEspaceSelect;

const nettoyerNom = (nom: string) => nom.trim().replace(/\s+/g, " ");
const facultatif = (v: string | null | undefined): string | null | undefined => (v === undefined ? undefined : v === null ? null : v.trim() || null);

/** Capacité envoyée (nombre ou texte « 200 ») ; vide = pas de limite ; `undefined` = inchangée. */
const capaciteLue = (c: unknown): number | null | undefined => (c === undefined ? undefined : c === null || c === "" ? null : Number(c));

type LigneEspace = Prisma.EspaceGetPayload<{ select: typeof SEL_ESPACE }>;
type LigneOption = Prisma.OptionEspaceGetPayload<{ select: typeof SEL_OPTION }>;
const versEspace = (e: LigneEspace): Espace => ({ ...e, tarifs: lireTarifs(e.tarifs) });
const versOption = (o: LigneOption): OptionEspace => ({ ...o, prix: o.prix.toString(), devise: o.devise as "USD" | "CDF" });

/**
 * Location d'espaces, étape 1 (lot 7.1, 03/01/2027) : le catalogue de l'hôtel — espaces avec leur grille de tarifs, types d'activité,
 * options payantes, part payée à la réservation. Tenu par le patron ou le comptable ; lu par ceux qui réservent (réception, caisse).
 * Rien ne se supprime (les réservations s'y rattacheront) : on désactive. Le `hotelId` vient TOUJOURS du jeton.
 */
@Injectable()
export class EspacesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly caisse: CaisseService,
    private readonly notifications: NotificationsService
  ) {}

  async catalogue(hotelId: string): Promise<CatalogueEspaces> {
    const [espaces, activites, options, hotel] = await Promise.all([
      this.prisma.espace.findMany({ where: { hotelId }, select: SEL_ESPACE, orderBy: [{ actif: "desc" }, { ordre: "asc" }, { nom: "asc" }], take: MAX_ESPACES }),
      this.prisma.typeActivite.findMany({ where: { hotelId }, select: SEL_ACTIVITE, orderBy: [{ actif: "desc" }, { nom: "asc" }], take: MAX_ACTIVITES }),
      this.prisma.optionEspace.findMany({ where: { hotelId }, select: SEL_OPTION, orderBy: [{ actif: "desc" }, { nom: "asc" }], take: MAX_OPTIONS }),
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { acompteEspacesPourcent: true } }),
    ]);
    return {
      espaces: espaces.map(versEspace),
      activites: activites as TypeActivite[],
      options: options.map(versOption),
      acomptePourcent: hotel?.acompteEspacesPourcent ?? 100,
    };
  }

  // ------------------------------------------------------------------------------------------------ espaces

  async creerEspace(hotelId: string, dto: CreerEspaceDto): Promise<Espace> {
    const nom = nettoyerNom(dto.nom);
    if (!nom) throw new BadRequestException("Le nom de l'espace est obligatoire.");
    this.verifierCapacite(capaciteLue(dto.capacite));
    if ((await this.prisma.espace.count({ where: { hotelId } })) >= MAX_ESPACES) {
      throw new BadRequestException(`Un hôtel peut avoir ${MAX_ESPACES} espaces au plus.`);
    }
    const tarifs = await this.tarifsValides(hotelId, dto.tarifs ?? []);
    try {
      const e = await this.prisma.espace.create({
        data: {
          hotelId, nom, description: facultatif(dto.description) ?? null, capacite: capaciteLue(dto.capacite) ?? null, ordre: dto.ordre ?? 0,
          tarifs: tarifs as unknown as Prisma.InputJsonValue,
        },
        select: SEL_ESPACE,
      });
      return versEspace(e);
    } catch (error) {
      throw this.conflitNom(error, `Un espace s'appelle déjà « ${nom} ».`);
    }
  }

  async modifierEspace(hotelId: string, id: string, dto: ModifierEspaceDto): Promise<Espace> {
    const existant = await this.prisma.espace.findFirst({ where: { id, hotelId }, select: { id: true } });
    if (!existant) throw new NotFoundException("Cet espace n'existe pas.");
    const nom = dto.nom === undefined ? undefined : nettoyerNom(dto.nom);
    if (nom === "") throw new BadRequestException("Le nom de l'espace ne peut pas être vide.");
    this.verifierCapacite(capaciteLue(dto.capacite));
    const tarifs = dto.tarifs === undefined ? undefined : await this.tarifsValides(hotelId, dto.tarifs);
    try {
      const e = await this.prisma.espace.update({
        where: { id, hotelId },
        data: {
          nom, description: facultatif(dto.description), capacite: capaciteLue(dto.capacite), ordre: dto.ordre, actif: dto.actif,
          ...(tarifs ? { tarifs: tarifs as unknown as Prisma.InputJsonValue } : {}),
          syncVersion: { increment: 1 },
        },
        select: SEL_ESPACE,
      });
      return versEspace(e);
    } catch (error) {
      throw this.conflitNom(error, `Un espace s'appelle déjà « ${nom ?? ""} ».`);
    }
  }

  // ------------------------------------------------------------------------------------------------ types d'activité

  async creerActivite(hotelId: string, dto: CreerActiviteDto): Promise<TypeActivite> {
    const nom = nettoyerNom(dto.nom);
    if (!nom) throw new BadRequestException("Le nom de l'activité est obligatoire.");
    if ((await this.prisma.typeActivite.count({ where: { hotelId } })) >= MAX_ACTIVITES) {
      throw new BadRequestException(`Un hôtel peut avoir ${MAX_ACTIVITES} types d'activité au plus.`);
    }
    try {
      return await this.prisma.typeActivite.create({ data: { hotelId, nom }, select: SEL_ACTIVITE });
    } catch (error) {
      throw this.conflitNom(error, `Une activité s'appelle déjà « ${nom} ».`);
    }
  }

  async modifierActivite(hotelId: string, id: string, dto: ModifierActiviteDto): Promise<TypeActivite> {
    const existant = await this.prisma.typeActivite.findFirst({ where: { id, hotelId }, select: { id: true } });
    if (!existant) throw new NotFoundException("Ce type d'activité n'existe pas.");
    const nom = dto.nom === undefined ? undefined : nettoyerNom(dto.nom);
    if (nom === "") throw new BadRequestException("Le nom de l'activité ne peut pas être vide.");
    try {
      return await this.prisma.typeActivite.update({ where: { id, hotelId }, data: { nom, actif: dto.actif, syncVersion: { increment: 1 } }, select: SEL_ACTIVITE });
    } catch (error) {
      throw this.conflitNom(error, `Une activité s'appelle déjà « ${nom ?? ""} ».`);
    }
  }

  // ------------------------------------------------------------------------------------------------ options payantes

  async creerOption(hotelId: string, dto: CreerOptionDto): Promise<OptionEspace> {
    const nom = nettoyerNom(dto.nom);
    if (!nom) throw new BadRequestException("Le nom de l'option est obligatoire.");
    const prix = this.prixOption(dto.prix, dto.devise);
    if ((await this.prisma.optionEspace.count({ where: { hotelId } })) >= MAX_OPTIONS) {
      throw new BadRequestException(`Un hôtel peut avoir ${MAX_OPTIONS} options au plus.`);
    }
    try {
      const o = await this.prisma.optionEspace.create({ data: { hotelId, nom, prix, devise: dto.devise, parInvite: dto.parInvite ?? false }, select: SEL_OPTION });
      return versOption(o);
    } catch (error) {
      throw this.conflitNom(error, `Une option s'appelle déjà « ${nom} ».`);
    }
  }

  async modifierOption(hotelId: string, id: string, dto: ModifierOptionDto): Promise<OptionEspace> {
    const existant = await this.prisma.optionEspace.findFirst({ where: { id, hotelId }, select: { id: true, devise: true, prix: true } });
    if (!existant) throw new NotFoundException("Cette option n'existe pas.");
    const nom = dto.nom === undefined ? undefined : nettoyerNom(dto.nom);
    if (nom === "") throw new BadRequestException("Le nom de l'option ne peut pas être vide.");
    const devise = dto.devise ?? (existant.devise as "USD" | "CDF");
    // Une devise changée seule garde le nombre, arrondi pour la nouvelle devise (francs entiers en CDF).
    const prix = dto.prix !== undefined ? this.prixOption(dto.prix, devise) : dto.devise !== undefined ? this.prixOption(Number(existant.prix), devise) : undefined;
    try {
      const o = await this.prisma.optionEspace.update({
        where: { id, hotelId },
        data: { nom, prix, devise: dto.devise, parInvite: dto.parInvite, actif: dto.actif, syncVersion: { increment: 1 } },
        select: SEL_OPTION,
      });
      return versOption(o);
    } catch (error) {
      throw this.conflitNom(error, `Une option s'appelle déjà « ${nom ?? ""} ».`);
    }
  }

  // ------------------------------------------------------------------------------------------------ réglages

  async regler(hotelId: string, dto: ReglagesEspacesDto): Promise<{ acomptePourcent: number }> {
    const refus = raisonRefusAcompte(dto.acomptePourcent);
    if (refus) throw new BadRequestException(refus);
    const h = await this.prisma.hotel.update({ where: { id: hotelId }, data: { acompteEspacesPourcent: dto.acomptePourcent }, select: { acompteEspacesPourcent: true } });
    return { acomptePourcent: h.acompteEspacesPourcent };
  }

  // ------------------------------------------------------------------------------------------------ réservations (lot 7.2)

  /** Réservations qui touchent la période [du, au[ (le calendrier), avec ce qui est déjà payé à la caisse. */
  async listerReservations(hotelId: string, filtre: { du?: Date; au?: Date } = {}): Promise<ReservationEspace[]> {
    const lignes = await this.prisma.reservationEspace.findMany({
      where: { hotelId, ...(filtre.au ? { debut: { lt: filtre.au } } : {}), ...(filtre.du ? { fin: { gt: filtre.du } } : {}) },
      orderBy: { debut: "asc" },
      take: MAX_RESERVATIONS_LISTE,
    });
    return this.avecPaiements(hotelId, lignes);
  }

  async reservation(hotelId: string, id: string): Promise<ReservationEspace> {
    const r = await this.prisma.reservationEspace.findFirst({ where: { id, hotelId } });
    if (!r) throw new NotFoundException(MESSAGE_RESERVATION_INCONNUE);
    return (await this.avecPaiements(hotelId, [r]))[0];
  }

  /**
   * Réserver : le prix vient de la grille de l'espace (jamais du client de l'appareil), les options de l'hôtel, l'acompte du réglage. Le calendrier
   * est vérifié dans une transaction qui verrouille l'espace : deux postes ne réservent jamais la même salle au même moment.
   */
  async creerReservation(user: UtilisateurAuthentifie, dto: CreerReservationEspaceDto): Promise<ReservationEspace> {
    const presents = await this.rolesPresentsDe(user);
    if (!peutFaire(user.role, "RESERVER_ESPACE", presents)) throw new ForbiddenException(MESSAGE_RESERVATION_RESERVEE);
    const hotelId = user.hotelId;
    const [espace, activite, hotel] = await Promise.all([
      this.prisma.espace.findFirst({ where: { id: dto.espaceId, hotelId }, select: SEL_ESPACE }),
      this.prisma.typeActivite.findFirst({ where: { id: dto.typeActiviteId, hotelId }, select: SEL_ACTIVITE }),
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { acompteEspacesPourcent: true } }),
    ]);
    if (!espace) throw new NotFoundException(MESSAGE_ESPACE_INCONNU);
    if (!espace.actif) throw new BadRequestException(MESSAGE_RESERVATION_ESPACE_INACTIF);
    if (!activite) throw new BadRequestException(MESSAGE_TARIF_ACTIVITE);
    const tarif = lireTarifs(espace.tarifs).find((t) => t.typeActiviteId === activite.id);
    if (!tarif) throw new BadRequestException(MESSAGE_RESERVATION_SANS_PRIX);

    const debut = new Date(dto.debut);
    const fin = new Date(dto.fin);
    const clientNom = nettoyerNom(dto.clientNom ?? "");
    const refus = raisonRefusReservation({ clientNom, debut, fin, invites: dto.invites, capacite: espace.capacite, espaceNom: espace.nom });
    if (refus) throw new BadRequestException(refus);

    const ids = [...new Set(dto.optionIds ?? [])];
    const options = ids.length ? await this.prisma.optionEspace.findMany({ where: { hotelId, id: { in: ids }, actif: true }, select: SEL_OPTION }) : [];
    if (options.length !== ids.length) throw new BadRequestException(MESSAGE_OPTION_INCONNUE);
    const autreDevise = options.find((o) => o.devise !== tarif.devise);
    if (autreDevise) throw new BadRequestException(`L'option « ${autreDevise.nom} » est en ${autreDevise.devise} : elle ne s'ajoute pas à un prix en ${tarif.devise}.`);

    const pourcent = hotel?.acompteEspacesPourcent ?? 100;
    const duree = { debut, fin, invites: Number(dto.invites) };
    const detail = prixLocation(tarif, duree, options.map((o) => ({ id: o.id, nom: o.nom, prix: Number(o.prix), devise: o.devise as "USD" | "CDF", parInvite: o.parInvite })), pourcent);
    const convenu = dto.montantConvenu === undefined || dto.montantConvenu === null ? null : Number(dto.montantConvenu);
    const refusPrix = raisonRefusAjustement(detail.total, convenu, dto.motifAjustement);
    if (refusPrix) throw new BadRequestException(refusPrix);
    const total = convenu === null ? detail.total : arrondir(convenu, tarif.devise);
    const acompte = arrondir((total * pourcent) / 100, tarif.devise);
    const motifAjustement = total !== detail.total ? facultatif(dto.motifAjustement) ?? null : null;
    const le = new Date();

    const creee = await this.prisma.$transaction(async (tx) => {
      // Verrou sur la ligne de l'espace : la vérification du calendrier et la création ne peuvent pas être doublées par un autre poste.
      await tx.$queryRaw`SELECT id FROM "Espace" WHERE id = ${espace.id} AND "hotelId" = ${hotelId} FOR UPDATE`;
      const conflit = await tx.reservationEspace.findFirst({
        where: { hotelId, espaceId: espace.id, statut: { not: "ANNULEE" }, debut: { lt: fin }, fin: { gt: debut } },
        select: { debut: true, fin: true, clientNom: true, activiteNom: true },
      });
      if (conflit) throw new ConflictException(messageConflit(espace.nom, conflit));
      return tx.reservationEspace.create({
        data: {
          hotelId, espaceId: espace.id, espaceNom: espace.nom, typeActiviteId: activite.id, activiteNom: activite.nom,
          clientNom, clientTelephone: facultatif(dto.clientTelephone) ?? null, debut, fin, invites: duree.invites,
          mode: tarif.mode, prixUnitaire: tarif.prix, unites: detail.unites, devise: tarif.devise,
          options: detail.options as unknown as Prisma.InputJsonValue, montantCalcule: detail.total, montantTotal: total, motifAjustement,
          acomptePourcent: pourcent, acompteDu: acompte, note: facultatif(dto.note) ?? null,
          historique: [{ action: "RESERVEE", par: user.nom, le: le.toISOString(), total, calcule: detail.total }] as unknown as Prisma.InputJsonValue,
          creeParId: user.userId, creeParNom: user.nom,
        },
      });
    });

    const periode = libellePeriode(debut, fin);
    void this.notifications.emettre({
      hotelId,
      roles: [responsableDe("TENIR_CAISSE", presents) as Role],
      ...messages.reservationEspace({ espace: espace.nom, client: clientNom, periode, acompte, devise: tarif.devise, reservationId: creee.id }),
    });
    if (estBaisseDePrix(detail.total, total) && user.role !== Role.PATRON) {
      void this.notifications.emettre({
        hotelId,
        roles: [Role.PATRON],
        ...messages.prixEspaceBaisse({ espace: espace.nom, client: clientNom, calcule: detail.total, convenu: total, devise: tarif.devise, motif: motifAjustement ?? "", par: user.nom, reservationId: creee.id }),
      });
    }
    return (await this.avecPaiements(hotelId, [creee]))[0];
  }

  /** Annuler (client qui renonce, erreur) : jamais d'effacement ; l'argent déjà reçu reste à la caisse (acompte retenu, sauf si la caisse annule sa réception). */
  async annulerReservation(user: UtilisateurAuthentifie, id: string, motifSaisi: string): Promise<ReservationEspace> {
    const presents = await this.rolesPresentsDe(user);
    if (!peutFaire(user.role, "RESERVER_ESPACE", presents)) throw new ForbiddenException(MESSAGE_RESERVATION_RESERVEE);
    const motif = facultatif(motifSaisi);
    if (!motif) throw new BadRequestException(MESSAGE_MOTIF_ANNULATION_ESPACE);
    const r = await this.prisma.reservationEspace.findFirst({ where: { id, hotelId: user.hotelId }, select: { id: true, statut: true, historique: true } });
    if (!r) throw new NotFoundException(MESSAGE_RESERVATION_INCONNUE);
    const le = new Date();
    const { count } = await this.prisma.reservationEspace.updateMany({
      where: { id, hotelId: user.hotelId, statut: "RESERVEE" },
      data: {
        statut: "ANNULEE", motifAnnulation: motif, annuleParNom: user.nom, annuleLe: le,
        historique: [...(Array.isArray(r.historique) ? r.historique : []), { action: "ANNULEE", par: user.nom, le: le.toISOString(), motif }] as unknown as Prisma.InputJsonValue,
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_RESERVATION_DEJA_ANNULEE);
    return this.reservation(user.hotelId, id);
  }

  /**
   * Encaisser un acompte ou le solde : une ENTRÉE de la caisse centrale (source « Location d'espace ») avec son bon d'entrée numéroté — le livre
   * de caisse, la clôture et le tableau financier la comptent sans rien de plus. Réservé à qui tient la caisse (mêmes règles que la caisse).
   */
  async payerReservation(user: UtilisateurAuthentifie, id: string, dto: PayerReservationEspaceDto): Promise<ReservationEspace> {
    const actuelle = await this.reservation(user.hotelId, id);
    if (actuelle.statut === "ANNULEE") throw new ConflictException(MESSAGE_RESERVATION_ANNULEE);
    const refus = raisonRefusPaiementEspace(dto.montant, actuelle.reste, actuelle.devise);
    if (refus) throw new BadRequestException(refus);
    const montant = arrondir(Number(dto.montant), actuelle.devise);
    await this.caisse.creer(
      {
        source: "ESPACE",
        libelle: libellePaiementEspace(actuelle, montant >= actuelle.reste),
        remisParNom: actuelle.clientNom.slice(0, 120),
        recuUSD: actuelle.devise === "USD" ? montant : 0,
        recuCDF: actuelle.devise === "CDF" ? montant : 0,
        modePaiement: dto.modePaiement,
        referencePaiement: dto.referencePaiement,
      },
      user,
      { reservationEspaceId: id }
    );
    return this.reservation(user.hotelId, id);
  }

  /** Ajoute à chaque réservation ce que la caisse a reçu pour elle (réceptions annulées exclues) et où en est le paiement. */
  private async avecPaiements(hotelId: string, lignes: Prisma.ReservationEspaceGetPayload<object>[]): Promise<ReservationEspace[]> {
    if (lignes.length === 0) return [];
    const versements = await this.prisma.versementCaisse.findMany({
      where: { hotelId, reservationEspaceId: { in: lignes.map((r) => r.id) }, statut: "RECU" },
      select: { id: true, reservationEspaceId: true, numeroBon: true, recuUSD: true, recuCDF: true, modePaiement: true, referencePaiement: true, recuParNom: true, recuLe: true },
      orderBy: { recuLe: "asc" },
    });
    return lignes.map((r) => {
      const devise = r.devise as "USD" | "CDF";
      const paiements = versements
        .filter((v) => v.reservationEspaceId === r.id)
        .map((v) => ({
          versementId: v.id, numeroBon: v.numeroBon, montant: Number(devise === "USD" ? v.recuUSD ?? 0 : v.recuCDF ?? 0),
          modePaiement: v.modePaiement, referencePaiement: v.referencePaiement, recuParNom: v.recuParNom, recuLe: v.recuLe?.toISOString() ?? null,
        }));
      const paye = arrondir(paiements.reduce((s, p) => s + p.montant, 0), devise);
      const total = Number(r.montantTotal);
      const etat = etatPaiementEspace({ total, acompte: Number(r.acompteDu), paye, devise });
      return {
        id: r.id, espaceId: r.espaceId, espaceNom: r.espaceNom, typeActiviteId: r.typeActiviteId, activiteNom: r.activiteNom,
        clientNom: r.clientNom, clientTelephone: r.clientTelephone, debut: r.debut.toISOString(), fin: r.fin.toISOString(), invites: r.invites,
        mode: r.mode as ModeTarifEspace, prixUnitaire: Number(r.prixUnitaire), unites: r.unites, devise,
        options: Array.isArray(r.options) ? (r.options as unknown as ReservationEspace["options"]) : [],
        montantCalcule: Number(r.montantCalcule), montantTotal: total, motifAjustement: r.motifAjustement,
        acomptePourcent: r.acomptePourcent, acompteDu: Number(r.acompteDu), note: r.note,
        statut: r.statut as ReservationEspace["statut"], motifAnnulation: r.motifAnnulation, annuleParNom: r.annuleParNom, annuleLe: r.annuleLe?.toISOString() ?? null,
        creeParNom: r.creeParNom, createdAt: r.createdAt.toISOString(),
        paye, reste: etat.reste, etatPaiement: etat.etat, paiements,
      };
    });
  }

  private async rolesPresentsDe(user: UtilisateurAuthentifie): Promise<string[]> {
    if (user.rolesPresents) return user.rolesPresents;
    const postes = await this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId: user.hotelId, actif: true } });
    return postes.map((p) => String(p.role));
  }

  // ------------------------------------------------------------------------------------------------ outils

  private verifierCapacite(capacite: unknown): void {
    const refus = raisonRefusCapacite(capacite);
    if (refus) throw new BadRequestException(refus);
  }

  /** Grille vérifiée par la règle commune : chaque prix vise une activité de CET hôtel. */
  private async tarifsValides(hotelId: string, saisie: readonly TarifEspace[]): Promise<TarifEspace[]> {
    const lignes = (Array.isArray(saisie) ? saisie : []).map((t: any) => ({ typeActiviteId: String(t?.typeActiviteId ?? ""), mode: t?.mode, prix: Number(t?.prix), devise: t?.devise }));
    const activites = lignes.length
      ? await this.prisma.typeActivite.findMany({ where: { hotelId, id: { in: lignes.map((l) => l.typeActiviteId) } }, select: { id: true } })
      : [];
    const refus = raisonRefusTarifs(lignes, activites.map((a) => a.id));
    if (refus) throw new BadRequestException(refus);
    return normaliserTarifs(lignes as TarifEspace[]);
  }

  private prixOption(prix: unknown, devise: "USD" | "CDF"): number {
    const p = Number(prix);
    if (!Number.isFinite(p) || p <= 0 || p > PRIX_MAX_ESPACE) throw new BadRequestException(MESSAGE_PRIX_OPTION);
    return arrondir(p, devise);
  }

  private conflitNom(error: unknown, message: string): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new ConflictException(message);
    return error;
  }
}
