import { Inject, Injectable, Optional } from "@nestjs/common";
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
export type ReglagesHotel = Record<ChampReglage, boolean> & Record<(typeof SEUILS)[number], string | null>;

const SELECTION = Object.fromEntries([...CHAMPS, ...SEUILS].map((c) => [c, true])) as Record<ChampReglage | (typeof SEUILS)[number], true>;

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
    const data: Record<string, boolean | number | null> = {};
    for (const champ of CHAMPS) if (dto[champ] !== undefined) data[champ] = dto[champ]!;
    for (const champ of SEUILS) if (dto[champ] !== undefined) data[champ] = dto[champ] ?? null;

    const ligne = await this.prisma.hotel.update({ where: { id: hotelId }, data, select: SELECTION });
    const hotel: ReglagesHotel = { ...ligne, seuilApprobationUSD: ligne.seuilApprobationUSD?.toString() ?? null, seuilApprobationCDF: ligne.seuilApprobationCDF?.toString() ?? null };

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
