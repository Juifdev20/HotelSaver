import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { ParamChainePipe } from "../common/pipes/param-chaine.pipe";
import { FermeturesService } from "./fermetures.service";
import { FermerJourneeDto, RouvrirFermetureDto } from "./dto/fermeture.dto";

/** Lot 3 : fermeture de journée des points de vente (fonction CAFETERIA). La règle fine (quel vendeur, quel point) est dans le service. */
@Fonction("CAFETERIA")
@Controller("fermetures")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class FermeturesController {
  constructor(private readonly service: FermeturesService) {}

  @Get()
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAISSIER, Role.CAFETARIA, Role.RESTAURANT)
  lister(@CurrentUser() u: UtilisateurAuthentifie, @Query("pointDeVenteId") pointDeVenteId?: string) {
    return this.service.lister(u, pointDeVenteId || undefined);
  }

  @Get("preparer")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAFETARIA, Role.RESTAURANT)
  preparer(@CurrentUser() u: UtilisateurAuthentifie, @Query("pointDeVenteId", ParamChainePipe) pointDeVenteId: string) {
    return this.service.preparer(u, pointDeVenteId);
  }

  @Post()
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAFETARIA, Role.RESTAURANT)
  fermer(@Body() dto: FermerJourneeDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.fermer(dto, u);
  }

  @Post(":id/rouvrir")
  @Roles(Role.PATRON, Role.COMPTABLE)
  rouvrir(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RouvrirFermetureDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.rouvrir(id, dto.motif, u);
  }
}
