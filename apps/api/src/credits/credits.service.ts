import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaClient } from "@hotel-chicago/database";
import { MESSAGE_PLAFOND_INVALIDE, roleAffecteAUnPointDeVente, pointDuVendeur } from "@hotel-chicago/regles";
import { type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";

const LIMITE = 2000;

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
}
