import {
  MESSAGE_TARIF_ACTIVITE, MESSAGE_TARIF_DOUBLON, MESSAGE_TARIF_MODE, MESSAGE_TARIF_PRIX, MESSAGE_TARIF_DEVISE, MESSAGE_ACOMPTE_POURCENT, MESSAGE_CAPACITE,
  MESSAGE_RESERVATION_CLIENT, MESSAGE_RESERVATION_HEURES, MESSAGE_RESERVATION_TROP_LONGUE, MESSAGE_RESERVATION_INVITES, MESSAGE_MOTIF_AJUSTEMENT, MESSAGE_PRIX_AJUSTE,
  MESSAGE_PAIEMENT_ESPACE_MONTANT, MESSAGE_RESERVATION_RIEN_A_PAYER, reservationEnConflit, messageConflit, libellePeriode, raisonRefusReservation,
  raisonRefusAjustement, estBaisseDePrix, etatPaiementEspace, raisonRefusPaiementEspace, libellePaiementEspace,
  lireHeure, periodeDepuisSaisie, jourEtHeureLubumbashi, semaineDe, decalerJour,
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

describe("réservations d'espaces (lot 7.2)", () => {
  const r = (debut: string, fin: string, statut = "RESERVEE", id = "r1") => ({ id, debut: new Date(debut), fin: new Date(fin), statut, clientNom: "Kahindo", activiteNom: "Mariage" });

  it("conflit de calendrier : les périodes qui se touchent ne se gênent pas ; une réservation annulée libère l'espace", () => {
    const p = { debut: new Date("2027-02-14T14:00:00Z"), fin: new Date("2027-02-14T21:00:00Z") };
    expect(reservationEnConflit(p, [r("2027-02-14T08:00:00Z", "2027-02-14T14:00:00Z")])).toBeNull();
    expect(reservationEnConflit(p, [r("2027-02-14T20:00:00Z", "2027-02-15T01:00:00Z")])?.id).toBe("r1");
    expect(reservationEnConflit(p, [r("2027-02-14T20:00:00Z", "2027-02-15T01:00:00Z", "ANNULEE")])).toBeNull();
    expect(reservationEnConflit(p, [r("2027-02-14T20:00:00Z", "2027-02-15T01:00:00Z")], "r1")).toBeNull();
    // Heures de Lubumbashi (UTC+2).
    expect(messageConflit("Salle A", r("2027-02-14T14:00:00Z", "2027-02-14T21:00:00Z"))).toBe("« Salle A » est déjà réservé le 14/02/2027 de 16 h à 23 h (Mariage — Kahindo).");
    expect(libellePeriode(new Date("2027-02-14T16:30:00Z"), new Date("2027-02-15T00:00:00Z"))).toBe("du 14/02/2027 18 h 30 au 15/02/2027 2 h");
  });

  it("demande refusée : sans client, heures à l'envers, trop longue, capacité dépassée", () => {
    const ok = { clientNom: "Kahindo", debut: new Date("2027-02-14T14:00:00Z"), fin: new Date("2027-02-14T21:00:00Z"), invites: 150, capacite: 200, espaceNom: "Salle A" };
    expect(raisonRefusReservation(ok)).toBeNull();
    expect(raisonRefusReservation({ ...ok, clientNom: " " })).toBe(MESSAGE_RESERVATION_CLIENT);
    expect(raisonRefusReservation({ ...ok, fin: ok.debut })).toBe(MESSAGE_RESERVATION_HEURES);
    expect(raisonRefusReservation({ ...ok, fin: new Date("2027-02-22T14:00:00Z") })).toBe(MESSAGE_RESERVATION_TROP_LONGUE);
    expect(raisonRefusReservation({ ...ok, invites: 250 })).toBe("« Salle A » reçoit 200 personnes au plus (250 invités demandés).");
    expect(raisonRefusReservation({ ...ok, invites: 1.5 })).toBe(MESSAGE_RESERVATION_INVITES);
  });

  it("prix convenu : motif obligatoire quand il change ; une baisse se repère", () => {
    expect(raisonRefusAjustement(925, null, null)).toBeNull();
    expect(raisonRefusAjustement(925, 925, null)).toBeNull();
    expect(raisonRefusAjustement(925, 800, "")).toBe(MESSAGE_MOTIF_AJUSTEMENT);
    expect(raisonRefusAjustement(925, 800, "Client fidèle")).toBeNull();
    expect(raisonRefusAjustement(925, -1, "x")).toBe(MESSAGE_PRIX_AJUSTE);
    expect(estBaisseDePrix(925, 800)).toBe(true);
    expect(estBaisseDePrix(925, 1000)).toBe(false);
  });

  it("paiement : acompte, puis solde ; jamais plus que le reste", () => {
    expect(etatPaiementEspace({ total: 1000, acompte: 300, paye: 0, devise: "USD" })).toEqual({ etat: "A_PAYER", reste: 1000, resteAcompte: 300 });
    expect(etatPaiementEspace({ total: 1000, acompte: 300, paye: 300, devise: "USD" })).toEqual({ etat: "ACOMPTE_PAYE", reste: 700, resteAcompte: 0 });
    expect(etatPaiementEspace({ total: 1000, acompte: 300, paye: 1000, devise: "USD" }).etat).toBe("SOLDEE");
    expect(etatPaiementEspace({ total: 0, acompte: 0, paye: 0, devise: "USD" }).etat).toBe("SOLDEE");
    expect(raisonRefusPaiementEspace(300, 700, "USD")).toBeNull();
    expect(raisonRefusPaiementEspace(800, 700, "USD")).toMatch(/Il ne reste que 700 USD/);
    expect(raisonRefusPaiementEspace(0, 700, "USD")).toBe(MESSAGE_PAIEMENT_ESPACE_MONTANT);
    expect(raisonRefusPaiementEspace(10, 0, "USD")).toBe(MESSAGE_RESERVATION_RIEN_A_PAYER);
    expect(libellePaiementEspace({ espaceNom: "Salle A", clientNom: "Kahindo", debut: "2027-02-14T14:00:00Z", fin: "2027-02-14T21:00:00Z" }, false)).toBe("Acompte — Salle A — Kahindo (le 14/02/2027 de 16 h à 23 h)");
  });
});

describe("heures de Lubumbashi (lot 7.2)", () => {
  it("lit les heures comme on les écrit, et une fin avant le début tombe le lendemain", () => {
    expect(lireHeure("16:00")).toEqual({ h: 16, m: 0 });
    expect(lireHeure("16h30")).toEqual({ h: 16, m: 30 });
    expect(lireHeure("9")).toEqual({ h: 9, m: 0 });
    expect(lireHeure("25:00")).toBeNull();
    expect(periodeDepuisSaisie("2027-02-14", "18:00", "2:00")).toEqual({ debut: new Date("2027-02-14T16:00:00Z"), fin: new Date("2027-02-15T00:00:00Z") });
    expect(periodeDepuisSaisie("14/02/2027", "18:00", "23:00")).toBeNull();
    expect(jourEtHeureLubumbashi("2027-02-14T23:30:00Z")).toEqual({ jour: "2027-02-15", heure: "01:30" });
    expect(semaineDe("2027-02-14")).toEqual(["2027-02-08", "2027-02-09", "2027-02-10", "2027-02-11", "2027-02-12", "2027-02-13", "2027-02-14"]);
    expect(decalerJour("2027-02-28", 1)).toBe("2027-03-01");
  });
});
