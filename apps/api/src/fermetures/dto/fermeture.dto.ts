import { Type } from "class-transformer";
import { ArrayMaxSize, IsArray, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { MAX_QUANTITE_LIGNE } from "@hotel-chicago/regles";

/** Lot 3 : comptage d'un article à la fermeture. Absent ou vide = le vendeur confirme le stock attendu. */
export class ComptageDto {
  @IsUUID(undefined, { message: "produitId doit être un identifiant valide." })
  produitId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Min(0, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Max(MAX_QUANTITE_LIGNE)
  compte?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Min(0, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Max(MAX_QUANTITE_LIGNE)
  moisie?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Min(0, { message: "Les quantités comptées, la moisie et la casse ne peuvent pas être négatives." })
  @Max(MAX_QUANTITE_LIGNE)
  casse?: number;
}

export class FermerJourneeDto {
  @IsUUID(undefined, { message: "pointDeVenteId doit être un identifiant valide." })
  pointDeVenteId!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3000)
  @ValidateNested({ each: true })
  @Type(() => ComptageDto)
  comptages?: ComptageDto[];

  /** Espèces remises par le vendeur, par devise. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "Les espèces remises ne peuvent pas être négatives." })
  @Min(0, { message: "Les espèces remises ne peuvent pas être négatives." })
  @Max(1_000_000_000_000)
  especesUSD?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "Les espèces remises ne peuvent pas être négatives." })
  @Min(0, { message: "Les espèces remises ne peuvent pas être négatives." })
  @Max(1_000_000_000_000)
  especesCDF?: number;

  /** Obligatoire s'il y a une différence entre le remis et le dû. */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;
}

export class RouvrirFermetureDto {
  @IsString()
  @MaxLength(300)
  motif!: string;
}
