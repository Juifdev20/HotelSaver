import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  depasseSeuil,
  emplacementVise,
  MESSAGE_CAISSE_RESERVEE,
  MESSAGE_DEPENSE_PAS_A_PAYER,
  MESSAGE_DEPENSE_PAS_A_VALIDER,
  MESSAGE_EMPLACEMENT_INCONNU,
  MESSAGE_EMPLACEMENT_VENDEUR,
  MESSAGE_MOTIF_REFUS,
  MESSAGE_PERTE_PAS_A_VALIDER,
  MESSAGE_PRODUIT_PERTE,
  MESSAGE_ROLE_PERTE,
  peutDeclarerPerte,
  peutFaire,
  peutTenirCaisse,
  raisonRefusDeclarationPerte,
  raisonRefusModePaiement,
  raisonRefusValidation,
  responsableDe,
  roleAffecteAUnPointDeVente,
  validateurAttendu,
  valeurPerte,
  type SeuilsApprobation,
} from "@hotel-chicago/regles";
import { Role, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { SupabaseStorageService } from "../common/supabase-storage/supabase-storage.service";
import { departementDesDepenses } from "../common/departement";
import { StockService } from "../stock/stock.service";
import { traiterImage } from "../media/traiter-image";
import { DeclarerPerteDto, PayerDepenseDto } from "./dto/validations.dto";
import { attribuerNumeroBon } from "../caisse/numero-bon";

const LIMITE_LISTE = 500;
const montantLisible = (n: number | string, devise: string) => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
const trace = (v: unknown) => (Array.isArray(v) ? (v as Prisma.InputJsonValue[]) : []);
const texte = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Dépenses et pertes validées (lot 4.2, 01/01/2027). Valider = `VALIDER_DEPENSE` (le comptable, à défaut le patron ; le patron seul au-dessus
 * du seuil d'approbation de l'hôtel) ; personne ne valide sa propre demande. Payer = la personne qui tient la caisse. Une perte ne fait bouger
 * le stock qu'à sa validation. `horsLigne` (synchronisation) : le geste a déjà eu lieu sur l'appareil ; mêmes règles, mêmes messages.
 */
@Injectable()
export class ValidationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService,
    private readonly storage: SupabaseStorageService,
    private readonly stock: StockService,
  ) {}

  // ─────────────────────────────────────────────────────────── Dépenses

  async validerDepense(id: string, user: UtilisateurAuthentifie, _options: { horsLigne?: boolean } = {}) {
    const d = await this.prisma.depense.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!d) throw new NotFoundException("Dépense introuvable.");
    if (d.statut !== "DEMANDEE" || d.annulee) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_VALIDER);
    const { seuils, presents } = await this.contexte(user.hotelId);
    const refus = raisonRefusValidation({ role: user.role, userId: user.userId, auteurId: d.creeParId, montant: d.montant.toString(), devise: d.devise, seuils, rolesPresents: presents });
    if (refus) throw new ForbiddenException(refus);
    const le = new Date();
    const { count } = await this.prisma.depense.updateMany({
      where: { id, hotelId: user.hotelId, statut: "DEMANDEE", annulee: false },
      data: {
        statut: "VALIDEE",
        valideParId: user.userId,
        valideParNom: user.nom,
        valideLe: le,
        historique: [...trace(d.historique), { action: "VALIDEE", par: user.nom, le: le.toISOString() }],
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_VALIDER);
    await this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [responsableDe("TENIR_CAISSE", presents) as Role],
      ...messages.depenseAPayer({ motif: d.motif, montant: montantLisible(d.montant.toString(), d.devise), validePar: user.nom, depenseId: id }),
    });
    return this.prisma.depense.findUniqueOrThrow({ where: { id } });
  }

  async refuserDepense(id: string, motifBrut: unknown, user: UtilisateurAuthentifie) {
    const motif = texte(motifBrut);
    if (motif.length < 3) throw new BadRequestException(MESSAGE_MOTIF_REFUS);
    const d = await this.prisma.depense.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!d) throw new NotFoundException("Dépense introuvable.");
    if (d.statut !== "DEMANDEE" || d.annulee) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_VALIDER);
    const { seuils, presents } = await this.contexte(user.hotelId);
    const refus = raisonRefusValidation({ role: user.role, userId: user.userId, auteurId: d.creeParId, montant: d.montant.toString(), devise: d.devise, seuils, rolesPresents: presents, refus: true });
    if (refus) throw new ForbiddenException(refus);
    const le = new Date();
    const { count } = await this.prisma.depense.updateMany({
      where: { id, hotelId: user.hotelId, statut: "DEMANDEE", annulee: false },
      data: {
        statut: "REFUSEE",
        valideParId: user.userId,
        valideParNom: user.nom,
        valideLe: le,
        motifRefus: motif,
        historique: [...trace(d.historique), { action: "REFUSEE", par: user.nom, le: le.toISOString(), motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_VALIDER);
    await this.prevenirAuteur(user.hotelId, d.creeParId, messages.depenseRefusee({ motif: d.motif, montant: montantLisible(d.montant.toString(), d.devise), par: user.nom, raison: motif, depenseId: id }));
    return this.prisma.depense.findUniqueOrThrow({ where: { id } });
  }

  /** La caisse paie une dépense VALIDÉE : elle devient une sortie du livre de caisse. */
  async payerDepense(id: string, user: UtilisateurAuthentifie, _options: { horsLigne?: boolean } = {}, dto: PayerDepenseDto = {}) {
    await this.exigerCaisse(user);
    const d = await this.prisma.depense.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!d) throw new NotFoundException("Dépense introuvable.");
    if (d.statut !== "VALIDEE" || d.annulee) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_PAYER);
    const hotel = await this.prisma.hotel.findUnique({ where: { id: user.hotelId }, select: { modesPaiement: true } });
    const refus = raisonRefusModePaiement(dto.modePaiement, dto.referencePaiement, Array.isArray(hotel?.modesPaiement) ? (hotel!.modesPaiement as string[]) : null);
    if (refus) throw new BadRequestException(refus);
    const propre = (v: string | undefined, max: number) => (v ?? "").trim().slice(0, max) || null;
    const le = new Date();
    const { count } = await this.prisma.depense.updateMany({
      where: { id, hotelId: user.hotelId, statut: "VALIDEE", annulee: false },
      data: {
        statut: "PAYEE",
        payeeParId: user.userId,
        payeeParNom: user.nom,
        payeeLe: le,
        payeA: propre(dto.payeA, 120),
        modePaiement: propre(dto.modePaiement, 30),
        referencePaiement: propre(dto.referencePaiement, 80),
        historique: [...trace(d.historique), { action: "PAYEE", par: user.nom, le: le.toISOString() }],
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_DEPENSE_PAS_A_PAYER);
    await attribuerNumeroBon(this.prisma, user.hotelId, "SORTIE", id, le);
    return this.prisma.depense.findUniqueOrThrow({ where: { id } });
  }

  /** Photo de la pièce justificative (en ligne seulement) : la caisse ou l'auteur, une fois la dépense validée ou payée. */
  async joindreJustificatif(id: string, contenu: Buffer, user: UtilisateurAuthentifie) {
    const d = await this.prisma.depense.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!d) throw new NotFoundException("Dépense introuvable.");
    const presents = await this.rolesPresents(user.hotelId);
    if (d.creeParId !== user.userId && !peutTenirCaisse(user.role, presents)) throw new ForbiddenException(MESSAGE_CAISSE_RESERVEE);
    if (d.annulee || d.statut === "REFUSEE") throw new ConflictException("Cette dépense est annulée ou refusée : pas de pièce à joindre.");
    const webp = await traiterImage(contenu, "justificatif");
    const chemin = `${user.hotelId}/${id}.webp`;
    await this.storage.envoyerJustificatif(chemin, webp);
    return this.prisma.depense.update({
      where: { id },
      data: {
        justificatif: chemin,
        historique: [...trace(d.historique), { action: "JUSTIFICATIF", par: user.nom, le: new Date().toISOString() }],
        syncVersion: { increment: 1 },
      },
    });
  }

  async urlJustificatif(id: string, user: UtilisateurAuthentifie) {
    const departement = departementDesDepenses(user.role);
    const d = await this.prisma.depense.findFirst({ where: { id, hotelId: user.hotelId, ...(departement ? { departement } : {}) } });
    if (!d?.justificatif) throw new NotFoundException("Aucune pièce justificative pour cette dépense.");
    return { url: await this.storage.urlSigneeJustificatif(d.justificatif) };
  }

  // ─────────────────────────────────────────────────────────── Pertes

  /** Le comptable et le patron voient toutes les pertes ; les autres, celles qu'ils ont déclarées. */
  listerPertes(user: UtilisateurAuthentifie, statut?: string) {
    const tout = user.role === Role.PATRON || user.role === Role.COMPTABLE;
    return this.prisma.declarationPerte.findMany({
      where: { hotelId: user.hotelId, ...(tout ? {} : { declareParId: user.userId }), ...(statut ? { statut } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMITE_LISTE,
    });
  }

  async declarerPerte(dto: DeclarerPerteDto, user: UtilisateurAuthentifie) {
    if (!peutDeclarerPerte(user.role)) throw new ForbiddenException(MESSAGE_ROLE_PERTE);
    const refus = raisonRefusDeclarationPerte(dto);
    if (refus) throw new BadRequestException(refus);
    const produit = await this.prisma.produit.findFirst({ where: { id: dto.produitId, hotelId: user.hotelId } });
    if (!produit || produit.typeProduit === "PLAT") throw new BadRequestException(MESSAGE_PRODUIT_PERTE);
    const vendeur = roleAffecteAUnPointDeVente(user.role);
    if (vendeur && dto.pointDeVenteId && dto.pointDeVenteId !== (user.pointDeVenteId ?? user.pointDeVentePrincipalId)) throw new ForbiddenException(MESSAGE_EMPLACEMENT_VENDEUR);
    const pointDeVenteId = emplacementVise(vendeur ? undefined : dto.pointDeVenteId, user);
    if (dto.pointDeVenteId || pointDeVenteId) {
      const point = await this.prisma.pointDeVente.findFirst({ where: { id: dto.pointDeVenteId ?? pointDeVenteId!, hotelId: user.hotelId, actif: true }, select: { id: true } });
      if (!point) throw new BadRequestException(MESSAGE_EMPLACEMENT_INCONNU);
    }
    const valeur = valeurPerte(dto.quantite, produit.prixAchat?.toString(), produit.prix.toString(), produit.devise);
    const motif = dto.motif.trim();
    const perte = await this.prisma.declarationPerte.create({
      data: {
        hotelId: user.hotelId,
        produitId: produit.id,
        produitNom: produit.nom,
        pointDeVenteId,
        quantite: dto.quantite,
        categorie: dto.categorie,
        motif,
        valeur,
        devise: produit.devise,
        declareParId: user.userId,
        declareParNom: user.nom,
        historique: [{ action: "DECLAREE", par: user.nom, le: new Date().toISOString() }],
      },
    });
    const { seuils, presents } = await this.contexte(user.hotelId);
    await this.notifications.emettre({
      hotelId: user.hotelId,
      roles: [validateurAttendu(valeur, produit.devise, seuils, presents) as Role],
      ...messages.perteAValider({
        par: user.nom,
        produit: produit.nom,
        quantite: String(dto.quantite),
        valeur: montantLisible(valeur, produit.devise),
        patron: depasseSeuil(valeur, produit.devise, seuils),
        perteId: perte.id,
      }),
    });
    return perte;
  }

  /** Valider une perte : le stock de l'endroit baisse (mouvement PERTE, avec son genre) dans la même transaction. */
  async validerPerte(id: string, user: UtilisateurAuthentifie, options: { horsLigne?: boolean } = {}) {
    const p = await this.prisma.declarationPerte.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!p) throw new NotFoundException("Perte introuvable.");
    if (p.statut !== "DECLAREE") throw new ConflictException(MESSAGE_PERTE_PAS_A_VALIDER);
    const { seuils, presents } = await this.contexte(user.hotelId);
    const refus = raisonRefusValidation({ role: user.role, userId: user.userId, auteurId: p.declareParId, montant: p.valeur.toString(), devise: p.devise, seuils, rolesPresents: presents });
    if (refus) throw new ForbiddenException(refus);
    const le = new Date();
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.declarationPerte.updateMany({ where: { id, hotelId: user.hotelId, statut: "DECLAREE" }, data: { statut: "VALIDEE" } });
      if (!count) throw new ConflictException(MESSAGE_PERTE_PAS_A_VALIDER);
      const mouvement = await this.stock.mouvementAutomatique(tx, {
        hotelId: user.hotelId,
        produitId: p.produitId,
        pointDeVenteId: p.pointDeVenteId,
        type: "PERTE",
        quantite: Number(p.quantite),
        motif: `Perte validée par ${user.nom} : ${p.motif}`,
        createdBy: p.declareParId,
        categorie: p.categorie === "MOISIE" || p.categorie === "CASSE" ? p.categorie : null,
        // Validée sur un appareil sans connexion : le stock a déjà baissé là-bas, le serveur suit.
        autoriserNegatif: options.horsLigne === true,
      });
      return tx.declarationPerte.update({
        where: { id },
        data: {
          valideParId: user.userId,
          valideParNom: user.nom,
          valideLe: le,
          mouvementId: mouvement?.id ?? null,
          historique: [...trace(p.historique), { action: "VALIDEE", par: user.nom, le: le.toISOString() }],
          syncVersion: { increment: 1 },
        },
      });
    });
  }

  async refuserPerte(id: string, motifBrut: unknown, user: UtilisateurAuthentifie) {
    const motif = texte(motifBrut);
    if (motif.length < 3) throw new BadRequestException(MESSAGE_MOTIF_REFUS);
    const p = await this.prisma.declarationPerte.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!p) throw new NotFoundException("Perte introuvable.");
    if (p.statut !== "DECLAREE") throw new ConflictException(MESSAGE_PERTE_PAS_A_VALIDER);
    const { seuils, presents } = await this.contexte(user.hotelId);
    const refus = raisonRefusValidation({ role: user.role, userId: user.userId, auteurId: p.declareParId, montant: p.valeur.toString(), devise: p.devise, seuils, rolesPresents: presents, refus: true });
    if (refus) throw new ForbiddenException(refus);
    const le = new Date();
    const { count } = await this.prisma.declarationPerte.updateMany({
      where: { id, hotelId: user.hotelId, statut: "DECLAREE" },
      data: {
        statut: "REFUSEE",
        valideParId: user.userId,
        valideParNom: user.nom,
        valideLe: le,
        motifRefus: motif,
        historique: [...trace(p.historique), { action: "REFUSEE", par: user.nom, le: le.toISOString(), motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_PERTE_PAS_A_VALIDER);
    await this.prevenirAuteur(user.hotelId, p.declareParId, messages.perteRefusee({ produit: p.produitNom, quantite: p.quantite.toString(), par: user.nom, raison: motif, perteId: id }));
    return this.prisma.declarationPerte.findUniqueOrThrow({ where: { id } });
  }

  // ─────────────────────────────────────────────────────────── Outils

  /** Peut-on valider ou refuser (droit général, sans le seuil) ? Pour les routes de liste « à valider ». */
  async peutValider(user: UtilisateurAuthentifie) {
    return peutFaire(user.role, "VALIDER_DEPENSE", await this.rolesPresents(user.hotelId));
  }

  private async contexte(hotelId: string): Promise<{ seuils: SeuilsApprobation; presents: string[] }> {
    const [hotel, presents] = await Promise.all([
      this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { seuilApprobationUSD: true, seuilApprobationCDF: true } }),
      this.rolesPresents(hotelId),
    ]);
    return { seuils: { seuilApprobationUSD: hotel?.seuilApprobationUSD?.toString() ?? null, seuilApprobationCDF: hotel?.seuilApprobationCDF?.toString() ?? null }, presents };
  }

  private async exigerCaisse(user: UtilisateurAuthentifie) {
    if (!peutTenirCaisse(user.role, await this.rolesPresents(user.hotelId))) throw new ForbiddenException(MESSAGE_CAISSE_RESERVEE);
  }

  private async rolesPresents(hotelId: string): Promise<string[]> {
    const postes = await this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId, actif: true } });
    return postes.map((p) => String(p.role));
  }

  /** Les notifications vont à un rôle : celui de l'auteur de la demande. */
  private async prevenirAuteur(hotelId: string, auteurId: string, message: ReturnType<typeof messages.depenseRefusee>) {
    const auteur = await this.prisma.utilisateur.findFirst({ where: { id: auteurId, hotelId }, select: { role: true } });
    if (!auteur) return;
    await this.notifications.emettre({ hotelId, roles: [auteur.role as unknown as Role], ...message });
  }
}
