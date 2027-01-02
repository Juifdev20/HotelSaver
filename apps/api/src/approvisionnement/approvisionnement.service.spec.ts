import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { MESSAGE_ACHAT_DIRECT_AUTRE_POINT, MESSAGE_ACHAT_DIRECT_MATIERES, MESSAGE_DEMANDE_AUTRE_POINT, MESSAGE_ENVOI_RESERVE, MESSAGE_MEME_POINT, MESSAGE_MOTIF_ECART, MESSAGE_RECEPTION_AUTRE_POINT, MESSAGE_TRANSFERT_DEJA_TRAITE } from "@hotel-chicago/regles";
import { Role } from "@hotel-chicago/types";
import { ApprovisionnementService } from "./approvisionnement.service";

const HOTEL = "hotel-1";
const PRINCIPAL = "pdv-principal";
const VIP = "pdv-vip";
const MAGASIN = "pdv-magasin";
const POINTS = [
  { id: PRINCIPAL, nom: "Cafétéria", type: "COMPTOIR" },
  { id: VIP, nom: "Salle VIP", type: "COMPTOIR" },
  { id: MAGASIN, nom: "Magasin", type: "MAGASIN" },
  { id: "pdv-resto", nom: "Restaurant", type: "RESTAURANT" },
];

const magasinier = { userId: "u-mag", supabaseAuthId: "a", role: Role.MAGASINIER, nom: "Mag", hotelId: HOTEL, pointDeVentePrincipalId: PRINCIPAL } as any;
const vendeurVip = { userId: "u-vip", supabaseAuthId: "b", role: Role.CAFETARIA, nom: "Vip", hotelId: HOTEL, pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL } as any;
const comptable = { userId: "u-cpt", supabaseAuthId: "c", role: Role.COMPTABLE, nom: "Cpt", hotelId: HOTEL, pointDeVentePrincipalId: PRINCIPAL } as any;

function creer() {
  const prisma: any = {
    hotel: { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: PRINCIPAL }) },
    pointDeVente: {
      findMany: jest.fn(async ({ where }: any) => POINTS.filter((p) => where.id.in.includes(p.id))),
      findFirst: jest.fn(async ({ where }: any) => POINTS.find((p) => p.id === where.id) ?? null),
    },
    produit: {
      findMany: jest.fn(async ({ where }: any) =>
        where.id.in.map((id: string) => ({ id, nom: id === "plat" ? "Poulet" : `Article ${id}`, devise: "USD", typeProduit: id === "plat" ? "PLAT" : id.startsWith("mat") ? "MATIERE" : "ARTICLE" }))
      ),
    },
    utilisateur: { groupBy: jest.fn().mockResolvedValue([{ role: "PATRON" }, { role: "MAGASINIER" }, { role: "CAFETARIA" }]) },
    fournisseur: { findFirst: jest.fn().mockResolvedValue({ nom: "Brasimba" }) },
    transfertStock: {
      create: jest.fn(async ({ data }: any) => ({ id: "t-1", syncVersion: 1, ...data })),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "t-1", syncVersion: 2 }),
    },
    demandeStock: {
      create: jest.fn(async ({ data }: any) => ({ id: "d-1", syncVersion: 1, ...data })),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "d-1", syncVersion: 2 }),
    },
    livraisonStock: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }: any) => ({ id: "l-1", syncVersion: 1, ...data })),
      findFirst: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "l-1", statut: "VALIDEE" }),
    },
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  const stock = { mouvementAutomatique: jest.fn().mockResolvedValue({}) };
  const produits = { update: jest.fn().mockResolvedValue({}) };
  const notifications = { emettre: jest.fn().mockResolvedValue(undefined) };
  const service = new ApprovisionnementService(prisma, stock as any, produits as any, notifications as any);
  return { prisma, stock, produits, notifications, service };
}

const envoi = (lignes: { produitId: string; quantiteEnvoyee: number; quantiteRecue?: number | null }[], extra: object = {}) => ({
  id: "t-1",
  hotelId: HOTEL,
  sourceId: MAGASIN,
  destinationId: VIP,
  statut: "ENVOYE",
  demandeId: null,
  lignes: lignes.map((l) => ({ nom: `Article ${l.produitId}`, quantiteRecue: null, ...l })),
  ...extra,
});

describe("ApprovisionnementService (lot 2.3)", () => {
  describe("envois", () => {
    it("un vendeur ne peut pas envoyer de stock ; départ et arrivée doivent différer", async () => {
      const { service } = creer();
      await expect(service.creerTransfert({ sourceId: VIP, destinationId: PRINCIPAL, lignes: [{ produitId: "a", quantite: 1 }] }, vendeurVip)).rejects.toThrow(new ForbiddenException(MESSAGE_ENVOI_RESERVE));
      await expect(service.creerTransfert({ sourceId: VIP, destinationId: VIP, lignes: [{ produitId: "a", quantite: 1 }] }, magasinier)).rejects.toThrow(new BadRequestException(MESSAGE_MEME_POINT));
    });

    it("l'envoi retire la marchandise du départ (le principal = emplacement null), sert la demande et prévient le comptoir d'arrivée seulement", async () => {
      const { service, stock, prisma, notifications } = creer();
      prisma.demandeStock.findFirst.mockResolvedValue({ statut: "EN_ATTENTE", pointDeVenteId: VIP });
      await service.creerTransfert({ sourceId: PRINCIPAL, destinationId: VIP, demandeId: "d-1", lignes: [{ produitId: "a", quantite: 24 }] }, magasinier);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "a", pointDeVenteId: null, type: "TRANSFERT", quantite: -24, motif: "Envoi vers Salle VIP" }));
      expect(prisma.demandeStock.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: "d-1", statut: "EN_ATTENTE" }), data: expect.objectContaining({ statut: "SERVIE", transfertId: "t-1" }) }));
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "ENVOI_STOCK", roles: [Role.CAFETARIA, Role.RESTAURANT], pointDeVenteId: VIP }));
    });

    it("refuse un plat (pas de stock) et un point de vente inconnu", async () => {
      const { service } = creer();
      await expect(service.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "plat", quantite: 1 }] }, magasinier)).rejects.toThrow(BadRequestException);
      await expect(service.creerTransfert({ sourceId: MAGASIN, destinationId: "inconnu", lignes: [{ produitId: "a", quantite: 1 }] }, magasinier)).rejects.toThrow(BadRequestException);
    });

    it("hors ligne : le stock du départ peut devenir négatif (l'envoi a déjà eu lieu)", async () => {
      const { service, stock } = creer();
      await service.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "a", quantite: 3 }] }, magasinier, { horsLigne: true });
      expect(stock.mouvementAutomatique.mock.calls[0][1]).toMatchObject({ pointDeVenteId: MAGASIN, autoriserNegatif: true });
    });
  });

  describe("réception", () => {
    it("seul le comptoir d'arrivée confirme ; un envoi déjà reçu ne se reçoit pas deux fois", async () => {
      const { service, prisma } = creer();
      prisma.transfertStock.findFirst.mockResolvedValue(envoi([{ produitId: "a", quantiteEnvoyee: 6 }], { destinationId: PRINCIPAL }));
      await expect(service.recevoirTransfert("t-1", {}, vendeurVip)).rejects.toThrow(new ForbiddenException(MESSAGE_RECEPTION_AUTRE_POINT));
      prisma.transfertStock.findFirst.mockResolvedValue(envoi([{ produitId: "a", quantiteEnvoyee: 6 }], { statut: "RECU" }));
      await expect(service.recevoirTransfert("t-1", {}, vendeurVip)).rejects.toThrow(new ConflictException(MESSAGE_TRANSFERT_DEJA_TRAITE));
    });

    it("tout reçu : la marchandise entre au comptoir d'arrivée, sans perte ni alerte", async () => {
      const { service, prisma, stock, notifications } = creer();
      prisma.transfertStock.findFirst.mockResolvedValue(envoi([{ produitId: "a", quantiteEnvoyee: 6 }]));
      await service.recevoirTransfert("t-1", {}, vendeurVip);
      expect(stock.mouvementAutomatique).toHaveBeenCalledTimes(1);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ pointDeVenteId: VIP, type: "TRANSFERT", quantite: 6 }));
      expect(prisma.transfertStock.updateMany.mock.calls[0][0].data).toMatchObject({ statut: "RECU", recuParNom: "Vip", motifEcart: null, lignes: [expect.objectContaining({ quantiteRecue: 6 })] });
      expect(notifications.emettre).not.toHaveBeenCalled();
    });

    it("il manque des articles : motif obligatoire, puis le manque devient une perte du comptoir d'arrivée et le comptable est prévenu", async () => {
      const { service, prisma, stock, notifications } = creer();
      prisma.transfertStock.findFirst.mockResolvedValue(envoi([{ produitId: "a", quantiteEnvoyee: 24 }, { produitId: "b", quantiteEnvoyee: 6 }]));
      await expect(service.recevoirTransfert("t-1", { lignes: [{ produitId: "a", quantiteRecue: 22 }] }, vendeurVip)).rejects.toThrow(new BadRequestException(MESSAGE_MOTIF_ECART));
      await service.recevoirTransfert("t-1", { lignes: [{ produitId: "a", quantiteRecue: 22 }], motif: "2 bouteilles cassées" }, vendeurVip);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "a", type: "TRANSFERT", quantite: 24 }));
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "a", type: "PERTE", quantite: 2, pointDeVenteId: VIP }));
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "b", type: "TRANSFERT", quantite: 6 }));
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "ECART_RECEPTION", roles: [Role.COMPTABLE, Role.PATRON], corps: expect.stringContaining("2 × Article a") }));
    });

    it("annuler un envoi en route : la marchandise revient au départ et la demande repasse en attente", async () => {
      const { service, prisma, stock } = creer();
      prisma.transfertStock.findFirst.mockResolvedValue(envoi([{ produitId: "a", quantiteEnvoyee: 6 }], { demandeId: "d-1" }));
      await expect(service.annulerTransfert("t-1", "  ", magasinier)).rejects.toThrow(BadRequestException);
      await service.annulerTransfert("t-1", "Erreur de comptoir", magasinier);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ pointDeVenteId: MAGASIN, type: "TRANSFERT", quantite: 6 }));
      expect(prisma.demandeStock.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ statut: "EN_ATTENTE", transfertId: null }) }));
    });
  });

  describe("demandes", () => {
    it("un vendeur ne demande que pour son comptoir ; la demande va au magasin", async () => {
      const { service, notifications } = creer();
      await expect(service.creerDemande({ pointDeVenteId: PRINCIPAL, lignes: [{ produitId: "a", quantite: 4 }] }, vendeurVip)).rejects.toThrow(new ForbiddenException(MESSAGE_DEMANDE_AUTRE_POINT));
      const d = await service.creerDemande({ pointDeVenteId: VIP, lignes: [{ produitId: "a", quantite: 4 }] }, vendeurVip);
      expect(d.lignes).toEqual([{ produitId: "a", nom: "Article a", quantite: 4 }]);
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "DEMANDE_STOCK", roles: [Role.MAGASINIER] }));
    });

    it("sans magasinier, la demande va au patron", async () => {
      const { service, prisma, notifications } = creer();
      prisma.utilisateur.groupBy.mockResolvedValue([{ role: "PATRON" }, { role: "CAFETARIA" }]);
      await service.creerDemande({ pointDeVenteId: VIP, lignes: [{ produitId: "a", quantite: 4 }] }, vendeurVip);
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ roles: [Role.PATRON] }));
    });

    it("refuser exige un motif et prévient le comptoir qui a demandé", async () => {
      const { service, prisma, notifications } = creer();
      prisma.demandeStock.findFirst.mockResolvedValue({ id: "d-1", statut: "EN_ATTENTE", pointDeVenteId: VIP });
      await expect(service.refuserDemande("d-1", "", magasinier)).rejects.toThrow(BadRequestException);
      await service.refuserDemande("d-1", "Rupture au magasin", magasinier);
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "DEMANDE_STOCK_REFUSEE", pointDeVenteId: VIP }));
    });
  });

  describe("livraisons", () => {
    it("la livraison entre au magasin et va au comptable pour les prix", async () => {
      const { service, prisma, stock, notifications } = creer();
      prisma.utilisateur.groupBy.mockResolvedValue([{ role: "PATRON" }, { role: "COMPTABLE" }, { role: "MAGASINIER" }]);
      const l = await service.creerLivraison(
        { fournisseurId: "f-1", pointDeVenteId: MAGASIN, reference: "FAC-12", lignes: [{ produitId: "a", quantite: 240, colis: 10, prixAchatUnitaire: 0.75 }] },
        magasinier
      );
      expect(l.lignes).toEqual([{ produitId: "a", nom: "Article a", quantite: 240, colis: 10, prixAchatUnitaire: "0.75", devise: "USD" }]);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ pointDeVenteId: MAGASIN, type: "ENTREE", quantite: 240, motif: "Livraison Brasimba · FAC-12" }));
      expect(notifications.emettre).toHaveBeenCalledWith(expect.objectContaining({ type: "LIVRAISON_A_VALIDER", roles: [Role.COMPTABLE] }));
    });

    it("lot 6.2 — le restaurant enregistre ses achats de matières, chez lui seulement", async () => {
      const { service, stock } = creer();
      const cuisinier = { userId: "u-cuis", supabaseAuthId: "k", role: Role.RESTAURANT, nom: "Cuis", hotelId: HOTEL, pointDeVenteId: "pdv-resto", pointDeVentePrincipalId: PRINCIPAL } as any;
      await service.creerLivraison({ pointDeVenteId: "pdv-resto", lignes: [{ produitId: "mat-poulet", quantite: 12.5, prixAchatUnitaire: 4 }] }, cuisinier);
      expect(stock.mouvementAutomatique).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ pointDeVenteId: "pdv-resto", type: "ENTREE", quantite: 12.5 }));
      await expect(service.creerLivraison({ pointDeVenteId: MAGASIN, lignes: [{ produitId: "mat-poulet", quantite: 1 }] }, cuisinier)).rejects.toThrow(MESSAGE_ACHAT_DIRECT_AUTRE_POINT);
      await expect(service.creerLivraison({ pointDeVenteId: "pdv-resto", lignes: [{ produitId: "a", quantite: 1 }] }, cuisinier)).rejects.toThrow(MESSAGE_ACHAT_DIRECT_MATIERES);
      await expect(service.creerLivraison({ pointDeVenteId: VIP, lignes: [{ produitId: "mat-poulet", quantite: 1 }] }, vendeurVip)).rejects.toThrow(ForbiddenException);
    });

    it("lot 6.2 — le restaurant ne liste que les livraisons arrivées chez lui", async () => {
      const { service, prisma } = creer();
      await service.listerLivraisons({ role: Role.RESTAURANT, hotelId: HOTEL, pointDeVenteId: "pdv-resto" } as any);
      expect(prisma.livraisonStock.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { hotelId: HOTEL, pointDeVenteId: "pdv-resto" } }));
      await service.listerLivraisons(comptable);
      expect(prisma.livraisonStock.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { hotelId: HOTEL } }));
    });

    it("valider : réservé au comptable et au patron, met à jour le prix d'achat (historisé par ProduitsService)", async () => {
      const { service, prisma, produits } = creer();
      prisma.livraisonStock.findFirst.mockResolvedValue({ id: "l-1", statut: "ENREGISTREE", lignes: [{ produitId: "a", prixAchatUnitaire: "0.75" }, { produitId: "b", prixAchatUnitaire: null }] });
      await expect(service.validerLivraison("l-1", magasinier)).rejects.toThrow(ForbiddenException);
      await service.validerLivraison("l-1", comptable);
      expect(produits.update).toHaveBeenCalledTimes(1);
      expect(produits.update).toHaveBeenCalledWith("a", { prixAchat: 0.75 }, HOTEL, { userId: "u-cpt", nom: "Cpt" });
    });
  });
});
