import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class CreerFournisseurDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom du fournisseur est obligatoire." })
  @MaxLength(80, { message: "Le nom du fournisseur doit faire 80 caractères au plus." })
  nom!: string;

  @IsOptional()
  @IsString()
  @MaxLength(30, { message: "Le téléphone doit faire 30 caractères au plus." })
  telephone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: "La note doit faire 300 caractères au plus." })
  note?: string | null;
}

export class ModifierFournisseurDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: "Le nom du fournisseur ne peut pas être vide." })
  @MaxLength(80, { message: "Le nom du fournisseur doit faire 80 caractères au plus." })
  nom?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30, { message: "Le téléphone doit faire 30 caractères au plus." })
  telephone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300, { message: "La note doit faire 300 caractères au plus." })
  note?: string | null;

  @IsOptional()
  @IsBoolean({ message: "actif doit être vrai ou faux." })
  actif?: boolean;
}
