import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  appliquerComptage,
  argentDeLaJournee,
  aUneDifference,
  debutPremiereJournee,
  MESSAGE_FERMETURE_DEJA_ROUVERTE,
  MESSAGE_FERMETURE_INCONNUE,
  MESSAGE_FERMETURE_PAS_DERNIERE,
  MESSAGE_MOTIF_REOUVERTURE,
  MESSAGE_POINT_FERMETURE_INCONNU,
  MESSAGE_REOUVERTURE_RESERVEE,
  MESSAGE_REOUVERTURE_VERSEMENT_RECU,
  messageComptesOuverts,
  peutRouvrirFermeture,
  pointageDuJour,
  pointDuVendeur,
  raisonRefusArgent,
  raisonRefusComptage,
  raisonRefusFermeture,
  responsableDe,
  roleAffecteAUnPointDeVente,
  stockDuPrincipal,
} from "@hotel-chicago/regles";
import { Role, type ArgentFermeture, type LigneFermeture, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { StockService } from "../stock/stock.service";
import { TYPE_COMPTAGE } from "../stock/types-mouvement";
import { FermerJourneeDto } from "./dto/fermeture.dto";
import { CaisseService } from "../caisse/caisse.service";

type Client = PrismaClient | Prisma.TransactionClient;

const LIMITE_LISTE = 200;
/** Une fermeture relit et marque toute une journée de ventes : on lui laisse le temps. */
const OPTIONS_TRANSACTION = { timeout: 60_000, maxWait: 10_000 };

const texte = (v: string | null | undefined, max = 300): string | null => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};
const montant = (n: number, devise: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
const deuxDevises = (usd: number, cdf: number) => [usd ? montant(usd, "USD") : "", cdf ? montant(cdf, "CDF") : ""].filter(Boolean).join(" + ") || "0";

/**
 * Fermeture de journée d'un point de vente (lot 3, 31/12/2026). Le calcul (pointage, comptage, argent) est celui de packages/regles, refait
 * ici avec les données du serveur : c'est cette version qui fait foi. La journée = tout ce qui, à ce point, n'est dans aucune fermeture
 * (`fermetureId` vide) : une vente faite hors ligne et arrivée tard tombe donc bien dans la journée où le vendeur l'a faite, puisque la file
 * de l'appareil envoie ses ventes AVANT sa fermeture.
 * `horsLigne` (synchronisation) : la fermeture a déjà eu lieu sur l'appareil ; le serveur l'enregistre même s'il voit autre chose.
 */
@Injectable()
export class FermeturesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly stock: StockService,
    private readonly notifications: NotificationsService,
    private readonly caisse: CaisseService
  ) {}

  /** Un vendeur ne voit que les fermetures de son point ; le comptable, le caissier et le patron voient tout. */
  lister(user: UtilisateurAuthentifie, pointDeVenteId?: string) {
    const point = roleAffecteAUnPointDeVente(user.role) ? (pointDuVendeur(user) ?? "__aucun__") : pointDeVenteId;
    return this.prisma.fermetureJournee.findMany({
      where: { hotelId: user.hotelId, ...(point ? { pointDeVenteId: point } : {}) },
      orderBy: { fin: "desc" },
      take: LIMITE_LISTE,
    });
  }

  /** La fiche de la journée en cours, avant comptage (pour un écran sans données locales). */
  async preparer(user: UtilisateurAuthentifie, pointDeVenteId: string) {
    const refus = raisonRefusFermeture(user.role, user, pointDeVenteId);
    if (refus) throw new ForbiddenException(refus);
    const principalId = await this.verifierPoint(user.hotelId, pointDeVenteId);
    const etat = await this.etat(this.prisma, user.hotelId, pointDeVenteId, principalId, new Date());
    return {
      pointDeVenteId,
      debut: etat.debut,
      lignes: etat.lignes,
      argent: argentDeLaJournee(etat.ventes, [], {}, etat.paiements),
      comptesOuverts: etat.comptesOuverts,
    };
  }

  async fermer(dto: FermerJourneeDto, user: UtilisateurAuthentifie, options: { horsLigne?: boolean } = {}) {
    const refus = raisonRefusFermeture(user.role, user, dto.pointDeVenteId);
    if (refus) throw new ForbiddenException(refus);
    const comptages = dto.comptages ?? [];
    const refusComptage = raisonRefusComptage(comptages);
    if (refusComptage) throw new BadRequestException(refusComptage);
    const principalId = await this.verifierPoint(user.hotelId, dto.pointDeVenteId);
    const emplacement = dto.pointDeVenteId === principalId ? null : dto.pointDeVenteId;
    const especes = { USD: dto.especesUSD ?? 0, CDF: dto.especesCDF ?? 0 };

    const resultat = await this.prisma.$transaction(async (tx) => {
      // Deux fermetures du même point en même temps (deux appareils) : la seconde attend la première, puis trouve une journée vide.
      await tx.$executeRaw`SELECT 1 FROM "PointDeVente" WHERE "id" = ${dto.pointDeVenteId} FOR UPDATE`;
      const fin = new Date();
      const etat = await this.etat(tx, user.hotelId, dto.pointDeVenteId, principalId, fin);
      if (etat.comptesOuverts.length > 0 && !options.horsLigne) throw new ConflictException(messageComptesOuverts(etat.comptesOuverts));
      const { lignes, corrections } = appliquerComptage(etat.lignes, comptages);
      const argent = argentDeLaJournee(etat.ventes, lignes, especes, etat.paiements);
      let motif = texte(dto.motif);
      const refusArgent = raisonRefusArgent(argent, especes, motif);
      if (refusArgent) {
        if (!options.horsLigne) throw new BadRequestException(refusArgent);
        motif = "Fermeture faite sans connexion : le serveur a trouvé une différence que l'appareil ne voyait pas.";
      }
      const fermeture = await tx.fermetureJournee.create({
        data: {
          hotelId: user.hotelId,
          pointDeVenteId: dto.pointDeVenteId,
          debut: etat.debut,
          fin,
          fermeeParId: user.userId,
          fermeeParNom: user.nom,
          lignes: lignes as unknown as Prisma.InputJsonValue,
          argent: argent as unknown as Prisma.InputJsonValue,
          motifDifference: aUneDifference(argent) ? motif : null,
        },
      });

      // Ce que le vendeur a déclaré et compté passe au journal du stock, déjà rattaché à CETTE fermeture.
      const crees: string[] = [];
      const base = { hotelId: user.hotelId, pointDeVenteId: emplacement, createdBy: user.userId, autoriserNegatif: true, fermetureId: fermeture.id };
      for (const c of corrections) {
        const ecritures = [
          c.moisie ? this.stock.mouvementAutomatique(tx, { ...base, produitId: c.produitId, type: "PERTE", quantite: c.moisie, categorie: "MOISIE", motif: "Moisie déclarée à la fermeture de la journée" }) : null,
          c.casse ? this.stock.mouvementAutomatique(tx, { ...base, produitId: c.produitId, type: "PERTE", quantite: c.casse, categorie: "CASSE", motif: "Casse déclarée à la fermeture de la journée" }) : null,
          c.ecart ? this.stock.mouvementAutomatique(tx, { ...base, produitId: c.produitId, type: TYPE_COMPTAGE, quantite: c.ecart, motif: c.ecart < 0 ? "Manquant au comptage de la fermeture" : "Surplus au comptage de la fermeture" }) : null,
        ];
        for (const e of ecritures) {
          const m = await e;
          if (m) crees.push(m.id);
        }
      }

      // La journée est close : ses ventes et mouvements (et, à la première fermeture, tout ce qui précède) portent cette fermeture.
      const journee = { hotelId: user.hotelId, fermetureId: null, pointDeVenteId: emplacement, createdAt: { lte: fin } };
      await tx.mouvementStock.updateMany({ where: journee, data: { fermetureId: fermeture.id, syncVersion: { increment: 1 } } });
      await tx.venteCafeteria.updateMany({ where: journee, data: { fermetureId: fermeture.id, syncVersion: { increment: 1 } } });
      // Lot 5.2 : les crédits payés pendant la journée (ils portent le vrai comptoir, jamais « vide » pour le principal).
      await tx.paiementCreance.updateMany({
        where: { hotelId: user.hotelId, fermetureId: null, pointDeVenteId: dto.pointDeVenteId, createdAt: { lte: fin } },
        data: { fermetureId: fermeture.id, syncVersion: { increment: 1 } },
      });
      // Lot 4.1 : la caisse centrale attend les espèces que le vendeur a déclaré remettre.
      const point = await tx.pointDeVente.findUnique({ where: { id: dto.pointDeVenteId }, select: { nom: true } });
      const versement = await this.caisse.versementDeFermeture(tx, {
        hotelId: user.hotelId, fermetureId: fermeture.id, pointDeVenteId: dto.pointDeVenteId, nomPoint: point?.nom ?? "Point de vente", vendeur: user, argent,
      });
      const fermee = await tx.fermetureJournee.update({ where: { id: fermeture.id }, data: { mouvementsCrees: crees } });
      return { fermee, versement, nomPoint: point?.nom ?? "Point de vente" };
    }, OPTIONS_TRANSACTION);

    const { fermee, versement, nomPoint } = resultat;
    void this.annoncer(user, fermee.id, dto.pointDeVenteId, fermee.argent as unknown as ArgentFermeture, fermee.lignes as unknown as LigneFermeture[], fermee.motifDifference);
    if (versement) void this.caisse.annoncerVersement(user.hotelId, versement, nomPoint);
    return fermee;
  }

  /** Rouvre la DERNIÈRE fermeture d'un point : ce qu'elle avait écrit au stock est annulé, sa journée redevient ouverte. En ligne seulement. */
  async rouvrir(id: string, motifSaisi: string | undefined, user: UtilisateurAuthentifie) {
    if (!peutRouvrirFermeture(user.role)) throw new ForbiddenException(MESSAGE_REOUVERTURE_RESERVEE);
    const motif = texte(motifSaisi);
    if (!motif) throw new BadRequestException(MESSAGE_MOTIF_REOUVERTURE);
    const f = await this.prisma.fermetureJournee.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!f) throw new NotFoundException(MESSAGE_FERMETURE_INCONNUE);
    if (f.statut !== "FERMEE") throw new ConflictException(MESSAGE_FERMETURE_DEJA_ROUVERTE);
    const derniere = await this.prisma.fermetureJournee.findFirst({ where: { hotelId: user.hotelId, pointDeVenteId: f.pointDeVenteId, statut: "FERMEE" }, orderBy: { fin: "desc" }, select: { id: true } });
    if (derniere?.id !== id) throw new ConflictException(MESSAGE_FERMETURE_PAS_DERNIERE);
    const versement = await this.prisma.versementCaisse.findFirst({ where: { hotelId: user.hotelId, fermetureId: id } });
    if (versement?.statut === "RECU") throw new ConflictException(MESSAGE_REOUVERTURE_VERSEMENT_RECU);

    const rouverte = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.fermetureJournee.updateMany({
        where: { id, hotelId: user.hotelId, statut: "FERMEE" },
        data: { statut: "ROUVERTE", rouverteParNom: user.nom, rouverteLe: new Date(), motifReouverture: motif, syncVersion: { increment: 1 } },
      });
      if (count === 0) throw new ConflictException(MESSAGE_FERMETURE_DEJA_ROUVERTE);
      const crees = (f.mouvementsCrees as unknown as string[]) ?? [];
      const ecrits = await tx.mouvementStock.findMany({ where: { hotelId: user.hotelId, id: { in: crees } } });
      const gardes = [...crees];
      for (const m of ecrits) {
        // Effet inverse : une perte revient, un écart de comptage s'efface. Rattaché à la fermeture rouverte, il reste hors de toute journée.
        const effet = m.type === "PERTE" ? Number(m.quantite) : -Number(m.quantite);
        const inverse = await this.stock.mouvementAutomatique(tx, {
          hotelId: user.hotelId,
          produitId: m.produitId,
          pointDeVenteId: m.pointDeVenteId,
          type: TYPE_COMPTAGE,
          quantite: effet,
          motif: `Journée rouverte : comptage annulé (${motif})`,
          createdBy: user.userId,
          autoriserNegatif: true,
          fermetureId: id,
        });
        if (inverse) gardes.push(inverse.id);
      }
      await tx.mouvementStock.updateMany({ where: { hotelId: user.hotelId, fermetureId: id, id: { notIn: gardes } }, data: { fermetureId: null, syncVersion: { increment: 1 } } });
      await tx.venteCafeteria.updateMany({ where: { hotelId: user.hotelId, fermetureId: id }, data: { fermetureId: null, syncVersion: { increment: 1 } } });
      await tx.paiementCreance.updateMany({ where: { hotelId: user.hotelId, fermetureId: id }, data: { fermetureId: null, syncVersion: { increment: 1 } } });
      // Le versement attendu de cette journée n'a plus lieu d'être : la prochaine fermeture en créera un nouveau.
      if (versement) {
        const { count: annules } = await tx.versementCaisse.updateMany({
          where: { id: versement.id, statut: "A_RECEVOIR" },
          data: {
            statut: "ANNULE",
            historique: [...((versement.historique as Prisma.InputJsonValue[]) ?? []), { action: "ANNULE", par: user.nom, le: new Date().toISOString(), motif: `Journée rouverte : ${motif}` }],
            syncVersion: { increment: 1 },
          },
        });
        if (annules === 0 && versement.statut === "A_RECEVOIR") throw new ConflictException(MESSAGE_REOUVERTURE_VERSEMENT_RECU);
      }
      return tx.fermetureJournee.findUniqueOrThrow({ where: { id } });
    }, OPTIONS_TRANSACTION);

    const point = await this.prisma.pointDeVente.findFirst({ where: { id: f.pointDeVenteId, hotelId: user.hotelId }, select: { nom: true } });
    void this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [Role.CAFETARIA, Role.RESTAURANT, Role.PATRON, Role.COMPTABLE],
      pointDeVenteId: f.pointDeVenteId,
      ...messages.fermetureRouverte({ point: point?.nom ?? "Point de vente", par: user.nom, motif, fermetureId: id }),
    });
    return rouverte;
  }

  // ─────────────────────────────────────────────────────────── Outils

  /** La journée en cours d'un point : début, fiche avant comptage, reçus, comptes encore ouverts. */
  private async etat(client: Client, hotelId: string, pointDeVenteId: string, principalId: string | null, maintenant: Date) {
    const emplacement = pointDeVenteId === principalId ? null : pointDeVenteId;
    const derniere = await client.fermetureJournee.findFirst({ where: { hotelId, pointDeVenteId, statut: "FERMEE" }, orderBy: { fin: "desc" }, select: { fin: true } });
    const debut = derniere?.fin ?? debutPremiereJournee(maintenant);
    // Première fermeture : ce qui précède le début n'est pas compté (historique d'avant le lot 3), mais sera marqué avec la journée.
    const periode = { hotelId, fermetureId: null, pointDeVenteId: emplacement, createdAt: { lte: maintenant, ...(derniere ? {} : { gte: debut }) } };
    const [mouvements, ventes, produits, lignesStock, ouvertes, paiements] = await Promise.all([
      client.mouvementStock.findMany({ where: periode, select: { produitId: true, type: true, quantite: true, categorie: true } }),
      client.venteCafeteria.findMany({
        where: periode,
        select: { modePaiement: true, montantTotalUSD: true, montantTotalCDF: true, deviseRegleeParClient: true, montantRegleParClient: true, deviseMonnaieRendue: true, montantMonnaieRendue: true, annuleLe: true },
      }),
      // Lot 6.3 : les matières premières aussi — le restaurant compte sa viande à la fermeture (consommation théorique ↔ réelle).
      client.produit.findMany({ where: { hotelId, typeProduit: { in: ["ARTICLE", "MATIERE"] } }, select: { id: true, nom: true, prix: true, devise: true, stockActuel: true } }),
      client.stockEmplacement.findMany({ where: { hotelId }, select: { produitId: true, pointDeVenteId: true, quantite: true } }),
      client.ligneCommande.findMany({
        where: { hotelId, pointDeVenteId: emplacement, venteId: null, sousCompte: { payeLe: null, compte: { statut: "OUVERT" } } },
        select: { sousCompte: { select: { compte: { select: { tableOuNom: true } } } } },
        take: 500,
      }),
      client.paiementCreance.findMany({
        where: { ...periode, pointDeVenteId },
        select: { modePaiement: true, montantUSD: true, montantCDF: true },
      }),
    ]);
    const autres = new Map<string, { pointDeVenteId: string; quantite: string }[]>();
    for (const l of lignesStock) autres.set(l.produitId, [...(autres.get(l.produitId) ?? []), { pointDeVenteId: l.pointDeVenteId, quantite: l.quantite.toString() }]);
    const stockTotal = new Map(produits.map((p) => [p.id, p.stockActuel.toString()]));
    const stockFinal = (produitId: string) =>
      emplacement === null
        ? stockDuPrincipal(stockTotal.get(produitId) ?? 0, autres.get(produitId) ?? [])
        : Number(autres.get(produitId)?.find((a) => a.pointDeVenteId === emplacement)?.quantite ?? 0);
    const lignes = pointageDuJour(
      produits.map((p) => ({ id: p.id, nom: p.nom, prix: p.prix.toString(), devise: p.devise as "USD" | "CDF" })),
      stockFinal,
      mouvements.map((m) => ({ ...m, quantite: m.quantite.toString() })),
    );
    return {
      debut,
      lignes,
      ventes: ventes.map((v) => ({
        ...v,
        montantTotalUSD: v.montantTotalUSD.toString(),
        montantTotalCDF: v.montantTotalCDF.toString(),
        montantRegleParClient: v.montantRegleParClient?.toString() ?? null,
        montantMonnaieRendue: v.montantMonnaieRendue?.toString() ?? null,
      })),
      comptesOuverts: [...new Set(ouvertes.map((o) => o.sousCompte.compte.tableOuNom))],
      paiements: paiements.map((x) => ({ modePaiement: x.modePaiement, montantUSD: x.montantUSD.toString(), montantCDF: x.montantCDF.toString() })),
    };
  }

  /** Le point existe dans CET hôtel ; renvoie le comptoir principal. */
  private async verifierPoint(hotelId: string, pointDeVenteId: string): Promise<string | null> {
    const [hotel, point] = await Promise.all([
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { pointDeVentePrincipalId: true } }),
      this.prisma.pointDeVente.findFirst({ where: { id: pointDeVenteId, hotelId }, select: { id: true } }),
    ]);
    if (!point) throw new BadRequestException(MESSAGE_POINT_FERMETURE_INCONNU);
    return hotel?.pointDeVentePrincipalId ?? null;
  }

  /** Le contrôleur de la journée et la caisse reçoivent la fermeture ; un écart d'argent ou de stock va aussi au comptable et au patron. */
  private async annoncer(user: UtilisateurAuthentifie, fermetureId: string, pointDeVenteId: string, argent: ArgentFermeture, lignes: LigneFermeture[], motif: string | null) {
    const [point, postes] = await Promise.all([
      this.prisma.pointDeVente.findFirst({ where: { id: pointDeVenteId, hotelId: user.hotelId }, select: { nom: true } }),
      this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId: user.hotelId, actif: true } }),
    ]);
    const presents = postes.map((p) => String(p.role));
    const nom = point?.nom ?? "Point de vente";
    const destinataires = [...new Set([responsableDe("CONTROLER_JOURNEE", presents), responsableDe("TENIR_CAISSE", presents), "PATRON"])] as Role[];
    await this.notifications.emettre({
      hotelId: user.hotelId,
      roles: destinataires,
      ...messages.fermetureJournee({ point: nom, vendeur: user.nom, du: deuxDevises(argent.USD.du, argent.CDF.du), remis: deuxDevises(argent.USD.remis, argent.CDF.remis), fermetureId }),
    });
    const manquants = lignes.filter((l) => l.ecart < 0);
    if (aUneDifference(argent) || manquants.length > 0) {
      await this.notifications.emettre({
        hotelId: user.hotelId,
        roles: [Role.COMPTABLE, Role.PATRON],
        ...messages.ecartFermeture({
          point: nom,
          vendeur: user.nom,
          difference: aUneDifference(argent) ? deuxDevises(argent.USD.difference, argent.CDF.difference) : "",
          manquants: manquants.slice(0, 5).map((l) => `${-l.ecart} × ${l.nom}`).join(", "),
          motif: motif ?? "",
          fermetureId,
        }),
      });
    }
  }
}
