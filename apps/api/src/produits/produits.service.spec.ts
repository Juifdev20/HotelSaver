import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { ProduitsService } from "./produits.service";

function creerPrismaMock() {
  return {
    produit: { findMany: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), count: jest.fn().mockResolvedValue(0) },
    // Hôtel introuvable pour plafondsEssaiDe : aucun plafond d'essai (testé à part dans plafonds-essai.spec.ts).
    hotel: { findUnique: jest.fn().mockResolvedValue(null) },
    suppression: { create: jest.fn() },
    historiquePrix: { createMany: jest.fn().mockResolvedValue({ count: 0 }), findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
  } as any;
}

const HOTEL_ID = "hotel-1";

describe("ProduitsService", () => {
  let prisma: ReturnType<typeof creerPrismaMock>;
  let service: ProduitsService;

  beforeEach(() => {
    prisma = creerPrismaMock();
    service = new ProduitsService(prisma);
  });

  it("lève NotFoundException si le produit n'existe pas", async () => {
    prisma.produit.findUnique.mockResolvedValue(null);
    await expect(service.findOne("inconnu", HOTEL_ID)).rejects.toThrow(NotFoundException);
  });

  it("initialise stockActuel à 0 si non fourni à la création", async () => {
    prisma.produit.create.mockImplementation(({ data }: any) => Promise.resolve(data));
    const produit = await service.create(
      { nom: "Coca-Cola", categorie: "Boissons", prix: 1.5, devise: "USD" } as any,
      HOTEL_ID
    );
    expect(produit.stockActuel).toBe(0);
  });

  it("respecte un stock initial explicite à la création", async () => {
    prisma.produit.create.mockImplementation(({ data }: any) => Promise.resolve(data));
    const produit = await service.create(
      {
        nom: "Coca-Cola",
        categorie: "Boissons",
        prix: 1.5,
        devise: "USD",
        stockActuel: 24,
      } as any,
      HOTEL_ID
    );
    expect(produit.stockActuel).toBe(24);
  });

  it("convertit une violation de contrainte de clé étrangère en message clair à la suppression", async () => {
    prisma.produit.findUnique.mockResolvedValue({ id: "p1" });
    prisma.produit.delete.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("FK violation", { code: "P2003", clientVersion: "5.22.0" })
    );
    await expect(service.remove("p1", HOTEL_ID)).rejects.toThrow(ConflictException);
  });

  describe("code-barres", () => {
    const doublon = () => new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "7" });

    it("retire les espaces du code avant enregistrement", async () => {
      prisma.produit.create.mockImplementation(({ data }: any) => Promise.resolve(data));
      const produit = await service.create(
        { nom: "Fanta", categorie: "Boissons", prix: 1, devise: "USD", codeBarres: " 600 1234 567890 " } as any,
        HOTEL_ID
      );
      expect(produit.codeBarres).toBe("6001234567890");
    });

    it("code déjà pris : 409 qui nomme le produit concerné", async () => {
      prisma.produit.create.mockRejectedValue(doublon());
      prisma.produit.findFirst.mockResolvedValue({ nom: "Fanta 33 cl" });
      await expect(
        service.create({ nom: "Coca", categorie: "Boissons", prix: 1, devise: "USD", codeBarres: "6001234567890" } as any, HOTEL_ID)
      ).rejects.toThrow(/déjà utilisé par « Fanta 33 cl »/);
    });

    it("lot 6.2 — une matière première peut avoir un prix de vente à 0 ; un article, non", async () => {
      prisma.produit.count = jest.fn().mockResolvedValue(0);
      prisma.produit.create = jest.fn(({ data }: any) => Promise.resolve(data));
      await expect(service.create({ nom: "Poulet", categorie: "Viandes", prix: 0, devise: "USD", typeProduit: "MATIERE", unite: "kg" } as any, HOTEL_ID)).resolves.toMatchObject({ unite: "kg" });
      await expect(service.create({ nom: "Coca", categorie: "Boissons", prix: 0, devise: "USD" } as any, HOTEL_ID)).rejects.toThrow("Le prix doit être un nombre positif.");
    });

    it("lot 6.3 — fiche technique : seulement des matières de l'hôtel, quantités arrondies ; un article n'en a pas", async () => {
      prisma.produit.create = jest.fn(({ data }: any) => Promise.resolve(data));
      prisma.produit.findMany = jest.fn().mockResolvedValue([{ id: "poulet", typeProduit: "MATIERE" }, { id: "coca", typeProduit: "ARTICLE" }]);
      await expect(
        service.create({ nom: "Poulet braisé", categorie: "Plats", prix: 8, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "poulet", quantite: 0.2500001 }] } as any, HOTEL_ID)
      ).resolves.toMatchObject({ recette: [{ produitId: "poulet", quantite: 0.25 }] });
      expect(prisma.produit.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID, id: { in: ["poulet"] } } }));
      await expect(
        service.create({ nom: "Riz", categorie: "Plats", prix: 5, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "coca", quantite: 1 }] } as any, HOTEL_ID)
      ).rejects.toThrow("Une fiche technique ne contient que des matières premières de l'hôtel.");
      await expect(
        service.create({ nom: "Riz", categorie: "Plats", prix: 5, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "poulet", quantite: 0 }] } as any, HOTEL_ID)
      ).rejects.toThrow("Chaque quantité de la fiche technique doit être positive (1000 au plus).");
      await expect(
        service.create({ nom: "Coca", categorie: "Boissons", prix: 1, devise: "USD", recette: [{ produitId: "poulet", quantite: 1 }] } as any, HOTEL_ID)
      ).rejects.toThrow("Seul un plat préparé a une fiche technique.");
    });

    it("un plat préparé n'accepte pas de code-barres", async () => {
      await expect(
        service.create({ nom: "Riz", categorie: "Plats", prix: 5, devise: "USD", typeProduit: "PLAT", codeBarres: "2000000000008" } as any, HOTEL_ID)
      ).rejects.toThrow(BadRequestException);
    });

    it("un article qui devient plat perd son code", async () => {
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", typeProduit: "ARTICLE", codeBarres: "2000000000008" });
      prisma.produit.update.mockImplementation(({ data }: any) => Promise.resolve(data));
      const produit = await service.update("p1", { typeProduit: "PLAT" } as any, HOTEL_ID);
      expect(produit.codeBarres).toBeNull();
    });

    it("associerCodeBarres (cafétaria) ne touche que le code et incrémente syncVersion", async () => {
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", typeProduit: "ARTICLE", codeBarres: null });
      prisma.produit.update.mockResolvedValue({});
      await service.associerCodeBarres("p1", "6001234567890", HOTEL_ID);
      expect(prisma.produit.update).toHaveBeenCalledWith({
        where: { id: "p1", hotelId: HOTEL_ID },
        data: { codeBarres: "6001234567890", syncVersion: { increment: 1 } },
      });
    });
  });

  describe("conditionnement et historique des prix (lot 2)", () => {
    const d = (v: number) => new Prisma.Decimal(v);
    const existant = { id: "p1", hotelId: HOTEL_ID, nom: "Primus", prix: d(1500), prixAchat: d(1000), devise: "CDF", typeProduit: "ARTICLE", codeBarres: null, nomColis: null, piecesParColis: null };

    it("enregistre un casier de 24 et refuse un nombre de pièces impossible", async () => {
      prisma.produit.create.mockImplementation(({ data }: any) => Promise.resolve(data));
      const cree = await service.create({ nom: "Primus", categorie: "Bières", prix: 1500, devise: "CDF", nomColis: " Casier ", piecesParColis: 24 } as any, HOTEL_ID);
      expect(cree).toMatchObject({ nomColis: "Casier", piecesParColis: 24 });
      await expect(service.create({ nom: "X", categorie: "B", prix: 1, devise: "CDF", nomColis: "Casier", piecesParColis: 1 } as any, HOTEL_ID)).rejects.toThrow(
        BadRequestException
      );
    });

    it("retirer le nombre de pièces efface aussi le nom du colis", async () => {
      prisma.produit.findUnique.mockResolvedValue({ ...existant, nomColis: "Casier", piecesParColis: 24 });
      prisma.produit.update.mockImplementation(({ data }: any) => Promise.resolve({ ...existant, ...data }));
      await service.update("p1", { piecesParColis: null } as any, HOTEL_ID);
      expect(prisma.produit.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ nomColis: null, piecesParColis: null }) }));
    });

    it("trace chaque prix qui change, avec son auteur, et rien quand le prix ne change pas", async () => {
      prisma.produit.findUnique.mockResolvedValue(existant);
      prisma.produit.update.mockImplementation(({ data }: any) => Promise.resolve({ ...existant, prix: d(data.prix ?? 1500), prixAchat: d(data.prixAchat ?? 1000) }));
      await service.update("p1", { prix: 2000 } as any, HOTEL_ID, { userId: "u-compta", nom: "Kahindo" });
      expect(prisma.historiquePrix.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ hotelId: HOTEL_ID, produitId: "p1", champ: "PRIX", auteurId: "u-compta", auteurNom: "Kahindo" })],
      });
      prisma.historiquePrix.createMany.mockClear();
      await service.update("p1", { nom: "Primus 72cl", prix: 1500 } as any, HOTEL_ID);
      expect(prisma.historiquePrix.createMany).not.toHaveBeenCalled();
    });

    it("l'historique ne se lit que pour un produit de l'hôtel du jeton", async () => {
      prisma.produit.findUnique.mockResolvedValue(null);
      await expect(service.historiquePrix("p-autre", HOTEL_ID)).rejects.toThrow(NotFoundException);
      expect(prisma.historiquePrix.findMany).not.toHaveBeenCalled();
    });
  });
});
