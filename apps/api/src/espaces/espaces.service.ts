import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import type { CatalogueEspaces, Espace, OptionEspace, TypeActivite } from "@hotel-chicago/types";
import {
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
import {
  CreerActiviteDto,
  CreerEspaceDto,
  CreerOptionDto,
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
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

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
