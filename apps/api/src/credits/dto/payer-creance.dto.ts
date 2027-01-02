import { Type } from "class-transformer";
import { IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { MESSAGE_MODE_PAIEMENT_CREANCE, MESSAGE_MONTANT_PAIEMENT_CREANCE, MODES_PAIEMENT_CREANCE } from "@hotel-chicago/regles";

const MAX_MONTANT = 1e12;

/** Lot 5.2 : le client paie tout ou partie de son crédit (au moins un montant, dans l'une ou l'autre devise). */
export class PayerCreanceDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: MESSAGE_MONTANT_PAIEMENT_CREANCE })
  @Min(0, { message: MESSAGE_MONTANT_PAIEMENT_CREANCE })
  @Max(MAX_MONTANT)
  montantUSD?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 0 }, { message: MESSAGE_MONTANT_PAIEMENT_CREANCE })
  @Min(0, { message: MESSAGE_MONTANT_PAIEMENT_CREANCE })
  @Max(MAX_MONTANT)
  montantCDF?: number;

  @IsIn([...MODES_PAIEMENT_CREANCE], { message: MESSAGE_MODE_PAIEMENT_CREANCE })
  modePaiement!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  referencePaiement?: string;

  /** Identifiant choisi par l'appareil (repris s'il est libre). */
  @IsOptional()
  @IsUUID()
  id?: string;

  /** Heure du geste sur l'appareil (paiement fait sans connexion). */
  @IsOptional()
  @IsDateString()
  le?: string;
}
