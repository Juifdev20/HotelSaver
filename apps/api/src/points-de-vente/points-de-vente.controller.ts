import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { PointsDeVenteService } from "./points-de-vente.service";
import { CreerPointDeVenteDto, ModifierPointDeVenteDto } from "./dto/points-de-vente.dto";

/** Points de vente de l'hôtel : lecture par tout le personnel (noms affichés partout), création et modification par le PATRON seul. */
@Controller("points-de-vente")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class PointsDeVenteController {
  constructor(private readonly service: PointsDeVenteService) {}

  @Get()
  @Roles(Role.PATRON, Role.RECEPTIONNISTE, Role.CAFETARIA, Role.COMPTABLE, Role.CAISSIER, Role.MAGASINIER, Role.RESTAURANT)
  lister(@CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.lister(currentUser.hotelId);
  }

  @Post()
  @Roles(Role.PATRON)
  creer(@Body() dto: CreerPointDeVenteDto, @CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.creer(currentUser.hotelId, dto);
  }

  @Patch(":id")
  @Roles(Role.PATRON)
  modifier(@Param("id") id: string, @Body() dto: ModifierPointDeVenteDto, @CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.modifier(currentUser.hotelId, id, dto);
  }
}
