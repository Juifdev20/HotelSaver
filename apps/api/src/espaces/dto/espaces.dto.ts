import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from "class-validator";
import { MAX_TARIFS_ESPACE, MESSAGE_TARIFS_TROP } from "@hotel-chicago/regles";
import type { TarifEspace } from "@hotel-chicago/types";

/** Lot 7.1 : la grille (`tarifs`) est contrôlée ligne par ligne dans le service, par la règle commune (raisonRefusTarifs). */
export class CreerEspaceDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'espace est obligatoire." })
  @MaxLength(80, { message: "Le nom de l'espace doit faire 80 caractères au plus." })
  nom!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: "La description doit faire 500 caractères au plus." })
  description?: string | null;

  @IsOptional()
  capacite?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TARIFS_ESPACE, { message: MESSAGE_TARIFS_TROP })
  tarifs?: TarifEspace[];

  @IsOptional()
  @IsInt()
  @Min(0)
  ordre?: number;
}

export class ModifierEspaceDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'espace ne peut pas être vide." })
  @MaxLength(80, { message: "Le nom de l'espace doit faire 80 caractères au plus." })
  nom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: "La description doit faire 500 caractères au plus." })
  description?: string | null;

  @IsOptional()
  capacite?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TARIFS_ESPACE, { message: MESSAGE_TARIFS_TROP })
  tarifs?: TarifEspace[];

  @IsOptional()
  @IsInt()
  @Min(0)
  ordre?: number;

  @IsOptional()
  @IsBoolean({ message: "actif doit être vrai ou faux." })
  actif?: boolean;
}

export class CreerActiviteDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'activité est obligatoire." })
  @MaxLength(60, { message: "Le nom de l'activité doit faire 60 caractères au plus." })
  nom!: string;
}

export class ModifierActiviteDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'activité ne peut pas être vide." })
  @MaxLength(60, { message: "Le nom de l'activité doit faire 60 caractères au plus." })
  nom?: string;

  @IsOptional()
  @IsBoolean({ message: "actif doit être vrai ou faux." })
  actif?: boolean;
}

export class CreerOptionDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'option est obligatoire." })
  @MaxLength(60, { message: "Le nom de l'option doit faire 60 caractères au plus." })
  nom!: string;

  @IsNumber({}, { message: "Le prix de l'option doit être un nombre." })
  prix!: number;

  @IsIn(["USD", "CDF"], { message: "La devise doit être USD ou CDF." })
  devise!: "USD" | "CDF";

  @IsOptional()
  @IsBoolean({ message: "parInvite doit être vrai ou faux." })
  parInvite?: boolean;
}

export class ModifierOptionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: "Le nom de l'option ne peut pas être vide." })
  @MaxLength(60, { message: "Le nom de l'option doit faire 60 caractères au plus." })
  nom?: string;

  @IsOptional()
  @IsNumber({}, { message: "Le prix de l'option doit être un nombre." })
  prix?: number;

  @IsOptional()
  @IsIn(["USD", "CDF"], { message: "La devise doit être USD ou CDF." })
  devise?: "USD" | "CDF";

  @IsOptional()
  @IsBoolean({ message: "parInvite doit être vrai ou faux." })
  parInvite?: boolean;

  @IsOptional()
  @IsBoolean({ message: "actif doit être vrai ou faux." })
  actif?: boolean;
}

export class ReglagesEspacesDto {
  @IsInt({ message: "L'acompte doit être un pourcentage entier entre 0 et 100." })
  acomptePourcent!: number;
}
