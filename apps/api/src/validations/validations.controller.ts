import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UploadedFile, UseGuards, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Inject } from "@nestjs/common";
import { PrismaClient } from "@hotel-chicago/database";
import { Role, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { PRISMA } from "../prisma/prisma.module";
import { TAILLE_MAX_ENVOI_OCTETS } from "../media/traiter-image";
import { DeclarerPerteDto, FiltreStatutDto, PayerDepenseDto, RefuserDto } from "./dto/validations.dto";
import { ValidationsService } from "./validations.service";

const VALIDATEURS = [Role.COMPTABLE, Role.PATRON];
const CAISSE = [Role.CAISSIER, Role.COMPTABLE, Role.PATRON];
const TOUS = [Role.RECEPTIONNISTE, Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.CAISSIER, Role.PATRON];

/**
 * Lot 4.2 : dépenses validées (valider, refuser, payer, pièce justificative) et pertes déclarées. Le détail des droits (seuil du patron,
 * jamais sa propre demande, qui tient la caisse) est dans le service, avec les règles de packages/regles.
 */
@Controller("validations")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class ValidationsController {
  constructor(
    private readonly validations: ValidationsService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
  ) {}

  /** Dépenses d'un statut, sans période : à valider, à payer, ou PAYEE PAR LA CAISSE (sorties du livre de caisse). Comptable, patron, caisse. */
  @Get("depenses")
  @Roles(...CAISSE)
  async depenses(@Query() q: FiltreStatutDto, @CurrentUser() user: UtilisateurAuthentifie) {
    const payees = q.statut === "PAYEE";
    const lignes = await this.prisma.depense.findMany({
      where: {
        hotelId: user.hotelId,
        annulee: false,
        ...(payees ? { statut: "PAYEE", payeeLe: { not: null } } : q.statut ? { statut: q.statut } : { statut: { in: ["DEMANDEE", "VALIDEE"] } }),
      },
      orderBy: { createdAt: "asc" },
      take: payees ? 5000 : 500,
    });
    return lignes.map((l) => ({ ...l, date: l.date.toISOString().slice(0, 10) }));
  }

  @Post("depenses/:id/valider")
  @Roles(...VALIDATEURS)
  validerDepense(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.validerDepense(id, user);
  }

  @Post("depenses/:id/refuser")
  @Roles(...VALIDATEURS)
  refuserDepense(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RefuserDto, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.refuserDepense(id, dto.motif, user);
  }

  @Post("depenses/:id/payer")
  @Roles(...CAISSE)
  payerDepense(@Param("id", ParseUUIDPipe) id: string, @Body() dto: PayerDepenseDto, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.payerDepense(id, user, {}, dto);
  }

  /** multipart/form-data, champ `fichier` : photo de la facture ou du reçu (réduite en WebP, bucket privé). */
  @Post("depenses/:id/justificatif")
  @Roles(...TOUS)
  @UseInterceptors(FileInterceptor("fichier", { limits: { fileSize: TAILLE_MAX_ENVOI_OCTETS, files: 1 } }))
  justificatif(@Param("id", ParseUUIDPipe) id: string, @UploadedFile() fichier: Express.Multer.File | undefined, @CurrentUser() user: UtilisateurAuthentifie) {
    if (!fichier) throw new BadRequestException("Aucun fichier reçu (champ « fichier »).");
    return this.validations.joindreJustificatif(id, fichier.buffer, user);
  }

  /** Lien de 5 minutes vers la photo. */
  @Get("depenses/:id/justificatif")
  @Roles(...TOUS)
  urlJustificatif(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.urlJustificatif(id, user);
  }

  @Get("pertes")
  @Roles(Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER, Role.COMPTABLE, Role.PATRON)
  pertes(@Query() q: FiltreStatutDto, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.listerPertes(user, q.statut);
  }

  @Post("pertes")
  @Roles(Role.CAFETARIA, Role.RESTAURANT, Role.MAGASINIER)
  declarerPerte(@Body() dto: DeclarerPerteDto, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.declarerPerte(dto, user);
  }

  @Post("pertes/:id/valider")
  @Roles(...VALIDATEURS)
  validerPerte(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.validerPerte(id, user);
  }

  @Post("pertes/:id/refuser")
  @Roles(...VALIDATEURS)
  refuserPerte(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RefuserDto, @CurrentUser() user: UtilisateurAuthentifie) {
    return this.validations.refuserPerte(id, dto.motif, user);
  }
}
