import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  arrondiQuantite,
  emplacementDuPoint,
  MESSAGE_ARTICLES_INCONNUS,
  MESSAGE_DEMANDE_INCONNUE,
  MESSAGE_ENVOI_INCONNU,
  MESSAGE_FOURNISSEUR_INCONNU,
  MESSAGE_PLATS_SANS_STOCK,
  lignesRecues,
  manquesTransfert,
  MESSAGE_ANNULATION_DEMANDE_RESERVEE,
  MESSAGE_ANNULATION_ENVOI_RESERVEE,
  MESSAGE_DEMANDE_AUTRE_DESTINATION,
  MESSAGE_DEMANDE_DEJA_TRAITEE,
  MESSAGE_EMPLACEMENT_INCONNU,
  MESSAGE_ENVOI_RESERVE,
  MESSAGE_LIVRAISON_DEJA_VALIDEE,
  MESSAGE_LIVRAISON_RESERVEE,
  MESSAGE_MEME_POINT,
  MESSAGE_MOTIF_OBLIGATOIRE,
  MESSAGE_RECEPTION_AUTRE_POINT,
  MESSAGE_REFUS_RESERVE,
  MESSAGE_TRANSFERT_DEJA_TRAITE,
  MESSAGE_VALIDATION_RESERVEE,
  peutAnnulerDemande,
  peutEnregistrerAchat,
  raisonRefusLivraison,
  peutEnvoyer,
  peutRecevoir,
  peutValiderLivraison,
  pointDuVendeur,
  raisonRefusDemande,
  raisonRefusLignes,
  raisonRefusReception,
  responsableDe,
  roleAffecteAUnPointDeVente,
} from "@hotel-chicago/regles";
import { Role, type LigneTransfert, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { StockService } from "../stock/stock.service";
import { TYPE_TRANSFERT } from "../stock/types-mouvement";
import { ProduitsService } from "../produits/produits.service";
import { CreerDemandeDto, CreerLivraisonDto, CreerTransfertDto, RecevoirTransfertDto } from "./dto/approvisionnement.dto";

/** Une liste n'est jamais illimitée. */
const LIMITE_LISTE = 300;
/** Une transaction d'approvisionnement touche plusieurs lignes de stock : on lui laisse le temps (serveur et base proches). */
const OPTIONS_TRANSACTION = { timeout: 30_000, maxWait: 10_000 };


const texte = (v: string | null | undefined, max = 300): string | null => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};

/**
 * Approvisionnement (lot 2.3, 31/12/2026) : livraisons des fournisseurs, envois entre points de vente, demandes des comptoirs. Chaque
 * document garde qui, quand et combien ; rien ne s'efface (on annule ou on refuse, avec un motif). Les variations de stock passent par
 * `StockService.mouvementAutomatique` (emplacement + total + journal) dans la MÊME transaction que le document.
 * `horsLigne` (synchronisation) : l'action a déjà eu lieu sur l'appareil ; le stock du serveur peut devenir négatif plutôt que de la perdre.
 */
@Injectable()
export class ApprovisionnementService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly stock: StockService,
    private readonly produits: ProduitsService,
    private readonly notifications: NotificationsService
  ) {}

  // ─────────────────────────────────────────────────────────── Lectures

  /** Un vendeur ne voit que ce qui part de son point ou y arrive ; le patron, le comptable et le magasin voient tout. */
  listerTransferts(user: UtilisateurAuthentifie) {
    const point = this.pointSiVendeur(user);
    return this.prisma.transfertStock.findMany({
      where: { hotelId: user.hotelId, ...(point !== undefined ? { OR: [{ sourceId: point }, { destinationId: point }] } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMITE_LISTE,
    });
  }

  listerDemandes(user: UtilisateurAuthentifie) {
    const point = this.pointSiVendeur(user);
    return this.prisma.demandeStock.findMany({
      where: { hotelId: user.hotelId, ...(point !== undefined ? { pointDeVenteId: point } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMITE_LISTE,
    });
  }

  /** Le restaurant ne voit que les livraisons arrivées chez lui (ses achats directs) ; le magasin, le comptable et le patron, toutes. */
  async listerLivraisons(user: UtilisateurAuthentifie) {
    const point = user.role === Role.RESTAURANT ? (user.pointDeVenteId ?? (await this.pointsDe(user.hotelId, [])).principalId ?? "__aucun__") : null;
    return this.prisma.livraisonStock.findMany({ where: { hotelId: user.hotelId, ...(point ? { pointDeVenteId: point } : {}) }, orderBy: { createdAt: "desc" }, take: LIMITE_LISTE });
  }

  /** undefined = pas un vendeur (voit tout) ; sinon le point du vendeur (« __aucun__ » s'il n'en a pas : ne voit rien). */
  private pointSiVendeur(user: UtilisateurAuthentifie): string | undefined {
    if (!roleAffecteAUnPointDeVente(user.role)) return undefined;
    return pointDuVendeur(user) ?? "__aucun__";
  }

  // ─────────────────────────────────────────────────────────── Envois

  async creerTransfert(dto: CreerTransfertDto, user: UtilisateurAuthentifie, options: { horsLigne?: boolean } = {}) {
    if (!peutEnvoyer(user.role)) throw new ForbiddenException(MESSAGE_ENVOI_RESERVE);
    const refus = raisonRefusLignes(dto.lignes);
    if (refus) throw new BadRequestException(refus);
    if (dto.sourceId === dto.destinationId) throw new BadRequestException(MESSAGE_MEME_POINT);
    const { principalId, points } = await this.pointsDe(user.hotelId, [dto.sourceId, dto.destinationId]);
    const source = points.get(dto.sourceId)!;
    const destination = points.get(dto.destinationId)!;
    const produits = await this.articlesDe(user.hotelId, dto.lignes.map((l) => l.produitId));

    if (dto.demandeId) {
      const demande = await this.prisma.demandeStock.findFirst({ where: { id: dto.demandeId, hotelId: user.hotelId }, select: { statut: true, pointDeVenteId: true } });
      if (!demande) throw new NotFoundException(MESSAGE_DEMANDE_INCONNUE);
      if (demande.statut !== "EN_ATTENTE") throw new ConflictException(MESSAGE_DEMANDE_DEJA_TRAITEE);
      if (demande.pointDeVenteId !== dto.destinationId) throw new BadRequestException(MESSAGE_DEMANDE_AUTRE_DESTINATION);
    }

    const lignes: LigneTransfert[] = dto.lignes.map((l) => ({ produitId: l.produitId, nom: produits.get(l.produitId)!.nom, quantiteEnvoyee: arrondiQuantite(l.quantite), quantiteRecue: null }));
    const depart = emplacementDuPoint(dto.sourceId, principalId);
    const transfert = await this.prisma.$transaction(async (tx) => {
      for (const l of lignes) {
        await this.stock.mouvementAutomatique(tx, {
          hotelId: user.hotelId,
          produitId: l.produitId,
          pointDeVenteId: depart,
          type: TYPE_TRANSFERT,
          quantite: -l.quantiteEnvoyee,
          motif: `Envoi vers ${destination.nom}`,
          createdBy: user.userId,
          autoriserNegatif: options.horsLigne,
        });
      }
      const cree = await tx.transfertStock.create({
        data: {
          hotelId: user.hotelId,
          sourceId: dto.sourceId,
          destinationId: dto.destinationId,
          demandeId: dto.demandeId ?? null,
          lignes: lignes as unknown as Prisma.InputJsonValue,
          note: texte(dto.note),
          envoyeParId: user.userId,
          envoyeParNom: user.nom,
        },
      });
      if (dto.demandeId) {
        const { count } = await tx.demandeStock.updateMany({
          where: { id: dto.demandeId, hotelId: user.hotelId, statut: "EN_ATTENTE" },
          data: { statut: "SERVIE", transfertId: cree.id, traiteeParNom: user.nom, traiteeLe: new Date(), syncVersion: { increment: 1 } },
        });
        if (count === 0) throw new ConflictException(MESSAGE_DEMANDE_DEJA_TRAITEE);
      }
      return cree;
    }, OPTIONS_TRANSACTION);

    const message = messages.envoiStock({ source: source.nom, destination: destination.nom, articles: lignes.length, transfertId: transfert.id });
    if (destination.type === "MAGASIN") void this.notifications.emettre({ hotelId: user.hotelId, roles: [Role.MAGASINIER, Role.PATRON], ...message });
    else void this.notifications.emettre({ hotelId: user.hotelId, roles: [Role.CAFETARIA, Role.RESTAURANT], pointDeVenteId: dto.destinationId, ...message });
    return transfert;
  }

  async recevoirTransfert(id: string, dto: RecevoirTransfertDto, user: UtilisateurAuthentifie) {
    const transfert = await this.transfertDe(user.hotelId, id);
    if (transfert.statut !== "ENVOYE") throw new ConflictException(MESSAGE_TRANSFERT_DEJA_TRAITE);
    if (!peutRecevoir(user.role, user, transfert.destinationId)) throw new ForbiddenException(MESSAGE_RECEPTION_AUTRE_POINT);
    const lignes = transfert.lignes as unknown as LigneTransfert[];
    const recues = Object.fromEntries((dto.lignes ?? []).map((l) => [l.produitId, Number(l.quantiteRecue)]));
    const refus = raisonRefusReception(lignes, recues, dto.motif);
    if (refus) throw new BadRequestException(refus);
    const apres = lignesRecues(lignes, recues);
    const manques = manquesTransfert(apres);
    const motif = manques.length > 0 ? texte(dto.motif) : null;
    const { principalId, points } = await this.pointsDe(user.hotelId, [transfert.sourceId, transfert.destinationId], { inactifsAcceptes: true });
    const source = points.get(transfert.sourceId)!;
    const arrivee = emplacementDuPoint(transfert.destinationId, principalId);

    const maj = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.transfertStock.updateMany({
        where: { id, hotelId: user.hotelId, statut: "ENVOYE" },
        data: {
          statut: "RECU",
          lignes: apres as unknown as Prisma.InputJsonValue,
          recuParId: user.userId,
          recuParNom: user.nom,
          recuLe: new Date(),
          motifEcart: motif,
          syncVersion: { increment: 1 },
        },
      });
      if (count === 0) throw new ConflictException(MESSAGE_TRANSFERT_DEJA_TRAITE);
      for (const l of apres) {
        const base = { hotelId: user.hotelId, produitId: l.produitId, pointDeVenteId: arrivee, createdBy: user.userId, autoriserNegatif: true };
        await this.stock.mouvementAutomatique(tx, { ...base, type: TYPE_TRANSFERT, quantite: l.quantiteEnvoyee, motif: `Reçu de ${source.nom}` });
        const manque = arrondiQuantite(l.quantiteEnvoyee - l.quantiteRecue);
        if (manque > 0) await this.stock.mouvementAutomatique(tx, { ...base, type: "PERTE", quantite: manque, motif: `Manque à la réception (envoi de ${source.nom}) : ${motif}` });
      }
      return tx.transfertStock.findUniqueOrThrow({ where: { id } });
    }, OPTIONS_TRANSACTION);

    if (manques.length > 0) {
      const destination = points.get(transfert.destinationId)!;
      void this.notifications.emettre({
        hotelId: user.hotelId,
        roles: [Role.COMPTABLE, Role.PATRON],
        ...messages.ecartReception({
          source: source.nom,
          destination: destination.nom,
          manques: manques.map((m) => `${m.manque} × ${m.nom}`).join(", "),
          motif: motif ?? "",
          transfertId: id,
        }),
      });
    }
    return maj;
  }

  /** Annule un envoi encore en route : la marchandise revient au point de départ. Une demande servie par cet envoi repasse « en attente ». */
  async annulerTransfert(id: string, motifSaisi: string | undefined, user: UtilisateurAuthentifie) {
    if (!peutEnvoyer(user.role)) throw new ForbiddenException(MESSAGE_ANNULATION_ENVOI_RESERVEE);
    const motif = texte(motifSaisi);
    if (!motif) throw new BadRequestException(MESSAGE_MOTIF_OBLIGATOIRE);
    const transfert = await this.transfertDe(user.hotelId, id);
    if (transfert.statut !== "ENVOYE") throw new ConflictException(MESSAGE_TRANSFERT_DEJA_TRAITE);
    const { principalId } = await this.pointsDe(user.hotelId, [transfert.sourceId], { inactifsAcceptes: true });
    const depart = emplacementDuPoint(transfert.sourceId, principalId);
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.transfertStock.updateMany({
        where: { id, hotelId: user.hotelId, statut: "ENVOYE" },
        data: { statut: "ANNULE", annuleParNom: user.nom, annuleLe: new Date(), motifAnnulation: motif, syncVersion: { increment: 1 } },
      });
      if (count === 0) throw new ConflictException(MESSAGE_TRANSFERT_DEJA_TRAITE);
      for (const l of transfert.lignes as unknown as LigneTransfert[]) {
        await this.stock.mouvementAutomatique(tx, {
          hotelId: user.hotelId,
          produitId: l.produitId,
          pointDeVenteId: depart,
          type: TYPE_TRANSFERT,
          quantite: l.quantiteEnvoyee,
          motif: `Envoi annulé : ${motif}`,
          createdBy: user.userId,
          autoriserNegatif: true,
        });
      }
      if (transfert.demandeId) {
        await tx.demandeStock.updateMany({
          where: { id: transfert.demandeId, hotelId: user.hotelId, statut: "SERVIE", transfertId: id },
          data: { statut: "EN_ATTENTE", transfertId: null, traiteeParNom: null, traiteeLe: null, syncVersion: { increment: 1 } },
        });
      }
      return tx.transfertStock.findUniqueOrThrow({ where: { id } });
    }, OPTIONS_TRANSACTION);
  }

  private async transfertDe(hotelId: string, id: string) {
    const transfert = await this.prisma.transfertStock.findFirst({ where: { id, hotelId } });
    if (!transfert) throw new NotFoundException(MESSAGE_ENVOI_INCONNU);
    return transfert;
  }

  // ─────────────────────────────────────────────────────────── Demandes

  async creerDemande(dto: CreerDemandeDto, user: UtilisateurAuthentifie) {
    const interdit = raisonRefusDemande(user.role, user, dto.pointDeVenteId);
    if (interdit) throw new ForbiddenException(interdit);
    const refus = raisonRefusLignes(dto.lignes);
    if (refus) throw new BadRequestException(refus);
    const { points } = await this.pointsDe(user.hotelId, [dto.pointDeVenteId]);
    const produits = await this.articlesDe(user.hotelId, dto.lignes.map((l) => l.produitId));
    const demande = await this.prisma.demandeStock.create({
      data: {
        hotelId: user.hotelId,
        pointDeVenteId: dto.pointDeVenteId,
        lignes: dto.lignes.map((l) => ({ produitId: l.produitId, nom: produits.get(l.produitId)!.nom, quantite: arrondiQuantite(l.quantite) })) as unknown as Prisma.InputJsonValue,
        note: texte(dto.note),
        demandeParId: user.userId,
        demandeParNom: user.nom,
      },
    });
    const magasin = responsableDe("GERER_MAGASIN", await this.rolesPresents(user.hotelId));
    void this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [magasin as Role],
      ...messages.demandeStock({ point: points.get(dto.pointDeVenteId)!.nom, articles: dto.lignes.length, demandeId: demande.id }),
    });
    return demande;
  }

  async refuserDemande(id: string, motifSaisi: string | undefined, user: UtilisateurAuthentifie) {
    if (!peutEnvoyer(user.role)) throw new ForbiddenException(MESSAGE_REFUS_RESERVE);
    const motif = texte(motifSaisi);
    if (!motif) throw new BadRequestException(MESSAGE_MOTIF_OBLIGATOIRE);
    const demande = await this.demandeDe(user.hotelId, id);
    const maj = await this.changerStatutDemande(demande.id, user, { statut: "REFUSEE", motifRefus: motif });
    const point = await this.prisma.pointDeVente.findFirst({ where: { id: demande.pointDeVenteId, hotelId: user.hotelId }, select: { nom: true } });
    void this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [Role.CAFETARIA, Role.RESTAURANT],
      pointDeVenteId: demande.pointDeVenteId,
      ...messages.demandeStockRefusee({ point: point?.nom ?? "", motif, demandeId: id }),
    });
    return maj;
  }

  async annulerDemande(id: string, user: UtilisateurAuthentifie) {
    const demande = await this.demandeDe(user.hotelId, id);
    if (!peutAnnulerDemande(user.role, user, demande.pointDeVenteId)) throw new ForbiddenException(MESSAGE_ANNULATION_DEMANDE_RESERVEE);
    return this.changerStatutDemande(demande.id, user, { statut: "ANNULEE" });
  }

  private async changerStatutDemande(id: string, user: UtilisateurAuthentifie, data: { statut: "REFUSEE" | "ANNULEE"; motifRefus?: string }) {
    const { count } = await this.prisma.demandeStock.updateMany({
      where: { id, hotelId: user.hotelId, statut: "EN_ATTENTE" },
      data: { ...data, traiteeParNom: user.nom, traiteeLe: new Date(), syncVersion: { increment: 1 } },
    });
    if (count === 0) throw new ConflictException(MESSAGE_DEMANDE_DEJA_TRAITEE);
    return this.prisma.demandeStock.findUniqueOrThrow({ where: { id } });
  }

  private async demandeDe(hotelId: string, id: string) {
    const demande = await this.prisma.demandeStock.findFirst({ where: { id, hotelId } });
    if (!demande) throw new NotFoundException(MESSAGE_DEMANDE_INCONNUE);
    if (demande.statut !== "EN_ATTENTE") throw new ConflictException(MESSAGE_DEMANDE_DEJA_TRAITEE);
    return demande;
  }

  // ─────────────────────────────────────────────────────────── Livraisons

  async creerLivraison(dto: CreerLivraisonDto, user: UtilisateurAuthentifie) {
    if (!peutEnregistrerAchat(user.role)) throw new ForbiddenException(MESSAGE_LIVRAISON_RESERVEE);
    const refus = raisonRefusLignes(dto.lignes);
    if (refus) throw new BadRequestException(refus);
    const { principalId } = await this.pointsDe(user.hotelId, [dto.pointDeVenteId]);
    // Lot 6.2 : le restaurant enregistre seulement ses achats de matières, livrés chez lui (même règle hors ligne).
    const typesAchetes = await this.prisma.produit.findMany({ where: { hotelId: user.hotelId, id: { in: dto.lignes.map((l) => l.produitId) } }, select: { typeProduit: true } });
    const refusAchat = raisonRefusLivraison(user.role, { pointDeVenteId: user.pointDeVenteId, pointDeVentePrincipalId: principalId }, dto.pointDeVenteId, typesAchetes);
    if (refusAchat) throw new ForbiddenException(refusAchat);
    let fournisseurNom: string | null = null;
    if (dto.fournisseurId) {
      const fournisseur = await this.prisma.fournisseur.findFirst({ where: { id: dto.fournisseurId, hotelId: user.hotelId }, select: { nom: true } });
      if (!fournisseur) throw new BadRequestException(MESSAGE_FOURNISSEUR_INCONNU);
      fournisseurNom = fournisseur.nom;
    }
    const produits = await this.articlesDe(user.hotelId, dto.lignes.map((l) => l.produitId));
    const lignes = dto.lignes.map((l) => ({
      produitId: l.produitId,
      nom: produits.get(l.produitId)!.nom,
      quantite: arrondiQuantite(l.quantite),
      colis: l.colis ?? null,
      prixAchatUnitaire: l.prixAchatUnitaire === undefined || l.prixAchatUnitaire === null ? null : String(Math.round(l.prixAchatUnitaire * 10000) / 10000),
      devise: produits.get(l.produitId)!.devise,
    }));
    const reference = texte(dto.reference, 80);
    const arrivee = emplacementDuPoint(dto.pointDeVenteId, principalId);
    const livraison = await this.prisma.$transaction(async (tx) => {
      const cree = await tx.livraisonStock.create({
        data: {
          hotelId: user.hotelId,
          fournisseurId: dto.fournisseurId ?? null,
          fournisseurNom,
          pointDeVenteId: dto.pointDeVenteId,
          reference,
          note: texte(dto.note),
          lignes: lignes as unknown as Prisma.InputJsonValue,
          creeParId: user.userId,
          creeParNom: user.nom,
        },
      });
      for (const l of lignes) {
        await this.stock.mouvementAutomatique(tx, {
          hotelId: user.hotelId,
          produitId: l.produitId,
          pointDeVenteId: arrivee,
          type: "ENTREE",
          quantite: l.quantite,
          motif: `Livraison ${fournisseurNom ?? "fournisseur"}${reference ? ` · ${reference}` : ""}`,
          createdBy: user.userId,
        });
      }
      return cree;
    }, OPTIONS_TRANSACTION);

    const controleur = responsableDe("FIXER_PRIX", await this.rolesPresents(user.hotelId));
    void this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [controleur as Role],
      ...messages.livraisonAValider({ fournisseur: fournisseurNom ?? "Fournisseur", articles: lignes.length, livraisonId: livraison.id }),
    });
    return livraison;
  }

  /**
   * Le comptable (ou le patron) valide les prix d'une livraison : chaque prix d'achat saisi devient le prix d'achat du produit (changement
   * historisé, comme une modification à la main). Toujours en ligne (pas d'opération hors ligne).
   */
  async validerLivraison(id: string, user: UtilisateurAuthentifie) {
    if (!peutValiderLivraison(user.role)) throw new ForbiddenException(MESSAGE_VALIDATION_RESERVEE);
    const livraison = await this.prisma.livraisonStock.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!livraison) throw new NotFoundException("Cette livraison n'existe pas.");
    if (livraison.statut !== "ENREGISTREE") throw new ConflictException(MESSAGE_LIVRAISON_DEJA_VALIDEE);
    const { count } = await this.prisma.livraisonStock.updateMany({
      where: { id, hotelId: user.hotelId, statut: "ENREGISTREE" },
      data: { statut: "VALIDEE", valideeParId: user.userId, valideeParNom: user.nom, valideeLe: new Date(), syncVersion: { increment: 1 } },
    });
    if (count === 0) throw new ConflictException(MESSAGE_LIVRAISON_DEJA_VALIDEE);
    for (const l of livraison.lignes as unknown as { produitId: string; prixAchatUnitaire: string | null }[]) {
      if (l.prixAchatUnitaire === null) continue;
      await this.produits.update(l.produitId, { prixAchat: Number(l.prixAchatUnitaire) }, user.hotelId, { userId: user.userId, nom: user.nom }).catch(() => undefined);
    }
    return this.prisma.livraisonStock.findUniqueOrThrow({ where: { id } });
  }

  // ─────────────────────────────────────────────────────────── Outils

  /** Points de vente cités : tous de CET hôtel et actifs (sauf `inactifsAcceptes`, pour finir un envoi parti avant une désactivation). */
  private async pointsDe(hotelId: string, ids: string[], options: { inactifsAcceptes?: boolean } = {}) {
    const [hotel, lignes] = await Promise.all([
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { pointDeVentePrincipalId: true } }),
      this.prisma.pointDeVente.findMany({ where: { hotelId, id: { in: ids }, ...(options.inactifsAcceptes ? {} : { actif: true }) }, select: { id: true, nom: true, type: true } }),
    ]);
    const points = new Map(lignes.map((p) => [p.id, p]));
    if (ids.some((id) => !points.has(id))) throw new BadRequestException(MESSAGE_EMPLACEMENT_INCONNU);
    return { principalId: hotel?.pointDeVentePrincipalId ?? null, points };
  }

  /** Articles cités : tous de CET hôtel ; les plats n'ont pas de stock. */
  private async articlesDe(hotelId: string, ids: string[]) {
    const lignes = await this.prisma.produit.findMany({ where: { hotelId, id: { in: ids } }, select: { id: true, nom: true, devise: true, typeProduit: true } });
    const produits = new Map(lignes.map((p) => [p.id, p]));
    if (ids.some((id) => !produits.has(id))) throw new BadRequestException(MESSAGE_ARTICLES_INCONNUS);
    if (lignes.some((p) => p.typeProduit === "PLAT")) throw new BadRequestException(MESSAGE_PLATS_SANS_STOCK);
    return produits;
  }

  private async rolesPresents(hotelId: string): Promise<string[]> {
    const postes = await this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId, actif: true } });
    return postes.map((p) => String(p.role));
  }
}
