import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { ApprovisionnementService } from "./approvisionnement.service";
import { CreerDemandeDto, CreerLivraisonDto, CreerTransfertDto, MotifDto, RecevoirTransfertDto } from "./dto/approvisionnement.dto";

const TOUS = [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER, Role.CAFETARIA, Role.RESTAURANT] as const;
const MAGASIN = [Role.PATRON, Role.COMPTABLE, Role.MAGASINIER] as const;

/**
 * Approvisionnement (lot 2.3) : ouvert par la fonction MAGASIN de la formule. Les rôles de chaque route sont larges ; la règle fine (quel
 * vendeur, quel point de vente) est dans le service, avec les mêmes messages que le hors ligne (packages/regles).
 */
@Fonction("MAGASIN")
@Controller("approvisionnement")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class ApprovisionnementController {
  constructor(private readonly service: ApprovisionnementService) {}

  @Get("transferts")
  @Roles(...TOUS)
  listerTransferts(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.listerTransferts(u);
  }

  @Post("transferts")
  @Roles(...MAGASIN)
  creerTransfert(@Body() dto: CreerTransfertDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerTransfert(dto, u);
  }

  @Post("transferts/:id/recevoir")
  @Roles(...TOUS)
  recevoir(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RecevoirTransfertDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.recevoirTransfert(id, dto, u);
  }

  @Post("transferts/:id/annuler")
  @Roles(...MAGASIN)
  annulerTransfert(@Param("id", ParseUUIDPipe) id: string, @Body() dto: MotifDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.annulerTransfert(id, dto.motif, u);
  }

  @Get("demandes")
  @Roles(...TOUS)
  listerDemandes(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.listerDemandes(u);
  }

  @Post("demandes")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.CAFETARIA, Role.RESTAURANT)
  creerDemande(@Body() dto: CreerDemandeDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerDemande(dto, u);
  }

  @Post("demandes/:id/refuser")
  @Roles(...MAGASIN)
  refuser(@Param("id", ParseUUIDPipe) id: string, @Body() dto: MotifDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.refuserDemande(id, dto.motif, u);
  }

  @Post("demandes/:id/annuler")
  @Roles(...TOUS)
  annulerDemande(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.annulerDemande(id, u);
  }

  // Lot 6.2 : le restaurant enregistre (et voit) ses achats directs de matières premières.
  @Get("livraisons")
  @Roles(...MAGASIN, Role.RESTAURANT)
  listerLivraisons(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.listerLivraisons(u);
  }

  @Post("livraisons")
  @Roles(...MAGASIN, Role.RESTAURANT)
  creerLivraison(@Body() dto: CreerLivraisonDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerLivraison(dto, u);
  }

  @Post("livraisons/:id/valider")
  @Roles(Role.PATRON, Role.COMPTABLE)
  valider(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.validerLivraison(id, u);
  }
}
