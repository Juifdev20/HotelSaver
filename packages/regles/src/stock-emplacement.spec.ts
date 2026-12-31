import { emplacementSepare, emplacementVise, idStockEmplacement, stockDuPrincipal, stockPourEmplacement } from "./index";

describe("stock par emplacement", () => {
  const principal = "pdv-cafeteria";

  it("un vendeur du comptoir principal, le patron ou un ancien profil travaillent sur le principal", () => {
    expect(emplacementSepare({ pointDeVenteId: principal, pointDeVentePrincipalId: principal })).toBeNull();
    expect(emplacementSepare({ pointDeVenteId: null, pointDeVentePrincipalId: principal })).toBeNull();
    expect(emplacementSepare({ pointDeVenteId: "pdv-vip" })).toBeNull();
    expect(emplacementSepare({ pointDeVenteId: "pdv-vip", pointDeVentePrincipalId: principal })).toBe("pdv-vip");
  });

  it("un emplacement demandé l'emporte ; le principal demandé redevient null", () => {
    const patron = { pointDeVenteId: null, pointDeVentePrincipalId: principal };
    expect(emplacementVise("pdv-magasin", patron)).toBe("pdv-magasin");
    expect(emplacementVise(principal, patron)).toBeNull();
    expect(emplacementVise(undefined, { pointDeVenteId: "pdv-vip", pointDeVentePrincipalId: principal })).toBe("pdv-vip");
  });

  it("le principal a le total moins les autres emplacements ; un emplacement sans ligne a 0", () => {
    const lignes = [
      { pointDeVenteId: "pdv-vip", quantite: "12" },
      { pointDeVenteId: "pdv-magasin", quantite: 200.5 },
    ];
    expect(stockDuPrincipal("240.5", lignes)).toBe(28);
    expect(stockPourEmplacement("240.5", lignes, null)).toBe(28);
    expect(stockPourEmplacement("240.5", lignes, "pdv-vip")).toBe(12);
    expect(stockPourEmplacement("240.5", lignes, "pdv-terrasse")).toBe(0);
    expect(stockPourEmplacement("0.3", [{ pointDeVenteId: "a", quantite: "0.1" }], null)).toBe(0.2);
  });

  it("l'identifiant d'une ligne de stock est le même partout", () => {
    expect(idStockEmplacement("p1", "pdv-vip")).toBe("p1:pdv-vip");
  });
});
