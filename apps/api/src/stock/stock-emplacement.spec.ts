import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { MESSAGE_EMPLACEMENT_INCONNU, MESSAGE_EMPLACEMENT_VENDEUR } from "@hotel-chicago/regles";
import { StockService } from "./stock.service";

/** Lot 2.2 (31/12/2026) : stock par emplacement. Le principal garde le total ; un autre comptoir a sa ligne, qui bouge AVEC le total. */
const HOTEL = "hotel-1";
const PRINCIPAL = "11111111-1111-4111-8111-111111111111";
const VIP = "22222222-2222-4222-8222-222222222222";
const PRODUIT = "33333333-3333-4333-8333-333333333333";

function prismaFactice() {
  const p: any = {
    produit: { findUnique: jest.fn().mockResolvedValue({ id: PRODUIT, nom: "Primus", stockActuel: new Prisma.Decimal(30), seuilAlerte: new Prisma.Decimal(2) }), updateMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn() },
    mouvementStock: { create: jest.fn(({ data }: any) => Promise.resolve({ id: "m1", ...data })) },
    stockEmplacement: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({}),
      upsert: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    pointDeVente: { findFirst: jest.fn().mockResolvedValue({ id: VIP }), findMany: jest.fn() },
    hotel: { findUnique: jest.fn() },
  };
  p.$transaction = jest.fn((fn: any) => fn(p));
  return p;
}

const vendeurVip = { pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL };
const patron = { pointDeVenteId: null, pointDeVentePrincipalId: PRINCIPAL };

describe("StockService — stock par emplacement", () => {
  it("un vendeur du principal (ou un ancien profil) ne touche que le total, comme avant", async () => {
    const prisma = prismaFactice();
    await new StockService(prisma, { emettre: jest.fn() } as any, {} as any).create({ produitId: PRODUIT, type: "ENTREE", quantite: 5 }, "u1", HOTEL, "CAFETARIA", {
      pointDeVenteId: PRINCIPAL,
      pointDeVentePrincipalId: PRINCIPAL,
    });
    expect(prisma.stockEmplacement.findUnique).not.toHaveBeenCalled();
    expect(prisma.produit.updateMany).toHaveBeenCalledWith({ where: { id: PRODUIT, hotelId: HOTEL, stockActuel: new Prisma.Decimal(30) }, data: { stockActuel: 35, syncVersion: { increment: 1 } } });
    expect(prisma.mouvementStock.create).toHaveBeenCalledWith({ data: expect.objectContaining({ pointDeVenteId: null }) });
  });

  it("une entrée au comptoir VIP crée sa ligne et augmente aussi le total", async () => {
    const prisma = prismaFactice();
    await new StockService(prisma, { emettre: jest.fn() } as any, {} as any).create({ produitId: PRODUIT, type: "ENTREE", quantite: 5 }, "u1", HOTEL, "CAFETARIA", vendeurVip);
    expect(prisma.stockEmplacement.create).toHaveBeenCalledWith({ data: { id: `${PRODUIT}:${VIP}`, hotelId: HOTEL, produitId: PRODUIT, pointDeVenteId: VIP, quantite: 5 } });
    expect(prisma.produit.updateMany).toHaveBeenCalledWith({ where: { id: PRODUIT, hotelId: HOTEL }, data: { stockActuel: { increment: 5 }, syncVersion: { increment: 1 } } });
    expect(prisma.mouvementStock.create).toHaveBeenCalledWith({ data: expect.objectContaining({ pointDeVenteId: VIP }) });
  });

  it("une vente au comptoir VIP se limite à SON stock, même si le total est plus grand", async () => {
    const prisma = prismaFactice();
    prisma.stockEmplacement.findUnique.mockResolvedValue({ quantite: new Prisma.Decimal(2), hotelId: HOTEL });
    const service = new StockService(prisma, { emettre: jest.fn() } as any, {} as any);
    await expect(
      service.decrementerStock(prisma, { hotelId: HOTEL, produitId: PRODUIT, type: "SORTIE_VENTE", quantite: 3, pointDeVenteId: VIP })
    ).rejects.toThrow(ConflictException);
    expect(prisma.produit.updateMany).not.toHaveBeenCalled();
    await service.decrementerStock(prisma, { hotelId: HOTEL, produitId: PRODUIT, type: "SORTIE_VENTE", quantite: 2, pointDeVenteId: VIP });
    expect(prisma.stockEmplacement.updateMany).toHaveBeenCalledWith({ where: { id: `${PRODUIT}:${VIP}`, quantite: new Prisma.Decimal(2) }, data: { quantite: 0, syncVersion: { increment: 1 } } });
    expect(prisma.produit.updateMany).toHaveBeenCalledWith({ where: { id: PRODUIT, hotelId: HOTEL }, data: { stockActuel: { increment: -2 }, syncVersion: { increment: 1 } } });
  });

  it("une vente hors ligne passe même sans stock au comptoir (le stock devient négatif)", async () => {
    const prisma = prismaFactice();
    await new StockService(prisma, { emettre: jest.fn() } as any, {} as any).decrementerStock(
      prisma,
      { hotelId: HOTEL, produitId: PRODUIT, type: "SORTIE_VENTE", quantite: 1, pointDeVenteId: VIP },
      undefined,
      { autoriserNegatif: true }
    );
    expect(prisma.stockEmplacement.create).toHaveBeenCalledWith({ data: expect.objectContaining({ quantite: -1 }) });
  });

  it("un vendeur ne gère pas le stock d'un autre comptoir ; un point inconnu est refusé", async () => {
    const prisma = prismaFactice();
    const service = new StockService(prisma, { emettre: jest.fn() } as any, {} as any);
    await expect(service.create({ produitId: PRODUIT, type: "ENTREE", quantite: 1, pointDeVenteId: PRINCIPAL }, "u1", HOTEL, "CAFETARIA", vendeurVip)).rejects.toThrow(
      MESSAGE_EMPLACEMENT_VENDEUR
    );
    prisma.pointDeVente.findFirst.mockResolvedValue(null);
    await expect(service.create({ produitId: PRODUIT, type: "ENTREE", quantite: 1, pointDeVenteId: VIP }, "u1", HOTEL, "PATRON", patron)).rejects.toThrow(MESSAGE_EMPLACEMENT_INCONNU);
    expect(prisma.pointDeVente.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: VIP, hotelId: HOTEL, actif: true } }));
    await expect(service.create({ produitId: PRODUIT, type: "PERTE", quantite: 1 }, "u1", HOTEL, "MAGASINIER", patron)).rejects.toThrow(ForbiddenException);
    void BadRequestException;
  });

  it("une annulation rend l'article au comptoir qui l'a vendu", async () => {
    const prisma = prismaFactice();
    await new StockService(prisma, { emettre: jest.fn() } as any, {} as any).remettreEnStock(prisma, {
      hotelId: HOTEL,
      produitId: PRODUIT,
      quantite: 2,
      motif: "Annulation",
      createdBy: "u1",
      pointDeVenteId: VIP,
    });
    expect(prisma.stockEmplacement.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: `${PRODUIT}:${VIP}` }, update: { quantite: { increment: 2 }, syncVersion: { increment: 1 } } })
    );
    expect(prisma.produit.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { stockActuel: { increment: 2 }, syncVersion: { increment: 1 } } }));
  });

  it("la répartition donne au principal le total moins les autres emplacements", async () => {
    const prisma = prismaFactice();
    prisma.hotel.findUnique.mockResolvedValue({ pointDeVentePrincipalId: PRINCIPAL });
    prisma.pointDeVente.findMany.mockResolvedValue([
      { id: PRINCIPAL, nom: "Cafétéria", type: "COMPTOIR" },
      { id: VIP, nom: "Salle VIP", type: "COMPTOIR" },
    ]);
    prisma.produit.findMany.mockResolvedValue([{ id: PRODUIT, nom: "Primus", categorie: "Bières", stockActuel: new Prisma.Decimal(30) }]);
    prisma.stockEmplacement.findMany.mockResolvedValue([{ produitId: PRODUIT, pointDeVenteId: VIP, quantite: new Prisma.Decimal(12) }]);
    const r = await new StockService(prisma, { emettre: jest.fn() } as any, {} as any).repartition(HOTEL);
    expect(r.pointsDeVente.map((p) => p.principal)).toEqual([true, false]);
    expect(r.produits[0]).toEqual({
      produitId: PRODUIT,
      nom: "Primus",
      categorie: "Bières",
      total: 30,
      parEmplacement: [
        { pointDeVenteId: PRINCIPAL, quantite: 18 },
        { pointDeVenteId: VIP, quantite: 12 },
      ],
    });
  });
  describe("mouvements automatiques de l'approvisionnement (lot 2.3)", () => {
    it("un envoi depuis le principal ne puise pas dans le stock rangé ailleurs", async () => {
      const prisma = prismaFactice();
      // Total 30, dont 25 au VIP : le principal n'a que 5.
      prisma.stockEmplacement.findMany.mockResolvedValue([{ quantite: new Prisma.Decimal(25) }]);
      const service = new StockService(prisma, { emettre: jest.fn() } as any, {} as any);
      const base = { hotelId: HOTEL, produitId: PRODUIT, pointDeVenteId: null, type: "TRANSFERT" as const, motif: "Envoi", createdBy: "u1" };
      await expect(service.mouvementAutomatique(prisma, { ...base, quantite: -6 })).rejects.toThrow("5 en stock, 6 demandé(s)");
      await service.mouvementAutomatique(prisma, { ...base, quantite: -5 });
      expect(prisma.produit.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { stockActuel: 25, syncVersion: { increment: 1 } } }));
      expect(prisma.mouvementStock.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "TRANSFERT", quantite: -5, pointDeVenteId: null }) });
    });

    it("une perte se journalise en positif et retire le stock de l'emplacement", async () => {
      const prisma = prismaFactice();
      prisma.stockEmplacement.findUnique.mockResolvedValue({ quantite: new Prisma.Decimal(24), hotelId: HOTEL });
      const service = new StockService(prisma, { emettre: jest.fn() } as any, {} as any);
      await service.mouvementAutomatique(prisma, { hotelId: HOTEL, produitId: PRODUIT, pointDeVenteId: VIP, type: "PERTE", quantite: 2, motif: "Manque", createdBy: "u1", autoriserNegatif: true });
      expect(prisma.stockEmplacement.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { quantite: 22, syncVersion: { increment: 1 } } }));
      expect(prisma.mouvementStock.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "PERTE", quantite: 2, pointDeVenteId: VIP }) });
    });
  });
});
