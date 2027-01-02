import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { MESSAGE_CREANCE_FERMEE, MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR, messagePaiementTropEleve } from "@hotel-chicago/regles";
import { Role } from "@hotel-chicago/types";
import { CreditsService } from "./credits.service";

const HOTEL = "hotel-1";
const VIP = "pdv-vip";
const vendeur = { userId: "u-v", supabaseAuthId: "a", role: Role.CAFETARIA, nom: "Grace", hotelId: HOTEL, pointDeVenteId: VIP, pointDeVentePrincipalId: "pdv-p" } as any;
const autreVendeur = { ...vendeur, userId: "u-w", pointDeVenteId: "pdv-terrasse" };

function creer(creance: Record<string, unknown> | null) {
  const prisma: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    hotel: { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: "pdv-p" }) },
    creance: { findFirst: jest.fn().mockResolvedValue(creance), update: jest.fn().mockResolvedValue({}) },
    paiementCreance: { findUnique: jest.fn().mockResolvedValue(null), create: jest.fn(async ({ data }: any) => ({ id: data.id ?? "p-1", syncVersion: 1, ...data })) },
    $transaction: jest.fn((fn: any) => fn(prisma)),
  };
  return { prisma, service: new CreditsService(prisma) };
}

const creance = (extra: Record<string, unknown> = {}) => ({
  id: "c-1", hotelId: HOTEL, clientNom: "Papa Jean", pointDeVenteId: VIP, statut: "OUVERTE",
  montantUSD: 10, montantCDF: 0, payeUSD: 4, payeCDF: 0, historique: [], ...extra,
});

describe("CreditsService.payer (lot 5.2)", () => {
  it("paiement partiel : la créance reste ouverte, le paiement porte le comptoir du vendeur et le reste dû", async () => {
    const { service, prisma } = creer(creance());
    const p: any = await service.payer(vendeur, "c-1", { montantUSD: 2, modePaiement: "CASH" });
    expect(prisma.creance.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ payeUSD: 6, payeCDF: 0, statut: "OUVERTE" }) }));
    expect(p).toMatchObject({ hotelId: HOTEL, creanceId: "c-1", pointDeVenteId: VIP, montantUSD: 2, resteUSD: 4, recuParNom: "Grace", referencePaiement: null });
  });

  it("tout payé : la créance est soldée (date et historique)", async () => {
    const { service, prisma } = creer(creance());
    await service.payer(vendeur, "c-1", { montantUSD: 6, modePaiement: "MOBILE_MONEY", referencePaiement: "MP-1" });
    const data = prisma.creance.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ payeUSD: 10, statut: "SOLDEE" });
    expect(data.soldeeLe).toBeInstanceOf(Date);
    expect(data.historique.map((h: any) => h.action)).toEqual(["PAIEMENT", "SOLDEE"]);
  });

  it("refuse plus que le reste, un crédit déjà soldé, un autre comptoir, un crédit d'un autre hôtel", async () => {
    await expect(creer(creance()).service.payer(vendeur, "c-1", { montantUSD: 7, modePaiement: "CASH" })).rejects.toThrow(new BadRequestException(messagePaiementTropEleve("USD", 6)));
    await expect(creer(creance({ statut: "SOLDEE" })).service.payer(vendeur, "c-1", { montantUSD: 1, modePaiement: "CASH" })).rejects.toThrow(MESSAGE_CREANCE_FERMEE);
    await expect(creer(creance()).service.payer(autreVendeur, "c-1", { montantUSD: 1, modePaiement: "CASH" })).rejects.toThrow(new ForbiddenException(MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR));
    await expect(creer(null).service.payer(vendeur, "c-1", { montantUSD: 1, modePaiement: "CASH" })).rejects.toThrow(NotFoundException);
  });

  it("sans connexion : l'argent déjà reçu est enregistré même si un autre appareil a soldé le crédit entre-temps", async () => {
    const { service, prisma } = creer(creance({ payeUSD: 10, statut: "SOLDEE" }));
    const id = "5b1e6a2e-0c7a-4b8e-9d2f-1a2b3c4d5e6f";
    const p: any = await service.payer(vendeur, "c-1", { montantUSD: 3, modePaiement: "CASH", id }, { horsLigne: true });
    expect(p.id).toBe(id);
    expect(prisma.creance.update.mock.calls[0][0].data).toMatchObject({ payeUSD: 13, statut: "SOLDEE" });
  });
});

describe("CreditsService — lot 5.3", () => {
  it("relance : historique, date et nombre ; refus pour un autre comptoir ou un crédit soldé", async () => {
    const { service, prisma } = creer(creance());
    await service.relancer(vendeur, "c-1", { moyen: "SMS", note: " demain " });
    const data = prisma.creance.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ nombreRelances: { increment: 1 } });
    expect(data.historique.at(-1)).toMatchObject({ action: "RELANCE", par: "Grace", moyen: "SMS", note: "demain" });
    await expect(creer(creance()).service.relancer(autreVendeur, "c-1", { moyen: "SMS" })).rejects.toThrow(ForbiddenException);
    await expect(creer(creance({ statut: "SOLDEE" })).service.relancer(vendeur, "c-1", { moyen: "SMS" })).rejects.toThrow(BadRequestException);
  });

  it("séjours partis sans facture : le reste calculé comme la facture (chambre après acompte + consommations)", async () => {
    const { service, prisma } = creer(null);
    prisma.reservation = {
      findMany: jest.fn().mockResolvedValue([
        { id: "r1", statut: "TERMINEE", departLe: new Date("2027-01-18T09:00:00Z"), dateArrivee: new Date("2027-01-16T12:00:00Z"), dateDepart: new Date("2027-01-18T10:00:00Z"), acompte: 20, chambre: { numero: "101", prixParNuit: 20, devise: "USD" }, client: { nom: "Mme K", telephone: "099" } },
      ]),
    };
    prisma.venteCafeteria = { findMany: jest.fn().mockResolvedValue([{ reservationLieeId: "r1", montantTotalUSD: 0, montantTotalCDF: 5000 }]) };
    const lignes = await service.sejoursNonPayes({ ...vendeur, role: Role.COMPTABLE });
    expect(lignes).toMatchObject([{ reservationId: "r1", nom: "Mme K", chambre: "101", du: { USD: 20, CDF: 5000 } }]);
    expect(prisma.reservation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId: HOTEL, statut: "TERMINEE", facture: null } }));
  });

  it("réglage du délai d'alerte : 1 à 365 jours, ou aucun", async () => {
    const { service, prisma } = creer(null);
    prisma.hotel.update = jest.fn(async ({ data }: any) => data);
    await expect(service.modifierReglages(vendeur, { joursAlerteCredit: 0 })).rejects.toThrow(BadRequestException);
    await expect(service.modifierReglages(vendeur, { joursAlerteCredit: null })).resolves.toEqual({ joursAlerteCredit: null });
  });
});
