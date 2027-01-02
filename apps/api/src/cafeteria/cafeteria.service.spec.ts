import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { CafeteriaService } from "./cafeteria.service";

function creerPrismaMock() {
  const prisma: any = {
    compteCafeteria: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    sousCompte: { create: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    ligneCommande: {
      create: jest.fn(),
      groupBy: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    mouvementStock: { create: jest.fn().mockResolvedValue({}) },
    venteCafeteria: {
      create: jest.fn(),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ id: "v1" }),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      count: jest.fn().mockResolvedValue(0),
    },
    produit: { findUnique: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    reservation: { findUnique: jest.fn() },
    tauxChange: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn((fn: any) => fn(prisma)),
  };
  return prisma;
}

const HOTEL_ID = "hotel-1";
const currentUser = { userId: "u1", supabaseAuthId: "a1", role: "CAFETARIA", nom: "Serveur", hotelId: HOTEL_ID } as any;

describe("CafeteriaService", () => {
  let prisma: ReturnType<typeof creerPrismaMock>;
  let stockService: { enregistrerMouvement: jest.Mock; decrementerStock: jest.Mock; remettreEnStock: jest.Mock };
  let service: CafeteriaService;

  beforeEach(() => {
    prisma = creerPrismaMock();
    stockService = {
      enregistrerMouvement: jest.fn().mockResolvedValue({}),
      decrementerStock: jest.fn().mockResolvedValue(undefined),
      remettreEnStock: jest.fn().mockResolvedValue(undefined),
    };
    service = new CafeteriaService(prisma, stockService as any, { emettre: jest.fn() } as any);
  });

  describe("ouvrirCompte", () => {
    it("crée un premier sous-compte par défaut nommé 'Personne 1'", async () => {
      prisma.compteCafeteria.create.mockResolvedValue({});
      await service.ouvrirCompte({ tableOuNom: "Table 4" } as any, currentUser);
      expect(prisma.compteCafeteria.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sousComptes: { create: [{ hotelId: HOTEL_ID, nom: "Personne 1" }] } }),
        })
      );
    });

    it("utilise le nom fourni pour le premier sous-compte s'il est précisé", async () => {
      prisma.compteCafeteria.create.mockResolvedValue({});
      await service.ouvrirCompte({ tableOuNom: "Table 4", nomPremierSousCompte: "Jean" } as any, currentUser);
      expect(prisma.compteCafeteria.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sousComptes: { create: [{ hotelId: HOTEL_ID, nom: "Jean" }] } }),
        })
      );
    });
  });

  describe("ajouterLigne", () => {
    const compteOuvert = {
      id: "c1",
      statut: "OUVERT",
      tableOuNom: "Table 4",
      sousComptes: [{ id: "sc1", lignes: [] }],
    };

    it("refuse si le sous-compte n'appartient pas au compte", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      await expect(
        service.ajouterLigne("c1", { sousCompteId: "autre", produitId: "p1", quantite: 1 } as any, currentUser)
      ).rejects.toThrow(NotFoundException);
    });

    it("refuse d'ajouter une ligne sur un compte déjà fermé", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue({ ...compteOuvert, statut: "FERME" });
      await expect(
        service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 1 } as any, currentUser)
      ).rejects.toThrow(ConflictException);
    });

    it("refuse un produit inactif", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Bière", actif: false });
      await expect(
        service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 1 } as any, currentUser)
      ).rejects.toThrow(ConflictException);
    });

    it("copie le prix et la devise du produit sur la ligne, et décrémente le stock", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Bière", actif: true, prix: 3, devise: "USD" });
      prisma.ligneCommande.create.mockImplementation(({ data }: any) => Promise.resolve(data));

      const ligne = await service.ajouterLigne(
        "c1",
        { sousCompteId: "sc1", produitId: "p1", quantite: 2 } as any,
        currentUser
      );

      expect(ligne.prixUnitaire).toBe(3);
      expect(ligne.devise).toBe("USD");
      expect(stockService.decrementerStock).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({ produitId: "p1", type: "SORTIE_VENTE", quantite: 2 }),
        expect.objectContaining({ nom: "Bière" }),
        { autoriserNegatif: undefined }
      );
      expect(prisma.mouvementStock.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ produitId: "p1", type: "SORTIE_VENTE", quantite: 2 }) })
      );
    });

    it("lot 6.2 — une matière première ne se vend pas", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.produit.findUnique.mockResolvedValue({ id: "m1", nom: "Poulet (kg)", actif: true, prix: 0, devise: "USD", typeProduit: "MATIERE" });
      await expect(service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "m1", quantite: 1 } as any, currentUser)).rejects.toThrow(/matière première ne se vend pas/);
      expect(stockService.decrementerStock).not.toHaveBeenCalled();
    });

    it("ne crée ni ligne ni mouvement si le stock est insuffisant", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Bière", actif: true, prix: 3, devise: "USD" });
      stockService.decrementerStock.mockRejectedValue(new ConflictException("Stock insuffisant"));

      await expect(
        service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 2 } as any, currentUser)
      ).rejects.toThrow(ConflictException);
      expect(prisma.ligneCommande.create).not.toHaveBeenCalled();
      expect(prisma.mouvementStock.create).not.toHaveBeenCalled();
    });
  });

  describe("commandes entre comptoirs et cuisine (lot 6.1)", () => {
    const compteOuvert = { id: "c1", statut: "OUVERT", tableOuNom: "Table 4", sousComptes: [{ id: "sc1", lignes: [] }] };
    const attendre = () => new Promise((r) => setImmediate(r));
    let emettre: jest.Mock;

    beforeEach(() => {
      emettre = jest.fn().mockResolvedValue(undefined);
      prisma.pointDeVente = { findFirst: jest.fn().mockResolvedValue({ nom: "Terrasse" }) };
      prisma.ligneCommande.findUnique = jest.fn();
      prisma.ligneCommande.update = jest.fn();
      prisma.ligneCommande.findFirst = jest.fn();
      service = new CafeteriaService(prisma, stockService as any, { emettre } as any);
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.ligneCommande.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "l1", ...data }));
    });

    it("un plat commandé prévient la cuisine, avec le comptoir et la table", async () => {
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Poulet braisé", actif: true, prix: 8, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null });
      const vendeur = { ...currentUser, cuisineActivee: true, pointDeVenteId: "terrasse" };
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 2 } as any, vendeur);
      await attendre();
      expect(prisma.pointDeVente.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "terrasse", hotelId: HOTEL_ID } }));
      expect(emettre).toHaveBeenCalledWith(
        expect.objectContaining({ hotelId: HOTEL_ID, roles: ["RESTAURANT"], type: "COMMANDE_CUISINE", titre: "Nouvelle commande : Poulet braisé × 2", corps: "Terrasse · Table 4 — à préparer." })
      );
    });

    it("rien pour un article de comptoir, ni quand l'hôtel ne suit pas sa cuisine", async () => {
      prisma.produit.findUnique.mockResolvedValue({ id: "p2", nom: "Bière", actif: true, prix: 3, devise: "USD", typeProduit: "ARTICLE" });
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p2", quantite: 1 } as any, { ...currentUser, cuisineActivee: true });
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Poulet braisé", actif: true, prix: 8, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null });
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 1 } as any, { ...currentUser, cuisineActivee: false });
      await attendre();
      expect(emettre).not.toHaveBeenCalled();
    });

    it("« Prêt » prévient les vendeurs du comptoir qui a commandé (le principal si la ligne n'a pas de point)", async () => {
      prisma.ligneCommande.findUnique.mockResolvedValue({ id: "l1", statut: "EN_PREPARATION" });
      prisma.ligneCommande.update.mockResolvedValue({ id: "l1", statut: "PRET", syncVersion: 3 });
      prisma.ligneCommande.findFirst.mockResolvedValue({
        quantite: 2, pointDeVenteId: null, produit: { nom: "Poulet braisé" },
        sousCompte: { compte: { id: "c1", tableOuNom: "Table 4" } }, hotel: { pointDeVentePrincipalId: "principal" },
      });
      await service.majStatutLigne("l1", { statut: "PRET" } as any, HOTEL_ID);
      await attendre();
      expect(emettre).toHaveBeenCalledWith(
        expect.objectContaining({
          roles: ["CAFETARIA"], pointDeVenteId: "principal", cleDedup: "plat-pret:l1", type: "PLAT_PRET",
          titre: "Plat prêt : Poulet braisé × 2", lien: { ecran: "comptes-ouverts", id: "c1" },
        })
      );
    });

    it("« En préparation » ne prévient personne", async () => {
      prisma.ligneCommande.findUnique.mockResolvedValue({ id: "l1", statut: "EN_ATTENTE" });
      prisma.ligneCommande.update.mockResolvedValue({ id: "l1", statut: "EN_PREPARATION", syncVersion: 2 });
      await service.majStatutLigne("l1", { statut: "EN_PREPARATION" } as any, HOTEL_ID);
      await attendre();
      expect(emettre).not.toHaveBeenCalled();
    });
  });

  describe("fiches techniques (lot 6.3)", () => {
    const compteOuvert = { id: "c1", statut: "OUVERT", tableOuNom: "Table 4", sousComptes: [{ id: "sc1", lignes: [] }] };
    const recette = [{ produitId: "poulet", quantite: 0.25 }, { produitId: "huile", quantite: 0.05 }];
    let mouvementAutomatique: jest.Mock;

    beforeEach(() => {
      mouvementAutomatique = jest.fn().mockResolvedValue(undefined);
      service = new CafeteriaService(prisma, { ...stockService, mouvementAutomatique } as any, { emettre: jest.fn().mockResolvedValue(undefined) } as any);
      prisma.hotel = { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: "principal" }) };
      prisma.pointDeVente = { findMany: jest.fn().mockResolvedValue([{ id: "resto", type: "RESTAURANT", ordre: 2 }]), findFirst: jest.fn().mockResolvedValue(null) };
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteOuvert);
      prisma.ligneCommande.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "l1", ...data }));
    });

    it("un plat commandé retire sa consommation théorique du stock du restaurant (négatif permis)", async () => {
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Poulet braisé", actif: true, prix: 8, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null, recette });
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 2 } as any, currentUser);
      expect(mouvementAutomatique).toHaveBeenCalledTimes(2);
      expect(mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({
        hotelId: HOTEL_ID, produitId: "poulet", pointDeVenteId: "resto", type: "SORTIE_VENTE", quantite: 0.5, autoriserNegatif: true, motif: "Fiche technique : Poulet braisé × 2",
      }));
      expect(mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "huile", quantite: 0.1 }));
    });

    it("sans restaurant, la cuisine est au comptoir principal ; un plat sans fiche ne bouge aucun stock", async () => {
      prisma.pointDeVente.findMany.mockResolvedValue([]);
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Poulet braisé", actif: true, prix: 8, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null, recette });
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 1 } as any, currentUser);
      expect(mouvementAutomatique).toHaveBeenCalledWith(prisma, expect.objectContaining({ produitId: "poulet", pointDeVenteId: null }));
      mouvementAutomatique.mockClear();
      prisma.produit.findUnique.mockResolvedValue({ id: "p2", nom: "Omelette", actif: true, prix: 3, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null, recette: null });
      await service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p2", quantite: 1 } as any, currentUser);
      expect(mouvementAutomatique).not.toHaveBeenCalled();
    });

    it("une panne du stock des matières ne fait jamais échouer la commande", async () => {
      mouvementAutomatique.mockRejectedValue(new Error("réseau"));
      prisma.produit.findUnique.mockResolvedValue({ id: "p1", nom: "Poulet braisé", actif: true, prix: 8, devise: "USD", typeProduit: "PLAT", portionsDisponibles: null, recette });
      await expect(service.ajouterLigne("c1", { sousCompteId: "sc1", produitId: "p1", quantite: 1 } as any, currentUser)).resolves.toMatchObject({ id: "l1" });
    });
  });

  describe("encaisser", () => {
    function compteAvecLignes(lignesParSousCompte: Array<Array<{ devise: string; prixUnitaire: number; quantite: number }>>) {
      return {
        id: "c1",
        statut: "OUVERT",
        tableOuNom: "Table 4",
        sousComptes: lignesParSousCompte.map((lignes, i) => ({ id: `sc${i}`, nom: `P${i}`, payeLe: null, lignes })),
      };
    }

    describe("UNE_PERSONNE (encaissement par consommateur)", () => {
      const dtoPersonne = (sousCompteId: string) => ({ mode: "UNE_PERSONNE", modePaiement: "CASH", sousCompteId }) as any;
      const deuxPersonnes = () =>
        compteAvecLignes([
          [{ devise: "USD", prixUnitaire: 3, quantite: 2 }], // sc0 : 6 $
          [{ devise: "USD", prixUnitaire: 5, quantite: 1 }], // sc1 : 5 $
        ]);

      beforeEach(() => {
        prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve(data));
      });

      it("règle SA part seulement, marque la personne payée et laisse le compte OUVERT pour l'autre", async () => {
        prisma.compteCafeteria.findUnique.mockResolvedValue(deuxPersonnes());
        const [vente] = await service.encaisser("c1", dtoPersonne("sc0"), currentUser);

        expect(vente.montantTotalUSD).toBe(6);
        expect(vente.sousCompteId).toBe("sc0");
        expect(prisma.sousCompte.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: "sc0", hotelId: HOTEL_ID, payeLe: null } })
        );
        expect(prisma.compteCafeteria.updateMany).not.toHaveBeenCalled();
      });

      it("ferme le compte quand la dernière personne règle sa part", async () => {
        const compte = deuxPersonnes();
        compte.sousComptes[0].payeLe = new Date() as any; // sc0 a déjà payé
        prisma.compteCafeteria.findUnique.mockResolvedValue(compte);
        const [vente] = await service.encaisser("c1", dtoPersonne("sc1"), currentUser);

        expect(vente.montantTotalUSD).toBe(5);
        expect(prisma.compteCafeteria.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: "c1", hotelId: HOTEL_ID, statut: "OUVERT" } })
        );
      });

      it("« il paie et il reste » (gardeOuvert) : la part est payée, le compte reste OUVERT même sans rien d'autre à régler", async () => {
        // Table 5 : première commande (6 $) + part « Suite » encore vide
        const compte = compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 2 }], []]);
        prisma.compteCafeteria.findUnique.mockResolvedValue(compte);
        const [vente] = await service.encaisser("c1", { ...dtoPersonne("sc0"), gardeOuvert: true }, currentUser);

        expect(vente.montantTotalUSD).toBe(6);
        expect(prisma.sousCompte.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "sc0", hotelId: HOTEL_ID, payeLe: null } }));
        expect(prisma.compteCafeteria.updateMany).not.toHaveBeenCalled();
      });

      it("sans gardeOuvert, le même encaissement ferme le compte (comportement habituel inchangé)", async () => {
        const compte = compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 2 }], []]);
        prisma.compteCafeteria.findUnique.mockResolvedValue(compte);
        await service.encaisser("c1", dtoPersonne("sc0"), currentUser);
        expect(prisma.compteCafeteria.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1", hotelId: HOTEL_ID, statut: "OUVERT" } }));
      });

      it("refuse une personne déjà payée (409) et un sousCompteId manquant ou inconnu", async () => {
        const compte = deuxPersonnes();
        compte.sousComptes[0].payeLe = new Date() as any;
        prisma.compteCafeteria.findUnique.mockResolvedValue(compte);
        await expect(service.encaisser("c1", dtoPersonne("sc0"), currentUser)).rejects.toThrow(ConflictException);
        await expect(service.encaisser("c1", dtoPersonne("inconnu"), currentUser)).rejects.toThrow(NotFoundException);
        await expect(
          service.encaisser("c1", { mode: "UNE_PERSONNE", modePaiement: "CASH" } as any, currentUser)
        ).rejects.toThrow(BadRequestException);
      });

      it("refuse un double encaissement concurrent de la même personne (compare-and-swap)", async () => {
        prisma.compteCafeteria.findUnique.mockResolvedValue(deuxPersonnes());
        prisma.sousCompte.updateMany.mockResolvedValueOnce({ count: 0 });
        await expect(service.encaisser("c1", dtoPersonne("sc0"), currentUser)).rejects.toThrow(ConflictException);
        expect(prisma.venteCafeteria.create).not.toHaveBeenCalled();
      });

      it("« Tout encaisser » (GROUPE) ne reprend PAS les lignes d'une personne déjà payée", async () => {
        const compte = deuxPersonnes();
        compte.sousComptes[0].payeLe = new Date() as any;
        prisma.compteCafeteria.findUnique.mockResolvedValue(compte);
        const [vente] = await service.encaisser("c1", { mode: "GROUPE", modePaiement: "CASH" } as any, currentUser);
        expect(vente.montantTotalUSD).toBe(5);
        expect(vente.sousCompteId).toBeUndefined();
      });
    });

    describe("vente à crédit (lot 5.1)", () => {
      const client = { nom: "Papa Jean", telephone: "+243 81 234 5678" };
      const table = () => compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 2 }]]);

      beforeEach(() => {
        prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve({ ...data, id: "v1", numeroRecu: "R-1", pointDeVenteId: null }));
        prisma.hotel = { findUnique: jest.fn().mockResolvedValue({ pointDeVentePrincipalId: "pv-1" }) };
        prisma.pointDeVente = { findFirst: jest.fn().mockResolvedValue({ plafondCreditUSD: null, plafondCreditCDF: null }) };
        prisma.clientCredit = { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn().mockResolvedValue({ id: "cl1", nom: "Papa Jean", telephone: "243812345678" }) };
        prisma.creance = { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({}) };
        prisma.compteCafeteria.findUnique.mockResolvedValue(table());
      });

      it("exige le nom et le téléphone du client", async () => {
        await expect(service.encaisser("c1", { mode: "GROUPE", modePaiement: "CREDIT" } as any, currentUser)).rejects.toThrow("Pour un crédit");
        expect(prisma.venteCafeteria.create).not.toHaveBeenCalled();
      });

      it("crée la fiche du client (téléphone en chiffres) et la créance, avec l'identifiant venu de l'appareil", async () => {
        const id = "5b1e6a2e-0c7a-4b8e-9d2f-1a2b3c4d5e6f";
        await service.encaisser("c1", { mode: "GROUPE", modePaiement: "CREDIT", credit: client, creanceId: id } as any, currentUser);
        expect(prisma.clientCredit.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { hotelId_telephone: { hotelId: HOTEL_ID, telephone: "243812345678" } } }));
        expect(prisma.creance.create).toHaveBeenCalledWith({
          data: expect.objectContaining({ id, hotelId: HOTEL_ID, clientId: "cl1", venteId: "v1", montantUSD: 6, accordeeParNom: "Serveur", libelle: "Reçu R-1 — Table 4" }),
        });
      });

      it("refuse au-delà du plafond du comptoir, mais pas pour une vente déjà faite sans connexion", async () => {
        prisma.pointDeVente.findFirst.mockResolvedValue({ plafondCreditUSD: { toString: () => "10" }, plafondCreditCDF: null });
        prisma.clientCredit.findUnique.mockResolvedValue({ id: "cl1" });
        const dette = { statut: "OUVERTE", clientId: "cl1", montantUSD: 5, montantCDF: 0, payeUSD: 0, payeCDF: 0 };
        prisma.creance.findMany.mockResolvedValue([dette]);
        await expect(service.encaisser("c1", { mode: "GROUPE", modePaiement: "CREDIT", credit: client } as any, currentUser)).rejects.toThrow("Plafond de crédit dépassé");
        await service.encaisser("c1", { mode: "GROUPE", modePaiement: "CREDIT", credit: client } as any, currentUser, { horsLigne: true });
        expect(prisma.creance.create).toHaveBeenCalled();
      });
    });

    it("refuse d'ajouter une ligne à une personne qui a déjà réglé sa part", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue({
        id: "c1",
        statut: "OUVERT",
        sousComptes: [{ id: "sc0", nom: "Alex", payeLe: new Date(), lignes: [] }],
      });
      await expect(
        service.ajouterLigne("c1", { sousCompteId: "sc0", produitId: "p1", quantite: 1 } as any, currentUser)
      ).rejects.toThrow(ConflictException);
    });

    it("refuse d'encaisser un compte sans aucune ligne", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(compteAvecLignes([[]]));
      await expect(
        service.encaisser("c1", { mode: "GROUPE", modePaiement: "CASH" } as any, currentUser)
      ).rejects.toThrow(BadRequestException);
    });

    it("exige reservationLieeId pour un règlement FACTURE_CHAMBRE", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 2 }]])
      );
      await expect(
        service.encaisser("c1", { mode: "GROUPE", modePaiement: "FACTURE_CHAMBRE" } as any, currentUser)
      ).rejects.toThrow(BadRequestException);
    });

    it("GROUPE : additionne toutes les lignes de tous les sous-comptes par devise", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([
          [{ devise: "USD", prixUnitaire: 3, quantite: 2 }], // 6 $
          [{ devise: "USD", prixUnitaire: 5, quantite: 1 }], // 5 $
        ])
      );
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve(data));

      const [vente] = await service.encaisser("c1", { mode: "GROUPE", modePaiement: "CASH" } as any, currentUser);

      expect(vente.montantTotalUSD).toBe(11);
      expect(vente.montantTotalCDF).toBe(0);
      expect(vente.createdBy).toBe("u1");
      expect(prisma.compteCafeteria.updateMany).toHaveBeenCalledWith({
        where: { id: "c1", hotelId: HOTEL_ID, statut: "OUVERT" },
        data: expect.objectContaining({ statut: "FERME" }),
      });
    });

    it("rattache chaque ligne réglée à son reçu (retour en stock possible à l'annulation)", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue({
        id: "c1",
        statut: "OUVERT",
        tableOuNom: "Table 4",
        sousComptes: [
          { id: "sc0", nom: "A", payeLe: null, lignes: [{ id: "l1", devise: "USD", prixUnitaire: 3, quantite: 1 }] },
          { id: "sc1", nom: "B", payeLe: null, lignes: [{ id: "l2", devise: "USD", prixUnitaire: 4, quantite: 1 }] },
        ],
      });
      let n = 0;
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "v" + ++n, ...data }));

      await service.encaisser("c1", { mode: "PAR_SOUS_COMPTE", modePaiement: "CASH" } as any, currentUser);
      expect(prisma.ligneCommande.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["l1"] }, hotelId: HOTEL_ID }, data: { venteId: "v1" } });
      expect(prisma.ligneCommande.updateMany).toHaveBeenCalledWith({ where: { id: { in: ["l2"] }, hotelId: HOTEL_ID }, data: { venteId: "v2" } });
    });

    it("PARTAGE_EGAL : toutes les parts partagent un lot, les lignes vont au premier reçu", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 10, quantite: 1 }]])
      );
      let n = 0;
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "v" + ++n, ...data }));
      const ventes = await service.encaisser("c1", { mode: "PARTAGE_EGAL", modePaiement: "CASH", nombrePersonnes: 3 } as any, currentUser);
      const lots = new Set(ventes.map((v: any) => v.lotEncaissement));
      expect(lots.size).toBe(1);
      expect([...lots][0]).toEqual(expect.any(String));
      expect(prisma.ligneCommande.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.ligneCommande.updateMany.mock.calls[0][0].data).toEqual({ venteId: "v1" });
    });

    it("refuse l'encaissement si le compte a déjà été fermé entre-temps (compare-and-swap)", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 1 }]])
      );
      prisma.compteCafeteria.updateMany.mockResolvedValue({ count: 0 });
      await expect(
        service.encaisser("c1", { mode: "GROUPE", modePaiement: "CASH" } as any, currentUser)
      ).rejects.toThrow(ConflictException);
    });

    it("GROUPE : refuse un paiement croisé sur un compte mixte USD/CDF", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([
          [
            { devise: "USD", prixUnitaire: 3, quantite: 1 },
            { devise: "CDF", prixUnitaire: 5000, quantite: 1 },
          ],
        ])
      );
      await expect(
        service.encaisser(
          "c1",
          { mode: "GROUPE", modePaiement: "CASH", deviseRegleeParClient: "USD", montantRegleParClient: 10 } as any,
          currentUser
        )
      ).rejects.toThrow(BadRequestException);
    });

    it("refuse le paiement croisé pour PAR_SOUS_COMPTE ou PARTAGE_EGAL", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 3, quantite: 1 }]])
      );
      await expect(
        service.encaisser(
          "c1",
          {
            mode: "PAR_SOUS_COMPTE",
            modePaiement: "CASH",
            deviseRegleeParClient: "CDF",
            montantRegleParClient: 10000,
          } as any,
          currentUser
        )
      ).rejects.toThrow(BadRequestException);
    });

    it("PAR_SOUS_COMPTE : crée une vente par sous-compte ayant des lignes", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([
          [{ devise: "USD", prixUnitaire: 3, quantite: 2 }], // 6 $
          [], // sous-compte vide, ne doit générer aucune vente
          [{ devise: "USD", prixUnitaire: 4, quantite: 1 }], // 4 $
        ])
      );
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve(data));

      const ventes = await service.encaisser(
        "c1",
        { mode: "PAR_SOUS_COMPTE", modePaiement: "CASH" } as any,
        currentUser
      );

      expect(ventes).toHaveLength(2);
      expect(ventes.map((v: any) => v.montantTotalUSD)).toEqual([6, 4]);
    });

    it("PARTAGE_EGAL : répartit le total en N parts qui se recomposent exactement", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 10, quantite: 1 }]]) // 10 $
      );
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => Promise.resolve(data));

      const ventes = await service.encaisser(
        "c1",
        { mode: "PARTAGE_EGAL", modePaiement: "CASH", nombrePersonnes: 3 } as any,
        currentUser
      );

      expect(ventes).toHaveLength(3);
      const total = ventes.reduce((s: number, v: any) => s + v.montantTotalUSD, 0);
      expect(total).toBeCloseTo(10, 2);
    });

    it("PARTAGE_EGAL numérote chaque vente en se basant sur le dernier numéro réel, pas un compte de lignes", async () => {
      // Régression : simule une séquence déjà trouée (0001, 0003 existent, 0002
      // n'existe plus) — un COUNT() de lignes (2) aurait produit "0003" en
      // premier, entrant en collision avec la vente existante. Le mock de
      // findFirst évolue à chaque création pour simuler le "voit ses propres
      // écritures" d'une vraie transaction Postgres.
      let dernier = "CAF-20260101-0003";
      prisma.venteCafeteria.findFirst.mockImplementation(() => Promise.resolve({ numeroRecu: dernier }));
      prisma.venteCafeteria.create.mockImplementation(({ data }: any) => {
        dernier = data.numeroRecu;
        return Promise.resolve(data);
      });
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 9, quantite: 1 }]])
      );

      const ventes = await service.encaisser(
        "c1",
        { mode: "PARTAGE_EGAL", modePaiement: "CASH", nombrePersonnes: 3 } as any,
        currentUser
      );

      expect(ventes.map((v: any) => v.numeroRecu.slice(-4))).toEqual(["0004", "0005", "0006"]);
    });

    it("PARTAGE_EGAL sans nombrePersonnes est refusé", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(
        compteAvecLignes([[{ devise: "USD", prixUnitaire: 10, quantite: 1 }]])
      );
      await expect(
        service.encaisser("c1", { mode: "PARTAGE_EGAL", modePaiement: "CASH" } as any, currentUser)
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("fermerCompte (terminer la table)", () => {
    const table = (parts: Array<{ payeLe: Date | null; lignes: unknown[] }>, statut = "OUVERT") => ({ id: "c1", statut, tableOuNom: "Table 5", sousComptes: parts.map((p, i) => ({ id: `sc${i}`, nom: `P${i}`, ...p })) });

    it("ferme une table dont une part est payée et où plus rien n'est à régler", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(table([{ payeLe: new Date(), lignes: [{}] }, { payeLe: null, lignes: [] }]));
      await service.fermerCompte("c1", currentUser);
      expect(prisma.compteCafeteria.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "c1", hotelId: HOTEL_ID, statut: "OUVERT" } }));
    });

    it("refuse si rien n'est encaissé (il faut annuler) ou s'il reste des consommations à régler", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(table([{ payeLe: null, lignes: [] }]));
      await expect(service.fermerCompte("c1", currentUser)).rejects.toThrow(ConflictException);
      prisma.compteCafeteria.findUnique.mockResolvedValue(table([{ payeLe: new Date(), lignes: [{}] }, { payeLe: null, lignes: [{}] }]));
      await expect(service.fermerCompte("c1", currentUser)).rejects.toThrow("Il reste des consommations");
      expect(prisma.compteCafeteria.updateMany).not.toHaveBeenCalled();
    });

    it("refuse une fermeture concurrente (compare-and-swap) : le compte vient d'être fermé par un autre poste", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(table([{ payeLe: new Date(), lignes: [{}] }]));
      prisma.compteCafeteria.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.fermerCompte("c1", currentUser)).rejects.toThrow(ConflictException);
    });

    it("refuse un compte déjà fermé ou annulé", async () => {
      prisma.compteCafeteria.findUnique.mockResolvedValue(table([{ payeLe: new Date(), lignes: [] }], "FERME"));
      await expect(service.fermerCompte("c1", currentUser)).rejects.toThrow(ConflictException);
    });
  });

  describe("annulerVente", () => {
    const vente = (over: Record<string, unknown> = {}) => ({
      id: "v1",
      numeroRecu: "CAF-20261015-0001",
      annuleLe: null,
      lotEncaissement: null,
      createdBy: "u-caisse",
      ...over,
    });
    const ligne = (produit: Record<string, unknown>, quantite: number) => ({
      produitId: produit.id,
      quantite,
      produit: { typeProduit: "ARTICLE", portionsDisponibles: null, ...produit },
    });

    it("refuse d'annuler une vente déjà annulée", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue({ id: "v1", annuleLe: new Date() });
      await expect(service.annulerVente("v1", "erreur", HOTEL_ID)).rejects.toThrow(ConflictException);
    });

    it("refuse une annulation concurrente (compare-and-swap) sans toucher au stock", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente());
      prisma.venteCafeteria.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.annulerVente("v1", "erreur", HOTEL_ID)).rejects.toThrow(ConflictException);
      expect(stockService.remettreEnStock).not.toHaveBeenCalled();
    });

    it("remet en stock les articles du reçu (quantités regroupées par produit)", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente());
      prisma.ligneCommande.findMany.mockResolvedValue([
        ligne({ id: "fanta", nom: "Fanta" }, 1),
        ligne({ id: "fanta", nom: "Fanta" }, 1),
        ligne({ id: "sucre", nom: "Sucre" }, 1),
      ]);
      const r = await service.annulerVente("v1", "erreur de caisse", HOTEL_ID);
      expect(prisma.ligneCommande.findMany.mock.calls[0][0].where).toEqual({ hotelId: HOTEL_ID, venteId: "v1" });
      expect(stockService.remettreEnStock).toHaveBeenCalledWith(prisma, {
        hotelId: HOTEL_ID,
        produitId: "fanta",
        quantite: 2,
        motif: "Annulation reçu CAF-20261015-0001",
        createdBy: "u-caisse",
        pointDeVenteId: null,
      });
      expect(r.articlesRemisEnStock).toEqual([
        { nom: "Fanta", quantite: 2 },
        { nom: "Sucre", quantite: 1 },
      ]);
      expect(r.infoStock).toBeNull();
    });

    it("case décochée : le reçu est annulé mais le stock ne bouge pas", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente());
      const r = await service.annulerVente("v1", "consommé", HOTEL_ID, undefined, false);
      expect(prisma.venteCafeteria.updateMany).toHaveBeenCalled();
      expect(prisma.ligneCommande.findMany).not.toHaveBeenCalled();
      expect(stockService.remettreEnStock).not.toHaveBeenCalled();
      expect(r.articlesRemisEnStock).toEqual([]);
    });

    it("un plat à portions retrouve ses portions ; un plat illimité ne change rien", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente());
      prisma.ligneCommande.findMany.mockResolvedValue([
        ligne({ id: "riz", nom: "Riz", typeProduit: "PLAT", portionsDisponibles: 3 }, 2),
        ligne({ id: "soupe", nom: "Soupe", typeProduit: "PLAT", portionsDisponibles: null }, 1),
      ]);
      const r = await service.annulerVente("v1", "erreur", HOTEL_ID);
      expect(prisma.produit.updateMany).toHaveBeenCalledWith({
        where: { id: "riz", hotelId: HOTEL_ID },
        data: { portionsDisponibles: { increment: 2 }, syncVersion: { increment: 1 } },
      });
      expect(prisma.produit.updateMany).toHaveBeenCalledTimes(1);
      expect(stockService.remettreEnStock).not.toHaveBeenCalled();
      expect(r.articlesRemisEnStock).toEqual([{ nom: "Riz", quantite: 2 }]);
    });

    it("reçu d'avant la mise à jour (aucune ligne rattachée) : message pour le faire à la main", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente());
      prisma.ligneCommande.findMany.mockResolvedValue([]);
      const r = await service.annulerVente("v1", "erreur", HOTEL_ID);
      expect(r.infoStock).toMatch(/non rattachés/);
      expect(stockService.remettreEnStock).not.toHaveBeenCalled();
    });

    it("partage égal : rien tant qu'il reste des parts, tout à la dernière part (lignes du premier reçu)", async () => {
      prisma.venteCafeteria.findUnique.mockResolvedValue(vente({ id: "v2", lotEncaissement: "lot-1" }));
      prisma.venteCafeteria.count.mockResolvedValueOnce(1);
      const avant = await service.annulerVente("v2", "erreur", HOTEL_ID);
      expect(avant.infoStock).toMatch(/dernière part/);
      expect(prisma.ligneCommande.findMany).not.toHaveBeenCalled();

      prisma.venteCafeteria.findUnique.mockResolvedValue(vente({ id: "v3", lotEncaissement: "lot-1" }));
      prisma.venteCafeteria.count.mockResolvedValueOnce(0);
      prisma.venteCafeteria.findFirst.mockResolvedValueOnce({ id: "v1" });
      prisma.ligneCommande.findMany.mockResolvedValue([ligne({ id: "fanta", nom: "Fanta" }, 3)]);
      const apres = await service.annulerVente("v3", "erreur", HOTEL_ID);
      expect(prisma.ligneCommande.findMany.mock.calls[0][0].where).toEqual({ hotelId: HOTEL_ID, venteId: "v1" });
      expect(apres.articlesRemisEnStock).toEqual([{ nom: "Fanta", quantite: 3 }]);
    });
  });

  describe("trouverCompteParReference", () => {
    const appelAttendu = (ref: string) => ({
      where: { hotelId: HOTEL_ID, origine: "SITE_PUBLIC", id: { startsWith: ref } },
      include: expect.anything(),
      orderBy: { ouvertLe: "desc" },
      take: 5,
    });

    it("renvoie le compte web ouvert dont l'id commence par la référence (insensible à la casse)", async () => {
      const compte = { id: "e6a5e231-0000", statut: "OUVERT", sousComptes: [] };
      prisma.compteCafeteria.findMany.mockResolvedValue([compte]);
      await expect(service.trouverCompteParReference("  E6A5E231  ", HOTEL_ID)).resolves.toBe(compte);
      expect(prisma.compteCafeteria.findMany).toHaveBeenCalledWith(appelAttendu("e6a5e231"));
    });

    it("rejette une référence qui n'est pas un préfixe hexadécimal", async () => {
      await expect(service.trouverCompteParReference("bonjour!", HOTEL_ID)).rejects.toThrow(BadRequestException);
      await expect(service.trouverCompteParReference("abc", HOTEL_ID)).rejects.toThrow(BadRequestException);
      expect(prisma.compteCafeteria.findMany).not.toHaveBeenCalled();
    });

    it("renvoie 404 si aucune commande web ne correspond", async () => {
      prisma.compteCafeteria.findMany.mockResolvedValue([]);
      await expect(service.trouverCompteParReference("e6a5e231", HOTEL_ID)).rejects.toThrow(NotFoundException);
    });

    it("renvoie 409 si la commande existe mais est déjà clôturée (référence obsolète)", async () => {
      prisma.compteCafeteria.findMany.mockResolvedValue([{ id: "e6a5e231-0000", statut: "FERME" }]);
      await expect(service.trouverCompteParReference("e6a5e231", HOTEL_ID)).rejects.toThrow(ConflictException);
    });

    it("préfère le compte encore ouvert si le préfixe correspond aussi à un compte clôturé", async () => {
      const ouvert = { id: "e6a5e231-1111", statut: "OUVERT", sousComptes: [] };
      prisma.compteCafeteria.findMany.mockResolvedValue([
        { id: "e6a5e231-0000", statut: "FERME" },
        ouvert,
      ]);
      await expect(service.trouverCompteParReference("e6a5e231", HOTEL_ID)).resolves.toBe(ouvert);
    });
  });

  describe("produitsPopulaires", () => {
    it("agrège les lignes de CET hôtel depuis minuit (heure de Lubumbashi, UTC+2) et classe par quantité", async () => {
      prisma.ligneCommande.groupBy.mockResolvedValue([
        { produitId: "p1", _sum: { quantite: "12" } },
        { produitId: "p2", _sum: { quantite: "3.5" } },
      ]);
      // 01/10/2026 23:30 UTC = 02/10 01:30 à Lubumbashi → le « jour » commence le 01/10 à 22:00 UTC.
      const resultat = await service.produitsPopulaires(HOTEL_ID, new Date("2026-10-01T23:30:00Z"));

      expect(resultat).toEqual([{ produitId: "p1", quantite: 12 }, { produitId: "p2", quantite: 3.5 }]);
      const appel = prisma.ligneCommande.groupBy.mock.calls[0][0];
      expect(appel.where).toEqual({ hotelId: HOTEL_ID, createdAt: { gte: new Date("2026-10-01T22:00:00Z") } });
      expect(appel.orderBy).toEqual({ _sum: { quantite: "desc" } });
    });
  });
});
