import {
  MESSAGE_TARIF_ACTIVITE, MESSAGE_TARIF_DOUBLON, MESSAGE_TARIF_MODE, MESSAGE_TARIF_PRIX, MESSAGE_TARIF_DEVISE, MESSAGE_ACOMPTE_POURCENT, MESSAGE_CAPACITE,
  lireTarifs, normaliserTarifs, prixLocation, raisonRefusAcompte, raisonRefusCapacite, raisonRefusTarifs, unitesFacturees, libelleUnites,
} from "./espaces";

const le = (h: string) => new Date(`2027-02-14T${h}:00Z`);
const de = (debut: string, fin: string, invites = 0) => ({ debut: le(debut), fin: le(fin), invites });

describe("location d'espaces (lot 7.1)", () => {
  it("toute tranche commencée est due", () => {
    expect(unitesFacturees("FORFAIT", de("10:00", "23:00"))).toBe(1);
    expect(unitesFacturees("HEURE", de("10:00", "12:10"))).toBe(3);
    expect(unitesFacturees("HEURE", de("10:00", "12:00"))).toBe(2);
    expect(unitesFacturees("HEURE", de("10:00", "10:00"))).toBe(1);
    expect(unitesFacturees("DEMI_JOURNEE", de("08:00", "13:00"))).toBe(2);
    expect(unitesFacturees("DEMI_JOURNEE", de("08:00", "12:00"))).toBe(1);
    expect(unitesFacturees("JOURNEE", { debut: le("18:00"), fin: new Date("2027-02-15T02:00:00Z"), invites: 0 })).toBe(1);
    expect(unitesFacturees("JOURNEE", { debut: le("10:00"), fin: new Date("2027-02-15T12:00:00Z"), invites: 0 })).toBe(2);
    expect(unitesFacturees("INVITE", de("10:00", "12:00", 120))).toBe(120);
    expect(libelleUnites("HEURE", 1)).toBe("1 heure");
    expect(libelleUnites("INVITE", 120)).toBe("120 invités");
  });

  it("prix d'un mariage : salle par invité + options, acompte de 30 %", () => {
    const d = prixLocation(
      { mode: "INVITE", prix: 5, devise: "USD" },
      de("16:00", "23:00", 150),
      [
        { id: "sono", nom: "Sonorisation", prix: 100, devise: "USD", parInvite: false },
        { id: "chaise", nom: "Chaise", prix: 0.5, devise: "USD", parInvite: true },
        { id: "deco", nom: "Décoration", prix: 50_000, devise: "CDF", parInvite: false },
      ],
      30
    );
    expect(d).toMatchObject({ devise: "USD", unites: 150, location: 750, total: 925, acompte: 277.5, solde: 647.5 });
    // La décoration est en CDF : jamais additionnée à un total en USD.
    expect(d.options.map((o) => o.id)).toEqual(["sono", "chaise"]);
  });

  it("en CDF, les montants sont des francs entiers ; sans pourcentage, tout est dû à la réservation", () => {
    const d = prixLocation({ mode: "HEURE", prix: 33_333.33, devise: "CDF" }, de("10:00", "13:00"));
    expect(d).toMatchObject({ location: 100_000, total: 100_000, acompte: 100_000, solde: 0 });
  });

  it("la grille refuse ce qui n'a pas de sens, avec les mêmes messages partout", () => {
    const ok = { typeActiviteId: "mariage", mode: "FORFAIT", prix: 500, devise: "USD" };
    expect(raisonRefusTarifs([ok], ["mariage"])).toBeNull();
    expect(raisonRefusTarifs([{ ...ok, mode: "SEMAINE" }], ["mariage"])).toBe(MESSAGE_TARIF_MODE);
    expect(raisonRefusTarifs([{ ...ok, prix: 0 }], ["mariage"])).toBe(MESSAGE_TARIF_PRIX);
    expect(raisonRefusTarifs([{ ...ok, devise: "EUR" }], ["mariage"])).toBe(MESSAGE_TARIF_DEVISE);
    expect(raisonRefusTarifs([ok], ["reunion"])).toBe(MESSAGE_TARIF_ACTIVITE);
    expect(raisonRefusTarifs([ok, { ...ok, mode: "HEURE" }], ["mariage"])).toBe(MESSAGE_TARIF_DOUBLON);
    expect(normaliserTarifs([{ typeActiviteId: "m", mode: "HEURE", prix: 12.345, devise: "USD" }])).toEqual([{ typeActiviteId: "m", mode: "HEURE", prix: 12.35, devise: "USD" }]);
    expect(lireTarifs([ok, { mode: "X" }, null])).toEqual([ok]);
    expect(lireTarifs("abc")).toEqual([]);
  });

  it("acompte et capacité", () => {
    expect(raisonRefusAcompte(30)).toBeNull();
    expect(raisonRefusAcompte(0)).toBeNull();
    expect(raisonRefusAcompte(100)).toBeNull();
    expect(raisonRefusAcompte(101)).toBe(MESSAGE_ACOMPTE_POURCENT);
    expect(raisonRefusAcompte(12.5)).toBe(MESSAGE_ACOMPTE_POURCENT);
    expect(raisonRefusCapacite(null)).toBeNull();
    expect(raisonRefusCapacite(200)).toBeNull();
    expect(raisonRefusCapacite(0)).toBe(MESSAGE_CAPACITE);
  });
});
