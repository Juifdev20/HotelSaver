import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, UseGuards } from "@nestjs/common";
import { IsNumber, IsOptional, Max, Min, ValidateIf } from "class-validator";
import { MESSAGE_PLAFOND_INVALIDE } from "@hotel-chicago/regles";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { RolesGuard } from "../common/guards/roles.guard";
import { Roles } from "../common/decorators/roles.decorator";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { Fonction } from "../common/decorators/fonction.decorator";
import { CreditsService } from "./credits.service";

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

  /** Plafond de crédit d'un comptoir (ce qu'un client peut devoir au total) : comptable ou patron. */
  @Patch("plafonds/:pointDeVenteId")
  @Roles(Role.COMPTABLE, Role.PATRON)
  plafond(@Param("pointDeVenteId", ParseUUIDPipe) id: string, @Body() dto: PlafondCreditDto, @CurrentUser() u: UtilisateurAuthentifie) {
    return this.service.modifierPlafond(u, id, dto);
  }
}
