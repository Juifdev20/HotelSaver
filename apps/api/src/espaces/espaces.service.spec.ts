import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { Prisma } from "@hotel-chicago/database";
import { MESSAGE_ACOMPTE_POURCENT, MESSAGE_CAPACITE, MESSAGE_MOTIF_AJUSTEMENT, MESSAGE_RESERVATION_RESERVEE, MESSAGE_RESERVATION_SANS_PRIX, MESSAGE_TARIF_ACTIVITE } from "@hotel-chicago/regles";
import { EspacesService, MESSAGE_PRIX_OPTION } from "./espaces.service";

const HOTEL_ID = "hotel-a";

function prismaMock() {
  const table = () => ({ findMany: jest.fn().mockResolvedValue([]), findFirst: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), count: jest.fn().mockResolvedValue(0), create: jest.fn(({ data }: any) => Promise.resolve({ id: "n1", actif: true, ordre: 0, ...data })), update: jest.fn(({ data }: any) => Promise.resolve({ id: "e1", nom: "Salle A", description: null, capacite: null, tarifs: [], ordre: 0, actif: true, ...data })) });
  return { espace: table(), typeActivite: table(), optionEspace: table(), reservationEspace: table(), versementCaisse: table(), utilisateur: { groupBy: jest.fn().mockResolvedValue([]) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: jest.fn(), hotel: { findUnique: jest.fn().mockResolvedValue({ acompteEspacesPourcent: 30 }), update: jest.fn(({ data }: any) => Promise.resolve({ acompteEspacesPourcent: data.acompteEspacesPourcent })) } };
}

describe("EspacesService (lot 7.1)", () => {
  let prisma: ReturnType<typeof prismaMock>;
  let service: EspacesService;
  let caisse: { creer: jest.Mock };
  let emettre: jest.Mock;

  beforeEach(() => {
    prisma = prismaMock();
    prisma.$transaction.mockImplementation((fn: any) => fn(prisma));
    caisse = { creer: jest.fn().mockResolvedValue({ id: "v1" }) };
    emettre = jest.fn().mockResolvedValue(undefined);
    service = new EspacesService(prisma as any, caisse as any, { emettre } as any);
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

  describe("réservations (lot 7.2)", () => {
    const comptable = { userId: "u-compta", hotelId: HOTEL_ID, role: "COMPTABLE", nom: "Mireille", rolesPresents: ["PATRON", "COMPTABLE", "RECEPTIONNISTE", "CAISSIER"] } as any;
    const recep = { ...comptable, userId: "u-recep", role: "RECEPTIONNISTE", nom: "Jean" };
    const espace = { id: "e1", nom: "Salle A", description: null, capacite: 200, tarifs: [{ typeActiviteId: "mariage", mode: "INVITE", prix: 5, devise: "USD" }], ordre: 0, actif: true };
    const demande = { espaceId: "e1", typeActiviteId: "mariage", clientNom: "Kahindo", debut: "2027-02-14T14:00:00Z", fin: "2027-02-14T21:00:00Z", invites: 150, optionIds: ["sono"] };
    const ligne = (data: any) => ({ id: "r1", createdAt: new Date(), annuleLe: null, motifAnnulation: null, annuleParNom: null, note: null, clientTelephone: null, motifAjustement: null, statut: "RESERVEE", ...data });

    beforeEach(() => {
      prisma.espace.findFirst.mockResolvedValue(espace);
      prisma.typeActivite.findFirst.mockResolvedValue({ id: "mariage", nom: "Mariage", actif: true });
      prisma.optionEspace.findMany.mockResolvedValue([{ id: "sono", nom: "Sonorisation", prix: new Prisma.Decimal(100), devise: "USD", parInvite: false, actif: true }]);
      prisma.reservationEspace.findFirst.mockResolvedValue(null);
      prisma.reservationEspace.create.mockImplementation(({ data }: any) => Promise.resolve(ligne(data)));
    });

    it("le prix vient de la grille : 150 invités × 5 $ + sonorisation, acompte 30 % ; la caisse est prévenue", async () => {
      const r = await service.creerReservation(comptable, demande as any);
      expect(prisma.$queryRaw).toHaveBeenCalled();
      expect(r).toMatchObject({ espaceNom: "Salle A", activiteNom: "Mariage", montantCalcule: 850, montantTotal: 850, acompteDu: 255, paye: 0, reste: 850, etatPaiement: "A_PAYER" });
      expect(emettre).toHaveBeenCalledWith(expect.objectContaining({ roles: ["CAISSIER"], type: "RESERVATION_ESPACE", corps: "Kahindo, le 14/02/2027 de 16 h à 23 h. Acompte à encaisser : 255.00 $." }));
    });

    it("la salle déjà prise à ce moment : refusé, avec qui l'a réservée", async () => {
      prisma.reservationEspace.findFirst.mockResolvedValue({ debut: new Date("2027-02-14T18:00:00Z"), fin: new Date("2027-02-14T23:00:00Z"), clientNom: "Muhindo", activiteNom: "Réunion" });
      await expect(service.creerReservation(comptable, demande as any)).rejects.toThrow("« Salle A » est déjà réservé du 14/02/2027 20 h au 15/02/2027 1 h (Réunion — Muhindo).");
      expect(prisma.reservationEspace.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ hotelId: HOTEL_ID, espaceId: "e1", statut: { not: "ANNULEE" } }) }));
    });

    it("sans prix pour l'activité, ou par la réception quand il y a un comptable : refusé", async () => {
      prisma.typeActivite.findFirst.mockResolvedValue({ id: "reunion", nom: "Réunion", actif: true });
      await expect(service.creerReservation(comptable, { ...demande, typeActiviteId: "reunion" } as any)).rejects.toThrow(MESSAGE_RESERVATION_SANS_PRIX);
      await expect(service.creerReservation(recep, demande as any)).rejects.toThrow(MESSAGE_RESERVATION_RESERVEE);
      // Sans comptable, la réception réserve.
      prisma.typeActivite.findFirst.mockResolvedValue({ id: "mariage", nom: "Mariage", actif: true });
      await expect(service.creerReservation({ ...recep, rolesPresents: ["PATRON", "RECEPTIONNISTE"] }, demande as any)).resolves.toMatchObject({ creeParNom: "Jean" });
    });

    it("remise : motif obligatoire, le patron est prévenu de la baisse", async () => {
      await expect(service.creerReservation(comptable, { ...demande, montantConvenu: 700 } as any)).rejects.toThrow(MESSAGE_MOTIF_AJUSTEMENT);
      const r = await service.creerReservation(comptable, { ...demande, montantConvenu: 700, motifAjustement: "Client fidèle" } as any);
      expect(r).toMatchObject({ montantCalcule: 850, montantTotal: 700, acompteDu: 210, motifAjustement: "Client fidèle" });
      expect(emettre).toHaveBeenCalledWith(expect.objectContaining({ roles: ["PATRON"], type: "PRIX_ESPACE_BAISSE" }));
    });

    it("payer : une entrée de la caisse centrale liée à la réservation, jamais plus que le reste", async () => {
      const existante = ligne({ espaceId: "e1", espaceNom: "Salle A", typeActiviteId: "mariage", activiteNom: "Mariage", clientNom: "Kahindo", debut: new Date("2027-02-14T14:00:00Z"), fin: new Date("2027-02-14T21:00:00Z"), invites: 150, mode: "INVITE", prixUnitaire: 5, unites: 150, devise: "USD", options: [], montantCalcule: 850, montantTotal: 850, acomptePourcent: 30, acompteDu: 255, creeParNom: "Mireille" });
      prisma.reservationEspace.findFirst.mockResolvedValue(existante);
      prisma.versementCaisse.findMany.mockResolvedValue([{ id: "v0", reservationEspaceId: "r1", numeroBon: "BE-2027-0001", recuUSD: 255, recuCDF: 0, modePaiement: null, referencePaiement: null, recuParNom: "Caisse", recuLe: new Date() }]);
      await expect(service.payerReservation(comptable, "r1", { montant: 900 })).rejects.toThrow(/Il ne reste que 595 USD/);
      await service.payerReservation(comptable, "r1", { montant: 595, modePaiement: "M-Pesa", referencePaiement: "TX1" });
      expect(caisse.creer).toHaveBeenCalledWith(
        expect.objectContaining({ source: "ESPACE", recuUSD: 595, recuCDF: 0, libelle: "Solde — Salle A — Kahindo (le 14/02/2027 de 16 h à 23 h)", modePaiement: "M-Pesa" }),
        comptable,
        { reservationEspaceId: "r1" }
      );
      expect(prisma.versementCaisse.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL_ID, reservationEspaceId: { in: ["r1"] }, statut: "RECU" } }));
    });

    it("annuler : motif obligatoire, une seule fois", async () => {
      prisma.reservationEspace.findFirst.mockResolvedValue(ligne({ historique: [] }));
      prisma.reservationEspace.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.annulerReservation(comptable, "r1", " ")).rejects.toThrow(BadRequestException);
      await expect(service.annulerReservation(comptable, "r1", "Le client renonce")).rejects.toThrow(ConflictException);
      expect(prisma.reservationEspace.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "r1", hotelId: HOTEL_ID, statut: "RESERVEE" } }));
    });
  });
});
