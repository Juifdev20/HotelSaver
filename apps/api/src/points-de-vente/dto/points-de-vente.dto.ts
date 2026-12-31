import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

const TYPES = ["COMPTOIR", "RESTAURANT", "MAGASIN"] as const;

export class CreerPointDeVenteDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom du point de vente est obligatoire." })
  @MaxLength(40, { message: "Le nom du point de vente doit faire 40 caractères au plus." })
  nom!: string;

  @IsOptional()
  @IsIn(TYPES, { message: "Le type doit être COMPTOIR, RESTAURANT ou MAGASIN." })
  type?: (typeof TYPES)[number];
}

export class ModifierPointDeVenteDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: "Le nom du point de vente ne peut pas être vide." })
  @MaxLength(40, { message: "Le nom du point de vente doit faire 40 caractères au plus." })
  nom?: string;

  @IsOptional()
  @IsBoolean({ message: "actif doit être vrai ou faux." })
  actif?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(999)
  ordre?: number;
}
