import { ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from "class-validator";
import { MESSAGE_LISTE_MODES, MESSAGE_PREFIXE_BON } from "@hotel-chicago/regles";

export class ModifierReglagesDto {
  /** Le patron peut-il aussi réaliser les opérations du quotidien (réserver, check-in/out, facturer, caisse) ? */
  @IsBoolean({ message: "patronPeutOperer doit être vrai ou faux." })
  @IsOptional()
  patronPeutOperer?: boolean;

  /** File de production cuisine active (écran Cuisine, cycle EN_ATTENTE → SERVI) ?
   * false = vente au comptoir : les lignes sont servies dès la vente. */
  @IsBoolean({ message: "cuisineActivee doit être vrai ou faux." })
  @IsOptional()
  cuisineActivee?: boolean;

  /** Onglet « Cuisine » sur le site public : les clients peuvent commander en
   * ligne (produits commandableEnLigne) et la cafétéria est notifiée. */
  @IsBoolean({ message: "commandeWebActivee doit être vrai ou faux." })
  @IsOptional()
  commandeWebActivee?: boolean;

  /** Organisation de l'hôtel (31/12/2026) : modules des grands hôtels. Activer le magasin crée le « Magasin central ». */
  @IsBoolean({ message: "magasinActive doit être vrai ou faux." })
  @IsOptional()
  magasinActive?: boolean;

  @IsBoolean({ message: "caisseCentraleActive doit être vrai ou faux." })
  @IsOptional()
  caisseCentraleActive?: boolean;

  @IsBoolean({ message: "tablesServeursActive doit être vrai ou faux." })
  @IsOptional()
  tablesServeursActive?: boolean;

  @IsBoolean({ message: "locationEspacesActive doit être vrai ou faux." })
  @IsOptional()
  locationEspacesActive?: boolean;

  /** Lot 4.2 : au-dessus de ce montant, seul le patron valide une dépense ou une perte. null = pas de seuil. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "Le seuil d'approbation doit être un nombre positif (laissez vide pour aucun seuil)." })
  @Min(0, { message: "Le seuil d'approbation doit être un nombre positif (laissez vide pour aucun seuil)." })
  @Max(1e12)
  seuilApprobationUSD?: number | null;

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsNumber({ maxDecimalPlaces: 2 }, { message: "Le seuil d'approbation doit être un nombre positif (laissez vide pour aucun seuil)." })
  @Min(0, { message: "Le seuil d'approbation doit être un nombre positif (laissez vide pour aucun seuil)." })
  @Max(1e12)
  seuilApprobationCDF?: number | null;

  /** Lot 4.3 : préfixes des carnets de bons (BE, BS…). */
  @IsOptional()
  @Matches(/^[A-Za-z0-9]{1,6}$/, { message: MESSAGE_PREFIXE_BON })
  prefixeBonEntree?: string;

  @IsOptional()
  @Matches(/^[A-Za-z0-9]{1,6}$/, { message: MESSAGE_PREFIXE_BON })
  prefixeBonSortie?: string;

  /** Lot 4.3 : modes de paiement de l'hôtel ; null = revenir à la liste de départ. « Espèces » reste toujours (vérifié par le service). */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsArray({ message: MESSAGE_LISTE_MODES })
  @ArrayMaxSize(15, { message: MESSAGE_LISTE_MODES })
  @IsString({ each: true, message: MESSAGE_LISTE_MODES })
  @MaxLength(30, { each: true, message: MESSAGE_LISTE_MODES })
  modesPaiement?: string[] | null;
}
