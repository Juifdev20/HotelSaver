import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { IsIn, IsInt, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { MESSAGE_PLAFOND_INVALIDE, MESSAGE_RELANCE_INVALIDE, MESSAGE_SEUIL_ALERTE_CREDIT, MOYENS_RELANCE } from "@hotel-chicago/regles";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { Operationnel } from "../common/decorators/operationnel.decorator";
import { CreditsService } from "./credits.service";
import { PayerCreanceDto } from "./dto/payer-creance.dto";

export class PlafondCreditDto {
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: MESSAGE_PLAFOND_INVALIDE })
  @Min(0, { message: MESSAGE_PLAFOND_INVALIDE })
  @Max(1e12)
  plafondCreditUSD?: number | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: MESSAGE_PLAFOND_INVALIDE })
  @Min(0, { message: MESSAGE_PLAFOND_INVALIDE })
  @Max(1e12)
  plafondCreditCDF?: number | null;
}

export class RelanceDto {
  @IsIn([...MOYENS_RELANCE], { message: MESSAGE_RELANCE_INVALIDE })
  moyen!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ReglagesCreditsDto {
  @ValidateIf((_o, v) => v !== null)
  @IsInt({ message: MESSAGE_SEUIL_ALERTE_CREDIT })
  @Min(1, { message: MESSAGE_SEUIL_ALERTE_CREDIT })
  @Max(365, { message: MESSAGE_SEUIL_ALERTE_CREDIT })
  joursAlerteCredit!: number | null;
}

const LECTEURS = [Role.CAFETARIA, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.PATRON];

/** Lot 5.1 : créances et clients d'honneur (fonction CAFETERIA, comme la vente). */
@Fonction("CAFETERIA")
@Controller("credits")
@UseGuards(SupabaseAuthGuard, RolesGuard)
export class CreditsController {
  constructor(private readonly service: CreditsService) {}

  @Get("creances")
  @Roles(...LECTEURS)
  creances(@CurrentUser() u: UtilisateurAuthentifie, @Query("statut") statut?: string) {
    return this.service.listerCreances(u, ["OUVERTE", "SOLDEE", "ANNULEE"].includes(statut ?? "") ? statut : undefined);
  }

  @Get("clients")
  @Roles(...LECTEURS)
  clients(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.listerClients(u);
  }

  /** Lot 5.2 : les paiements reçus (ou ceux d'un crédit). */
  @Get("paiements")
  @Roles(...LECTEURS)
  paiements(@CurrentUser() u: UtilisateurAuthentifie, @Query("creanceId") creanceId?: string) {
    return this.service.listerPaiements(u, creanceId && /^[0-9a-f-]{36}$/i.test(creanceId) ? creanceId : undefined);
  }

  /** Lot 5.2 : le client paie son crédit, au comptoir (l'argent entre dans la journée de ce comptoir). */
  @Operationnel()
  @Post("creances/:id/payer")
  @Roles(Role.CAFETARIA, Role.RESTAURANT, Role.PATRON)
  payer(@Param("id", ParseUUIDPipe) id: string, @Body() dto: PayerCreanceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.payer(u, id, dto);
  }

  /** Lot 5.3 : noter une relance (appel, SMS, visite…). */
  @Post("creances/:id/relancer")
  @Roles(Role.CAFETARIA, Role.RESTAURANT, Role.COMPTABLE, Role.CAISSIER, Role.PATRON)
  relancer(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RelanceDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.relancer(u, id, dto);
  }

  /** Lot 5.3 : séjours terminés sans facture (ce que les clients partis doivent encore). */
  @Get("sejours")
  @Roles(Role.COMPTABLE, Role.CAISSIER, Role.PATRON, Role.RECEPTIONNISTE)
  sejours(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.sejoursNonPayes(u);
  }

  /** Lot 5.3 : délai d'alerte des crédits en retard. */
  @Get("reglages")
  @Roles(...LECTEURS)
  reglages(@CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.lireReglages(u);
  }

  @Patch("reglages")
  @Roles(Role.COMPTABLE, Role.PATRON)
  modifierReglages(@Body() dto: ReglagesCreditsDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierReglages(u, dto);
  }

  /** Plafond de crédit d'un comptoir (ce qu'un client peut devoir au total) : comptable ou patron. */
  @Patch("plafonds/:pointDeVenteId")
  @Roles(Role.COMPTABLE, Role.PATRON)
  plafond(@Param("pointDeVenteId", ParseUUIDPipe) id: string, @Body() dto: PlafondCreditDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierPlafond(u, id, dto);
  }
}
