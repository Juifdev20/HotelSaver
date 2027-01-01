import { Type } from "class-transformer";
import { IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from "class-validator";
import { MESSAGE_COMPTE_CLOTURE, MESSAGE_MONTANT_VERSEMENT, MESSAGE_SOURCE_VERSEMENT } from "@hotel-chicago/regles";

const MAX_MONTANT = 1_000_000_000_000;

/** Lot 4.1 : la caisse confirme ce qu'elle a compté. */
export class RecevoirVersementDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: MESSAGE_MONTANT_VERSEMENT })
  @Min(0, { message: MESSAGE_MONTANT_VERSEMENT })
  @Max(MAX_MONTANT)
  recuUSD?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: MESSAGE_MONTANT_VERSEMENT })
  @Min(0, { message: MESSAGE_MONTANT_VERSEMENT })
  @Max(MAX_MONTANT)
  recuCDF?: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;

  /** Lot 4.3 : mode de paiement de la liste de l'hôtel (absent = espèces) ; n° de transaction exigé hors espèces (vérifié par le service). */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  modePaiement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  referencePaiement?: string;
}

/** Lot 4.4 : clôture de la caisse centrale — l'argent compté (les deux devises, 0 permis). `le` : heure du geste fait sans connexion. */
export class CloturerCaisseDto {
  @Type(() => Number)
  @IsNumber({}, { message: MESSAGE_COMPTE_CLOTURE })
  @Min(0, { message: MESSAGE_COMPTE_CLOTURE })
  @Max(MAX_MONTANT)
  compteUSD!: number;

  @Type(() => Number)
  @IsNumber({}, { message: MESSAGE_COMPTE_CLOTURE })
  @Min(0, { message: MESSAGE_COMPTE_CLOTURE })
  @Max(MAX_MONTANT)
  compteCDF!: number;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;

  @IsOptional()
  @IsDateString()
  le?: string;
}

export class AnnulerReceptionDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;
}

/** Une entrée enregistrée directement par la caisse (logement, espace, autre). */
export class CreerVersementDto extends RecevoirVersementDto {
  @IsIn(["RECEPTION", "ESPACE", "AUTRE"], { message: MESSAGE_SOURCE_VERSEMENT })
  source!: "RECEPTION" | "ESPACE" | "AUTRE";

  @IsString()
  @MaxLength(200)
  libelle!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  remisParNom?: string;

  @IsOptional()
  @IsUUID(undefined, { message: "pointDeVenteId doit être un identifiant valide." })
  pointDeVenteId?: string;
}
