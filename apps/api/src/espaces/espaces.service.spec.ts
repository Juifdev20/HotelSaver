import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { MESSAGE_ACOMPTE_POURCENT, MESSAGE_CAPACITE, MESSAGE_TARIF_ACTIVITE } from "@hotel-chicago/regles";
import { EspacesService, MESSAGE_PRIX_OPTION } from "./espaces.service";

const HOTEL_ID = "hotel-a";

function prismaMock() {
  const table = () => ({ findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), count: jest.fn().mockResolvedValue(0), create: jest.fn(({ data }: any) => Promise.resolve({ id: "n1", actif: true, ordre: 0, ...data })), update: jest.fn(({ data }: any) => Promise.resolve({ id: "e1", nom: "Salle A", description: null, capacite: null, tarifs: [], ordre: 0, actif: true, ...data })) });
  return { espace: table(), typeActivite: table(), optionEspace: table(), hotel: { findUnique: jest.fn().mockResolvedValue({ acompteEspacesPourcent: 30 }), update: jest.fn(({ data }: any) => Promise.resolve({ acompteEspacesPourcent: data.acompteEspacesPourcent })) } };
}

describe("EspacesService (lot 7.1)", () => {
  let prisma: ReturnType<typeof prismaMock>;
  let service: EspacesService;

  beforeEach(() => {
    prisma = prismaMock();
    service = new EspacesService(prisma as any);
  });

  it("le catalogue se lit en une fois, avec la grille de chaque espace et l'acompte de l'hôtel", async () => {
    prisma.espace.findMany.mockResolvedValue([{ id: "e1", nom: "Salle A", description: null, capacite: 200, tarifs: [{ typeActiviteId: "mariage", mode: "INVITE", prix: 5, devise: "USD" }, { mode: "X" }], ordre: 0, actif: true }]);
    prisma.optionEspace.findMany.mockResolvedValue([{ id: "o1", nom: "Sono", prix: new Prisma.Decimal(100), devise: "USD", parInvite: false, actif: true }]);
    const c = await service.catalogue(HOTEL_ID);
    expect(prisma.espace.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID } }));
    expect(c).toMatchObject({ acomptePourcent: 30, espaces: [{ nom: "Salle A", tarifs: [{ typeActiviteId: "mariage", mode: "INVITE", prix: 5 }] }], options: [{ nom: "Sono", prix: "100" }] });
    expect(c.espaces[0].tarifs).toHaveLength(1);
  });

  it("un espace ne prend que des prix liés aux activités de CET hôtel, arrondis selon la devise", async () => {
    prisma.typeActivite.findMany.mockResolvedValue([{ id: "mariage" }]);
    const e = await service.creerEspace(HOTEL_ID, { nom: "  Salle   A ", capacite: "200" as any, tarifs: [{ typeActiviteId: "mariage", mode: "HEURE", prix: 33_333.4, devise: "CDF" }] });
    expect(prisma.typeActivite.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID, id: { in: ["mariage"] } } }));
    expect(prisma.espace.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ hotelId: HOTEL_ID, nom: "Salle A", capacite: 200 }) }));
    expect(e.tarifs).toEqual([{ typeActiviteId: "mariage", mode: "HEURE", prix: 33_333, devise: "CDF" }]);
    await expect(service.creerEspace(HOTEL_ID, { nom: "Salle B", tarifs: [{ typeActiviteId: "autre-hotel", mode: "FORFAIT", prix: 10, devise: "USD" }] })).rejects.toThrow(MESSAGE_TARIF_ACTIVITE);
    await expect(service.creerEspace(HOTEL_ID, { nom: "Salle C", capacite: 0 })).rejects.toThrow(MESSAGE_CAPACITE);
  });

  it("nom en double : message clair ; espace d'un autre hôtel : introuvable", async () => {
    prisma.espace.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "7" }));
    await expect(service.creerEspace(HOTEL_ID, { nom: "Salle A" })).rejects.toThrow(ConflictException);
    prisma.espace.findFirst.mockResolvedValue(null);
    await expect(service.modifierEspace(HOTEL_ID, "e-b", { nom: "Piraté" })).rejects.toThrow(NotFoundException);
    expect(prisma.espace.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "e-b", hotelId: HOTEL_ID } }));
  });

  it("options : prix positif, arrondi ; l'acompte est un pourcentage entier", async () => {
    await expect(service.creerOption(HOTEL_ID, { nom: "Chaises", prix: 0.555, devise: "USD", parInvite: true })).resolves.toMatchObject({ prix: "0.56", parInvite: true });
    await expect(service.creerOption(HOTEL_ID, { nom: "Sono", prix: 0, devise: "USD" })).rejects.toThrow(MESSAGE_PRIX_OPTION);
    await expect(service.regler(HOTEL_ID, { acomptePourcent: 30 })).resolves.toEqual({ acomptePourcent: 30 });
    await expect(service.regler(HOTEL_ID, { acomptePourcent: 150 })).rejects.toThrow(MESSAGE_ACOMPTE_POURCENT);
    await expect(service.creerActivite(HOTEL_ID, { nom: "   " })).rejects.toThrow(BadRequestException);
  });
});
