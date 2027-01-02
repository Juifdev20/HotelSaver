import { Devise, TypeProduit } from "@hotel-chicago/database";
import { Type } from "class-transformer";
import { ChampCodeBarres } from "./code-barres";
import { MAX_LIGNES_RECETTE, MESSAGE_RECETTE_TROP_LONGUE, MESSAGE_UNITE_INVALIDE, UNITES_MATIERE } from "@hotel-chicago/regles";
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, IsUrl, MaxLength, Min } from "class-validator";

export class CreateProduitDto {
  @IsString()
  @IsNotEmpty({ message: "Le nom du produit est obligatoire." })
  nom!: string;

  @IsString()
  @IsNotEmpty({ message: "La catégorie est obligatoire (ex: Boissons, Plats, Snacks)." })
  categorie!: string;

  @Type(() => Number)
  // Lot 6.2 : 0 accepté pour une matière (elle ne se vend pas) ; le service refuse 0 pour le reste (raisonRefusPrixProduit).
  @Min(0, { message: "Le prix doit être un nombre positif." })
  prix!: number;

  @IsEnum(Devise, { message: "La devise doit être USD ou CDF." })
  devise!: Devise;

  /** PLAT = préparé en cuisine (photo/description, publiable sur le site, sans
   * stock compté) ; ARTICLE = produit de comptoir stocké (défaut). */
  @IsOptional()
  @IsEnum(TypeProduit, { message: "Le type doit être ARTICLE, PLAT ou MATIERE." })
  typeProduit?: TypeProduit;

  @IsOptional()
  @IsUrl(undefined, { message: "La photo doit être une URL valide (Supabase Storage)." })
  photo?: string;

  /** Stock initial déclaré à la création — les changements ultérieurs passent
   * uniquement par le module Stock (voir StockModule), jamais par ce DTO. */
  @IsOptional()
  @Type(() => Number)
  @Min(0, { message: "Le stock initial ne peut pas être négatif." })
  stockActuel?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0, { message: "Le seuil d'alerte ne peut pas être négatif." })
  seuilAlerte?: number;

  @IsOptional()
  @Type(() => Number)
  @Min(0, { message: "Le prix d'achat ne peut pas être négatif." })
  prixAchat?: number;

  /** Visible et commandable sur le site public de l'hôtel (page « Cuisine »,
   * si l'hôtel a activé commandeWebActivee). false = comptoir uniquement. */
  @IsOptional()
  @IsBoolean()
  commandableEnLigne?: boolean;

  /** Description affichée sur la page publique (ingrédients, format…). */
  @IsOptional()
  @IsString()
  description?: string;

  /** PLAT uniquement : nombre de portions préparées pouvant être vendues.
   * Absent = illimité (cuisine à la commande) ; décrémenté à chaque vente. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "Les portions disponibles doivent être un nombre entier." })
  @Min(0, { message: "Les portions disponibles ne peuvent pas être négatives." })
  portionsDisponibles?: number;

  /** ARTICLE seulement : code du fabricant ou EAN-13 interne (préfixe 2). */
  @ChampCodeBarres()
  codeBarres?: string;

  /** Conditionnement d'achat (lot 2) : nom du colis (« Casier », « Carton »). null = acheté à la pièce. */
  @IsOptional()
  @IsString()
  @MaxLength(40, { message: "Le nom du colis est trop long (40 caractères au plus)." })
  nomColis?: string | null;

  /** Pièces dans un colis (24, 12, 6…). null = acheté à la pièce. Contrôlé par raisonRefusConditionnement (packages/regles). */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: "Le nombre de pièces par colis doit être un nombre entier." })
  piecesParColis?: number | null;

  /** Lot 6.2 : unité de la quantité (kg, L…). null = à la pièce. */
  @IsOptional()
  @IsIn([...UNITES_MATIERE, null], { message: MESSAGE_UNITE_INVALIDE })
  unite?: string | null;

  /** Lot 6.3 : fiche technique d'un plat — [{ produitId, quantite }] ; vide ou null = aucune. Contrôlée par le service (raisonRefusRecette). */
  @IsOptional()
  @IsArray({ message: "La fiche technique doit être une liste." })
  @ArrayMaxSize(MAX_LIGNES_RECETTE, { message: MESSAGE_RECETTE_TROP_LONGUE })
  recette?: { produitId: string; quantite: number }[] | null;
}
