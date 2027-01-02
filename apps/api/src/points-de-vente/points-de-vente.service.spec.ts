import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { PointsDeVenteService } from "./points-de-vente.service";

const HOTEL = "hotel-A";
const ligne = (id: string, nom: string, type = "COMPTOIR", actif = true, employes = 0) => ({ id, nom, type, actif, ordre: 1, _count: { utilisateurs: employes } });

function prismaFactice() {
  return {
    pointDeVente: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }: { data: { nom: string; type: string } }) => Promise.resolve(ligne("nouveau", data.nom, data.type))),
      update: jest.fn(({ data }: { data: { nom?: string; actif?: boolean } }) => Promise.resolve(ligne("p1", data.nom ?? "Salle VIP", "COMPTOIR", data.actif ?? true))),
    },
    utilisateur: { findMany: jest.fn().mockResolvedValue([]) },
    hotel: { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: "p-principal" }), update: jest.fn().mockResolvedValue({}) },
    stockEmplacement: { count: jest.fn().mockResolvedValue(0) },
  } as any;
}

describe("PointsDeVenteService", () => {
  it("liste les points de vente de l'hôtel du jeton seulement, avec le nombre d'employés actifs", async () => {
    const prisma = prismaFactice();
    prisma.pointDeVente.findMany.mockResolvedValue([ligne("p1", "Salle VIP", "COMPTOIR", true, 2)]);
    const liste = await new PointsDeVenteService(prisma).lister(HOTEL);
    expect(prisma.pointDeVente.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL } }));
    expect(liste).toEqual([{ id: "p1", nom: "Salle VIP", type: "COMPTOIR", actif: true, ordre: 1, nombreEmployes: 2, principal: false, plafondCreditUSD: null, plafondCreditCDF: null }]);
  });

  it("crée un comptoir dans l'hôtel du jeton, nom nettoyé, placé à la fin", async () => {
    const prisma = prismaFactice();
    prisma.pointDeVente.findMany.mockResolvedValue([{ type: "COMPTOIR", ordre: 3 }]);
    await new PointsDeVenteService(prisma).creer(HOTEL, { nom: "  Terrasse   VIP " });
    expect(prisma.pointDeVente.create).toHaveBeenCalledWith(expect.objectContaining({ data: { hotelId: HOTEL, nom: "Terrasse VIP", type: "COMPTOIR", ordre: 4 } }));
  });

  it("créer un restaurant allume le suivi cuisine de l'hôtel (lot 6.1) ; un comptoir n'y touche pas", async () => {
    const prisma = prismaFactice();
    await new PointsDeVenteService(prisma).creer(HOTEL, { nom: "Terrasse" });
    expect(prisma.hotel.update).not.toHaveBeenCalled();
    await new PointsDeVenteService(prisma).creer(HOTEL, { nom: "Restaurant", type: "RESTAURANT" });
    expect(prisma.hotel.update).toHaveBeenCalledWith({ where: { id: HOTEL }, data: { cuisineActivee: true } });
  });

  it("un seul magasin par hôtel ; un nom déjà pris donne un message clair", async () => {
    const prisma = prismaFactice();
    prisma.pointDeVente.findMany.mockResolvedValue([{ type: "MAGASIN", ordre: 0 }]);
    await expect(new PointsDeVenteService(prisma).creer(HOTEL, { nom: "Dépôt", type: "MAGASIN" })).rejects.toThrow(ConflictException);

    prisma.pointDeVente.findMany.mockResolvedValue([]);
    prisma.pointDeVente.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "test" }));
    await expect(new PointsDeVenteService(prisma).creer(HOTEL, { nom: "Salle VIP" })).rejects.toThrow(/s'appelle déjà « Salle VIP »/);
  });

  it("un point de vente d'un autre hôtel est introuvable", async () => {
    const prisma = prismaFactice();
    await expect(new PointsDeVenteService(prisma).modifier(HOTEL, "p-autre", { nom: "X" })).rejects.toThrow(NotFoundException);
    expect(prisma.pointDeVente.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p-autre", hotelId: HOTEL } }));
    expect(prisma.pointDeVente.update).not.toHaveBeenCalled();
  });

  it("on ne désactive ni le dernier comptoir actif, ni un point de vente où travaillent encore des employés", async () => {
    const prisma = prismaFactice();
    prisma.pointDeVente.findFirst.mockResolvedValue({ id: "p1", type: "COMPTOIR", actif: true });
    prisma.pointDeVente.count.mockResolvedValue(0);
    await expect(new PointsDeVenteService(prisma).modifier(HOTEL, "p1", { actif: false })).rejects.toThrow(/au moins un comptoir actif/);

    prisma.pointDeVente.count.mockResolvedValue(1);
    prisma.utilisateur.findMany.mockResolvedValue([{ nom: "Grâce" }]);
    await expect(new PointsDeVenteService(prisma).modifier(HOTEL, "p1", { actif: false })).rejects.toThrow(/un employé \(Grâce\)/);

    prisma.utilisateur.findMany.mockResolvedValue([]);
    await new PointsDeVenteService(prisma).modifier(HOTEL, "p1", { actif: false });
    expect(prisma.pointDeVente.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "p1" }, data: expect.objectContaining({ actif: false }) }));
  });

  it("modifier sans aucun champ est refusé", async () => {
    await expect(new PointsDeVenteService(prismaFactice()).modifier(HOTEL, "p1", {})).rejects.toThrow(BadRequestException);
  });

  it("assurerMagasin : crée le magasin central une seule fois, réactive l'ancien s'il existe", async () => {
    const prisma = prismaFactice();
    await new PointsDeVenteService(prisma).assurerMagasin(HOTEL);
    expect(prisma.pointDeVente.create).toHaveBeenCalledWith({ data: { hotelId: HOTEL, nom: "Magasin central", type: "MAGASIN", ordre: 0 } });

    prisma.pointDeVente.create.mockClear();
    prisma.pointDeVente.findFirst.mockResolvedValue({ id: "m1", actif: false });
    await new PointsDeVenteService(prisma).assurerMagasin(HOTEL);
    expect(prisma.pointDeVente.create).not.toHaveBeenCalled();
    expect(prisma.pointDeVente.update).toHaveBeenCalledWith({ where: { id: "m1" }, data: { actif: true, syncVersion: { increment: 1 } } });
  });
});

describe("PointsDeVenteService — comptoir principal (lot 2.2)", () => {
  it("refuse de désactiver le comptoir principal ou un point qui a encore du stock", async () => {
    const prisma = prismaFactice();
    prisma.pointDeVente.findFirst.mockResolvedValue({ id: "p-principal", type: "COMPTOIR", actif: true });
    prisma.pointDeVente.count.mockResolvedValue(2);
    await expect(new PointsDeVenteService(prisma).modifier(HOTEL, "p-principal", { actif: false })).rejects.toThrow(/comptoir principal/);
    prisma.pointDeVente.findFirst.mockResolvedValue({ id: "p-vip", type: "COMPTOIR", actif: true });
    prisma.stockEmplacement.count.mockResolvedValue(3);
    await expect(new PointsDeVenteService(prisma).modifier(HOTEL, "p-vip", { actif: false })).rejects.toThrow(/encore du stock \(3 produits\)/);
    expect(prisma.pointDeVente.update).not.toHaveBeenCalled();
  });
});
