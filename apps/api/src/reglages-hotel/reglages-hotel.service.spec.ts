import { ReglagesHotelService } from "./reglages-hotel.service";

describe("ReglagesHotelService", () => {
  function prismaFactice() {
    return {
      hotel: { update: jest.fn().mockResolvedValue({ patronPeutOperer: true, cuisineActivee: false, commandeWebActivee: false }) },
      ligneCommande: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    } as any;
  }

  it("modifie le réglage de l'hôtel du JWT uniquement et renvoie les nouvelles valeurs", async () => {
    const prisma = prismaFactice();
    const service = new ReglagesHotelService(prisma);

    const resultat = await service.modifier("hotel-A", { patronPeutOperer: true });

    expect(resultat).toEqual({ patronPeutOperer: true, cuisineActivee: false, commandeWebActivee: false, seuilApprobationUSD: null, seuilApprobationCDF: null, modesPaiement: null });
    expect(prisma.hotel.update).toHaveBeenCalledWith({
      where: { id: "hotel-A" },
      data: { patronPeutOperer: true },
      select: expect.objectContaining({ patronPeutOperer: true, cuisineActivee: true, commandeWebActivee: true, magasinActive: true }),
    });
    expect(prisma.ligneCommande.updateMany).not.toHaveBeenCalled();
  });

  it("lot 4.3 : modes de paiement (Espèces obligatoire) et préfixes en majuscules", async () => {
    const prisma = prismaFactice();
    const service = new ReglagesHotelService(prisma);
    await expect(service.modifier("hotel-A", { modesPaiement: ["M-Pesa"] })).rejects.toThrow("Espèces");
    await service.modifier("hotel-A", { modesPaiement: [" Espèces ", "M-Pesa"], prefixeBonEntree: "ent" });
    expect(prisma.hotel.update.mock.calls.at(-1)[0].data).toEqual({ modesPaiement: ["Espèces", "M-Pesa"], prefixeBonEntree: "ENT" });
  });

  it("ignore les champs absents du PATCH", async () => {
    const prisma = prismaFactice();
    const service = new ReglagesHotelService(prisma);

    await service.modifier("hotel-A", { cuisineActivee: true });

    expect(prisma.hotel.update).toHaveBeenCalledWith({
      where: { id: "hotel-A" },
      data: { cuisineActivee: true },
      select: expect.objectContaining({ patronPeutOperer: true, cuisineActivee: true, commandeWebActivee: true, magasinActive: true }),
    });
  });

  it("clot les lignes encore en file quand la cuisine est désactivée", async () => {
    const prisma = prismaFactice();
    const service = new ReglagesHotelService(prisma);

    await service.modifier("hotel-A", { cuisineActivee: false });

    expect(prisma.ligneCommande.updateMany).toHaveBeenCalledWith({
      where: { hotelId: "hotel-A", statut: { in: ["EN_ATTENTE", "EN_PREPARATION", "PRET"] } },
      data: { statut: "SERVI" },
    });
  });

  it("activer le magasin crée le magasin central (une seule fois, par le service des points de vente)", async () => {
    const prisma = prismaFactice();
    const pointsDeVente = { assurerMagasin: jest.fn().mockResolvedValue(undefined) };
    const service = new ReglagesHotelService(prisma, pointsDeVente as any);

    await service.modifier("hotel-A", { magasinActive: true });
    expect(pointsDeVente.assurerMagasin).toHaveBeenCalledWith("hotel-A");

    await service.modifier("hotel-A", { caisseCentraleActive: true });
    expect(pointsDeVente.assurerMagasin).toHaveBeenCalledTimes(1);
  });
});
