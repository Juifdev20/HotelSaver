import { feuilleDeFiche, ficheDeFermeture, nomFichierFiche, tableauDesFermetures } from "./fiche-fermeture";

const ligne = (nom: string, devise: "USD" | "CDF", prix: number, x: Partial<Record<string, number>>) => ({
  produitId: nom, nom, prix, devise, si: 0, entree: 0, st: 0, vente: 0, envoye: 0, moisie: 0, casse: 0, autresPertes: 0, ajustement: 0,
  sfAttendu: 0, sfCompte: 0, ecart: 0, valeurVente: 0, ...x,
});
const vide = { ventes: 0, especes: 0, mobileMoney: 0, chambres: 0, manquants: 0, du: 0, especesRemises: 0, remis: 0, difference: 0 };
const fermeture = {
  pointDeVenteId: "V",
  debut: "2026-12-30T16:00:00Z",
  fin: "2026-12-30T23:30:00Z", // 1 h 30 à Lubumbashi le 31 : la fiche reste celle du 30
  statut: "FERMEE",
  fermeeParNom: "Amani",
  lignes: [
    ligne("Primus 72cl", "CDF", 3500, { si: 24, entree: 24, st: 48, vente: 20, casse: 1, sfAttendu: 27, sfCompte: 26, ecart: -1, valeurVente: 70000 }),
    ligne("Coca 33cl", "CDF", 1500, { si: 12, st: 12, vente: 5, moisie: 1, sfAttendu: 6, sfCompte: 6, valeurVente: 7500 }),
  ],
  argent: { USD: vide, CDF: { ...vide, ventes: 77500, especes: 77500, manquants: 3500, du: 81000, especesRemises: 76000, remis: 76000, difference: -5000 }, nombreRecus: 9 },
  motifDifference: "bouteille offerte",
};

describe("fiche de stock journalière (format papier)", () => {
  it("reprend les colonnes du papier, les totaux, et l'argent dû / remis / différence", () => {
    const f = ficheDeFermeture(fermeture, "Hôtel Chicago", "Salle VIP");
    expect(f.colonnes).toEqual(["N°", "Article", "PU", "SI", "Entrée", "ST", "Vente", "Moisie", "Casse", "SF", "Écart", "Valeur (FC)"]);
    expect(f.lignes[0].slice(0, 2)).toEqual([1, "Primus 72cl"]);
    expect(f.lignes[0].slice(3)).toEqual([24, 24, 48, 20, null, 1, 26, -1, 70000]);
    expect(f.total.slice(3)).toEqual([36, 24, 60, 25, 1, 1, 32, -1, 77500]);
    expect(f.devises).toEqual(["CDF"]);
    const parLibelle = Object.fromEntries(f.argent.map((a) => [a.libelle, a.valeurs[0]]));
    expect(parLibelle).toMatchObject({ "Total dû": 81000, "Montant remis": 76000, "Différence": -5000, "Manquants au comptage (prix de vente)": 3500 });
    expect(f.remarques[0]).toContain("bouteille offerte");
    expect(f.entete.find(([k]) => k === "Journée du")![1]).toMatch(/30 décembre 2026/);
  });

  it("une fiche rouverte le dit ; les dollars apparaissent quand ils ont servi", () => {
    const f = ficheDeFermeture(
      { ...fermeture, statut: "ROUVERTE", rouverteParNom: "Comptable", motifReouverture: "oubli", argent: { ...fermeture.argent, USD: { ...vide, ventes: 4, du: 4, remis: 4 } } },
      "H",
      "VIP",
    );
    expect(f.devises).toEqual(["CDF", "USD"]);
    expect(f.colonnes.slice(-2)).toEqual(["Valeur (FC)", "Valeur ($)"]);
    expect(f.remarques.some((r) => r.includes("rouverte") && r.includes("oubli"))).toBe(true);
  });

  it("onglet Excel, tableau d'une période, nom de fichier", () => {
    const onglet = feuilleDeFiche(ficheDeFermeture(fermeture, "H", "Salle VIP"), "Fiche");
    expect(onglet.lignes[0][0]).toContain("Salle VIP");
    expect(onglet.lignesEnGras).toContain(0);
    const t = tableauDesFermetures([fermeture], () => "Salle VIP");
    expect(t.lignes[0]).toEqual(expect.arrayContaining(["Salle VIP", "Amani", "Fermée", 81000, 76000, -5000, 9, "bouteille offerte"]));
    expect(nomFichierFiche("Salle VIP é", fermeture)).toBe("fiche-Salle-VIP-e-2026-12-30.xlsx");
  });
});
