import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { MESSAGE_FERMETURE_AUTRE_POINT, MESSAGE_FERMETURE_PAS_DERNIERE, MESSAGE_MOTIF_DIFFERENCE, MESSAGE_REOUVERTURE_RESERVEE, MESSAGE_REOUVERTURE_VERSEMENT_RECU } from "@hotel-chicago/regles";
import { Role } from "@hotel-chicago/types";
import { FermeturesService } from "./fermetures.service";

const HOTEL = "hotel-1";
const PRINCIPAL = "pdv-principal";
const VIP = "pdv-vip";

const vendeurVip = { userId: "u-vip", supabaseAuthId: "b", role: Role.CAFETARIA, nom: "Grace", hotelId: HOTEL, pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL } as any;
const comptable = { userId: "u-cpt", supabaseAuthId: "c", role: Role.COMPTABLE, nom: "Cpt", hotelId: HOTEL, pointDeVentePrincipalId: PRINCIPAL } as any;

/** VIP : 30 Primus à 2 500 FC (ligne d'emplacement), 20 vendues aujourd'hui, 2 reçus en espèces (50 000 FC). */
function creer(options: { comptesOuverts?: string[]; derniere?: { id: string; fin: Date } | null; paiements?: any[] } = {}) {
  const crees: any[] = [];
  const prisma: any = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    hotel: { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: PRINCIPAL }) },
    pointDeVente: {
      findFirst: jest.fn(async ({ where }: any) => ([PRINCIPAL, VIP].includes(where.id) ? { id: where.id, nom: where.id === VIP ? "Salle VIP" : "Cafétéria" } : null)),
      findUnique: jest.fn(async ({ where }: any) => ({ nom: where.id === VIP ? "Salle VIP" : "Cafétéria" })),
    },
    versementCaisse: { findFirst: jest.fn().mockResolvedValue(null), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    fermetureJournee: {
      findFirst: jest.fn().mockResolvedValue(options.derniere ?? null),
      create: jest.fn(async ({ data }: any) => ({ id: "f-1", syncVersion: 1, ...data })),
      update: jest.fn(async ({ data }: any) => ({ id: "f-1", syncVersion: 2, argent: crees[0]?.argent, lignes: crees[0]?.lignes, motifDifference: crees[0]?.motifDifference, ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "f-1", statut: "ROUVERTE" }),
    },
    mouvementStock: {
      findMany: jest.fn().mockResolvedValue([{ produitId: "p", type: "SORTIE_VENTE", quantite: "20", categorie: null }]),
      updateMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    venteCafeteria: {
      findMany: jest.fn().mockResolvedValue([
        { modePaiement: "CASH", montantTotalUSD: "0", montantTotalCDF: "25000", annuleLe: null },
        { modePaiement: "CASH", montantTotalUSD: "0", montantTotalCDF: "25000", annuleLe: null },
      ]),
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    produit: { findMany: jest.fn().mockResolvedValue([{ id: "p", nom: "Primus", prix: "2500", devise: "CDF", stockActuel: "100" }]) },
    stockEmplacement: { findMany: jest.fn().mockResolvedValue([{ produitId: "p", pointDeVenteId: VIP, quantite: "10" }]) },
    ligneCommande: { findMany: jest.fn().mockResolvedValue((options.comptesOuverts ?? []).map((t) => ({ sousCompte: { compte: { tableOuNom: t } } }))) },
    paiementCreance: { findMany: jest.fn().mockResolvedValue(options.paiements ?? []), updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    utilisateur: { groupBy: jest.fn().mockResolvedValue([{ role: "PATRON" }, { role: "COMPTABLE" }, { role: "CAFETARIA" }]) },
  };
  prisma.fermetureJournee.create.mockImplementation(async ({ data }: any) => {
    crees.push(data);
    return { id: "f-1", syncVersion: 1, ...data };
  });
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  let n = 0;
  const stock = { mouvementAutomatique: jest.fn(async () => ({ id: `m-${++n}` })) };
  const notifications = { emettre: jest.fn().mockResolvedValue(undefined) };
  const caisse = { versementDeFermeture: jest.fn().mockResolvedValue(null), annoncerVersement: jest.fn().mockResolvedValue(undefined) };
  const service = new FermeturesService(prisma, stock as any, notifications as any, caisse as any);
  return { prisma, stock, notifications, service, crees, caisse };
}

describe("FermeturesService (lot 3)", () => {
  it("lot 5.2 : un crédit payé aujourd'hui entre dans l'argent à remettre et porte ensuite cette fermeture", async () => {
    const { service, prisma } = creer({ paiements: [{ modePaiement: "CASH", montantUSD: "0", montantCDF: "5000" }] });
    const f: any = await service.fermer({ pointDeVenteId: VIP, comptages: [{ produitId: "p", compte: 10 }], especesCDF: 55000 }, vendeurVip);
    expect(f.argent.CDF).toMatchObject({ ventes: 50000, recouvrements: 5000, du: 55000, difference: 0 });
    expect(prisma.paiementCreance.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ hotelId: HOTEL, fermetureId: null, pointDeVenteId: VIP }) }));
    expect(prisma.paiementCreance.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ pointDeVenteId: VIP, fermetureId: null }), data: expect.objectContaining({ fermetureId: "f-1" }) }));
  });

  it("un vendeur ne ferme que SON point", async () => {
    const { service } = creer();
    await expect(service.fermer({ pointDeVenteId: PRINCIPAL }, vendeurVip)).rejects.toThrow(new ForbiddenException(MESSAGE_FERMETURE_AUTRE_POINT));
  });

  it("refuse tant qu'un compte est ouvert à ce point (en ligne) ; l'accepte quand même hors ligne", async () => {
    const { service } = creer({ comptesOuverts: ["VIP 3"] });
    await expect(service.fermer({ pointDeVenteId: VIP, especesCDF: 50000 }, vendeurVip)).rejects.toThrow(ConflictException);
    await expect(service.fermer({ pointDeVenteId: VIP, especesCDF: 50000 }, vendeurVip, { horsLigne: true })).resolves.toBeDefined();
  });

  it("fiche refaite par le serveur, comptage appliqué, journée marquée, comptable prévenu", async () => {
    const { service, prisma, stock, notifications, crees } = creer();
    // Attendu 10 au VIP ; le vendeur déclare 1 cassée et compte 8 → 1 manquant (2 500 FC dû en plus).
    await expect(service.fermer({ pointDeVenteId: VIP, comptages: [{ produitId: "p", compte: 8, casse: 1 }], especesCDF: 50000 }, vendeurVip)).rejects.toThrow(
      new BadRequestException(MESSAGE_MOTIF_DIFFERENCE)
    );
    await service.fermer({ pointDeVenteId: VIP, comptages: [{ produitId: "p", compte: 8, casse: 1 }], especesCDF: 50000, motif: "Une bouteille offerte" }, vendeurVip);
    const data = crees[crees.length - 1];
    expect(data.lignes[0]).toMatchObject({ si: 30, vente: 20, casse: 1, sfAttendu: 10, sfCompte: 8, ecart: -1, valeurVente: 50000 });
    expect(data.argent.CDF).toMatchObject({ especes: 50000, manquants: 2500, du: 52500, remis: 50000, difference: -2500 });
    expect(data.motifDifference).toBe("Une bouteille offerte");
    expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: "PERTE", categorie: "CASSE", quantite: 1, pointDeVenteId: VIP, fermetureId: "f-1" }));
    expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: "COMPTAGE", quantite: -1, fermetureId: "f-1" }));
    expect(prisma.mouvementStock.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ hotelId: HOTEL, fermetureId: null, pointDeVenteId: VIP }), data: expect.objectContaining({ fermetureId: "f-1" }) });
    expect(prisma.venteCafeteria.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ fermetureId: null, pointDeVenteId: VIP }), data: expect.objectContaining({ fermetureId: "f-1" }) });
    expect(prisma.fermetureJournee.update).toHaveBeenCalledWith({ where: { id: "f-1" }, data: { mouvementsCrees: ["m-1", "m-2"] } });
    await new Promise((r) => setImmediate(r));
    const types = notifications.emettre.mock.calls.map((c: any[]) => c[0].type);
    expect(types).toEqual(expect.arrayContaining(["FERMETURE_JOURNEE", "ECART_FERMETURE"]));
  });

  it("hors ligne : une différence vue par le serveur seul ne fait pas perdre la fermeture", async () => {
    const { service, crees } = creer();
    await service.fermer({ pointDeVenteId: VIP, especesCDF: 40000 }, vendeurVip, { horsLigne: true });
    expect(crees[0].motifDifference).toMatch(/sans connexion/);
  });

  it("réouverture : comptable ou patron, la dernière seulement ; les écritures du comptage sont annulées et la journée redevient ouverte", async () => {
    const { service, prisma, stock } = creer();
    await expect(service.rouvrir("f-1", "erreur", vendeurVip)).rejects.toThrow(new ForbiddenException(MESSAGE_REOUVERTURE_RESERVEE));
    prisma.fermetureJournee.findFirst
      .mockResolvedValueOnce({ id: "f-1", hotelId: HOTEL, pointDeVenteId: VIP, statut: "FERMEE", mouvementsCrees: ["m-a", "m-b"] })
      .mockResolvedValueOnce({ id: "f-2" });
    await expect(service.rouvrir("f-1", "erreur", comptable)).rejects.toThrow(new ConflictException(MESSAGE_FERMETURE_PAS_DERNIERE));

    prisma.fermetureJournee.findFirst
      .mockResolvedValueOnce({ id: "f-1", hotelId: HOTEL, pointDeVenteId: VIP, statut: "FERMEE", mouvementsCrees: ["m-a", "m-b"] })
      .mockResolvedValueOnce({ id: "f-1" });
    prisma.mouvementStock.findMany.mockResolvedValueOnce([
      { id: "m-a", produitId: "p", type: "PERTE", quantite: "1", pointDeVenteId: VIP },
      { id: "m-b", produitId: "p", type: "COMPTAGE", quantite: "-1", pointDeVenteId: VIP },
    ]);
    await service.rouvrir("f-1", "Comptage refait demain", comptable);
    expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: "COMPTAGE", quantite: 1, fermetureId: "f-1" }));
    expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: "COMPTAGE", quantite: 1, produitId: "p" }));
    const untag = prisma.mouvementStock.updateMany.mock.calls.at(-1)[0];
    expect(untag.where).toMatchObject({ fermetureId: "f-1", id: { notIn: ["m-a", "m-b", "m-1", "m-2"] } });
    expect(untag.data.fermetureId).toBeNull();
    expect(prisma.venteCafeteria.updateMany).toHaveBeenLastCalledWith({ where: { hotelId: HOTEL, fermetureId: "f-1" }, data: expect.objectContaining({ fermetureId: null }) });
  });

  it("lot 4.1 — la fermeture passe les espèces remises à la caisse centrale, qui est prévenue du versement attendu", async () => {
    const { service, caisse } = creer();
    caisse.versementDeFermeture.mockResolvedValueOnce({ id: "v-1", libelle: "Recette Salle VIP", attenduUSD: "0", attenduCDF: "50000", remisParNom: "Vendeur VIP" });
    await service.fermer({ pointDeVenteId: VIP, especesCDF: 50000 }, vendeurVip);
    const [, p] = caisse.versementDeFermeture.mock.calls[0];
    expect(p).toMatchObject({ fermetureId: "f-1", pointDeVenteId: VIP, nomPoint: "Salle VIP" });
    expect(p.argent.CDF.especesRemises).toBe(50000);
    await new Promise((r) => setImmediate(r));
    expect(caisse.annoncerVersement).toHaveBeenCalledWith(HOTEL, expect.objectContaining({ id: "v-1" }), "Salle VIP");
  });

  it("lot 4.1 — pas de réouverture quand la caisse a déjà reçu l'argent ; sinon le versement attendu est annulé", async () => {
    const { service, prisma } = creer();
    const ouverte = { id: "f-1", hotelId: HOTEL, pointDeVenteId: VIP, statut: "FERMEE", mouvementsCrees: [] };
    prisma.fermetureJournee.findFirst.mockResolvedValueOnce(ouverte).mockResolvedValueOnce({ id: "f-1" });
    prisma.versementCaisse.findFirst.mockResolvedValueOnce({ id: "v-1", statut: "RECU", historique: [] });
    await expect(service.rouvrir("f-1", "erreur", comptable)).rejects.toThrow(new ConflictException(MESSAGE_REOUVERTURE_VERSEMENT_RECU));

    prisma.fermetureJournee.findFirst.mockResolvedValueOnce(ouverte).mockResolvedValueOnce({ id: "f-1" });
    prisma.versementCaisse.findFirst.mockResolvedValueOnce({ id: "v-1", statut: "A_RECEVOIR", historique: [] });
    prisma.mouvementStock.findMany.mockResolvedValueOnce([]);
    await service.rouvrir("f-1", "Comptage refait", comptable);
    expect(prisma.versementCaisse.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "v-1", statut: "A_RECEVOIR" }, data: expect.objectContaining({ statut: "ANNULE" }) }));
  });
});
