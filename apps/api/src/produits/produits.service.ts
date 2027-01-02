import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import { PRISMA } from "../prisma/prisma.module";
import { CreateProduitDto } from "./dto/create-produit.dto";
import { UpdateProduitDto } from "./dto/update-produit.dto";
import { FindProduitsQueryDto } from "./dto/find-produits.query.dto";
import { emplacementSepare, messagePlafondEssai, raisonRefusConditionnement, type PosteDeVente, raisonRefusPrixProduit, normaliserRecette, raisonRefusRecette } from "@hotel-chicago/regles";
import { plafondsEssaiDe } from "../common/abonnement/plafonds-essai";

/** Auteur d'un changement de prix (historique). */
export interface AuteurModification {
  userId: string;
  nom?: string;
}

/** Conditionnement saisi → valeurs enregistrées : nom nettoyé, et pas de nom de colis sans nombre de pièces (et inversement). */
function conditionnementNormalise(
  nomColis: string | null | undefined,
  piecesParColis: number | null | undefined
): { nomColis: string | null; piecesParColis: number | null } {
  const pieces = piecesParColis ?? null;
  const nom = typeof nomColis === "string" ? nomColis.trim() : null;
  const refus = raisonRefusConditionnement({ nomColis: nom, piecesParColis: pieces });
  if (refus) throw new BadRequestException(refus);
  return pieces === null ? { nomColis: null, piecesParColis: null } : { nomColis: nom, piecesParColis: pieces };
}

/** La fiche technique saisie n'est jamais écrite telle quelle : elle passe par recetteValidee (lot 6.3). */
function sansRecette<T extends { recette?: unknown }>(dto: T): Omit<T, "recette"> {
  const { recette: _recette, ...reste } = dto;
  return reste;
}

@Injectable()
export class ProduitsService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async findAll(query: FindProduitsQueryDto, hotelId: string, poste: PosteDeVente = {}) {
    const produits = await this.prisma.produit.findMany({
      where: { hotelId, categorie: query.categorie, actif: query.actif },
      orderBy: [{ categorie: "asc" }, { nom: "asc" }],
    });
    return this.stockDuPoste(produits, hotelId, poste);
  }

  async findOne(id: string, hotelId: string, poste: PosteDeVente = {}) {
    const produit = await this.prisma.produit.findUnique({ where: { id, hotelId } });
    if (!produit) {
      throw new NotFoundException(`Aucun produit trouvé avec l'identifiant ${id}.`);
    }
    return poste.pointDeVenteId ? (await this.stockDuPoste([produit], hotelId, poste))[0] : produit;
  }

  /**
   * Lot 2.2 : un vendeur d'un comptoir autre que le principal voit le stock de SON comptoir dans `stockActuel` (c'est là qu'il vend). Les
   * autres postes (patron, comptable…) et le comptoir principal voient le total, comme avant.
   */
  private async stockDuPoste<T extends { id: string; stockActuel: Prisma.Decimal }>(produits: T[], hotelId: string, poste: PosteDeVente): Promise<T[]> {
    const emplacement = emplacementSepare(poste);
    if (!emplacement || produits.length === 0) return produits;
    const lignes = await this.prisma.stockEmplacement.findMany({ where: { hotelId, pointDeVenteId: emplacement }, select: { produitId: true, quantite: true } });
    const parProduit = new Map(lignes.map((l) => [l.produitId, l.quantite]));
    return produits.map((p) => ({ ...p, stockActuel: parProduit.get(p.id) ?? new Prisma.Decimal(0) }));
  }

  /** « 6 001 234 » → « 6001234 » ; chaîne vide → null (pas de code). */
  private static normaliserCode(code: string | null | undefined): string | null | undefined {
    if (code === undefined || code === null) return code;
    const net = code.replace(/\s+/g, "");
    return net === "" ? null : net;
  }

  /** Un code-barres déjà pris dans l'hôtel (index unique hotelId+codeBarres)
   * devient un 409 lisible qui nomme le produit concerné. */
  private async ecrireAvecCodeUnique<T>(hotelId: string, code: string | null | undefined, ecrire: () => Promise<T>): Promise<T> {
    try {
      return await ecrire();
    } catch (error) {
      if (code && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const existant = await this.prisma.produit.findFirst({ where: { hotelId, codeBarres: code }, select: { nom: true } });
        throw new ConflictException(`Ce code-barres est déjà utilisé par « ${existant?.nom ?? "un autre produit"} ».`);
      }
      throw error;
    }
  }

  async create(dto: CreateProduitDto, hotelId: string) {
    // Essai gratuit : plafond de produits (18/10/2026) — vaut aussi pour les créations hors ligne (sync.service.ts passe par ici).
    const plafonds = await plafondsEssaiDe(this.prisma, hotelId);
    if (plafonds && (await this.prisma.produit.count({ where: { hotelId } })) >= plafonds.produits) {
      throw new BadRequestException(messagePlafondEssai.produits(plafonds.produits));
    }
    const refusPrix = raisonRefusPrixProduit(dto.typeProduit, Number(dto.prix));
    if (refusPrix) throw new BadRequestException(refusPrix);
    const codeBarres = ProduitsService.normaliserCode(dto.codeBarres);
    if (codeBarres && dto.typeProduit === "PLAT") {
      throw new BadRequestException("Un plat préparé n'a pas de code-barres : réservé aux articles de comptoir.");
    }
    const conditionnement = conditionnementNormalise(dto.nomColis, dto.piecesParColis);
    const recette = await this.recetteValidee(hotelId, dto.typeProduit ?? "ARTICLE", dto.recette);
    return this.ecrireAvecCodeUnique(hotelId, codeBarres, () =>
      this.prisma.produit.create({ data: { ...sansRecette(dto), ...conditionnement, ...recette, codeBarres, hotelId, stockActuel: dto.stockActuel ?? 0 } })
    );
  }

  async update(id: string, dto: UpdateProduitDto, hotelId: string, auteur?: AuteurModification) {
    const actuel = await this.findOne(id, hotelId);
    const conditionnement =
      dto.nomColis !== undefined || dto.piecesParColis !== undefined
        ? conditionnementNormalise(
            dto.nomColis !== undefined ? dto.nomColis : actuel.nomColis,
            dto.piecesParColis !== undefined ? dto.piecesParColis : actuel.piecesParColis
          )
        : {};
    const prixVise = dto.prix ?? (actuel.prix == null ? undefined : Number(actuel.prix));
    if ((dto.prix !== undefined || dto.typeProduit !== undefined) && prixVise !== undefined) {
      const refusPrix = raisonRefusPrixProduit(dto.typeProduit ?? actuel.typeProduit, Number(prixVise));
      if (refusPrix) throw new BadRequestException(refusPrix);
    }
    const devientPlat = (dto.typeProduit ?? actuel.typeProduit) === "PLAT";
    let codeBarres = ProduitsService.normaliserCode(dto.codeBarres);
    if (devientPlat && codeBarres) {
      throw new BadRequestException("Un plat préparé n'a pas de code-barres : réservé aux articles de comptoir.");
    }
    // Un article qui devient plat perd son code (sinon il resterait scannable).
    if (devientPlat && actuel.codeBarres) codeBarres = null;
    // Lot 6.3 : fiche technique (un produit qui cesse d'être un plat la perd).
    const recette =
      dto.recette !== undefined
        ? await this.recetteValidee(hotelId, dto.typeProduit ?? actuel.typeProduit, dto.recette)
        : !devientPlat && actuel.recette != null
          ? { recette: Prisma.DbNull }
          : {};
    // syncVersion incrémenté manuellement (voir ChambresService.update pour le
    // détail complet) — indispensable pour la détection de conflit hors ligne.
    const maj = await this.ecrireAvecCodeUnique(hotelId, codeBarres, () =>
      this.prisma.produit.update({
        where: { id, hotelId },
        data: { ...sansRecette(dto), ...conditionnement, ...recette, ...(codeBarres !== undefined ? { codeBarres } : {}), syncVersion: { increment: 1 } },
      })
    );
    await this.tracerPrix(actuel, maj, auteur);
    return maj;
  }

  /** Lot 6.3 : fiche technique vérifiée (matières de CET hôtel, quantités positives, pas de doublon), prête à écrire. */
  private async recetteValidee(hotelId: string, typeProduit: string, saisie: { produitId: string; quantite: number }[] | null | undefined) {
    if (saisie === undefined) return {};
    const lignes = (saisie ?? []).map((l) => ({ produitId: String(l?.produitId ?? ""), quantite: Number(l?.quantite) }));
    const matieres = lignes.length
      ? await this.prisma.produit.findMany({ where: { hotelId, id: { in: lignes.map((l) => l.produitId) } }, select: { id: true, typeProduit: true } })
      : [];
    const refus = raisonRefusRecette(typeProduit, lignes, matieres);
    if (refus) throw new BadRequestException(refus);
    const recette = normaliserRecette(lignes);
    return { recette: recette === null ? Prisma.DbNull : (recette as unknown as Prisma.InputJsonValue) };
  }

  /**
   * Historique des prix (lot 2) : une ligne par prix (vente ou achat) qui a VRAIMENT changé, avec son auteur. Écrite après la
   * modification : un historique manquant ne doit jamais bloquer un changement de prix déjà validé.
   */
  private async tracerPrix(
    avant: { id: string; hotelId: string; prix: Prisma.Decimal; prixAchat: Prisma.Decimal | null; devise: string },
    apres: { prix: Prisma.Decimal; prixAchat: Prisma.Decimal | null; devise: string } | undefined,
    auteur?: AuteurModification
  ): Promise<void> {
    if (!apres) return;
    const valeur = (v: Prisma.Decimal | null | undefined) => (v === null || v === undefined ? null : Number(v));
    const egal = (a: Prisma.Decimal | null, b: Prisma.Decimal | null) => valeur(a) === valeur(b);
    const lignes: Prisma.HistoriquePrixCreateManyInput[] = [];
    const commun = { hotelId: avant.hotelId, produitId: avant.id, devise: apres.devise as never, auteurId: auteur?.userId ?? null, auteurNom: auteur?.nom ?? null };
    if (!egal(avant.prix, apres.prix) || avant.devise !== apres.devise) lignes.push({ ...commun, champ: "PRIX", ancien: avant.prix, nouveau: apres.prix });
    if (!egal(avant.prixAchat, apres.prixAchat)) lignes.push({ ...commun, champ: "PRIX_ACHAT", ancien: avant.prixAchat, nouveau: apres.prixAchat });
    if (lignes.length === 0) return;
    await this.prisma.historiquePrix.createMany({ data: lignes });
  }

  /** GET /produits/:id/historique-prix — les 100 derniers changements, du plus récent au plus ancien. */
  async historiquePrix(id: string, hotelId: string) {
    await this.findOne(id, hotelId);
    return this.prisma.historiquePrix.findMany({
      where: { produitId: id, hotelId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, champ: true, ancien: true, nouveau: true, devise: true, auteurNom: true, createdAt: true },
    });
  }

  /** PATCH /produits/:id/code-barres — la cafétaria associe le code d'un
   * article inconnu pendant la vente, sans pouvoir toucher au prix ni au
   * reste de la fiche (réservés au patron). */
  async associerCodeBarres(id: string, code: string | null, hotelId: string) {
    const actuel = await this.findOne(id, hotelId);
    const codeBarres = ProduitsService.normaliserCode(code) ?? null;
    if (codeBarres && actuel.typeProduit === "PLAT") {
      throw new BadRequestException("Un plat préparé n'a pas de code-barres : réservé aux articles de comptoir.");
    }
    return this.ecrireAvecCodeUnique(hotelId, codeBarres, () =>
      this.prisma.produit.update({ where: { id, hotelId }, data: { codeBarres, syncVersion: { increment: 1 } } })
    );
  }

  async remove(id: string, hotelId: string) {
    await this.findOne(id, hotelId);
    try {
      await this.prisma.$transaction([
        this.prisma.produit.delete({ where: { id, hotelId } }),
        // Pierre tombale : sans elle, les appareils hors ligne garderaient
        // l'élément supprimé indéfiniment (voir SyncService.pull).
        this.prisma.suppression.create({ data: { hotelId, entiteType: "Produit", entiteId: id } }),
      ]);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        throw new ConflictException(
          "Impossible de supprimer ce produit : il a un historique de mouvements de stock ou de commandes. " +
            "Désactivez-le plutôt (actif = false)."
        );
      }
      throw error;
    }
  }
}
