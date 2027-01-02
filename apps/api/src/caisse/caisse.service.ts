import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import {
  attenduDeLaFermeture,
  ecartCloture,
  ecartVersement,
  jourDeLubumbashi,
  MESSAGE_CLOTURE_DEJA_FAITE,
  raisonRefusCloture,
  MESSAGE_CAISSE_RESERVEE,
  MESSAGE_MOTIF_ANNULATION_RECEPTION,
  MESSAGE_VERSEMENT_ANNULE,
  MESSAGE_VERSEMENT_DEJA_RECU,
  MESSAGE_VERSEMENT_INCONNU,
  MESSAGE_VERSEMENT_PAS_RECU,
  peutTenirCaisse,
  pointDuVendeur,
  raisonRefusModePaiement,
  raisonRefusNouveauVersement,
  raisonRefusReceptionVersement,
  raisonRefusVisa,
  MESSAGE_BON_PAS_A_VISER,
  responsableDe,
  roleAffecteAUnPointDeVente,
} from "@hotel-chicago/regles";
import { Role, type UtilisateurAuthentifie } from "@hotel-chicago/types";
import { PRISMA } from "../prisma/prisma.module";
import { NotificationsService } from "../notifications/notifications.service";
import { messages } from "../notifications/messages";
import { CloturerCaisseDto, CreerVersementDto, RecevoirVersementDto } from "./dto/versement.dto";
import { attribuerNumeroBon } from "./numero-bon";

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
    const refus = raisonRefusReceptionVersement(attendu, recu, motif) ?? raisonRefusModePaiement(dto.modePaiement, dto.referencePaiement, await this.modesDe(user.hotelId));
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
        ...this.paiement(dto),
        historique: [...historique(v.historique), { action: "RECU", par: user.nom, le: le.toISOString(), recuUSD: recu.USD, recuCDF: recu.CDF, motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictException(MESSAGE_VERSEMENT_DEJA_RECU);
    await attribuerNumeroBon(this.prisma, user.hotelId, "ENTREE", id, le);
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
        viseParId: null,
        viseParNom: null,
        viseLe: null,
        historique: [...historique(v.historique), { action: "RECEPTION_ANNULEE", par: user.nom, le: le.toISOString(), recuUSD: Number(v.recuUSD ?? 0), recuCDF: Number(v.recuCDF ?? 0), motif }],
        syncVersion: { increment: 1 },
      },
    });
    if (count === 0) throw new ConflictException(MESSAGE_VERSEMENT_PAS_RECU);
    return this.prisma.versementCaisse.findUniqueOrThrow({ where: { id } });
  }

  /** La caisse enregistre une entrée qui ne vient pas d'une fermeture de comptoir : reçue d'emblée. */
  /** `reservationEspaceId` (lot 7.2) : paiement d'une réservation d'espace, fait depuis l'écran des espaces (mêmes règles de caisse). */
  async creer(dto: CreerVersementDto, user: UtilisateurAuthentifie, options: { horsLigne?: boolean; id?: string; reservationEspaceId?: string } = {}) {
    await this.exigerCaisse(user);
    const refus = raisonRefusNouveauVersement(dto) ?? raisonRefusModePaiement(dto.modePaiement, dto.referencePaiement, await this.modesDe(user.hotelId));
    if (refus) throw new BadRequestException(refus);
    if (dto.pointDeVenteId) {
      const point = await this.prisma.pointDeVente.findFirst({ where: { id: dto.pointDeVenteId, hotelId: user.hotelId }, select: { id: true } });
      if (!point) throw new BadRequestException("Ce point de vente n'existe pas dans cet hôtel.");
    }
    const recu = { USD: dto.recuUSD ?? 0, CDF: dto.recuCDF ?? 0 };
    const le = new Date();
    const v = await this.prisma.versementCaisse.create({
      data: {
        ...(options.id ? { id: options.id } : {}),
        hotelId: user.hotelId,
        source: dto.source,
        pointDeVenteId: dto.pointDeVenteId ?? null,
        reservationEspaceId: options.reservationEspaceId ?? null,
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
        ...this.paiement(dto),
        historique: [{ action: "RECU", par: user.nom, le: le.toISOString(), recuUSD: recu.USD, recuCDF: recu.CDF, motif: null }],
        creeParId: user.userId,
        creeParNom: user.nom,
      },
    });
    await attribuerNumeroBon(this.prisma, user.hotelId, "ENTREE", v.id, le);
    return this.prisma.versementCaisse.findUniqueOrThrow({ where: { id: v.id } });
  }

  /**
   * Lot 4.3 : le comptable (à défaut le patron) vise le bon d'entrée — la troisième « signature » du carnet papier. Jamais l'argent qu'il a
   * reçu lui-même (sauf le patron, seul à tout faire dans un petit hôtel).
   */
  async viser(id: string, user: UtilisateurAuthentifie, _options: { horsLigne?: boolean } = {}) {
    const v = await this.prisma.versementCaisse.findFirst({ where: { id, hotelId: user.hotelId } });
    if (!v) throw new NotFoundException(MESSAGE_VERSEMENT_INCONNU);
    const refus = raisonRefusVisa({ role: user.role, userId: user.userId, recuParId: v.recuParId, statut: v.statut, viseParNom: v.viseParNom, rolesPresents: await this.rolesPresents(user.hotelId) });
    if (refus) throw refus === MESSAGE_BON_PAS_A_VISER ? new ConflictException(refus) : new ForbiddenException(refus);
    const le = new Date();
    const { count } = await this.prisma.versementCaisse.updateMany({
      where: { id, hotelId: user.hotelId, statut: "RECU", viseParNom: null },
      data: {
        viseParId: user.userId,
        viseParNom: user.nom,
        viseLe: le,
        historique: [...historique(v.historique), { action: "VISE", par: user.nom, le: le.toISOString() }],
        syncVersion: { increment: 1 },
      },
    });
    if (!count) throw new ConflictException(MESSAGE_BON_PAS_A_VISER);
    return this.prisma.versementCaisse.findUniqueOrThrow({ where: { id } });
  }

  // ─────────────────────────────────────────────────────────── Clôture de la caisse (lot 4.4)

  listerClotures(user: UtilisateurAuthentifie) {
    return this.prisma.clotureCaisse.findMany({ where: { hotelId: user.hotelId }, orderBy: { le: "desc" }, take: 400 });
  }

  /**
   * Solde du livre de caisse à l'instant `le`, calculé par le serveur sur SES données : entrées reçues − dépenses payées par la caisse +
   * écarts des clôtures d'avant (mêmes règles que `livreDeCaisse` / `attenduDeLaCaisse` sur l'appareil).
   */
  async soldeDeCaisse(hotelId: string, le: Date) {
    const [entrees, sorties, ecarts] = await Promise.all([
      this.prisma.versementCaisse.aggregate({ where: { hotelId, statut: "RECU", recuLe: { lte: le } }, _sum: { recuUSD: true, recuCDF: true } }),
      this.prisma.depense.groupBy({ by: ["devise"], where: { hotelId, statut: "PAYEE", annulee: false, payeeLe: { not: null, lte: le } }, _sum: { montant: true } }),
      this.prisma.clotureCaisse.aggregate({ where: { hotelId, le: { lte: le } }, _sum: { ecartUSD: true, ecartCDF: true } }),
    ]);
    const sortie = (d: string) => Number(sorties.find((s) => s.devise === d)?._sum.montant ?? 0);
    const arr = (n: number, d: "USD" | "CDF") => (d === "CDF" ? Math.round(n) : Math.round(n * 100) / 100);
    return {
      USD: arr(Number(entrees._sum.recuUSD ?? 0) - sortie("USD") + Number(ecarts._sum.ecartUSD ?? 0), "USD"),
      CDF: arr(Number(entrees._sum.recuCDF ?? 0) - sortie("CDF") + Number(ecarts._sum.ecartCDF ?? 0), "CDF"),
    };
  }

  /**
   * La caisse compte son argent et clôture la journée (une fois par jour). Sans connexion, l'heure du geste (`le`, 7 jours au plus) fixe le
   * jour ; l'attendu est toujours recalculé ici, et un écart découvert à la synchronisation est enregistré tel quel (motif « constaté à la
   * synchronisation ») plutôt que refusé : l'argent a déjà été compté.
   */
  async cloturer(dto: CloturerCaisseDto, user: UtilisateurAuthentifie, options: { horsLigne?: boolean } = {}) {
    await this.exigerCaisse(user);
    const maintenant = Date.now();
    const geste = dto.le ? new Date(dto.le).getTime() : NaN;
    const le = new Date(options.horsLigne && Number.isFinite(geste) && geste <= maintenant + 60_000 && geste >= maintenant - 7 * 86_400_000 ? Math.min(geste, maintenant) : maintenant);
    const jour = jourDeLubumbashi(le);
    if (await this.prisma.clotureCaisse.findFirst({ where: { hotelId: user.hotelId, jour }, select: { id: true } })) throw new ConflictException(MESSAGE_CLOTURE_DEJA_FAITE);
    const attendu = await this.soldeDeCaisse(user.hotelId, le);
    const compte = { USD: dto.compteUSD, CDF: dto.compteCDF };
    let motif = texte(dto.motif);
    const refus = raisonRefusCloture(attendu, compte, motif);
    if (refus && !options.horsLigne) throw new BadRequestException(refus);
    const ecart = ecartCloture(attendu, compte);
    if ((ecart.USD || ecart.CDF) && !motif) motif = "écart constaté à la synchronisation";
    let c;
    try {
      c = await this.prisma.clotureCaisse.create({
        data: {
          hotelId: user.hotelId, jour, le,
          attenduUSD: attendu.USD, attenduCDF: attendu.CDF, compteUSD: compte.USD, compteCDF: compte.CDF, ecartUSD: ecart.USD, ecartCDF: ecart.CDF,
          motif: ecart.USD || ecart.CDF ? motif : null,
          clotureParId: user.userId, clotureParNom: user.nom,
        },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new ConflictException(MESSAGE_CLOTURE_DEJA_FAITE);
      throw e;
    }
    if (ecart.USD || ecart.CDF) {
      const [a, m, j] = jour.split("-");
      void this.notifications.emettre({
        hotelId: user.hotelId,
        roles: [Role.COMPTABLE, Role.PATRON],
        ...messages.ecartClotureCaisse({ jour: `${j}/${m}/${a}`, par: user.nom, ecart: deuxDevises(ecart.USD, ecart.CDF, true), motif: motif ?? "", clotureId: c.id }),
      });
    }
    return c;
  }

  private paiement(dto: { modePaiement?: string; referencePaiement?: string }) {
    return { modePaiement: texte(dto.modePaiement, 30), referencePaiement: texte(dto.referencePaiement, 80) };
  }

  /** Modes de paiement de l'hôtel (null = liste de départ). */
  async modesDe(hotelId: string): Promise<string[] | null> {
    const h = await this.prisma.hotel.findUnique({ where: { id: hotelId }, select: { modesPaiement: true } });
    return Array.isArray(h?.modesPaiement) ? (h!.modesPaiement as string[]) : null;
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
