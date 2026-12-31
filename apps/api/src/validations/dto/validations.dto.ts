import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Length, MaxLength, Max, Min } from "class-validator";

/** Refuser une dépense ou une perte : le motif est obligatoire (vérifié aussi dans le service, avec le message partagé). */
export class RefuserDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motif?: string;
}

/** Déclarer une perte ou une casse (lot 4.2). Le stock ne bouge qu'à la validation. */
export class DeclarerPerteDto {
  @IsUUID("4", { message: "produitId doit être un identifiant valide." })
  produitId!: string;

  @IsNumber({ maxDecimalPlaces: 3 }, { message: "La quantité perdue doit être un nombre supérieur à zéro." })
  @Min(0.001, { message: "La quantité perdue doit être un nombre supérieur à zéro." })
  @Max(1_000_000)
  quantite!: number;

  @IsIn(["MOISIE", "CASSE", "AUTRE"], { message: "Choisissez le genre de perte : moisie (abîmé, périmé), casse ou autre." })
  categorie!: "MOISIE" | "CASSE" | "AUTRE";

  @IsString()
  @Length(3, 300, { message: "Expliquez ce qui s'est passé (3 caractères au moins)." })
  motif!: string;

  /** Le magasin (ou le comptable) choisit l'endroit ; un vendeur déclare toujours pour SON comptoir. */
  @IsOptional()
  @IsUUID("4")
  pointDeVenteId?: string;
}

/** Lot 4.3 : payer une dépense — à qui (absent = l'auteur de la demande), par quel mode, avec quel n° de transaction. */
export class PayerDepenseDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  payeA?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  modePaiement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  referencePaiement?: string;
}

export class FiltreStatutDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  statut?: string;
}
