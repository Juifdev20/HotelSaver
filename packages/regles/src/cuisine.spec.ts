import { provenanceCommande } from "./cuisine";

describe("provenanceCommande (lot 6.1)", () => {
  const points = [
    { id: "a", nom: "Salle VIP", type: "COMPTOIR", principal: true },
    { id: "b", nom: "Terrasse", type: "COMPTOIR" },
    { id: "r", nom: "Restaurant", type: "RESTAURANT" },
    { id: "m", nom: "Magasin", type: "MAGASIN" },
  ];

  it("nomme le comptoir qui a commandé", () => {
    expect(provenanceCommande({ pointDeVenteId: "b" }, points)).toBe("Terrasse");
  });

  it("sans point, c'est le comptoir principal", () => {
    expect(provenanceCommande({ pointDeVenteId: null }, points)).toBe("Salle VIP");
  });

  it("une commande du site le dit, quel que soit le point", () => {
    expect(provenanceCommande({ pointDeVenteId: null, origine: "SITE_PUBLIC" }, points)).toBe("Commande du site");
  });

  it("un petit hôtel (un seul point qui vend) n'affiche rien", () => {
    expect(provenanceCommande({ pointDeVenteId: null }, [points[0], points[3]])).toBeNull();
    expect(provenanceCommande({ pointDeVenteId: "a" }, [points[0], { ...points[1], actif: false }])).toBeNull();
  });
});
