import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  apresPaiement,
  MESSAGE_MODE_PAIEMENT_CREANCE,
  MESSAGE_MONTANT_PAIEMENT_CREANCE,
  MESSAGE_PLAFOND_INVALIDE,
  MODES_PAIEMENT_CREANCE,
  raisonRefusPaiementCreance,
  raisonRefusRelance,
  raisonRefusRolePaiementCreance,
  raisonRefusSeuilAlerteCredit,
  resteDu,
  sejoursNonPayes,
  roleAffecteAUnPointDeVente,
  pointDuVendeur,
} from "@hotel-chicago/regles";
import { type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";

const LIMITE = 2000;
const OPTIONS_TRANSACTION = { timeout: 30_000, maxWait: 10_000 };

export interface DonneesPaiementCreance {
  montantUSD?: number;
  montantCDF?: number;
  modePaiement: string;
  referencePaiement?: string;
  id?: string;
  le?: string;
}

/**
 * Crédits et clients d'honneur (lot 5.1). Les créances naissent à l'encaissement (CafeteriaService.encaisser, mode CREDIT) ; ici : les lire,
 * et régler le plafond de crédit d'un comptoir (comptable ou patron). Le vendeur ne voit que les créances de son comptoir.
 */
@Injectable()
export class CreditsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  listerCreances(user: UtilisateurAuthentifie, statut?: string) {
    const point = roleAffecteAUnPointDeVente(user.role) ? (pointDuVendeur(user) ?? "__aucun__") : undefined;
    return this.prisma.creance.findMany({
      where: { hotelId: user.hotelId, ...(statut ? { statut } : {}), ...(point ? { pointDeVenteId: point } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMITE,
    });
  }

  listerClients(user: UtilisateurAuthentifie) {
    return this.prisma.clientCredit.findMany({ where: { hotelId: user.hotelId }, orderBy: { nom: "asc" }, take: LIMITE });
  }

  /** Les paiements reçus (un vendeur : ceux de son comptoir), les plus récents d'abord ; ou ceux d'une créance. */
  listerPaiements(user: UtilisateurAuthentifie, creanceId?: string) {
    const point = roleAffecteAUnPointDeVente(user.role) ? (pointDuVendeur(user) ?? "__aucun__") : undefined;
    return this.prisma.paiementCreance.findMany({
      where: { hotelId: user.hotelId, ...(creanceId ? { creanceId } : {}), ...(point ? { pointDeVenteId: point } : {}) },
      orderBy: { le: "desc" },
      take: LIMITE,
    });
  }

  /**
   * Lot 5.2 : le client paie tout ou partie de son crédit. Le paiement entre dans la journée du comptoir qui le reçoit (sa prochaine
   * fermeture le compte dans l'argent à remettre) ; la créance est soldée quand il ne reste rien. `horsLigne` (synchronisation) : l'argent a
   * déjà été reçu sur l'appareil — un crédit soldé entre-temps par un autre appareil, ou un reste dépassé, n'empêche pas d'enregistrer.
   */
  async payer(user: UtilisateurAuthentifie, creanceId: string, dto: DonneesPaiementCreance, options: { horsLigne?: boolean } = {}) {
    const montant = { USD: Number(dto.montantUSD ?? 0), CDF: Math.round(Number(dto.montantCDF ?? 0)) };
    if (!(MODES_PAIEMENT_CREANCE as readonly string[]).includes(dto.modePaiement)) throw new BadRequestException(MESSAGE_MODE_PAIEMENT_CREANCE);
    if (!(montant.USD >= 0) || !(montant.CDF >= 0) || (montant.USD === 0 && montant.CDF === 0)) throw new BadRequestException(MESSAGE_MONTANT_PAIEMENT_CREANCE);
    const maintenant = Date.now();
    const geste = dto.le ? new Date(dto.le).getTime() : NaN;
    const le = new Date(options.horsLigne && Number.isFinite(geste) && geste <= maintenant + 60_000 && geste >= maintenant - 7 * 86_400_000 ? Math.min(geste, maintenant) : maintenant);

    return this.prisma.$transaction(async (tx) => {
      // Deux paiements du même crédit en même temps : le second attend le premier, puis voit le reste à jour.
      await tx.$executeRaw`SELECT 1 FROM "Creance" WHERE "id" = ${creanceId} AND "hotelId" = ${user.hotelId} FOR UPDATE`;
      const c = await tx.creance.findFirst({ where: { id: creanceId, hotelId: user.hotelId } });
      if (!c) throw new NotFoundException("Ce crédit n'existe pas dans votre hôtel.");
      const refusRole = raisonRefusRolePaiementCreance(user.role, user, c.pointDeVenteId);
      if (refusRole) throw new ForbiddenException(refusRole);
      const lue = { statut: c.statut, montantUSD: c.montantUSD.toString(), montantCDF: c.montantCDF.toString(), payeUSD: c.payeUSD.toString(), payeCDF: c.payeCDF.toString() };
      const refus = raisonRefusPaiementCreance(lue, montant, dto.modePaiement);
      if (refus && !options.horsLigne) throw new BadRequestException(refus);
      const apres = apresPaiement(lue, montant);
      // Une créance annulée reste annulée (l'argent reçu est quand même enregistré) ; sinon elle suit le paiement.
      const statut = c.statut === "ANNULEE" ? "ANNULEE" : apres.statut;
      const reste = resteDu({ ...lue, statut: "OUVERTE", payeUSD: apres.payeUSD, payeCDF: apres.payeCDF });
      const historique = [
        ...(Array.isArray(c.historique) ? (c.historique as Prisma.InputJsonValue[]) : []),
        { action: "PAIEMENT", par: user.nom, le: le.toISOString(), USD: montant.USD, CDF: montant.CDF },
        ...(statut === "SOLDEE" && c.statut !== "SOLDEE" ? [{ action: "SOLDEE", par: user.nom, le: le.toISOString() }] : []),
      ];
      await tx.creance.update({
        where: { id: c.id },
        data: {
          payeUSD: apres.payeUSD, payeCDF: apres.payeCDF, statut,
          ...(statut === "SOLDEE" && c.statut !== "SOLDEE" ? { soldeeLe: le } : {}),
          historique, syncVersion: { increment: 1 },
        },
      });
      // Le comptoir du paiement : celui du vendeur qui reçoit l'argent ; pour le patron, celui du crédit (ou le principal).
      const point = roleAffecteAUnPointDeVente(user.role)
        ? pointDuVendeur(user)
        : (c.pointDeVenteId ?? (await tx.hotel.findUnique({ where: { id: user.hotelId }, select: { pointDeVentePrincipalId: true } }))?.pointDeVentePrincipalId ?? null);
      const libre = dto.id ? !(await tx.paiementCreance.findUnique({ where: { id: dto.id }, select: { id: true } })) : false;
      return tx.paiementCreance.create({
        data: {
          ...(libre ? { id: dto.id } : {}),
          hotelId: user.hotelId, creanceId: c.id, clientNom: c.clientNom, pointDeVenteId: point,
          montantUSD: montant.USD, montantCDF: montant.CDF, modePaiement: dto.modePaiement,
          referencePaiement: dto.modePaiement === "CASH" ? null : (dto.referencePaiement ?? "").trim().slice(0, 60) || null,
          recuParId: user.userId, recuParNom: user.nom, resteUSD: reste.USD, resteCDF: reste.CDF, le, createdAt: le,
        },
      });
    }, OPTIONS_TRANSACTION);
  }

  async modifierPlafond(user: UtilisateurAuthentifie, pointDeVenteId: string, dto: { plafondCreditUSD?: number | null; plafondCreditCDF?: number | null }) {
    const point = await this.prisma.pointDeVente.findFirst({ where: { id: pointDeVenteId, hotelId: user.hotelId }, select: { id: true } });
    if (!point) throw new NotFoundException("Ce point de vente n'existe pas dans votre hôtel.");
    const data: Record<string, number | null> = {};
    for (const k of ["plafondCreditUSD", "plafondCreditCDF"] as const) {
      if (dto[k] === undefined) continue;
      if (dto[k] !== null && (!Number.isFinite(dto[k]) || dto[k]! < 0)) throw new BadRequestException(MESSAGE_PLAFOND_INVALIDE);
      data[k] = dto[k];
    }
    const p = await this.prisma.pointDeVente.update({ where: { id: pointDeVenteId }, data: { ...data, syncVersion: { increment: 1 } }, select: { id: true, plafondCreditUSD: true, plafondCreditCDF: true } });
    return { id: p.id, plafondCreditUSD: p.plafondCreditUSD?.toString() ?? null, plafondCreditCDF: p.plafondCreditCDF?.toString() ?? null };
  }

  // ─────────────────────────────────────────────────────────── Lot 5.3

  /** Une relance notée (appel, SMS, visite…) : historique, date de la dernière, nombre. */
  async relancer(user: UtilisateurAuthentifie, creanceId: string, dto: { moyen: string; note?: string }) {
    const c = await this.prisma.creance.findFirst({ where: { id: creanceId, hotelId: user.hotelId } });
    if (!c) throw new NotFoundException("Ce crédit n'existe pas dans votre hôtel.");
    // D'abord qui (403), puis quoi (400) : même règle que l'appareil.
    const refusRole = raisonRefusRelance(user.role, user, { statut: "OUVERTE", pointDeVenteId: c.pointDeVenteId }, "APPEL");
    if (refusRole) throw new ForbiddenException(refusRole);
    const refus = raisonRefusRelance(user.role, user, c, dto.moyen);
    if (refus) throw new BadRequestException(refus);
    const le = new Date();
    const note = (dto.note ?? "").trim().slice(0, 300) || null;
    return this.prisma.creance.update({
      where: { id: c.id },
      data: {
        derniereRelanceLe: le,
        nombreRelances: { increment: 1 },
        historique: [...(Array.isArray(c.historique) ? (c.historique as Prisma.InputJsonValue[]) : []), { action: "RELANCE", par: user.nom, le: le.toISOString(), moyen: dto.moyen, note }],
        syncVersion: { increment: 1 },
      },
    });
  }

  async lireReglages(user: UtilisateurAuthentifie) {
    const h = await this.prisma.hotel.findUnique({ where: { id: user.hotelId }, select: { joursAlerteCredit: true } });
    return { joursAlerteCredit: h?.joursAlerteCredit ?? null };
  }

  /** Délai d'alerte des crédits (comptable, patron) ; null = pas d'alerte. */
  async modifierReglages(user: UtilisateurAuthentifie, dto: { joursAlerteCredit: number | null }) {
    const refus = raisonRefusSeuilAlerteCredit(dto.joursAlerteCredit);
    if (refus) throw new BadRequestException(refus);
    const h = await this.prisma.hotel.update({ where: { id: user.hotelId }, data: { joursAlerteCredit: dto.joursAlerteCredit }, select: { joursAlerteCredit: true } });
    return { joursAlerteCredit: h.joursAlerteCredit };
  }

  /** Les séjours terminés sans facture (le client est parti sans tout payer), calculés comme la facture (packages/regles). */
  async sejoursNonPayes(user: UtilisateurAuthentifie) {
    const reservations = await this.prisma.reservation.findMany({
      where: { hotelId: user.hotelId, statut: "TERMINEE", facture: null },
      include: { chambre: { select: { numero: true, prixParNuit: true, devise: true } }, client: { select: { nom: true, telephone: true } } },
      orderBy: { dateDepart: "asc" },
      take: 500,
    });
    if (reservations.length === 0) return [];
    const ventes = await this.prisma.venteCafeteria.findMany({
      where: { hotelId: user.hotelId, annuleLe: null, reservationLieeId: { in: reservations.map((r) => r.id) } },
      select: { reservationLieeId: true, montantTotalUSD: true, montantTotalCDF: true },
    });
    return sejoursNonPayes(
      reservations.map((r) => ({
        reservationId: r.id, statut: r.statut, aUneFacture: false, clientNom: r.client?.nom ?? "Client", clientTelephone: r.client?.telephone ?? null,
        chambre: r.chambre.numero, departLe: r.departLe, dateArrivee: r.dateArrivee, dateDepart: r.dateDepart,
        prixParNuit: Number(r.chambre.prixParNuit), deviseChambre: r.chambre.devise as "USD" | "CDF", acompte: Number(r.acompte),
        consommations: ventes.filter((v) => v.reservationLieeId === r.id).map((v) => ({ montantTotalUSD: Number(v.montantTotalUSD), montantTotalCDF: Number(v.montantTotalCDF) })),
      })),
    );
  }
}

