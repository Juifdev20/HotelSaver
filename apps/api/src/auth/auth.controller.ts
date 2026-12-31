import { Controller, Get, Inject, UseGuards } from "@nestjs/common";
import { PrismaClient } from "@hotel-chicago/database";
import { UtilisateurAuthentifie } from "@hotel-chicago/types";
import { SupabaseAuthGuard } from "../common/guards/supabase-auth.guard";
import { CurrentUser } from "../common/decorators/current-user.decorator";
import { PRISMA } from "../prisma/prisma.module";
import { calculerFinValidite } from "../super-admin/calculer-validite";
import { etatDeHotel, inclureValidite } from "../common/abonnement/validite";
import { lireCatalogue } from "../common/abonnement/catalogue";
import { SansLicence } from "../common/decorators/sans-licence.decorator";
import type { Role } from "@hotel-chicago/types";

/**
 * Toute app cliente (Electron, mobile, futur tableau de bord) s'authentifie
 * directement auprès de Supabase Auth (section 14) puis présente ce jeton à
 * notre API. Cet endpoint est la seule façon pour elle de savoir QUI est
 * connecté et quel rôle métier lui correspond (le rôle vit dans notre table
 * Utilisateur, jamais dans le jeton Supabase lui-même — voir
 * SupabaseAuthGuard). Sans lui, un client ne peut pas savoir quel écran
 * afficher ni quelles actions proposer après connexion.
 */
/** Adresse publique du site d'un hôtel : son domaine personnalisé une fois
 * vérifié, sinon le site HotelSaver avec `?hotel=` (résolu par
 * apps/web/src/resoudreSousDomaine.ts). Base du lien de suivi client. */
export function urlSiteHotel(hotel: { sousDomaine: string; domainePersonnalise: string | null; domaineVerifie: boolean }, domaineAutorise = true): string {
  if (domaineAutorise && hotel.domainePersonnalise && hotel.domaineVerifie) return `https://${hotel.domainePersonnalise}`;
  const site = (process.env.SITE_WEB_URL ?? "http://localhost:5175").replace(/\/+$/, "");
  return `${site}/?hotel=${encodeURIComponent(hotel.sousDomaine)}`;
}

@Controller("auth")
@UseGuards(SupabaseAuthGuard)
export class AuthController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Identité + hôtel de l'utilisateur : les apps affichent le nom (et le slogan défini par
   * le patron) de SON hôtel — jamais un nom codé en dur — pour chaque rôle (patron,
   * réception, cafétaria).
   */
  @Get("me")
  @SansLicence()
  async moi(@CurrentUser() currentUser: UtilisateurAuthentifie) {
    const hotel = await this.prisma.hotel.findUnique({
      where: { id: currentUser.hotelId },
      select: {
        nom: true,
        adresse: true,
        telephoneContact: true,
        sousDomaine: true,
        domainePersonnalise: true,
        domaineVerifie: true,
        statutLicence: true,
        createdAt: true,
        suspensionManuelle: true,
        joursEssai: true,
        site: { select: { slogan: true } },
        ...inclureValidite(),
      },
    });
    const catalogue = await lireCatalogue(this.prisma);
    // Organisation (31/12/2026) : nom du point de vente de l'employé, et postes réellement pourvus (qui remplace un poste absent).
    const [pointDeVente, postes] = await Promise.all([
      currentUser.pointDeVenteId
        ? this.prisma.pointDeVente.findFirst({ where: { id: currentUser.pointDeVenteId, hotelId: currentUser.hotelId }, select: { nom: true } })
        : null,
      this.prisma.utilisateur.groupBy({ by: ["role"], where: { hotelId: currentUser.hotelId, actif: true } }),
    ]);
    return {
      ...currentUser,
      pointDeVenteNom: pointDeVente?.nom ?? null,
      rolesPresents: postes.map((p) => p.role as unknown as Role),
      hotelNom: hotel?.nom ?? "",
      hotelSlogan: hotel?.site?.slogan?.trim() || null,
      hotelAdresse: hotel?.adresse?.trim() || null,
      hotelTelephone: hotel?.telephoneContact?.trim() || null,
      hotelUrlSite: hotel ? urlSiteHotel(hotel, currentUser.fonctions?.includes("DOMAINE_PERSONNALISE") ?? true) : "",
      // Copiés dans le profil mémorisé par les applications pour décider, hors ligne, de la durée de grâce.
      statutLicence: hotel?.statutLicence,
      licenceValideJusquau: hotel ? calculerFinValidite(hotel, hotel.paiementsLicence[0] ?? null).toISOString() : null,
      abonnement: hotel ? etatDeHotel(hotel, catalogue.parametres) : undefined,
    };
  }
}
