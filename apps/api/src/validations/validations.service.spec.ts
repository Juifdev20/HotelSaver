import { ConflictException, ForbiddenException } from "@nestjs/common";
import { Role } from "@hotel-chicago/types";
import { MESSAGE_PROPRE_DEMANDE, MESSAGE_SEUIL_PATRON } from "@hotel-chicago/regles";
import { ValidationsService } from "./validations.service";

const H = "hotel-1";
const comptable = { userId: "u-cpt", supabaseAuthId: "a", role: Role.COMPTABLE, nom: "Cora", hotelId: H };
const patron = { userId: "u-pat", supabaseAuthId: "b", role: Role.PATRON, nom: "Paul", hotelId: H };
const caissier = { userId: "u-cai", supabaseAuthId: "c", role: Role.CAISSIER, nom: "Kim", hotelId: H };
const vendeur = { userId: "u-ven", supabaseAuthId: "d", role: Role.CAFETARIA, nom: "Vic", hotelId: H, pointDeVenteId: "pdv-bar", pointDeVentePrincipalId: "pdv-1" };

function prismaMock() {
  const p: any = {
    hotel: { findUnique: jest.fn().mockResolvedValue({ seuilApprobationUSD: { toString: () => "100" }, seuilApprobationCDF: null }) },
    utilisateur: { groupBy: jest.fn().mockResolvedValue([{ role: "PATRON" }, { role: "COMPTABLE" }, { role: "CAISSIER" }, { role: "CAFETARIA" }]), findFirst: jest.fn().mockResolvedValue({ role: "CAFETARIA" }) },
    depense: {
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "d-1", syncVersion: 2 }),
    },
    produit: { findFirst: jest.fn().mockResolvedValue({ id: "pr-1", nom: "Primus", typeProduit: "ARTICLE", prix: { toString: () => "2" }, prixAchat: { toString: () => "1.5" }, devise: "USD" }) },
    pointDeVente: { findFirst: jest.fn().mockResolvedValue({ id: "pdv-bar" }) },
    declarationPerte: {
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: "p-1", syncVersion: 1, ...data })),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: "p-1", syncVersion: 2, ...data })),
    },
  };
  p.$transaction = jest.fn((f: (tx: unknown) => unknown) => f(p));
  return p;
}

const demande = (x: Record<string, unknown> = {}) => ({ id: "d-1", hotelId: H, statut: "DEMANDEE", annulee: false, creeParId: "u-ven", montant: { toString: () => "50" }, devise: "USD", motif: "Savon", historique: [], ...x });

describe("ValidationsService (lot 4.2)", () => {
  let prisma: any;
  let notifications: { emettre: jest.Mock };
  let stock: { mouvementAutomatique: jest.Mock };
  let service: ValidationsService;
  beforeEach(() => {
    prisma = prismaMock();
    notifications = { emettre: jest.fn() };
    stock = { mouvementAutomatique: jest.fn().mockResolvedValue({ id: "m-1" }) };
    service = new ValidationsService(prisma, notifications as any, {} as any, stock as any);
  });

  it("le comptable valide sous le seuil et la caisse est prévenue ; au-dessus, seul le patron", async () => {
    prisma.depense.findFirst.mockResolvedValue(demande());
    await service.validerDepense("d-1", comptable);
    expect(prisma.depense.updateMany.mock.calls[0][0].data).toMatchObject({ statut: "VALIDEE", valideParNom: "Cora" });
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "DEPENSE_A_PAYER", roles: ["CAISSIER"] }));
    prisma.depense.findFirst.mockResolvedValue(demande({ montant: { toString: () => "500" } }));
    await expect(service.validerDepense("d-1", comptable)).rejects.toThrow(MESSAGE_SEUIL_PATRON);
    await expect(service.validerDepense("d-1", patron)).resolves.toBeTruthy();
  });

  it("personne ne valide sa propre demande ; la caisse ne paie qu'une dépense validée", async () => {
    prisma.depense.findFirst.mockResolvedValue(demande({ creeParId: "u-cpt" }));
    await expect(service.validerDepense("d-1", comptable)).rejects.toThrow(MESSAGE_PROPRE_DEMANDE);
    prisma.depense.findFirst.mockResolvedValue(demande());
    await expect(service.payerDepense("d-1", caissier)).rejects.toThrow(ConflictException);
    await expect(service.payerDepense("d-1", vendeur)).rejects.toThrow(ForbiddenException);
    prisma.depense.findFirst.mockResolvedValue(demande({ statut: "VALIDEE" }));
    await service.payerDepense("d-1", caissier);
    expect(prisma.depense.updateMany.mock.calls.filter((c: any) => !c[0].data.numeroBon).at(-1)[0].data).toMatchObject({ statut: "PAYEE", payeeParNom: "Kim" });
    // Lot 4.3 : le paiement donne un bon de sortie numéroté (BS-…), avec le mode et le bénéficiaire.
    expect(prisma.depense.updateMany.mock.calls.at(-1)[0].data.numeroBon).toMatch(/^BS-20\d\d-0001$/);
    await expect(service.payerDepense("d-1", caissier, {}, { modePaiement: "Airtel Money" })).rejects.toThrow("numéro de la transaction");
    await service.payerDepense("d-1", caissier, {}, { modePaiement: "Airtel Money", referencePaiement: "AM-9", payeA: "Blanchisserie" });
    expect(prisma.depense.updateMany.mock.calls.filter((c: any) => !c[0].data.numeroBon).at(-1)[0].data).toMatchObject({ payeA: "Blanchisserie", referencePaiement: "AM-9" });
  });

  it("refuser exige un motif et prévient l'auteur", async () => {
    prisma.depense.findFirst.mockResolvedValue(demande());
    await expect(service.refuserDepense("d-1", "", comptable)).rejects.toThrow(/pourquoi/);
    await service.refuserDepense("d-1", "Pas de facture", comptable);
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "DEPENSE_REFUSEE", roles: ["CAFETARIA"] }));
  });

  it("perte : déclarée sur le comptoir du vendeur, valeur au prix d'achat ; le stock ne bouge qu'à la validation", async () => {
    await service.declarerPerte({ produitId: "pr-1", quantite: 4, categorie: "CASSE", motif: "caisse tombée" }, vendeur);
    expect(prisma.declarationPerte.create.mock.calls[0][0].data).toMatchObject({ pointDeVenteId: "pdv-bar", valeur: 6, devise: "USD" });
    expect(stock.mouvementAutomatique).not.toHaveBeenCalled();
    expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "PERTE_A_VALIDER", roles: ["COMPTABLE"] }));
    await expect(service.declarerPerte({ produitId: "pr-1", quantite: 1, categorie: "CASSE", motif: "xxx", pointDeVenteId: "pdv-autre" }, vendeur)).rejects.toThrow(ForbiddenException);

    prisma.declarationPerte.findFirst.mockResolvedValue({ id: "p-1", statut: "DECLAREE", declareParId: "u-ven", valeur: { toString: () => "6" }, devise: "USD", produitId: "pr-1", pointDeVenteId: "pdv-bar", quantite: { toString: () => "4" }, categorie: "CASSE", motif: "caisse tombée", historique: [] });
    await service.validerPerte("p-1", comptable, { horsLigne: true });
    expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ type: "PERTE", quantite: 4, pointDeVenteId: "pdv-bar", categorie: "CASSE", autoriserNegatif: true }));
    expect(prisma.declarationPerte.update.mock.calls[0][0].data).toMatchObject({ mouvementId: "m-1", valideParNom: "Cora" });
  });
});
