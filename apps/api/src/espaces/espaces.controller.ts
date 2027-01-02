import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { EspacesService } from "./espaces.service";
import {
  AnnulerReservationEspaceDto,
  CreerActiviteDto,
  CreerEspaceDto,
  CreerOptionDto,
  CreerReservationEspaceDto,
  ModifierActiviteDto,
  ModifierEspaceDto,
  ModifierOptionDto,
  PayerReservationEspaceDto,
  ReglagesEspacesDto,
} from "./dto/espaces.dto";

/** Lot 7.2 : ceux qui voient le calendrier (réserver : comptable, sinon réception, sinon patron ; encaisser : qui tient la caisse — dans le service). */
const CALENDRIER = [Role.PATRON, Role.COMPTABLE, Role.RECEPTIONNISTE, Role.CAISSIER] as const;
const date = (v?: string) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v) : undefined);

/** Rôles qui tiennent le catalogue et ses prix (comme tous les prix : le comptable, ou le patron). */
const GESTION = [Role.PATRON, Role.COMPTABLE] as const;

/**
 * Lot 7.1 : catalogue de la location d'espaces (fonction ESPACES). Lu par ceux qui réservent (réception quand il n'y a pas de comptable,
 * caisse qui encaisse) ; modifié par le patron ou le comptable.
 */
@Fonction("ESPACES")
@Controller("espaces")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class EspacesController {
  constructor(private readonly service: EspacesService) {}

  @Get("catalogue")
  @Roles(Role.PATRON, Role.COMPTABLE, Role.RECEPTIONNISTE, Role.CAISSIER)
  catalogue(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.catalogue(u.hotelId);
  }

  @Get("reservations")
  @Roles(...CALENDRIER)
  reservations(@CurrentUser() u: UtilisateurAuthentifie, @Query("du") du?: string, @Query("au") au?: string) {
    return this.service.listerReservations(u.hotelId, { du: date(du), au: date(au) });
  }

  @Get("reservations/:id")
  @Roles(...CALENDRIER)
  reservation(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.reservation(u.hotelId, id);
  }

  @Post("reservations")
  @Roles(...CALENDRIER)
  reserver(@Body() dto: CreerReservationEspaceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerReservation(u, dto);
  }

  @Post("reservations/:id/annuler")
  @Roles(...CALENDRIER)
  annulerReservation(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AnnulerReservationEspaceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.annulerReservation(u, id, dto.motif);
  }

  @Post("reservations/:id/payer")
  @Roles(...CALENDRIER)
  payerReservation(@Param("id", ParseUUIDPipe) id: string, @Body() dto: PayerReservationEspaceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.payerReservation(u, id, dto);
  }

  @Post()
  @Roles(...GESTION)
  creerEspace(@Body() dto: CreerEspaceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerEspace(u.hotelId, dto);
  }

  @Patch("reglages")
  @Roles(...GESTION)
  regler(@Body() dto: ReglagesEspacesDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.regler(u.hotelId, dto);
  }

  @Post("activites")
  @Roles(...GESTION)
  creerActivite(@Body() dto: CreerActiviteDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerActivite(u.hotelId, dto);
  }

  @Patch("activites/:id")
  @Roles(...GESTION)
  modifierActivite(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ModifierActiviteDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierActivite(u.hotelId, id, dto);
  }

  @Post("options")
  @Roles(...GESTION)
  creerOption(@Body() dto: CreerOptionDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.creerOption(u.hotelId, dto);
  }

  @Patch("options/:id")
  @Roles(...GESTION)
  modifierOption(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ModifierOptionDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierOption(u.hotelId, id, dto);
  }

  @Patch(":id")
  @Roles(...GESTION)
  modifierEspace(@Param("id", ParseUUIDPipe) id: string, @Body() dto: ModifierEspaceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierEspace(u.hotelId, id, dto);
  }
}
