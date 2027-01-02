import {
  aUneDifference,
  appliquerComptage,
  argentDeLaJournee,
  dansLaJournee,
  MESSAGE_ARGENT_INVALIDE,
  MESSAGE_COMPTAGE_INVALIDE,
  MESSAGE_FERMETURE_AUTRE_POINT,
  MESSAGE_FERMETURE_RESERVEE,
  MESSAGE_MOTIF_DIFFERENCE,
  messageComptesOuverts,
  peutRouvrirFermeture,
  pointageDuJour,
  raisonRefusArgent,
  raisonRefusComptage,
  raisonRefusFermeture,
} from "./fermeture-journee";

const produits = [
  { id: "p", nom: "Primus GF", prix: 2500, devise: "CDF" as const },
  { id: "c", nom: "Coca 33 cl", prix: 1, devise: "USD" as const },
  { id: "x", nom: "Jamais là", prix: 1, devise: "USD" as const },
];

describe("fermeture de journée", () => {
  it("droits : le vendeur ferme SON point ; le comptable et le patron ferment pour lui ; seuls eux rouvrent", () => {
    const poste = { pointDeVenteId: "VIP", pointDeVentePrincipalId: "C" };
    expect(raisonRefusFermeture("CAFETARIA", poste, "VIP")).toBeNull();
    expect(raisonRefusFermeture("CAFETARIA", poste, "C")).toBe(MESSAGE_FERMETURE_AUTRE_POINT);
    expect(raisonRefusFermeture("CAFETARIA", { pointDeVentePrincipalId: "C" }, "C")).toBeNull();
    expect(raisonRefusFermeture("COMPTABLE", {}, "VIP")).toBeNull();
    expect(raisonRefusFermeture("MAGASINIER", {}, "VIP")).toBe(MESSAGE_FERMETURE_RESERVEE);
    expect(peutRouvrirFermeture("COMPTABLE")).toBe(true);
    expect(peutRouvrirFermeture("CAFETARIA")).toBe(false);
  });

  it("pointage : SI déduit du stock final et des mouvements, colonnes de la fiche papier", () => {
    const stock: Record<string, number> = { p: 30, c: 0, x: 0 };
    const lignes = pointageDuJour(produits, (id) => stock[id], [
      { produitId: "p", type: "TRANSFERT", quantite: "24" }, // reçu du magasin
      { produitId: "p", type: "SORTIE_VENTE", quantite: "20" },
      { produitId: "p", type: "RETOUR_VENTE", quantite: "2" }, // reçu annulé
      { produitId: "p", type: "PERTE", quantite: "1", categorie: "CASSE" },
      { produitId: "p", type: "TRANSFERT", quantite: "-3" }, // envoyé au VIP
      { produitId: "c", type: "SORTIE_VENTE", quantite: "4" },
      { produitId: "c", type: "AJUSTEMENT", quantite: "-1" },
    ]);
    expect(lignes.map((l) => l.produitId)).toEqual(["c", "p"]); // « Jamais là » : aucun mouvement, rien en stock
    expect(lignes[1]).toMatchObject({ si: 28, entree: 24, st: 52, vente: 18, envoye: 3, casse: 1, moisie: 0, sfAttendu: 30, valeurVente: 45000 });
    expect(lignes[0]).toMatchObject({ si: 5, entree: 0, vente: 4, ajustement: -1, sfAttendu: 0, valeurVente: 4 });
  });

  it("comptage : moisie et casse déclarées s'ajoutent, le reste de l'écart est un manquant (ou un surplus)", () => {
    const base = pointageDuJour(produits, (id) => ({ p: 30, c: 10, x: 0 })[id] ?? 0, [{ produitId: "p", type: "SORTIE_VENTE", quantite: 5 }]);
    const { lignes, corrections } = appliquerComptage(base, [
      { produitId: "p", compte: 26, moisie: 1, casse: 1 }, // attendu 30 − 2 déclarées = 28 ; compté 26 → 2 manquants
      { produitId: "c", compte: 11 }, // une de plus que prévu
    ]);
    expect(lignes.find((l) => l.produitId === "p")).toMatchObject({ moisie: 1, casse: 1, sfCompte: 26, ecart: -2 });
    expect(lignes.find((l) => l.produitId === "c")).toMatchObject({ sfCompte: 11, ecart: 1 });
    expect(corrections).toEqual([{ produitId: "c", moisie: 0, casse: 0, ecart: 1 }, { produitId: "p", moisie: 1, casse: 1, ecart: -2 }]);
    // Sans comptage saisi : le stock attendu est confirmé, aucune correction.
    expect(appliquerComptage(base, []).corrections).toEqual([]);
    expect(raisonRefusComptage([{ produitId: "p", compte: -1 }])).toBe(MESSAGE_COMPTAGE_INVALIDE);
    expect(raisonRefusComptage([{ produitId: "p", compte: 3, casse: 0 }])).toBeNull();
  });

  it("argent : espèces réellement reçues (paiement croisé, monnaie rendue), mobile money, chambres, manquants ; différence = remis − dû", () => {
    const recus = [
      { modePaiement: "CASH", montantTotalUSD: 0, montantTotalCDF: 10000 },
      // Note de 5 $ payée avec 20 000 FC, monnaie rendue 6 000 FC : 14 000 FC entrés dans la caisse, aucun dollar.
      { modePaiement: "CASH", montantTotalUSD: 5, montantTotalCDF: 0, deviseRegleeParClient: "CDF", montantRegleParClient: 20000, deviseMonnaieRendue: "CDF", montantMonnaieRendue: 6000 },
      { modePaiement: "MOBILE_MONEY", montantTotalUSD: 3, montantTotalCDF: 0 },
      { modePaiement: "FACTURE_CHAMBRE", montantTotalUSD: 0, montantTotalCDF: 7500 },
      { modePaiement: "CASH", montantTotalUSD: 0, montantTotalCDF: 99999, annuleLe: "2026-12-31T10:00:00Z" },
      // Lot 5 : une vente à crédit compte dans les ventes, pas dans l'argent dû.
      { modePaiement: "CREDIT", montantTotalUSD: 0, montantTotalCDF: 4000 },
    ];
    const lignes = [{ ecart: -2, prix: 2500, devise: "CDF" as const }, { ecart: 1, prix: 1, devise: "USD" as const }];
    const a = argentDeLaJournee(recus, lignes, { CDF: 25000, USD: 0 });
    expect(a.nombreRecus).toBe(5);
    expect(a.CDF).toEqual({ ventes: 21500, especes: 24000, mobileMoney: 0, chambres: 7500, credits: 4000, recouvrements: 0, manquants: 5000, du: 29000, especesRemises: 25000, remis: 25000, difference: -4000 });
    expect(a.USD).toMatchObject({ ventes: 8, especes: 0, mobileMoney: 3, manquants: 0, du: 3, remis: 3, difference: 0 });
    expect(aUneDifference(a)).toBe(true);
    expect(raisonRefusArgent(a, { CDF: 25000 })).toBe(MESSAGE_MOTIF_DIFFERENCE);
    expect(raisonRefusArgent(a, { CDF: 25000 }, "Client parti sans payer")).toBeNull();
    expect(raisonRefusArgent(a, { CDF: -1 }, "x")).toBe(MESSAGE_ARGENT_INVALIDE);
  });

  it("journée : ce qui n'est dans aucune fermeture et qui est arrivé après la dernière", () => {
    expect(dansLaJournee({ fermetureId: "f1", createdAt: "2026-12-31T10:00:00Z" }, null)).toBe(false);
    expect(dansLaJournee({ fermetureId: null, createdAt: "2026-12-31T10:00:00Z" }, "2026-12-31T09:00:00Z")).toBe(true);
    expect(dansLaJournee({ fermetureId: null, createdAt: "2026-12-31T08:00:00Z" }, "2026-12-31T09:00:00Z")).toBe(false);
    expect(messageComptesOuverts(["Table 1", "VIP 2"])).toContain("Table 1, VIP 2");
  });
});
