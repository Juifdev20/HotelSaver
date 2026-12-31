import { aFaireMagasin, aReapprovisionner, articlesDormants, filtrerMouvements, repartitionDuStock, valeurDuStock } from "./tableau-magasin";

const points = [
  { id: "C", nom: "Comptoir", type: "COMPTOIR", principal: true },
  { id: "M", nom: "Magasin", type: "MAGASIN", principal: false },
  { id: "V", nom: "VIP", type: "COMPTOIR", principal: false },
];
const produits = [
  { id: "b", nom: "Bière", categorie: "Boissons", stockActuel: "50" },
  { id: "e", nom: "Eau", categorie: "Boissons", stockActuel: "10" },
];
const lignes = [
  { produitId: "b", pointDeVenteId: "M", quantite: "40" },
  { produitId: "b", pointDeVenteId: "V", quantite: "0" },
  { produitId: "e", pointDeVenteId: "V", quantite: "10" },
];

describe("tableau du magasin", () => {
  const rep = repartitionDuStock(points, produits, lignes);

  it("répartit le stock : le principal garde le total moins les autres", () => {
    expect(rep[0]).toEqual({ produitId: "b", nom: "Bière", categorie: "Boissons", total: 50, parEmplacement: [
      { pointDeVenteId: "C", quantite: 10 }, { pointDeVenteId: "M", quantite: 40 }, { pointDeVenteId: "V", quantite: 0 },
    ] });
    expect(rep[1].parEmplacement.map((e) => e.quantite)).toEqual([0, 0, 10]);
  });

  it("valorise le stock par point et au total, sans compter les articles sans prix d'achat dans l'achat", () => {
    const prix = (id: string) => (id === "b" ? { prix: 2, devise: "USD", prixAchat: 1.5 } : { prix: 1000, devise: "CDF", prixAchat: null });
    const v = valeurDuStock(rep, ["C", "M", "V"], prix);
    expect(v.parPoint[1]).toMatchObject({ pointDeVenteId: "M", articles: 1, achat: { USD: 60 }, vente: { USD: 80 }, benefice: { USD: 20 }, sansPrixAchat: 0 });
    expect(v.parPoint[2]).toMatchObject({ articles: 1, achat: {}, vente: { CDF: 10000 }, sansPrixAchat: 1 });
    expect(v.total).toMatchObject({ pointDeVenteId: null, articles: 2, achat: { USD: 75 }, vente: { USD: 100, CDF: 10000 }, sansPrixAchat: 1 });
  });

  it("propose de réapprovisionner un point vide depuis celui qui en a le plus", () => {
    const r = aReapprovisionner(rep, points);
    expect(r).toEqual(expect.arrayContaining([
      { produitId: "b", nom: "Bière", pointDeVenteId: "V", quantite: 0, disponibleA: { pointDeVenteId: "M", quantite: 40 } },
      { produitId: "e", nom: "Eau", pointDeVenteId: "C", quantite: 0, disponibleA: { pointDeVenteId: "V", quantite: 10 } },
    ]));
    expect(r).toHaveLength(2); // jamais vers le magasin
    expect(aReapprovisionner(repartitionDuStock([points[0]], produits, []), [points[0]])).toEqual([]);
  });

  it("liste ce qui attend, plus ancien d'abord, en retard après 24 h", () => {
    const maintenant = new Date("2026-12-31T12:00:00Z");
    const r = aFaireMagasin({
      demandes: [
        { id: "d1", statut: "EN_ATTENTE", createdAt: "2026-12-31T10:00:00Z" },
        { id: "d2", statut: "EN_ATTENTE", createdAt: "2026-12-30T10:00:00Z" },
        { id: "d3", statut: "SERVIE", createdAt: "2026-12-29T10:00:00Z" },
      ],
      transferts: [{ id: "t1", statut: "ENVOYE", createdAt: "2026-12-31T11:00:00Z" }, { id: "t2", statut: "RECU", createdAt: "2026-12-31T11:00:00Z" }],
      livraisons: [{ id: "l1", statut: "ENREGISTREE", createdAt: "2026-12-31T08:00:00Z" }],
    }, maintenant);
    expect(r.demandesEnAttente.map((x) => [x.element.id, x.heures, x.enRetard])).toEqual([["d2", 26, true], ["d1", 2, false]]);
    expect(r.envoisEnRoute.map((x) => x.element.id)).toEqual(["t1"]);
    expect(r.livraisonsAValider).toHaveLength(1);
  });

  it("trouve les articles qui dorment : en stock, sans sortie depuis 30 jours, assez anciens", () => {
    const maintenant = new Date("2026-12-31T00:00:00Z");
    const prods = [
      { id: "a", nom: "Vendu hier", stockActuel: 5, createdAt: "2026-01-01" },
      { id: "b", nom: "Jamais vendu", stockActuel: 5, createdAt: "2026-01-01" },
      { id: "c", nom: "Vendu il y a 2 mois", stockActuel: 5, createdAt: "2026-01-01" },
      { id: "d", nom: "Tout neuf", stockActuel: 5, createdAt: "2026-12-25" },
      { id: "e", nom: "Épuisé", stockActuel: 0, createdAt: "2026-01-01" },
      { id: "f", nom: "Reçu seulement", stockActuel: 5, createdAt: "2026-01-01" },
    ];
    const mvts = [
      { produitId: "a", type: "SORTIE_VENTE", quantite: "1", createdAt: "2026-12-30T00:00:00Z" },
      { produitId: "c", type: "SORTIE_VENTE", quantite: "1", createdAt: "2026-10-31T00:00:00Z" },
      { produitId: "f", type: "TRANSFERT", quantite: "5", createdAt: "2026-12-30T00:00:00Z" },
      { produitId: "f", type: "ENTREE", quantite: "5", createdAt: "2026-12-30T00:00:00Z" },
    ];
    expect(articlesDormants(prods, mvts, maintenant).map((x) => [x.produitId, x.derniereSortie])).toEqual([
      ["b", null], ["f", null], ["c", "2026-10-31T00:00:00.000Z"],
    ]);
  });

  it("filtre les mouvements par article, par point (null = principal) et par période", () => {
    const maintenant = new Date("2026-12-31T00:00:00Z");
    const m = [
      { id: "1", produitId: "b", pointDeVenteId: null, createdAt: "2026-12-30T00:00:00Z" },
      { id: "2", produitId: "b", pointDeVenteId: "M", createdAt: "2026-12-29T00:00:00Z" },
      { id: "3", produitId: "e", pointDeVenteId: "M", createdAt: "2026-11-01T00:00:00Z" },
    ];
    expect(filtrerMouvements(m, {}, maintenant).map((x) => x.id)).toEqual(["1", "2", "3"]);
    expect(filtrerMouvements(m, { pointDeVenteId: "C", principalId: "C" }, maintenant).map((x) => x.id)).toEqual(["1"]);
    expect(filtrerMouvements(m, { pointDeVenteId: "M", jours: 7 }, maintenant).map((x) => x.id)).toEqual(["2"]);
    expect(filtrerMouvements(m, { produitId: "e" }, maintenant).map((x) => x.id)).toEqual(["3"]);
  });
});
