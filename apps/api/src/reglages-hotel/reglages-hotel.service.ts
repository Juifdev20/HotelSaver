import { BadRequestException, Inject, Injectable, Optional } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { raisonRefusListeModes } from "@hotel-chicago/regles";
import { PrismaClient, StatutLigne } from "@hotel-chicago/database";
import { PRISMA } from "../prisma/prisma.module";
import { PointsDeVenteService } from "../points-de-vente/points-de-vente.service";
import { ModifierReglagesDto } from "./dto/modifier-reglages.dto";

/** Réglages modifiables par le patron, tous des interrupteurs (la valeur se lit aussi dans GET /auth/me). */
const CHAMPS = [
  "patronPeutOperer",
  "cuisineActivee",
  "commandeWebActivee",
  "magasinActive",
  "caisseCentraleActive",
  "tablesServeursActive",
  "locationEspacesActive",
] as const;
type ChampReglage = (typeof CHAMPS)[number];
/** Lot 4.2 : seuils d'approbation du patron (null = pas de seuil), renvoyés en texte comme les autres montants. */
const SEUILS = ["seuilApprobationUSD", "seuilApprobationCDF"] as const;
/** Lot 4.3 : préfixes des bons de caisse et modes de paiement. */
const BONS = ["prefixeBonEntree", "prefixeBonSortie", "modesPaiement"] as const;
export type ReglagesHotel = Record<ChampReglage, boolean> &
  Record<(typeof SEUILS)[number], string | null> & { prefixeBonEntree: string; prefixeBonSortie: string; modesPaiement: string[] | null };

const SELECTION = Object.fromEntries([...CHAMPS, ...SEUILS, ...BONS].map((c) => [c, true])) as Record<ChampReglage | (typeof SEUILS)[number] | (typeof BONS)[number], true>;

@Injectable()
export class ReglagesHotelService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Optional() private readonly pointsDeVente?: PointsDeVenteService
  ) {}

  /** Réglages propres à CET hôtel (le `hotelId` vient du jeton, jamais du client).
   * Désactiver la cuisine clot proprement les lignes encore en file (sinon elles
   * resteraient EN_ATTENTE/PRET à jamais, réapparaissant si on la réactive).
   * Activer le magasin crée le point de vente « Magasin central » s'il n'existe pas. */
  async modifier(hotelId: string, dto: ModifierReglagesDto): Promise<ReglagesHotel> {
    const data: Record<string, boolean | number | null | string | string[] | typeof Prisma.DbNull> = {};
    for (const champ of CHAMPS) if (dto[champ] !== undefined) data[champ] = dto[champ]!;
    for (const champ of SEUILS) if (dto[champ] !== undefined) data[champ] = dto[champ] ?? null;
    if (dto.prefixeBonEntree !== undefined) data.prefixeBonEntree = dto.prefixeBonEntree.toUpperCase();
    if (dto.prefixeBonSortie !== undefined) data.prefixeBonSortie = dto.prefixeBonSortie.toUpperCase();
    if (dto.modesPaiement !== undefined) {
      if (dto.modesPaiement === null) data.modesPaiement = Prisma.DbNull;
      else {
        const modes = dto.modesPaiement.map((m) => m.trim());
        const refus = raisonRefusListeModes(modes);
        if (refus) throw new BadRequestException(refus);
        data.modesPaiement = modes;
      }
    }

    const ligne = await this.prisma.hotel.update({ where: { id: hotelId }, data, select: SELECTION });
    const hotel: ReglagesHotel = {
      ...ligne,
      seuilApprobationUSD: ligne.seuilApprobationUSD?.toString() ?? null,
      seuilApprobationCDF: ligne.seuilApprobationCDF?.toString() ?? null,
      modesPaiement: Array.isArray(ligne.modesPaiement) ? (ligne.modesPaiement as string[]) : null,
    };

    if (dto.cuisineActivee === false) {
      await this.prisma.ligneCommande.updateMany({
        where: { hotelId, statut: { in: [StatutLigne.EN_ATTENTE, StatutLigne.EN_PREPARATION, StatutLigne.PRET] } },
        data: { statut: StatutLigne.SERVI },
      });
    }
    if (dto.magasinActive === true) await this.pointsDeVente?.assurerMagasin(hotelId);

    return hotel;
  }
}
