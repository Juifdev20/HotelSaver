import {
  ancienneteJours, apresPaiement, creanciers, encoursClient, normaliserTelephone, raisonRefusClientCredit, raisonRefusEncaissementCredit, raisonRefusPaiementCreance, raisonRefusPlafond,
  raisonRefusRolePaiementCreance, resteDu, messagePaiementTropEleve, MESSAGE_CREANCE_FERMEE, MESSAGE_MODE_CREDIT, MESSAGE_MODE_PAIEMENT_CREANCE, MESSAGE_MONTANT_PAIEMENT_CREANCE,
  MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR, MESSAGE_PAIEMENT_CREANCE_ROLE,
  creditEnRetard, MESSAGE_RELANCE_FERMEE, MESSAGE_RELANCE_INVALIDE, MESSAGE_SEUIL_ALERTE_CREDIT, raisonRefusRelance, raisonRefusSeuilAlerteCredit, seuilAlerteCredit, sejoursNonPayes, texteRelance,
} from "./credits";
import { argentDeLaJournee } from "./fermeture-journee";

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

describe("paiement d'un crédit (lot 5.2)", () => {
  const c = { statut: "OUVERTE", montantUSD: "10", montantCDF: "5000", payeUSD: "4", payeCDF: "0" };

  it("refuse un crédit fermé, un mode inconnu, un montant nul ou plus grand que le reste", () => {
    expect(raisonRefusPaiementCreance({ ...c, statut: "SOLDEE" }, { USD: 1 }, "CASH")).toBe(MESSAGE_CREANCE_FERMEE);
    expect(raisonRefusPaiementCreance(c, { USD: 1 }, "CREDIT")).toBe(MESSAGE_MODE_PAIEMENT_CREANCE);
    expect(raisonRefusPaiementCreance(c, {}, "CASH")).toBe(MESSAGE_MONTANT_PAIEMENT_CREANCE);
    expect(raisonRefusPaiementCreance(c, { USD: -1 }, "CASH")).toBe(MESSAGE_MONTANT_PAIEMENT_CREANCE);
    expect(raisonRefusPaiementCreance(c, { USD: 7 }, "CASH")).toBe(messagePaiementTropEleve("USD", 6));
    expect(raisonRefusPaiementCreance(c, { USD: 6, CDF: 5000 }, "MOBILE_MONEY")).toBeNull();
  });

  it("solde la créance quand tout est payé, sinon la laisse ouverte", () => {
    expect(apresPaiement(c, { USD: 2 })).toEqual({ payeUSD: 6, payeCDF: 0, statut: "OUVERTE", soldee: false });
    expect(apresPaiement(c, { USD: 6, CDF: 5000 })).toEqual({ payeUSD: 10, payeCDF: 5000, statut: "SOLDEE", soldee: true });
  });

  it("le paiement se reçoit au comptoir du crédit (le patron partout)", () => {
    expect(raisonRefusRolePaiementCreance("CAFETARIA", { pointDeVenteId: "pv-1" }, "pv-1")).toBeNull();
    expect(raisonRefusRolePaiementCreance("CAFETARIA", { pointDeVenteId: "pv-2" }, "pv-1")).toBe(MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR);
    expect(raisonRefusRolePaiementCreance("CAFETARIA", { pointDeVentePrincipalId: "pv-1" }, "pv-1")).toBeNull();
    expect(raisonRefusRolePaiementCreance("PATRON", {}, "pv-1")).toBeNull();
    expect(raisonRefusRolePaiementCreance("COMPTABLE", {}, "pv-1")).toBe(MESSAGE_PAIEMENT_CREANCE_ROLE);
  });

  it("entre dans l'argent du jour où le client paie, pas dans les ventes", () => {
    const argent = argentDeLaJournee([], [], { CDF: 8000 }, [
      { modePaiement: "CASH", montantUSD: 0, montantCDF: 3000 },
      { modePaiement: "MOBILE_MONEY", montantUSD: 0, montantCDF: 5000 },
    ]);
    expect(argent.CDF).toMatchObject({ ventes: 0, especes: 3000, mobileMoney: 5000, recouvrements: 8000, du: 8000 });
  });
});

describe("ancienneté, relances et séjours non payés (lot 5.3)", () => {
  const maintenant = "2027-01-20T10:00:00.000Z";

  it("seuil : 7 jours par défaut, vide = pas d'alerte ; en retard au-delà", () => {
    expect(seuilAlerteCredit(undefined)).toBe(7);
    expect(seuilAlerteCredit(null)).toBeNull();
    expect(raisonRefusSeuilAlerteCredit(0)).toBe(MESSAGE_SEUIL_ALERTE_CREDIT);
    expect(raisonRefusSeuilAlerteCredit(30)).toBeNull();
    expect(creditEnRetard({ statut: "OUVERTE", createdAt: "2027-01-10T10:00:00.000Z" }, 7, maintenant)).toBe(true);
    expect(creditEnRetard({ statut: "OUVERTE", createdAt: "2027-01-15T10:00:00.000Z" }, 7, maintenant)).toBe(false);
    expect(creditEnRetard({ statut: "SOLDEE", createdAt: "2027-01-01T10:00:00.000Z" }, 7, maintenant)).toBe(false);
    expect(creditEnRetard({ statut: "OUVERTE", createdAt: "2027-01-01T10:00:00.000Z" }, null, maintenant)).toBe(false);
  });

  it("relance : comptoir du crédit seulement pour un vendeur, moyen connu, crédit ouvert", () => {
    const c = { statut: "OUVERTE", pointDeVenteId: "pv-1" };
    expect(raisonRefusRelance("COMPTABLE", {}, c, "APPEL")).toBeNull();
    expect(raisonRefusRelance("CAFETARIA", { pointDeVenteId: "pv-2" }, c, "SMS")).toBe(MESSAGE_PAIEMENT_CREANCE_AUTRE_COMPTOIR);
    expect(raisonRefusRelance("COMPTABLE", {}, c, "PIGEON")).toBe(MESSAGE_RELANCE_INVALIDE);
    expect(raisonRefusRelance("COMPTABLE", {}, { ...c, statut: "SOLDEE" }, "APPEL")).toBe(MESSAGE_RELANCE_FERMEE);
    expect(texteRelance({ nom: "Papa Jean", hotel: "Hôtel Test", du: { USD: 6, CDF: 0 } })).toContain("6 $");
  });

  it("séjour parti sans facture = dû, avec les consommations mises sur la chambre ; facturé ou payé d'avance = rien", () => {
    const base = {
      reservationId: "r1", statut: "TERMINEE", aUneFacture: false, clientNom: "Mme Kasongo", clientTelephone: "0990000000", chambre: "101",
      departLe: "2027-01-18T09:00:00.000Z", prixParNuit: 20, deviseChambre: "USD" as const, dateArrivee: "2027-01-16T12:00:00.000Z", dateDepart: "2027-01-18T10:00:00.000Z",
      acompte: 20, consommations: [{ montantTotalUSD: 0, montantTotalCDF: 5000 }],
    };
    expect(sejoursNonPayes([base], maintenant)).toEqual([
      { reservationId: "r1", nom: "Mme Kasongo", telephone: "0990000000", chambre: "101", du: { USD: 20, CDF: 5000 }, depuis: 2, parti: "2027-01-18T09:00:00.000Z" },
    ]);
    expect(sejoursNonPayes([{ ...base, aUneFacture: true }], maintenant)).toEqual([]);
    expect(sejoursNonPayes([{ ...base, statut: "EN_COURS" }], maintenant)).toEqual([]);
    expect(sejoursNonPayes([{ ...base, acompte: 40, consommations: [] }], maintenant)).toEqual([]);
  });
});
