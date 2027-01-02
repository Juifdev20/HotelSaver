import { Body, Controller, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { FournisseursService } from "./fournisseurs.service";
import { CreerFournisseurDto, ModifierFournisseurDto } from "./dto/fournisseurs.dto";

/** Fournisseurs : ceux qui achètent ou reçoivent la marchandise (patron, comptable, magasin). */
@Controller("fournisseurs")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class FournisseursController {
  constructor(private readonly service: FournisseursService) {}

  @Get()
  // Lot 6.2 : le restaurant choisit le fournisseur de ses achats directs (lecture seule).
  @Roles(Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.RESTAURANT)
  lister(@CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.lister(currentUser.hotelId);
  }

  @Post()
  @Roles(Role.PATRON, Role.COMPTABLE, Role.MAGASINIER)
  creer(@Body() dto: CreerFournisseurDto, @CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.creer(currentUser.hotelId, dto);
  }

  @Patch(":id")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.MAGASINIER)
  modifier(@Param("id") id: string, @Body() dto: ModifierFournisseurDto, @CurrentUser() currentUser: UtilisateurAuthentifie) {
    return this.service.modifier(currentUser.hotelId, id, dto);
  }
}
