import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from "class-validator";
import { MAX_LIGNES_APPROVISIONNEMENT, MAX_QUANTITE_LIGNE } from "@hotel-chicago/regles";

/** Lot 2.3 : corps des routes d'approvisionnement (et des opérations de synchronisation équivalentes). */
export class LigneQuantiteDto {
  @IsUUID(undefined, { message: "produitId doit être un identifiant valide." })
  produitId!: string;

  @Type(() => Number)
  @IsNumber({}, { message: "Chaque quantité doit être un nombre positif." })
  @Min(0.001, { message: "Chaque quantité doit être un nombre positif." })
  @Max(MAX_QUANTITE_LIGNE)
  quantite!: number;
}

export class LigneLivraisonDto extends LigneQuantiteDto {
  /** Nombre de casiers/cartons saisis (pour mémoire : `quantite` est déjà en pièces). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(MAX_QUANTITE_LIGNE)
  colis?: number;

  /** Prix d'achat d'UNE pièce, dans la devise du produit. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(1_000_000_000)
  prixAchatUnitaire?: number;
}

export class CreerLivraisonDto {
  @IsOptional()
  @IsUUID(undefined, { message: "fournisseurId doit être un identifiant valide." })
  fournisseurId?: string;

  @IsUUID(undefined, { message: "pointDeVenteId doit être un identifiant valide." })
  pointDeVenteId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsArray()
  @ArrayMinSize(1, { message: "Ajoutez au moins un article." })
  @ArrayMaxSize(MAX_LIGNES_APPROVISIONNEMENT)
  @ValidateNested({ each: true })
  @Type(() => LigneLivraisonDto)
  lignes!: LigneLivraisonDto[];
}

export class CreerTransfertDto {
  @IsUUID(undefined, { message: "sourceId doit être un identifiant valide." })
  sourceId!: string;

  @IsUUID(undefined, { message: "destinationId doit être un identifiant valide." })
  destinationId!: string;

  @IsOptional()
  @IsUUID(undefined, { message: "demandeId doit être un identifiant valide." })
  demandeId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsArray()
  @ArrayMinSize(1, { message: "Ajoutez au moins un article." })
  @ArrayMaxSize(MAX_LIGNES_APPROVISIONNEMENT)
  @ValidateNested({ each: true })
  @Type(() => LigneQuantiteDto)
  lignes!: LigneQuantiteDto[];
}

export class LigneRecueDto {
  @IsUUID(undefined, { message: "produitId doit être un identifiant valide." })
  produitId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(MAX_QUANTITE_LIGNE)
  quantiteRecue!: number;
}

export class RecevoirTransfertDto {
  /** Quantités comptées à l'arrivée ; un article absent = reçu en entier. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LIGNES_APPROVISIONNEMENT)
  @ValidateNested({ each: true })
  @Type(() => LigneRecueDto)
  lignes?: LigneRecueDto[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;
}

export class CreerDemandeDto {
  @IsUUID(undefined, { message: "pointDeVenteId doit être un identifiant valide." })
  pointDeVenteId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;

  @IsArray()
  @ArrayMinSize(1, { message: "Ajoutez au moins un article." })
  @ArrayMaxSize(MAX_LIGNES_APPROVISIONNEMENT)
  @ValidateNested({ each: true })
  @Type(() => LigneQuantiteDto)
  lignes!: LigneQuantiteDto[];
}

export class MotifDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;
}

export const ACTIONS_TRANSFERT = ["RECEVOIR", "ANNULER"] as const;
export const ACTIONS_DEMANDE = ["REFUSER", "ANNULER"] as const;

export class ActionTransfertDto extends RecevoirTransfertDto {
  @IsIn(ACTIONS_TRANSFERT, { message: "action doit être RECEVOIR ou ANNULER." })
  action!: (typeof ACTIONS_TRANSFERT)[number];
}

export class ActionDemandeDto extends MotifDto {
  @IsIn(ACTIONS_DEMANDE, { message: "action doit être REFUSER ou ANNULER." })
  action!: (typeof ACTIONS_DEMANDE)[number];
}
