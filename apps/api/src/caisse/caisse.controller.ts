import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { CaisseService } from "./caisse.service";
import { AnnulerReceptionDto, CloturerCaisseDto, CreerVersementDto, RecevoirVersementDto } from "./dto/versement.dto";

/** Lot 4.1 : caisse centrale (fonction CAISSE_CENTRALE). Qui tient la caisse (caissier, sinon comptable, sinon patron) : dans le service. */
@Fonction("CAISSE_CENTRALE")
@Controller("caisse")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class CaisseController {
  constructor(private readonly service: CaisseService) {}

  @Get("versements")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER, Role.CAFETARIA, Role.RESTAURANT)
  lister(@CurrentUser() u: UtilisateurAuthentifie, @Query("statut") statut?: string) {
    return this.service.lister(u, { statut: ["A_RECEVOIR", "RECU", "ANNULE"].includes(statut ?? "") ? statut : undefined });
  }

  @Post("versements")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER)
  creer(@Body() dto: CreerVersementDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creer(dto, u);
  }

  @Post("versements/:id/recevoir")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER)
  recevoir(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RecevoirVersementDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.recevoir(id, dto, u);
  }

  @Post("versements/:id/annuler-reception")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER)
  annulerReception(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AnnulerReceptionDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.annulerReception(id, dto.motif, u);
  }

  /** Lot 4.4 : clôtures de la caisse centrale (une par jour). */
  @Get("clotures")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER)
  listerClotures(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.listerClotures(u);
  }

  @Post("clotures")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER)
  cloturer(@Body() dto: CloturerCaisseDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.cloturer({ ...dto, le: undefined }, u);
  }

  /** Lot 4.3 : visa du bon d'entrée (comptable, à défaut patron). */
  @Post("versements/:id/viser")
  @Roles(Role.PATRON, Role.COMPTABLE)
  viser(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.viser(id, u);
  }
}
