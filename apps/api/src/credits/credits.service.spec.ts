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
