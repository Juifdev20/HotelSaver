import { ancienneteJours, creanciers, encoursClient, normaliserTelephone, raisonRefusClientCredit, raisonRefusEncaissementCredit, raisonRefusPlafond, resteDu, MESSAGE_MODE_CREDIT } from "./credits";

describe("crédits (lot 5.1)", () => {
  it("client : nom et téléphone obligatoires ; le téléphone se compare en chiffres", () => {
    expect(normaliserTelephone("+243 81-234 56 78")).toBe("243812345678");
    expect(raisonRefusClientCredit({ nom: "Maman Neema", telephone: "081 234 5678" })).toBeNull();
    expect(raisonRefusClientCredit({ nom: "N", telephone: "0812345678" })).not.toBeNull();
    expect(raisonRefusClientCredit({ nom: "Neema", telephone: "081" })).not.toBeNull();
    expect(raisonRefusEncaissementCredit({ mode: "PARTAGE_EGAL" })).toBe(MESSAGE_MODE_CREDIT);
    expect(raisonRefusEncaissementCredit({ mode: "GROUPE" })).toBeNull();
  });

  it("encours, plafond, ancienneté et liste des créanciers", () => {
    const c = [
      { statut: "OUVERTE", clientId: "a", clientNom: "Neema", clientTelephone: "0812345678", montantUSD: "0", montantCDF: "20000", payeCDF: "5000", createdAt: "2026-12-20T10:00:00Z" },
      { statut: "OUVERTE", clientId: "a", clientNom: "Neema", clientTelephone: "0812345678", montantUSD: "5", montantCDF: "0", createdAt: "2026-12-31T10:00:00Z" },
      { statut: "SOLDEE", clientId: "a", clientNom: "Neema", clientTelephone: "0812345678", montantUSD: "9", montantCDF: "0", createdAt: "2026-12-01T10:00:00Z" },
      { statut: "OUVERTE", clientId: "b", clientNom: "Papa Jo", clientTelephone: "0999999999", montantUSD: "0", montantCDF: "3000", createdAt: "2026-12-30T10:00:00Z" },
    ];
    expect(resteDu(c[0])).toEqual({ USD: 0, CDF: 15000 });
    expect(encoursClient(c, "a")).toEqual({ USD: 5, CDF: 15000 });
    expect(raisonRefusPlafond({ USD: 5, CDF: 15000 }, { USD: 0, CDF: 10000 }, { plafondCreditCDF: "20000" })).toMatch(/Plafond de crédit dépassé/);
    expect(raisonRefusPlafond({ USD: 5, CDF: 15000 }, { USD: 0, CDF: 5000 }, { plafondCreditCDF: "20000" })).toBeNull();
    expect(raisonRefusPlafond({ USD: 5, CDF: 15000 }, { USD: 100, CDF: 0 }, { plafondCreditCDF: "20000" })).toBeNull();
    expect(ancienneteJours("2026-12-20T10:00:00Z", "2027-01-01T08:00:00Z")).toBe(12);
    const liste = creanciers(c, "2027-01-01T08:00:00Z");
    expect(liste.map((l) => [l.nom, l.nombre, l.plusAncienne])).toEqual([["Neema", 2, 12], ["Papa Jo", 1, 2]]);
    expect(liste[0].du).toEqual({ USD: 5, CDF: 15000 });
  });
});
