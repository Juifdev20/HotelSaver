import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import type { PointDeVente, TypePointDeVente } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { CreerPointDeVenteDto, ModifierPointDeVenteDto } from "./dto/points-de-vente.dto";

/** Nom donné au point de vente créé avec chaque hôtel (inscription, création par le super-admin, reprise des hôtels existants). */
export const NOM_POINT_DE_VENTE_DEFAUT = "Cafétéria";
/** Nom du magasin central créé quand le patron active le magasin. */
export const NOM_MAGASIN_DEFAUT = "Magasin central";
/** Garde-fou : un hôtel n'a pas besoin de plus de points de vente (4 comptoirs dans le plus grand hôtel visité). */
export const MAX_POINTS_DE_VENTE = 30;

type LignePointDeVente = { id: string; nom: string; type: TypePointDeVente; actif: boolean; ordre: number; plafondCreditUSD: Prisma.Decimal | null; plafondCreditCDF: Prisma.Decimal | null; _count: { utilisateurs: number } };

function versPointDeVente(p: LignePointDeVente, principalId?: string | null): PointDeVente {
  return {
    id: p.id, nom: p.nom, type: p.type, actif: p.actif, ordre: p.ordre, nombreEmployes: p._count.utilisateurs, principal: !!principalId && p.id === principalId,
    plafondCreditUSD: p.plafondCreditUSD?.toString() ?? null, plafondCreditCDF: p.plafondCreditCDF?.toString() ?? null,
  };
}

export const MESSAGE_PRINCIPAL_INDESACTIVABLE = "Le comptoir principal ne peut pas être désactivé : il garde le stock de départ de l'hôtel. Vous pouvez le renommer.";

const SELECTION = {
  id: true,
  nom: true,
  type: true,
  actif: true,
  ordre: true,
  plafondCreditUSD: true,
  plafondCreditCDF: true,
  _count: { select: { utilisateurs: { where: { actif: true } } } },
} satisfies Prisma.PointDeVenteSelect;

/**
 * Points de vente d'un hôtel (lot 1, 31/12/2026) : comptoirs, restaurant, magasin. Le patron les crée, les renomme et les désactive ;
 * on n'en supprime jamais (les ventes et le stock des prochains lots s'y rattachent). Le `hotelId` vient TOUJOURS du jeton.
 */
@Injectable()
export class PointsDeVenteService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async lister(hotelId: string): Promise<PointDeVente[]> {
    const [lignes, principalId] = await Promise.all([
      this.prisma.pointDeVente.findMany({ where: { hotelId }, select: SELECTION, orderBy: [{ ordre: "asc" }, { createdAt: "asc" }] }),
      this.principalDe(hotelId),
    ]);
    return lignes.map((l) => versPointDeVente(l, principalId));
  }

  /** Comptoir principal de l'hôtel (lot 2.2) : celui qui garde le stock de départ. */
  async principalDe(hotelId: string): Promise<string | null> {
    const hotel = await this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { pointDeVentePrincipalId: true } });
    return hotel?.pointDeVentePrincipalId ?? null;
  }

  async creer(hotelId: string, dto: CreerPointDeVenteDto): Promise<PointDeVente> {
    const nom = dto.nom.trim().replace(/\s+/g, " ");
    const type = dto.type ?? "COMPTOIR";
    const existants = await this.prisma.pointDeVente.findMany({ where: { hotelId }, select: { type: true, ordre: true } });
    if (existants.length >= MAX_POINTS_DE_VENTE) throw new BadRequestException(`Un hôtel peut avoir ${MAX_POINTS_DE_VENTE} points de vente au plus.`);
    if (type === "MAGASIN" && existants.some((p) => p.type === "MAGASIN")) {
      throw new ConflictException("L'hôtel a déjà un magasin central : un seul magasin par hôtel.");
    }
    try {
      const cree = await this.prisma.pointDeVente.create({
        data: { hotelId, nom, type, ordre: Math.max(0, ...existants.map((p) => p.ordre)) + 1 },
        select: SELECTION,
      });
      // Lot 6.1 : un restaurant reçoit les commandes des comptoirs — le suivi cuisine s'allume avec lui (il se coupe dans les réglages).
      if (type === "RESTAURANT") await this.prisma.hotel.update({ where: { id: hotelId }, data: { cuisineActivee: true } });
      return versPointDeVente(cree);
    } catch (error) {
      throw this.conflitNom(error, nom);
    }
  }

  async modifier(hotelId: string, id: string, dto: ModifierPointDeVenteDto): Promise<PointDeVente> {
    if (dto.nom === undefined && dto.actif === undefined && dto.ordre === undefined) throw new BadRequestException("Aucun champ à modifier.");
    const point = await this.prisma.pointDeVente.findFirst({ where: { id, hotelId }, select: { id: true, type: true, actif: true } });
    if (!point) throw new NotFoundException("Ce point de vente n'existe pas dans votre hôtel.");

    if (dto.actif === false && point.actif) {
      if ((await this.principalDe(hotelId)) === id) throw new BadRequestException(MESSAGE_PRINCIPAL_INDESACTIVABLE);
      // Du stock rangé là disparaîtrait des ventes : il faut d'abord le déplacer ou le corriger (lot 2.2).
      const avecStock = await this.prisma.stockEmplacement.count({ where: { hotelId, pointDeVenteId: id, quantite: { not: 0 } } });
      if (avecStock > 0) {
        throw new BadRequestException(
          `Ce point de vente a encore du stock (${avecStock} produit${avecStock > 1 ? "s" : ""}). Déplacez-le ou corrigez-le d'abord (Stock).`
        );
      }
      // Toujours au moins un comptoir actif : c'est là que vendent les petits hôtels.
      if (point.type === "COMPTOIR") {
        const autres = await this.prisma.pointDeVente.count({ where: { hotelId, type: "COMPTOIR", actif: true, id: { not: id } } });
        if (autres === 0) throw new BadRequestException("L'hôtel doit garder au moins un comptoir actif.");
      }
      const employes = await this.prisma.utilisateur.findMany({ where: { hotelId, pointDeVenteId: id, actif: true }, select: { nom: true } });
      if (employes.length > 0) {
        throw new BadRequestException(
          `Ce point de vente a encore ${employes.length === 1 ? "un employé" : `${employes.length} employés`} (${employes.map((e) => e.nom).join(", ")}). ` +
            `Affectez-${employes.length === 1 ? "le" : "les"} d'abord à un autre point de vente (Utilisateurs).`
        );
      }
    }

    const nom = dto.nom?.trim().replace(/\s+/g, " ");
    try {
      const modifie = await this.prisma.pointDeVente.update({
        where: { id },
        data: { ...(nom !== undefined && { nom }), ...(dto.actif !== undefined && { actif: dto.actif }), ...(dto.ordre !== undefined && { ordre: dto.ordre }), syncVersion: { increment: 1 } },
        select: SELECTION,
      });
      return versPointDeVente(modifie, await this.principalDe(hotelId));
    } catch (error) {
      throw this.conflitNom(error, nom ?? "");
    }
  }

  /** Crée le magasin central s'il n'existe pas (activation du magasin dans les réglages). Le réactive s'il avait été désactivé. */
  async assurerMagasin(hotelId: string): Promise<void> {
    const magasin = await this.prisma.pointDeVente.findFirst({ where: { hotelId, type: "MAGASIN" }, select: { id: true, actif: true } });
    if (magasin) {
      if (!magasin.actif) await this.prisma.pointDeVente.update({ where: { id: magasin.id }, data: { actif: true, syncVersion: { increment: 1 } } });
      return;
    }
    const pris = await this.prisma.pointDeVente.count({ where: { hotelId, nom: NOM_MAGASIN_DEFAUT } });
    await this.prisma.pointDeVente.create({ data: { hotelId, nom: pris ? `${NOM_MAGASIN_DEFAUT} (magasin)` : NOM_MAGASIN_DEFAUT, type: "MAGASIN", ordre: 0 } });
  }

  private conflitNom(error: unknown, nom: string): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return new ConflictException(`Un point de vente s'appelle déjà « ${nom} » dans votre hôtel.`);
    }
    return error;
  }
}
