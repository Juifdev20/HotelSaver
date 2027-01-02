import {
  consommationTheorique, emplacementCuisine, lireRecette, MESSAGE_RECETTE_DOUBLON, MESSAGE_RECETTE_MATIERES, MESSAGE_RECETTE_PLAT, MESSAGE_RECETTE_QUANTITE,
  MESSAGE_RECETTE_TROP_LONGUE, normaliserRecette, raisonRefusRecette,
} from "./fiches-techniques";

describe("fiches techniques (lot 6.3)", () => {
  const produits = [
    { id: "poulet", typeProduit: "MATIERE" },
    { id: "huile", typeProduit: "MATIERE" },
    { id: "biere", typeProduit: "ARTICLE" },
  ];

  it("accepte des matières de l'hôtel avec des quantités positives ; une fiche vide retire la fiche", () => {
    expect(raisonRefusRecette("PLAT", [{ produitId: "poulet", quantite: 0.25 }, { produitId: "huile", quantite: 0.05 }], produits)).toBeNull();
    expect(raisonRefusRecette("ARTICLE", [], produits)).toBeNull();
  });

  it("refuse : pas un plat, un article, une matière inconnue, une quantité nulle, un doublon, trop de lignes", () => {
    expect(raisonRefusRecette("ARTICLE", [{ produitId: "poulet", quantite: 1 }], produits)).toBe(MESSAGE_RECETTE_PLAT);
    expect(raisonRefusRecette("PLAT", [{ produitId: "biere", quantite: 1 }], produits)).toBe(MESSAGE_RECETTE_MATIERES);
    expect(raisonRefusRecette("PLAT", [{ produitId: "autre-hotel", quantite: 1 }], produits)).toBe(MESSAGE_RECETTE_MATIERES);
    expect(raisonRefusRecette("PLAT", [{ produitId: "poulet", quantite: 0 }], produits)).toBe(MESSAGE_RECETTE_QUANTITE);
    expect(raisonRefusRecette("PLAT", [{ produitId: "poulet", quantite: 1 }, { produitId: "poulet", quantite: 2 }], produits)).toBe(MESSAGE_RECETTE_DOUBLON);
    const longue = Array.from({ length: 21 }, (_, i) => ({ produitId: `m${i}`, quantite: 1 }));
    expect(raisonRefusRecette("PLAT", longue, longue.map((l) => ({ id: l.produitId, typeProduit: "MATIERE" })))).toBe(MESSAGE_RECETTE_TROP_LONGUE);
  });

  it("consommation théorique : quantité × fiche, au millième ; fiche vide ou illisible = rien", () => {
    expect(consommationTheorique([{ produitId: "poulet", quantite: "0.25" }], 3)).toEqual([{ produitId: "poulet", quantite: 0.75 }]);
    expect(consommationTheorique([{ produitId: "huile", quantite: 0.0333 }], 3)).toEqual([{ produitId: "huile", quantite: 0.1 }]);
    expect(consommationTheorique(null, 2)).toEqual([]);
    expect(lireRecette([{ produitId: 3 }, { produitId: "x", quantite: -1 }, "n'importe quoi"])).toEqual([]);
    expect(normaliserRecette([])).toBeNull();
    expect(normaliserRecette([{ produitId: "poulet", quantite: 0.2504 }])).toEqual([{ produitId: "poulet", quantite: 0.25 }]);
  });

  it("la cuisine puise au premier restaurant actif ; sans restaurant (ou s'il est le principal), au comptoir principal", () => {
    const points = [
      { id: "bar", type: "COMPTOIR", ordre: 1 },
      { id: "resto-2", type: "RESTAURANT", ordre: 5 },
      { id: "resto-1", type: "RESTAURANT", ordre: 3 },
      { id: "ancien", type: "RESTAURANT", ordre: 0, actif: false },
    ];
    expect(emplacementCuisine(points, "bar")).toBe("resto-1");
    expect(emplacementCuisine([points[0]], "bar")).toBeNull();
    expect(emplacementCuisine([{ id: "resto", type: "RESTAURANT" }], "resto")).toBeNull();
  });
});
