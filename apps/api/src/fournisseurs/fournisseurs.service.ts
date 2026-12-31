import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import type { Fournisseur } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { CreerFournisseurDto, ModifierFournisseurDto } from "./dto/fournisseurs.dto";

/** Garde-fou : une liste de fournisseurs n'est jamais illimitée. */
export const MAX_FOURNISSEURS = 500;

const SELECTION = { id: true, nom: true, telephone: true, note: true, actif: true } satisfies Prisma.FournisseurSelect;

const nettoyerNom = (nom: string) => nom.trim().replace(/\s+/g, " ");
/** Texte facultatif : espaces retirés, chaîne vide = rien. `undefined` = champ non envoyé (inchangé). */
const facultatif = (v: string | null | undefined): string | null | undefined => (v === undefined ? undefined : v === null ? null : v.trim() || null);

/**
 * Fournisseurs de l'hôtel (lot 2, 31/12/2026) : le patron, le comptable et le magasin les tiennent à jour ; on ne les supprime pas
 * (les livraisons s'y rattacheront), on les désactive. Le `hotelId` vient TOUJOURS du jeton.
 */
@Injectable()
export class FournisseursService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  lister(hotelId: string): Promise<Fournisseur[]> {
    return this.prisma.fournisseur.findMany({ where: { hotelId }, select: SELECTION, orderBy: [{ actif: "desc" }, { nom: "asc" }], take: MAX_FOURNISSEURS });
  }

  async creer(hotelId: string, dto: CreerFournisseurDto): Promise<Fournisseur> {
    const nom = nettoyerNom(dto.nom);
    if (!nom) throw new BadRequestException("Le nom du fournisseur est obligatoire.");
    if ((await this.prisma.fournisseur.count({ where: { hotelId } })) >= MAX_FOURNISSEURS) {
      throw new BadRequestException(`Un hôtel peut avoir ${MAX_FOURNISSEURS} fournisseurs au plus.`);
    }
    try {
      return await this.prisma.fournisseur.create({
        data: { hotelId, nom, telephone: facultatif(dto.telephone) ?? null, note: facultatif(dto.note) ?? null },
        select: SELECTION,
      });
    } catch (error) {
      throw this.conflitNom(error, nom);
    }
  }

  async modifier(hotelId: string, id: string, dto: ModifierFournisseurDto): Promise<Fournisseur> {
    const existant = await this.prisma.fournisseur.findFirst({ where: { id, hotelId }, select: { id: true } });
    if (!existant) throw new NotFoundException("Ce fournisseur n'existe pas.");
    const nom = dto.nom === undefined ? undefined : nettoyerNom(dto.nom);
    if (nom === "") throw new BadRequestException("Le nom du fournisseur ne peut pas être vide.");
    try {
      return await this.prisma.fournisseur.update({
        where: { id, hotelId },
        data: { nom, telephone: facultatif(dto.telephone), note: facultatif(dto.note), actif: dto.actif, syncVersion: { increment: 1 } },
        select: SELECTION,
      });
    } catch (error) {
      throw this.conflitNom(error, nom ?? "");
    }
  }

  private conflitNom(error: unknown, nom: string): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return new ConflictException(`Un fournisseur s'appelle déjà « ${nom} ».`);
    }
    return error;
  }
}
