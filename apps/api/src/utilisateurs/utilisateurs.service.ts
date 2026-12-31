import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, PrismaClient } from "@hotel-chicago/database";
import { LIBELLE_ROLE, LIBELLE_TYPE_POINT_DE_VENTE, Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { roleUnique, typePointDeVenteDuRole } from "@hotel-chicago/regles";
import { PRISMA } from "../prisma/prisma.module";
import { SupabaseAdminService } from "../common/supabase-admin/supabase-admin.service";
import {
  emailDuCompte,
  estIdentifiantInterne,
  telephoneObligatoire,
  verifierTelephoneLibre,
} from "../common/telephone/identifiant-connexion";
import { CreateUtilisateurDto } from "./dto/create-utilisateur.dto";
import { UpdateUtilisateurDto } from "./dto/update-utilisateur.dto";
import { revoquerSessions } from "../common/auth/sessions";

/** `userId` du « faux » utilisateur que le contrôleur Super-Admin passe à `update` (voir super-admin.controller.ts). */
export const SUPER_ADMIN_AUTEUR = "super-admin";

/** Champs exposés à l'écran "Utilisateurs" — jamais `supabaseAuthId`, qui
 * n'a aucun usage côté client (voir SupabaseAuthGuard, seul consommateur). */
const SELECTION = {
  id: true,
  nom: true,
  email: true,
  telephone: true,
  role: true,
  actif: true,
  pointDeVenteId: true,
  createdAt: true,
} satisfies Prisma.UtilisateurSelect;

/** 409 lisible pour une contrainte d'unicité Prisma (numéro ou e-mail déjà pris). */
function conflitUnicite(error: Prisma.PrismaClientKnownRequestError): ConflictException {
  const cible = String((error.meta as { target?: unknown } | undefined)?.target ?? "");
  return new ConflictException(
    cible.includes("telephone")
      ? "Ce numéro de téléphone est déjà utilisé par un autre compte."
      : "Cette adresse e-mail est déjà utilisée par un autre compte."
  );
}


@Injectable()
export class UtilisateursService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly supabaseAdmin: SupabaseAdminService
  ) {}

  findAll(hotelId: string) {
    return this.prisma.utilisateur.findMany({
      where: { hotelId },
      select: SELECTION,
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * Crée le compte Supabase Auth (confirmé d'office : posé par un patron de
   * confiance, pas une inscription libre-service — voir
   * PublicService.inscrireHotel pour le cas contraire) puis la ligne
   * Utilisateur qui porte le rôle métier. Rollback du compte Supabase si
   * l'écriture Prisma échoue (email déjà utilisé par un autre hôtel, etc.) —
   * même principe que creer-utilisateur.js et PublicService.inscrireHotel :
   * jamais de compte Supabase orphelin.
   *
   * Plusieurs comptes par poste (31/12/2026, grands hôtels : un vendeur par comptoir, chacun son compte, donc la trace de CHAQUE
   * personne). Seul le PATRON reste unique (`roleUnique`) : contrôle posé AVANT l'appel Supabase pour ne pas créer de compte orphelin,
   * compté sans filtre `actif` (un compte désactivé se réactive, il ne se remplace pas). Un vendeur est affecté à un comptoir actif
   * (choisi d'office s'il n'y en a qu'un : les petits hôtels ne voient aucune question de plus).
   */
  async create(dto: CreateUtilisateurDto, hotelId: string) {
    if (roleUnique(dto.role)) {
      const existant = await this.prisma.utilisateur.count({ where: { hotelId, role: dto.role } });
      if (existant > 0) {
        throw new ConflictException(
          `Cet hôtel a déjà un compte ${LIBELLE_ROLE[dto.role]}. Il n'y a qu'un compte ${LIBELLE_ROLE[dto.role]} par hôtel — ` +
            `modifiez le compte existant (nom, numéro ou mot de passe).`
        );
      }
    }
    const pointDeVenteId = await this.pointDeVentePour(hotelId, dto.role, dto.pointDeVenteId);

    // Connexion par numéro (15/10/2026) : numéro obligatoire, e-mail optionnel.
    const telephone = telephoneObligatoire(dto.telephone);
    const email = dto.email?.trim().toLowerCase() || null;
    await verifierTelephoneLibre(this.prisma, telephone);

    const compteAuth = await this.supabaseAdmin.creerCompte({ telephone, email, motDePasse: dto.motDePasse });

    try {
      return await this.prisma.utilisateur.create({
        data: { nom: dto.nom, telephone, email, role: dto.role, actif: true, supabaseAuthId: compteAuth.id, hotelId, pointDeVenteId },
        select: SELECTION,
      });
    } catch (error) {
      await this.supabaseAdmin.supprimerCompte(compteAuth.id);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflitUnicite(error);
      throw error;
    }
  }

  /**
   * Point de vente d'un compte. Rôles qui ne travaillent pas à un point de vente (patron, comptable, caisse, magasin, réception) : toujours
   * null. Vendeur : un comptoir ACTIF de l'hôtel — celui demandé, ou le seul qui existe. Cuisine : un restaurant actif, ou aucun tant que
   * l'hôtel n'en a pas créé. `exige` (modification) : la demande doit être explicite et valide.
   */
  private async pointDeVentePour(hotelId: string, role: Role, demande: string | null | undefined, exige = false): Promise<string | null> {
    const type = typePointDeVenteDuRole(role);
    if (!type) {
      if (exige && demande) throw new BadRequestException(`Un compte ${LIBELLE_ROLE[role]} n'est pas affecté à un point de vente.`);
      return null;
    }
    const points = await this.prisma.pointDeVente.findMany({ where: { hotelId, type, actif: true }, select: { id: true } });
    const nomType = LIBELLE_TYPE_POINT_DE_VENTE[type].toLowerCase();
    if (demande) {
      if (!points.some((p) => p.id === demande)) throw new BadRequestException(`Ce point de vente n'est pas un ${nomType} actif de votre hôtel.`);
      return demande;
    }
    if (exige) {
      if (type === "COMPTOIR") throw new BadRequestException("Un vendeur doit rester affecté à un comptoir.");
      return null;
    }
    if (points.length === 1) return points[0].id;
    if (points.length === 0) {
      if (type === "RESTAURANT") return null;
      throw new BadRequestException("Votre hôtel n'a aucun comptoir actif : créez-en un (Utilisateurs → Points de vente) avant d'ajouter un vendeur.");
    }
    throw new BadRequestException(`Choisissez le ${nomType} où travaillera ce compte.`);
  }

  /** Historique des mots de passe réinitialisés de l'hôtel (les 100 dernières), pour le patron. Jamais le mot de passe. */
  async reinitialisations(hotelId: string) {
    const lignes = await this.prisma.reinitialisationMotDePasse.findMany({
      where: { hotelId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, source: true, cibleNom: true, cibleRole: true, auteurNom: true, createdAt: true },
    });
    return lignes.map((l) => ({ ...l, createdAt: l.createdAt.toISOString() }));
  }

  /** Met à jour un compte, scopé au même hôtel que l'appelant — un PATRON
   * d'un autre hôtel ne doit jamais pouvoir toucher ce compte. Email et mot
   * de passe passent par Supabase Auth AVANT l'écriture Prisma (la source
   * d'authentification fait foi) ; si l'écriture Prisma échoue ensuite
   * (email déjà pris par un autre compte), on tente de remettre l'ancien
   * email — le mot de passe, lui, n'est pas réversible. */
  async update(id: string, dto: UpdateUtilisateurDto, currentUser: UtilisateurAuthentifie) {
    if (
      dto.actif === undefined &&
      dto.nom === undefined &&
      dto.telephone === undefined &&
      dto.email === undefined &&
      dto.motDePasse === undefined &&
      dto.pointDeVenteId === undefined
    ) {
      throw new BadRequestException("Aucun champ à modifier.");
    }
    if (id === currentUser.userId && dto.actif === false) {
      throw new BadRequestException("Vous ne pouvez pas désactiver votre propre compte.");
    }
    const utilisateur = await this.prisma.utilisateur.findUnique({ where: { id } });
    if (!utilisateur || utilisateur.hotelId !== currentUser.hotelId) {
      throw new NotFoundException(`Aucun utilisateur trouvé avec l'identifiant ${id}.`);
    }

    // Identifiants : le compte Supabase porte l'e-mail réel, sinon
    // l'identifiant interne dérivé du numéro (emailDuCompte). Un ancien compte
    // (sans numéro, e-mail parfois absent de la base) : on lit son e-mail réel
    // chez Supabase pour ne pas le perdre en lui ajoutant un numéro.
    const identifiantsChangent = dto.telephone !== undefined || dto.email !== undefined;
    let emailActuel = utilisateur.email;
    if (identifiantsChangent && !emailActuel && !utilisateur.telephone) {
      const lu = await this.supabaseAdmin.lireEmailCompte(utilisateur.supabaseAuthId);
      emailActuel = lu && !estIdentifiantInterne(lu) ? lu : null;
    }
    const telephone = dto.telephone !== undefined ? telephoneObligatoire(dto.telephone) : utilisateur.telephone;
    const email = dto.email !== undefined ? dto.email.trim().toLowerCase() || null : emailActuel;
    if (identifiantsChangent) {
      if (!telephone && !email) throw new BadRequestException("Le compte doit garder un numéro de téléphone.");
      if (telephone && telephone !== utilisateur.telephone) await verifierTelephoneLibre(this.prisma, telephone, id);
    }

    // Changement de point de vente : seulement pour un poste qui travaille à un point de vente, et vers un point actif de CET hôtel.
    const pointDeVenteId =
      dto.pointDeVenteId !== undefined ? await this.pointDeVentePour(utilisateur.hotelId, utilisateur.role as unknown as Role, dto.pointDeVenteId, true) : undefined;

    if (identifiantsChangent || dto.motDePasse !== undefined) {
      await this.supabaseAdmin.mettreAJourCompte(utilisateur.supabaseAuthId, {
        email: identifiantsChangent ? emailDuCompte(telephone, email) : undefined,
        motDePasse: dto.motDePasse,
      });
    }

    try {
      const misAJour = await this.prisma.utilisateur.update({
        where: { id },
        data: {
          ...(dto.nom !== undefined && { nom: dto.nom }),
          ...(identifiantsChangent && { telephone, email }),
          ...(dto.actif !== undefined && { actif: dto.actif }),
          ...(pointDeVenteId !== undefined && { pointDeVenteId }),
        },
        select: SELECTION,
      });
      // Départ d'un employé, mot de passe ou e-mail changé : ses sessions ouvertes (et leur jeton de rafraîchissement) cessent de fonctionner.
      // Jamais celles de la personne qui fait la modification elle-même (changer son propre mot de passe ne la déconnecte pas).
      if (id !== currentUser.userId && (dto.actif === false || dto.motDePasse !== undefined || dto.email !== undefined)) {
        await revoquerSessions(this.prisma, id);
      }
      // Trace (27/12/2026) : qui a changé le mot de passe de qui. Jamais bloquante : le mot de passe est déjà changé chez Supabase, une
      // trace perdue ne doit pas faire croire à un échec. Changer SON PROPRE mot de passe n'est pas une « réinitialisation ».
      if (dto.motDePasse !== undefined && id !== currentUser.userId) {
        const parSuperAdmin = currentUser.userId === SUPER_ADMIN_AUTEUR;
        await this.prisma.reinitialisationMotDePasse
          .create({
            data: {
              hotelId: utilisateur.hotelId,
              source: parSuperAdmin ? "SUPER_ADMIN" : "PATRON",
              cibleId: utilisateur.id,
              cibleNom: utilisateur.nom,
              cibleRole: utilisateur.role,
              auteurId: currentUser.userId,
              auteurNom: currentUser.nom || (parSuperAdmin ? "Support HotelSaver" : "Patron"),
            },
          })
          .catch(() => {});
      }
      return misAJour;
    } catch (error) {
      // Remettre l'ancien identifiant Supabase (le mot de passe, lui, n'est pas réversible).
      if (identifiantsChangent && (utilisateur.telephone || emailActuel)) {
        await this.supabaseAdmin
          .mettreAJourCompte(utilisateur.supabaseAuthId, { email: emailDuCompte(utilisateur.telephone, emailActuel) })
          .catch(() => {});
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflitUnicite(error);
      throw error;
    }
  }
}
