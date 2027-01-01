import { mouvementsDesVersements } from "./caisse-centrale";
import { sortiesDesDepenses } from "./validations";
import {
  attenduDeLaCaisse,
  ecartCloture,
  jourDeLubumbashi,
  lignesDuTableauFinancier,
  MESSAGE_COMPTE_CLOTURE,
  MESSAGE_MOTIF_ECART_CLOTURE,
  mouvementsDesClotures,
  raisonRefusCloture,
  tableauFinancier,
} from "./cloture-caisse";

const versements = [
  { statut: "RECU", source: "COMPTOIR", pointDeVenteId: "vip", libelle: "Recette Salle VIP", recuLe: "2027-01-01T08:00:00Z", recuCDF: "373000", recuUSD: "0" },
  { statut: "RECU", source: "COMPTOIR", pointDeVenteId: "resto", libelle: "Recette Restaurant", recuLe: "2027-01-01T09:00:00Z", recuCDF: "100000", recuUSD: "20" },
  { statut: "RECU", source: "RECEPTION", libelle: "Logement", recuLe: "2027-01-01T10:00:00Z", recuUSD: "120", recuCDF: "0" },
  { statut: "RECU", source: "ESPACE", libelle: "Salle A mariage", recuLe: "2027-01-02T10:00:00Z", recuUSD: "300", recuCDF: "0" },
  { statut: "A_RECEVOIR", source: "COMPTOIR", pointDeVenteId: "vip", libelle: "Recette Salle VIP", recuLe: null },
];
const depenses = [
  { statut: "PAYEE", departement: "CAFETERIA", pointDeVenteId: "vip", motif: "Glace", montant: "15", devise: "USD", payeeLe: "2027-01-01T11:00:00Z" },
  { statut: "PAYEE", departement: "RECEPTION", motif: "Savon", montant: "23000", devise: "CDF", payeeLe: "2027-01-01T12:00:00Z" },
  { statut: "PAYEE", annulee: true, departement: "RECEPTION", motif: "x", montant: "5", devise: "USD", payeeLe: "2027-01-01T12:00:00Z" },
];
const points = [{ id: "vip", nom: "Salle VIP", type: "COMPTOIR" }, { id: "resto", nom: "Restaurant", type: "RESTAURANT" }];

describe("clôture de la caisse centrale (lot 4.4)", () => {
  it("l'attendu est le solde du livre ; l'écart (motif obligatoire) devient une ligne du livre", () => {
    const mouvements = [...mouvementsDesVersements(versements as any), ...sortiesDesDepenses(depenses as any)];
    const attendu = attenduDeLaCaisse(mouvements, "2027-01-01T20:00:00Z");
    expect(attendu).toEqual({ CDF: 373000 + 100000 - 23000, USD: 20 + 120 - 15 });
    expect(raisonRefusCloture(attendu, { USD: 125, CDF: null })).toBe(MESSAGE_COMPTE_CLOTURE);
    expect(raisonRefusCloture(attendu, { USD: 125, CDF: 440000 })).toBe(MESSAGE_MOTIF_ECART_CLOTURE);
    expect(raisonRefusCloture(attendu, { USD: 125, CDF: 440000 }, "billets manquants")).toBeNull();
    const e = ecartCloture(attendu, { USD: 125, CDF: 440000 });
    expect(e).toEqual({ USD: 0, CDF: -10000 });
    const cl = mouvementsDesClotures([{ jour: "2027-01-01", le: "2027-01-01T20:00:00Z", ecartUSD: 0, ecartCDF: -10000, motif: "billets manquants" }]);
    expect(cl).toHaveLength(1);
    expect(cl[0]).toMatchObject({ sens: "SORTIE", montant: 10000, reference: "Clôture 01/01/2027" });
    // Après la clôture, le livre retombe sur l'argent compté.
    expect(attenduDeLaCaisse([...mouvements, ...cl], "2027-01-01T21:00:00Z")).toEqual({ CDF: 440000, USD: 125 });
    expect(jourDeLubumbashi("2027-01-01T22:30:00Z")).toBe("2027-01-02");
  });

  it("tableau financier : quatre sources, détail par comptoir, dépenses par département, résultat par devise", () => {
    const t = tableauFinancier({ versements, depenses, pointsDeVente: points, du: Date.parse("2027-01-01T00:00:00Z") - 7_200_000, au: Date.parse("2027-01-02T00:00:00Z") - 7_200_000 });
    const e = Object.fromEntries(t.entrees.map((l) => [l.cle, [l.CDF, l.USD]]));
    expect(e).toMatchObject({ COMPTOIRS: [373000, 0], RESTAURANT: [100000, 20], LOGEMENT: [0, 120], ESPACES: [0, 0] });
    expect(t.parPoint.map((l) => l.libelle)).toEqual(["Restaurant", "Salle VIP"]);
    expect(t.sorties).toEqual([
      { cle: "RECEPTION", libelle: "Réception et logement", USD: 0, CDF: 23000 },
      { cle: "PDV:vip", libelle: "Salle VIP", USD: 15, CDF: 0 },
    ]);
    expect(t.resultat).toEqual({ CDF: 450000, USD: 125 });
    const vip = tableauFinancier({ versements, depenses, pointsDeVente: points, du: 0, au: Date.parse("2028-01-01"), pointDeVenteId: "vip" });
    expect(vip.resultat).toEqual({ CDF: 373000, USD: -15 });
    const { lignes, fortes } = lignesDuTableauFinancier(t);
    expect(lignes.at(-1)).toEqual(["Résultat (entrées − dépenses)", 450000, 125]);
    expect(fortes.length).toBeGreaterThan(3);
  });
});
