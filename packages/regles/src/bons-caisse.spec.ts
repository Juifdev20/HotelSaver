import { bonDEntree, bonDeSortie, montantEnLettres, nombreEnLettres, numeroDeBon, raisonRefusListeModes, raisonRefusModePaiement, raisonRefusVisa, MESSAGE_VISA_PROPRE_BON, anneeDuBon } from "./bons-caisse";

describe("bons de caisse (lot 4.3)", () => {
  it("écrit les nombres en lettres (orthographe de 1990)", () => {
    const cas: [number, string][] = [
      [0, "zéro"], [1, "un"], [16, "seize"], [17, "dix-sept"], [21, "vingt-et-un"], [70, "soixante-dix"], [71, "soixante-et-onze"],
      [77, "soixante-dix-sept"], [80, "quatre-vingts"], [81, "quatre-vingt-un"], [91, "quatre-vingt-onze"], [99, "quatre-vingt-dix-neuf"],
      [100, "cent"], [200, "deux-cents"], [201, "deux-cent-un"], [1000, "mille"], [2000, "deux-mille"], [80_000, "quatre-vingt-mille"],
      [200_000, "deux-cent-mille"], [440_500, "quatre-cent-quarante-mille-cinq-cents"], [1_000_000, "un-million"], [2_500_000, "deux-millions-cinq-cent-mille"],
    ];
    for (const [n, attendu] of cas) expect(nombreEnLettres(n)).toBe(attendu);
  });

  it("écrit un montant avec sa devise", () => {
    expect(montantEnLettres(373000, "CDF")).toBe("Trois-cent-soixante-treize-mille francs congolais");
    expect(montantEnLettres(125.5, "USD")).toBe("Cent-vingt-cinq dollars américains et cinquante cents");
    expect(montantEnLettres(1, "USD")).toBe("Un dollar américain");
    expect(montantEnLettres(1_000_000, "CDF")).toBe("Un-million de francs congolais");
  });

  it("numéro, année de Lubumbashi, modes de paiement", () => {
    expect(numeroDeBon("BE", 2027, 42)).toBe("BE-2027-0042");
    expect(anneeDuBon("2026-12-31T23:00:00Z")).toBe(2027);
    expect(raisonRefusModePaiement(undefined, null, null)).toBeNull();
    expect(raisonRefusModePaiement("M-Pesa", "", null)).not.toBeNull();
    expect(raisonRefusModePaiement("M-Pesa", "TX123", null)).toBeNull();
    expect(raisonRefusModePaiement("Wave", "TX1", ["Espèces", "M-Pesa"])).not.toBeNull();
    expect(raisonRefusListeModes(["Espèces", "M-Pesa"])).toBeNull();
    expect(raisonRefusListeModes(["M-Pesa"])).not.toBeNull();
  });

  it("un versement reçu donne un bon d'entrée avec ses trois signatures ; une dépense payée, un bon de sortie", () => {
    const be = bonDEntree({ statut: "RECU", source: "COMPTOIR", libelle: "Recette Salle VIP", numeroBon: "BE-2027-0001", recuLe: "2027-01-01T08:00:00Z", recuCDF: "373000", recuUSD: "0", recuParNom: "Kim", remisParNom: "Vic", createdAt: "2027-01-01T01:00:00Z" })!;
    expect(be).toMatchObject({ genre: "ENTREE", service: "Salle VIP", personne: "Vic", mode: "Espèces", annule: false });
    expect(be.montants).toEqual([{ devise: "CDF", montant: 373000, lettres: "Trois-cent-soixante-treize-mille francs congolais" }]);
    expect(be.signatures.map((s) => s.nom)).toEqual(["Kim", "Vic", null]);
    expect(bonDEntree({ statut: "A_RECEVOIR", source: "COMPTOIR", libelle: "x" })).toBeNull();
    const bs = bonDeSortie({ statut: "PAYEE", departement: "CAFETERIA", motif: "Glace", montant: "15", devise: "USD", creeParNom: "Vic", valideParNom: "Cora", payeeParNom: "Kim", payeeLe: "2027-01-01T10:00:00Z", payeA: "Fournisseur glace", modePaiement: "M-Pesa", referencePaiement: "TX9" })!;
    expect(bs).toMatchObject({ genre: "SORTIE", personne: "Fournisseur glace", reference: "TX9" });
    expect(bs.signatures.map((s) => s.nom)).toEqual(["Kim", "Fournisseur glace", "Cora"]);
  });

  it("viser : le comptable, jamais l'argent qu'il a reçu lui-même", () => {
    const base = { userId: "c", statut: "RECU", rolesPresents: ["PATRON", "COMPTABLE", "CAISSIER"] };
    expect(raisonRefusVisa({ ...base, role: "COMPTABLE", recuParId: "k" })).toBeNull();
    expect(raisonRefusVisa({ ...base, role: "CAISSIER", recuParId: "k" })).not.toBeNull();
    expect(raisonRefusVisa({ ...base, role: "COMPTABLE", recuParId: "c" })).toBe(MESSAGE_VISA_PROPRE_BON);
    expect(raisonRefusVisa({ ...base, role: "COMPTABLE", recuParId: "k", viseParNom: "X" })).not.toBeNull();
  });
});
