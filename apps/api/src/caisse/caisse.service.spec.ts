import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { MESSAGE_CAISSE_RESERVEE, MESSAGE_MOTIF_ECART_VERSEMENT, MESSAGE_VERSEMENT_DEJA_RECU } from "@hotel-chicago/regles";
import { Role } from "@hotel-chicago/types";
import { CaisseService } from "./caisse.service";

const HOTEL = "hotel-1";
const caissier = { userId: "u-cai", supabaseAuthId: "a", role: Role.CAISSIER, nom: "Kavira", hotelId: HOTEL } as any;
const comptable = { userId: "u-cpt", supabaseAuthId: "b", role: Role.COMPTABLE, nom: "Cpt", hotelId: HOTEL } as any;

function creer(roles = ["PATRON", "COMPTABLE", "CAISSIER"]) {
  const attendu = { id: "v-1", hotelId: HOTEL, statut: "A_RECEVOIR", libelle: "Recette VIP", attenduUSD: "0", attenduCDF: "76000", fermetureId: "f-1", historique: [] };
  const prisma: any = {
    utilisateur: { groupBy: jest.fn().mockResolvedValue(roles.map((role) => ({ role }))) },
    versementCaisse: {
      findFirst: jest.fn().mockResolvedValue(attendu),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "v-1", syncVersion: 2 }),
      create: jest.fn(async ({ data }: any) => ({ id: "v-2", syncVersion: 1, ...data })),
    },
    hotel: { findUnique: jest.fn().mockResolvedValue({ caisseCentraleActive: true }) },
    pointDeVente: { findFirst: jest.fn().mockResolvedValue({ id: "p" }) },
  };
  const notifications = { emettre: jest.fn().mockResolvedValue(undefined) };
  return { prisma, notifications, service: new CaisseService(prisma, notifications as any), attendu };
}

describe("CaisseService (lot 4.1)", () => {
  it("le comptable ne tient pas la caisse quand l'hôtel a un caissier ; il la tient sans caissier", async () => {
    const { service } = creer();
    await expect(service.recevoir("v-1", { recuCDF: 76000 }, comptable)).rejects.toThrow(new ForbiddenException(MESSAGE_CAISSE_RESERVEE));
    const sansCaissier = creer(["PATRON", "COMPTABLE"]);
    await sansCaissier.service.recevoir("v-1", { recuCDF: 76000 }, comptable);
    expect(sansCaissier.prisma.versementCaisse.updateMany).toHaveBeenCalled();
  });

  it("recevoir : montant juste → reçu sans alerte ; écart → motif obligatoire puis alerte au comptable et au patron", async () => {
    const { service, prisma, notifications } = creer();
    await service.recevoir("v-1", { recuCDF: 76000 }, caissier);
    const data = prisma.versementCaisse.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({ statut: "RECU", recuCDF: 76000, recuUSD: 0, motifEcart: null, recuParNom: "Kavira" });
    expect(data.historique[0]).toMatchObject({ action: "RECU", recuCDF: 76000 });
    expect(notifications.emettre).not.toHaveBeenCalled();

    await expect(service.recevoir("v-1", { recuCDF: 71000 }, caissier)).rejects.toThrow(new BadRequestException(MESSAGE_MOTIF_ECART_VERSEMENT));
    await service.recevoir("v-1", { recuCDF: 71000, motif: "billet déchiré" }, caissier);
    expect(prisma.versementCaisse.updateMany.mock.calls.filter((c: any) => !c[0].data.numeroBon).at(-1)[0].data.motifEcart).toBe("billet déchiré");
    await new Promise((r) => setImmediate(r));
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ roles: [Role.COMPTABLE, Role.PATRON], type: "ECART_VERSEMENT" }));
  });

  it("un versement déjà reçu (deux postes en même temps) n'est pas reçu deux fois", async () => {
    const { service, prisma, attendu } = creer();
    prisma.versementCaisse.findFirst.mockResolvedValueOnce({ ...attendu, statut: "RECU" });
    await expect(service.recevoir("v-1", { recuCDF: 76000 }, caissier)).rejects.toThrow(new ConflictException(MESSAGE_VERSEMENT_DEJA_RECU));
    prisma.versementCaisse.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.recevoir("v-1", { recuCDF: 76000 }, caissier)).rejects.toThrow(new ConflictException(MESSAGE_VERSEMENT_DEJA_RECU));
  });

  it("annuler une réception : motif obligatoire ; le versement d'une fermeture redevient à recevoir, une entrée directe est annulée", async () => {
    const { service, prisma, attendu } = creer();
    await expect(service.annulerReception("v-1", "", caissier)).rejects.toThrow(BadRequestException);
    prisma.versementCaisse.findFirst.mockResolvedValueOnce({ ...attendu, statut: "RECU", recuCDF: "76000" });
    await service.annulerReception("v-1", "saisie en double", caissier);
    expect(prisma.versementCaisse.updateMany.mock.calls.filter((c: any) => !c[0].data.numeroBon).at(-1)[0].data).toMatchObject({ statut: "A_RECEVOIR", recuCDF: null, recuLe: null });
    prisma.versementCaisse.findFirst.mockResolvedValueOnce({ ...attendu, fermetureId: null, statut: "RECU", recuCDF: "76000" });
    await service.annulerReception("v-1", "erreur", caissier);
    expect(prisma.versementCaisse.updateMany.mock.calls.filter((c: any) => !c[0].data.numeroBon).at(-1)[0].data.statut).toBe("ANNULE");
  });

  it("entrée directe : reçue d'emblée ; la source « comptoir » est refusée (elle passe par la fermeture)", async () => {
    const { service, prisma } = creer();
    await expect(service.creer({ source: "COMPTOIR" as any, libelle: "x", recuCDF: 1 }, caissier)).rejects.toThrow(BadRequestException);
    await service.creer({ source: "RECEPTION", libelle: "Logement 31/12", recuUSD: 120, remisParNom: "Réception" }, caissier);
    expect(prisma.versementCaisse.create.mock.calls[0][0].data).toMatchObject({ statut: "RECU", recuUSD: 120, attenduUSD: 120, source: "RECEPTION", hotelId: HOTEL });
    // Lot 4.3 : l'entrée directe reçoit aussitôt son numéro de bon d'entrée.
    expect(prisma.versementCaisse.updateMany.mock.calls.at(-1)[0]).toMatchObject({ where: { id: "v-2", numeroBon: null } });
  });

  it("versement d'une fermeture : seulement si l'hôtel tient une caisse centrale et que des espèces sont remises", async () => {
    const { service, prisma } = creer();
    const p = { hotelId: HOTEL, fermetureId: "f-1", pointDeVenteId: "p", nomPoint: "VIP", vendeur: caissier, argent: { USD: { especesRemises: 0 }, CDF: { especesRemises: 76000 } } };
    const v = await service.versementDeFermeture(prisma, p);
    expect(v).toMatchObject({ source: "COMPTOIR", attenduCDF: 76000, libelle: "Recette VIP" });
    expect(await service.versementDeFermeture(prisma, { ...p, argent: { USD: { especesRemises: 0 }, CDF: { especesRemises: 0 } } })).toBeNull();
    prisma.hotel.findUnique.mockResolvedValueOnce({ caisseCentraleActive: false });
    expect(await service.versementDeFermeture(prisma, p)).toBeNull();
  });

  it("lot 4.3 : la réception numérote le bon d'entrée (suite du carnet de l'année), le mode Mobile Money exige le n° de transaction ; le comptable vise", async () => {
    const { service, prisma } = creer();
    prisma.hotel.findUnique.mockResolvedValue({ caisseCentraleActive: true, prefixeBonEntree: "BE", modesPaiement: null });
    prisma.versementCaisse.findMany.mockResolvedValue([{ numeroBon: "BE-2027-0041" }, { numeroBon: "BE-2027-0007" }]);
    await expect(service.recevoir("v-1", { recuCDF: 76000, modePaiement: "M-Pesa" }, caissier)).rejects.toThrow(BadRequestException);
    await service.recevoir("v-1", { recuCDF: 76000, modePaiement: "M-Pesa", referencePaiement: "TX42" }, caissier);
    const appels = prisma.versementCaisse.updateMany.mock.calls.map((c: any) => c[0].data);
    expect(appels[0]).toMatchObject({ modePaiement: "M-Pesa", referencePaiement: "TX42" });
    expect(appels[1].numeroBon).toMatch(/^BE-20\d\d-0042$/);

    prisma.versementCaisse.findFirst.mockResolvedValue({ id: "v-1", statut: "RECU", recuParId: "u-cai", viseParNom: null, historique: [] });
    await expect(service.viser("v-1", caissier)).rejects.toThrow(ForbiddenException);
    await service.viser("v-1", comptable);
    expect(prisma.versementCaisse.updateMany.mock.calls.at(-1)[0].data).toMatchObject({ viseParNom: "Cpt" });
  });

  it("lot 4.4 : la clôture recalcule le solde du livre ; un écart exige un motif, alerte le comptable et le patron ; une seule clôture par jour", async () => {
    const { service, prisma, notifications } = creer();
    prisma.versementCaisse.aggregate = jest.fn().mockResolvedValue({ _sum: { recuUSD: "140", recuCDF: "473000" } });
    prisma.depense = { groupBy: jest.fn().mockResolvedValue([{ devise: "USD", _sum: { montant: "15" } }, { devise: "CDF", _sum: { montant: "23000" } }]) };
    prisma.clotureCaisse = {
      aggregate: jest.fn().mockResolvedValue({ _sum: { ecartUSD: null, ecartCDF: "-10000" } }),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: any) => ({ id: "c-1", syncVersion: 1, ...data })),
    };
    expect(await service.soldeDeCaisse(HOTEL, new Date())).toEqual({ USD: 125, CDF: 440000 });
    await expect(service.cloturer({ compteUSD: 125, compteCDF: 430000 }, caissier)).rejects.toThrow(BadRequestException);
    const c = await service.cloturer({ compteUSD: 125, compteCDF: 430000, motif: "billet faux retiré" }, caissier);
    expect(c).toMatchObject({ attenduCDF: 440000, compteCDF: 430000, ecartCDF: -10000, ecartUSD: 0, motif: "billet faux retiré", clotureParNom: "Kavira" });
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "ECART_CLOTURE_CAISSE", roles: [Role.COMPTABLE, Role.PATRON] }));
    // Sans connexion : l'écart n'est pas refusé (l'argent est déjà compté), il est enregistré avec un motif par défaut.
    const h = await service.cloturer({ compteUSD: 100, compteCDF: 440000 }, caissier, { horsLigne: true });
    expect(h.motif).toBe("écart constaté à la synchronisation");
    prisma.clotureCaisse.findFirst.mockResolvedValue({ id: "c-1" });
    await expect(service.cloturer({ compteUSD: 125, compteCDF: 440000 }, caissier)).rejects.toThrow(ConflictException);
  });
});
