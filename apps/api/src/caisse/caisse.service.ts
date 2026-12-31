import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  attenduDeLaFermeture,
  ecartVersement,
  MESSAGE_CAISSE_RESERVEE,
  MESSAGE_MOTIF_ANNULATION_RECEPTION,
  MESSAGE_VERSEMENT_ANNULE,
  MESSAGE_VERSEMENT_DEJA_RECU,
  MESSAGE_VERSEMENT_INCONNU,
  MESSAGE_VERSEMENT_PAS_RECU,
  peutTenirCaisse,
  pointDuVendeur,
  raisonRefusNouveauVersement,
  raisonRefusReceptionVersement,
  responsableDe,
  roleAffecteAUnPointDeVente,
} from "@hotel-chicago/regles";
import { Role, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { CreerVersementDto, RecevoirVersementDto } from "./dto/versement.dto";

type Client = PrismaClient | Prisma.TransactionClient;
const LIMITE_LISTE = 500;

const texte = (v: string | null | undefined, max = 300): string | null => {
  const t = (v ?? "").trim();
  return t ? t.slice(0, max) : null;
};
const montant = (n: number, devise: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
const deuxDevises = (usd: number, cdf: number, signe = false) =>
  [usd ? `${signe && usd > 0 ? "+" : ""}${montant(usd, "USD")}` : "", cdf ? `${signe && cdf > 0 ? "+" : ""}${montant(cdf, "CDF")}` : ""].filter(Boolean).join(" et ") || "0";
const historique = (v: unknown) => (Array.isArray(v) ? (v as Prisma.InputJsonValue[]) : []);

/**
 * Caisse centrale (lot 4.1, 31/12/2026) : versements des services à la caisse. Celle-ci compte et confirme ; un écart (motif obligatoire)
 * alerte le comptable et le patron. Tenir la caisse = `responsableDe("TENIR_CAISSE")` : le caissier, à défaut le comptable, à défaut le patron.
 * `horsLigne` (synchronisation) : l'action a déjà eu lieu sur l'appareil ; mêmes règles, mêmes messages.
 */
@Injectable()
export class CaisseService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly notifications: NotificationsService
  ) {}

  /** Le vendeur voit les versements de son point ; la caisse, le comptable et le patron voient tout. */
  lister(user: UtilisateurAuthentifie, filtre: { statut?: string } = {}) {
    const point = roleAffecteAUnPointDeVente(user.role) ? (pointDuVendeur(user) ?? "__aucun__") : undefined;
    return this.prisma.versementCaisse.findMany({
      where: { hotelId: user.hotelId, ...(point ? { pointDeVenteId: point } : {}), ...(filtre.statut ? { statut: filtre.statut } : {}) },
      orderBy: { createdAt: "desc" },
      take: LIMITE_LISTE,
    });
  }

  async recevoir(id: string, dto: RecevoirVersementDto, user: UtilisateurAuthentifie, _options: { horsLigne?: boolean } = {}) {
    await this.exigerCaisse(user);
    const v = await this.prisma.versementCaisse.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!v) throw new NotFoundException(MESSAGE_VERSEMENT_INCONNU);
    if (v.statut === "RECU") throw new ConflictException(MESSAGE_VERSEMENT_DEJA_RECU);
    if (v.statut === "ANNULE") throw new ConflictException(MESSAGE_VERSEMENT_ANNULE);
    const attendu = { USD: Number(v.attenduUSD), CDF: Number(v.attenduCDF) };
    const recu = { USD: dto.recuUSD ?? 0, CDF: dto.recuCDF ?? 0 };
    const motif = texte(dto.motif);
    const refus = raisonRefusReceptionVersement(attendu, recu, motif);
    if (refus) throw new BadRequestException(refus);
    const ecart = ecartVersement(attendu, recu);
    const le = new Date();
    const { count } = await this.prisma.versementCaisse.updateMany({
      where: { id, hotelId: user.hotelId, statut: "A_RECEVOIR" },
      data: {
        statut: "RECU",
        recuUSD: recu.USD,
        recuCDF: recu.CDF,
        motifEcart: ecart.USD || ecart.CDF ? motif : null,
        recuParId: user.userId,
        recuParNom: user.nom,
        recuLe: le,
        historique: [...historique(v.historique), { action: "RECU", par: user.nom, le: le.toISOString(), recuUSD: recu.USD, recuCDF: recu.CDF, motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictException(MESSAGE_VERSEMENT_DEJA_RECU);
    if (ecart.USD || ecart.CDF) {
      void this.notifications.emettre({
        hotelId: user.hotelId,
        roles: [Role.COMPTABLE, Role.PATRON],
        ...messages.ecartVersement({ libelle: v.libelle, par: user.nom, ecart: deuxDevises(ecart.USD, ecart.CDF, true), motif: motif ?? "", versementId: id }),
      });
    }
    return this.prisma.versementCaisse.findUniqueOrThrow({ where: { id } });
  }

  /** Une réception saisie par erreur : le versement redevient « à recevoir » (tracé dans son historique). */
  async annulerReception(id: string, motifSaisi: string | undefined, user: UtilisateurAuthentifie) {
    await this.exigerCaisse(user);
    const motif = texte(motifSaisi);
    if (!motif) throw new BadRequestException(MESSAGE_MOTIF_ANNULATION_RECEPTION);
    const v = await this.prisma.versementCaisse.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!v) throw new NotFoundException(MESSAGE_VERSEMENT_INCONNU);
    if (v.statut !== "RECU") throw new ConflictException(MESSAGE_VERSEMENT_PAS_RECU);
    // Une entrée directe (sans fermeture derrière) n'a rien « à recevoir » : annuler sa réception l'annule.
    const statut = v.fermetureId ? "A_RECEVOIR" : "ANNULE";
    const le = new Date();
    const { count } = await this.prisma.versementCaisse.updateMany({
      where: { id, hotelId: user.hotelId, statut: "RECU" },
      data: {
        statut,
        recuUSD: null,
        recuCDF: null,
        motifEcart: null,
        recuParId: null,
        recuParNom: null,
        recuLe: null,
        historique: [...historique(v.historique), { action: "RECEPTION_ANNULEE", par: user.nom, le: le.toISOString(), recuUSD: Number(v.recuUSD ?? 0), recuCDF: Number(v.recuCDF ?? 0), motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictException(MESSAGE_VERSEMENT_PAS_RECU);
    return this.prisma.versementCaisse.findUniqueOrThrow({ where: { id } });
  }

  /** La caisse enregistre une entrée qui ne vient pas d'une fermeture de comptoir : reçue d'emblée. */
  async creer(dto: CreerVersementDto, user: UtilisateurAuthentifie, options: { horsLigne?: boolean; id?: string } = {}) {
    await this.exigerCaisse(user);
    const refus = raisonRefusNouveauVersement(dto);
    if (refus) throw new BadRequestException(refus);
    if (dto.pointDeVenteId) {
      const point = await this.prisma.pointDeVente.findFirst({ where: { id: dto.pointDeVenteId, hotelId: user.hotelId }, select: { id: true } });
      if (!point) throw new BadRequestException("Ce point de vente n'existe pas dans cet hôtel.");
    }
    const recu = { USD: dto.recuUSD ?? 0, CDF: dto.recuCDF ?? 0 };
    const le = new Date();
    return this.prisma.versementCaisse.create({
      data: {
        ...(options.id ? { id: options.id } : {}),
        hotelId: user.hotelId,
        source: dto.source,
        pointDeVenteId: dto.pointDeVenteId ?? null,
        libelle: texte(dto.libelle, 200)!,
        attenduUSD: recu.USD,
        attenduCDF: recu.CDF,
        recuUSD: recu.USD,
        recuCDF: recu.CDF,
        statut: "RECU",
        remisParNom: texte(dto.remisParNom, 120),
        recuParId: user.userId,
        recuParNom: user.nom,
        recuLe: le,
        historique: [{ action: "RECU", par: user.nom, le: le.toISOString(), recuUSD: recu.USD, recuCDF: recu.CDF, motif: null }],
        creeParId: user.userId,
        creeParNom: user.nom,
      },
    });
  }

  // ─────────────────────────────────────────────────────────── Appelé par la fermeture de journée (lot 3)

  /**
   * Crée le versement « à recevoir » d'une fermeture, dans SA transaction, si l'hôtel tient une caisse centrale et que le vendeur remet des
   * espèces. Renvoie le versement créé (pour l'annonce), ou null.
   */
  async versementDeFermeture(
    tx: Client,
    p: { hotelId: string; fermetureId: string; pointDeVenteId: string; nomPoint: string; vendeur: UtilisateurAuthentifie; argent: { USD: { especesRemises: number }; CDF: { especesRemises: number } } },
  ) {
    const hotel = await tx.hotel.findUnique({ where: { id: p.hotelId }, select: { caisseCentraleActive: true } });
    if (!hotel?.caisseCentraleActive) return null;
    const attendu = attenduDeLaFermeture(p.argent);
    if (!attendu.USD && !attendu.CDF) return null;
    return tx.versementCaisse.create({
      data: {
        hotelId: p.hotelId,
        source: "COMPTOIR",
        pointDeVenteId: p.pointDeVenteId,
        fermetureId: p.fermetureId,
        libelle: `Recette ${p.nomPoint}`,
        attenduUSD: attendu.USD,
        attenduCDF: attendu.CDF,
        remisParNom: p.vendeur.nom,
        creeParId: p.vendeur.userId,
        creeParNom: p.vendeur.nom,
      },
    });
  }

  /** Annonce à la caisse l'argent qu'elle doit recevoir. */
  async annoncerVersement(hotelId: string, v: { id: string; libelle: string; attenduUSD: unknown; attenduCDF: unknown; remisParNom: string | null }, nomPoint: string) {
    const presents = await this.rolesPresents(hotelId);
    await this.notifications.emettre({
      hotelId,
      roles: [responsableDe("TENIR_CAISSE", presents) as Role],
      ...messages.versementARecevoir({ point: nomPoint, vendeur: v.remisParNom ?? "Le vendeur", montant: deuxDevises(Number(v.attenduUSD), Number(v.attenduCDF)), versementId: v.id }),
    });
  }

  // ─────────────────────────────────────────────────────────── Outils

  private async exigerCaisse(user: UtilisateurAuthentifie) {
    const presents = user.rolesPresents ?? (await this.rolesPresents(user.hotelId));
    if (!peutTenirCaisse(user.role, presents)) throw new ForbiddenException(MESSAGE_CAISSE_RESERVEE);
  }

  private async rolesPresents(hotelId: string): Promise<string[]> {
    const postes = await this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId, actif: true } });
    return postes.map((p) => String(p.role));
  }
}
