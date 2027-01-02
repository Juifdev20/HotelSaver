import { construireRecuPaiementCredit } from "./construire-recu";

const hotel = { nom: "Hôtel Test", adresse: null, telephone: null } as any;
const paiement = {
  id: "p1", hotelId: "h", creanceId: "c1", clientNom: "Papa Jean", pointDeVenteId: "pv", montantUSD: "2", montantCDF: "0", modePaiement: "MOBILE_MONEY",
  referencePaiement: "MP-9", recuParId: "u", recuParNom: "Grace", resteUSD: "4", resteCDF: "0", le: "2027-01-02T10:00:00.000Z", fermetureId: null, createdAt: "2027-01-02T10:00:00.000Z", syncVersion: 1,
} as any;
const creance = { numeroRecu: "R-0007", libelle: "Reçu R-0007", clientTelephone: "243812345678" };

describe("reçu de paiement d'un crédit (lot 5.2)", () => {
  it("montre le payé, le mode, la transaction et le reste", () => {
    const texte = JSON.stringify(construireRecuPaiementCredit(paiement, creance, hotel));
    expect(texte).toContain("Paiement de crédit");
    expect(texte).toContain("R-0007");
    expect(texte).toContain("MP-9");
    expect(texte).toContain("RESTE À PAYER EN USD");
    expect(texte).not.toContain("—");
  });

  it("dit « soldé » quand il ne reste rien", () => {
    expect(JSON.stringify(construireRecuPaiementCredit({ ...paiement, resteUSD: "0" }, creance, hotel))).toContain("CRÉDIT SOLDÉ");
  });
});
