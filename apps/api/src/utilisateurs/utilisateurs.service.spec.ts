import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { Role, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { UtilisateursService } from "./utilisateurs.service";

const HOTEL_ID = "hotel-1";
const PATRON: UtilisateurAuthentifie = {
  userId: "patron-1",
  supabaseAuthId: "auth-patron",
  role: Role.PATRON,
  nom: "Patron Test",
  hotelId: HOTEL_ID,
};

function creerPrismaMock() {
  return {
    utilisateur: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
    },
    // Petit hôtel par défaut : un seul comptoir, choisi d'office pour un vendeur.
    pointDeVente: { findMany: jest.fn().mockResolvedValue([{ id: "pdv-cafeteria" }]) },
    sessionUtilisateur: { findMany: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    superAdmin: { findUnique: jest.fn().mockResolvedValue(null) },
    reinitialisationMotDePasse: { create: jest.fn().mockResolvedValue({}), findMany: jest.fn().mockResolvedValue([]) },
  } as any;
}

function creerSupabaseAdminMock() {
  return {
    creerCompte: jest.fn().mockResolvedValue({ id: "auth-nouveau", email: "employe@exemple.com" }),
    supprimerCompte: jest.fn().mockResolvedValue(undefined),
    mettreAJourCompte: jest.fn().mockResolvedValue(undefined),
    lireEmailCompte: jest.fn().mockResolvedValue(null),
  } as any;
}

function erreurContrainteUnique(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
    code: "P2002",
    clientVersion: "test",
  });
}

describe("UtilisateursService", () => {
  let prisma: ReturnType<typeof creerPrismaMock>;
  let supabaseAdmin: ReturnType<typeof creerSupabaseAdminMock>;
  let service: UtilisateursService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = creerPrismaMock();
    supabaseAdmin = creerSupabaseAdminMock();
    service = new UtilisateursService(prisma, supabaseAdmin);
  });

  describe("findAll", () => {
    it("liste les utilisateurs scopés au hotelId, sans supabaseAuthId", async () => {
      await service.findAll(HOTEL_ID);
      expect(prisma.utilisateur.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { hotelId: HOTEL_ID },
          select: expect.not.objectContaining({ supabaseAuthId: true }),
        })
      );
    });
  });

  describe("create", () => {
    const dto = {
      nom: "Employé Café",
      telephone: "0970 000 000",
      email: "employe@exemple.com",
      motDePasse: "motdepasse123",
      role: Role.CAFETARIA,
    };

    it("refuse un deuxième compte PATRON — avant tout appel Supabase", async () => {
      prisma.utilisateur.count.mockResolvedValue(1);
      const patron = { ...dto, role: Role.PATRON };
      await expect(service.create(patron as any, HOTEL_ID)).rejects.toThrow(ConflictException);
      await expect(service.create(patron as any, HOTEL_ID)).rejects.toThrow(/déjà un compte Patron/);
      expect(prisma.utilisateur.count).toHaveBeenCalledWith({ where: { hotelId: HOTEL_ID, role: Role.PATRON } });
      expect(supabaseAdmin.creerCompte).not.toHaveBeenCalled();
      expect(prisma.utilisateur.create).not.toHaveBeenCalled();
    });

    it("plusieurs vendeurs (grands hôtels) : un deuxième compte cafétaria est permis, affecté au comptoir choisi", async () => {
      prisma.pointDeVente.findMany.mockResolvedValue([{ id: "pdv-vip" }, { id: "pdv-terrasse" }]);
      prisma.utilisateur.create.mockResolvedValue({ id: "u-2" });
      await service.create({ ...dto, pointDeVenteId: "pdv-terrasse" } as any, HOTEL_ID);
      expect(prisma.utilisateur.count).not.toHaveBeenCalled();
      expect(prisma.pointDeVente.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID, type: "COMPTOIR", actif: true } }));
      expect(prisma.utilisateur.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ pointDeVenteId: "pdv-terrasse" }) }));
    });

    it("plusieurs comptoirs sans choix : on demande lequel ; un comptoir d'un autre hôtel est refusé", async () => {
      prisma.pointDeVente.findMany.mockResolvedValue([{ id: "pdv-vip" }, { id: "pdv-terrasse" }]);
      await expect(service.create(dto as any, HOTEL_ID)).rejects.toThrow(/Choisissez le comptoir/);
      await expect(service.create({ ...dto, pointDeVenteId: "pdv-autre-hotel" } as any, HOTEL_ID)).rejects.toThrow(/pas un comptoir actif de votre hôtel/);
      expect(supabaseAdmin.creerCompte).not.toHaveBeenCalled();
    });

    it("un comptable n'est affecté à aucun point de vente, même si on en envoie un", async () => {
      prisma.utilisateur.create.mockResolvedValue({ id: "u-3" });
      await service.create({ ...dto, role: Role.COMPTABLE, pointDeVenteId: "pdv-vip" } as any, HOTEL_ID);
      expect(prisma.pointDeVente.findMany).not.toHaveBeenCalled();
      expect(prisma.utilisateur.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: Role.COMPTABLE, pointDeVenteId: null }) }));
    });

    it("crée le compte Supabase puis la ligne Utilisateur", async () => {
      prisma.utilisateur.create.mockResolvedValue({ id: "u-1", ...dto, actif: true });
      await service.create(dto as any, HOTEL_ID);
      expect(supabaseAdmin.creerCompte).toHaveBeenCalledWith({
        telephone: "+243970000000",
        email: dto.email,
        motDePasse: dto.motDePasse,
      });
      expect(prisma.utilisateur.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            nom: dto.nom,
            telephone: "+243970000000",
            email: dto.email,
            role: dto.role,
            hotelId: HOTEL_ID,
            supabaseAuthId: "auth-nouveau",
          }),
        })
      );
    });

    it("e-mail optionnel : un numéro seul suffit", async () => {
      prisma.utilisateur.create.mockResolvedValue({ id: "u-1" });
      await service.create({ ...dto, email: "" } as any, HOTEL_ID);
      expect(supabaseAdmin.creerCompte).toHaveBeenCalledWith({ telephone: "+243970000000", email: null, motDePasse: dto.motDePasse });
    });

    it("refuse un numéro invalide (400) et un numéro déjà pris (409) — avant tout appel Supabase", async () => {
      await expect(service.create({ ...dto, telephone: "12345" } as any, HOTEL_ID)).rejects.toThrow(BadRequestException);
      prisma.utilisateur.findUnique.mockResolvedValue({ id: "autre" });
      await expect(service.create(dto as any, HOTEL_ID)).rejects.toThrow(/numéro de téléphone est déjà utilisé/);
      expect(supabaseAdmin.creerCompte).not.toHaveBeenCalled();
    });

    it("supprime le compte Supabase si l'écriture Prisma échoue (email déjà utilisé)", async () => {
      prisma.utilisateur.create.mockRejectedValue(erreurContrainteUnique());
      await expect(service.create(dto as any, HOTEL_ID)).rejects.toThrow(ConflictException);
      expect(supabaseAdmin.supprimerCompte).toHaveBeenCalledWith("auth-nouveau");
    });

    it("propage les autres erreurs Prisma après rollback du compte Supabase", async () => {
      prisma.utilisateur.create.mockRejectedValue(new Error("panne base"));
      await expect(service.create(dto as any, HOTEL_ID)).rejects.toThrow("panne base");
      expect(supabaseAdmin.supprimerCompte).toHaveBeenCalledWith("auth-nouveau");
    });
  });

  describe("update", () => {
    const EXISTANT = { id: "u-2", hotelId: HOTEL_ID, email: "ancien@exemple.com", supabaseAuthId: "auth-u2" };

    it("refuse une mise à jour sans aucun champ", async () => {
      await expect(service.update("u-2", {}, PATRON)).rejects.toThrow(BadRequestException);
    });

    it("refuse qu'un PATRON désactive son propre compte", async () => {
      await expect(service.update(PATRON.userId, { actif: false }, PATRON)).rejects.toThrow(BadRequestException);
      expect(prisma.utilisateur.update).not.toHaveBeenCalled();
    });

    it("autorise un PATRON à modifier son propre nom/email (seule la désactivation est bloquée)", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue({ id: PATRON.userId, hotelId: HOTEL_ID, email: "p@x.com", supabaseAuthId: "auth-p" });
      prisma.utilisateur.update.mockResolvedValue({ id: PATRON.userId, nom: "Nouveau Nom" });
      await service.update(PATRON.userId, { nom: "Nouveau Nom" }, PATRON);
      expect(prisma.utilisateur.update).toHaveBeenCalled();
    });

    it("404 si l'utilisateur cible n'existe pas", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue(null);
      await expect(service.update("inconnu", { actif: false }, PATRON)).rejects.toThrow(NotFoundException);
    });

    it("404 si l'utilisateur cible appartient à un autre hôtel", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue({ id: "u-2", hotelId: "autre-hotel" });
      await expect(service.update("u-2", { actif: false }, PATRON)).rejects.toThrow(NotFoundException);
    });

    it("désactive un compte du même hôtel", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue(EXISTANT);
      prisma.utilisateur.update.mockResolvedValue({ id: "u-2", actif: false });
      await service.update("u-2", { actif: false }, PATRON);
      expect(prisma.utilisateur.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "u-2" }, data: { actif: false } })
      );
      expect(supabaseAdmin.mettreAJourCompte).not.toHaveBeenCalled();
    });

    it("met à jour email et mot de passe dans Supabase AVANT Prisma", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue(EXISTANT);
      prisma.utilisateur.update.mockResolvedValue({ id: "u-2" });
      await service.update("u-2", { email: "nouveau@exemple.com", motDePasse: "nouveaumdp123" }, PATRON);
      expect(supabaseAdmin.mettreAJourCompte).toHaveBeenCalledWith("auth-u2", {
        email: "nouveau@exemple.com",
        motDePasse: "nouveaumdp123",
      });
      expect(prisma.utilisateur.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ email: "nouveau@exemple.com" }) })
      );
    });

    describe("trace des réinitialisations de mot de passe", () => {
      beforeEach(() => {
        prisma.utilisateur.findUnique.mockResolvedValue({ ...EXISTANT, nom: "Employé Un", role: Role.CAFETARIA });
        prisma.utilisateur.update.mockResolvedValue({ id: "u-2" });
      });

      it("note qui (le patron) a changé le mot de passe de qui, sans jamais enregistrer le mot de passe", async () => {
        await service.update("u-2", { motDePasse: "nouveaumdp123" }, PATRON);
        expect(prisma.reinitialisationMotDePasse.create).toHaveBeenCalledWith({
          data: { hotelId: HOTEL_ID, source: "PATRON", cibleId: "u-2", cibleNom: "Employé Un", cibleRole: Role.CAFETARIA, auteurId: "patron-1", auteurNom: "Patron Test" },
        });
        expect(JSON.stringify(prisma.reinitialisationMotDePasse.create.mock.calls)).not.toContain("nouveaumdp123");
      });

      it("note « SUPER_ADMIN » quand c'est le support (faux utilisateur du contrôleur Super-Admin)", async () => {
        await service.update("u-2", { motDePasse: "nouveaumdp123" }, { userId: "super-admin", hotelId: HOTEL_ID, nom: "Support Un" } as any);
        expect(prisma.reinitialisationMotDePasse.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ source: "SUPER_ADMIN", auteurId: "super-admin", auteurNom: "Support Un" }),
        });
      });

      it("ne note rien si seul le nom change, ni quand on change son PROPRE mot de passe", async () => {
        await service.update("u-2", { nom: "Autre nom" }, PATRON);
        prisma.utilisateur.findUnique.mockResolvedValue({ id: PATRON.userId, hotelId: HOTEL_ID, email: "p@x.com", supabaseAuthId: "auth-p", nom: "Patron Test", role: Role.PATRON });
        await service.update(PATRON.userId, { motDePasse: "monnouveaumdp1" }, PATRON);
        expect(prisma.reinitialisationMotDePasse.create).not.toHaveBeenCalled();
      });

      it("une trace impossible à écrire ne fait pas échouer le changement de mot de passe", async () => {
        prisma.reinitialisationMotDePasse.create.mockRejectedValue(new Error("panne base"));
        await expect(service.update("u-2", { motDePasse: "nouveaumdp123" }, PATRON)).resolves.toBeDefined();
      });

      it("l'historique du patron est limité à SON hôtel, du plus récent au plus ancien, sans mot de passe", async () => {
        prisma.reinitialisationMotDePasse.findMany.mockResolvedValue([
          { id: "r1", source: "PATRON", cibleNom: "Employé Un", cibleRole: Role.CAFETARIA, auteurNom: "Patron Test", createdAt: new Date("2026-12-27T10:00:00Z") },
        ]);
        const liste = await service.reinitialisations(HOTEL_ID);
        expect(prisma.reinitialisationMotDePasse.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID }, orderBy: { createdAt: "desc" }, take: 100 }));
        expect(liste).toEqual([expect.objectContaining({ id: "r1", createdAt: "2026-12-27T10:00:00.000Z" })]);
      });
    });

    it("ajouter un numéro à un ancien compte sans e-mail en base : garde son e-mail réel lu chez Supabase", async () => {
      prisma.utilisateur.findUnique.mockImplementation(({ where }: any) =>
        where.id ? Promise.resolve({ ...EXISTANT, email: null, telephone: null }) : Promise.resolve(null)
      );
      supabaseAdmin.lireEmailCompte.mockResolvedValue("ancien@exemple.com");
      prisma.utilisateur.update.mockResolvedValue({ id: "u-2" });
      await service.update("u-2", { telephone: "+243 812 345 678" }, PATRON);
      expect(supabaseAdmin.mettreAJourCompte).toHaveBeenCalledWith("auth-u2", { email: "ancien@exemple.com", motDePasse: undefined });
      expect(prisma.utilisateur.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ telephone: "+243812345678", email: "ancien@exemple.com" }) })
      );
    });

    it("retirer l'e-mail d'un compte à numéro : le compte Supabase passe à l'identifiant interne", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue({ ...EXISTANT, telephone: "+243970000000" });
      prisma.utilisateur.update.mockResolvedValue({ id: "u-2" });
      await service.update("u-2", { email: "" }, PATRON);
      expect(supabaseAdmin.mettreAJourCompte).toHaveBeenCalledWith("auth-u2", {
        email: "243970000000@tel.hotelsaver.app",
        motDePasse: undefined,
      });
    });

    it("renvoie 409 et tente de remettre l'ancien email si Prisma refuse (P2002)", async () => {
      prisma.utilisateur.findUnique.mockResolvedValue(EXISTANT);
      prisma.utilisateur.update.mockRejectedValue(erreurContrainteUnique());
      await expect(service.update("u-2", { email: "nouveau@exemple.com" }, PATRON)).rejects.toThrow(ConflictException);
      expect(supabaseAdmin.mettreAJourCompte).toHaveBeenLastCalledWith("auth-u2", { email: "ancien@exemple.com" });
    });
  });
});
