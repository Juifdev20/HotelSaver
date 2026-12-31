import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { FournisseursService } from "./fournisseurs.service";

const HOTEL = "hotel-A";

function prismaFactice() {
  return {
    fournisseur: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: "f1", actif: true, ...data })),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => Promise.resolve({ id: "f1", nom: "Bralima", ...data })),
    },
  } as any;
}

describe("FournisseursService", () => {
  it("liste les fournisseurs de l'hôtel du jeton seulement", async () => {
    const prisma = prismaFactice();
    await new FournisseursService(prisma).lister(HOTEL);
    expect(prisma.fournisseur.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL } }));
  });

  it("crée un fournisseur dans l'hôtel du jeton, nom et téléphone nettoyés", async () => {
    const prisma = prismaFactice();
    await new FournisseursService(prisma).creer(HOTEL, { nom: "  Bralima   Butembo ", telephone: " 0990000000 ", note: "  " });
    expect(prisma.fournisseur.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { hotelId: HOTEL, nom: "Bralima Butembo", telephone: "0990000000", note: null } })
    );
  });

  it("un nom déjà pris donne un message clair ; la liste a un plafond", async () => {
    const prisma = prismaFactice();
    prisma.fournisseur.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "7" }));
    await expect(new FournisseursService(prisma).creer(HOTEL, { nom: "Bralima" })).rejects.toThrow(ConflictException);
    prisma.fournisseur.count.mockResolvedValue(500);
    await expect(new FournisseursService(prisma).creer(HOTEL, { nom: "Autre" })).rejects.toThrow(BadRequestException);
  });

  it("refuse de modifier le fournisseur d'un autre hôtel", async () => {
    const prisma = prismaFactice();
    await expect(new FournisseursService(prisma).modifier(HOTEL, "f-autre", { actif: false })).rejects.toThrow(NotFoundException);
    expect(prisma.fournisseur.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "f-autre", hotelId: HOTEL } }));
    expect(prisma.fournisseur.update).not.toHaveBeenCalled();
  });

  it("désactive un fournisseur et fait monter sa version", async () => {
    const prisma = prismaFactice();
    prisma.fournisseur.findFirst.mockResolvedValue({ id: "f1" });
    await new FournisseursService(prisma).modifier(HOTEL, "f1", { actif: false });
    expect(prisma.fournisseur.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "f1", hotelId: HOTEL }, data: expect.objectContaining({ actif: false, syncVersion: { increment: 1 } }) })
    );
  });
});
