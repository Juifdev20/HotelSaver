import { moyenneDesJoursPasses, suiviEnDirect, totalDuSuivi, ventesParJour } from "./suivi-comptoirs";

// Lubumbashi = UTC+2 : le 31/12 commence le 30/12 à 22 h UTC.
const maintenant = new Date("2026-12-31T10:00:00Z");
const points = [
  { id: "P", nom: "Cafétéria", type: "COMPTOIR" },
  { id: "V", nom: "VIP", type: "COMPTOIR" },
  { id: "M", nom: "Magasin", type: "MAGASIN" },
  { id: "X", nom: "Ancien", type: "COMPTOIR", actif: false },
];
const vente = (createdAt: string, usd: number, cdf: number, extra: Record<string, unknown> = {}) => ({
  createdAt, modePaiement: "CASH", montantTotalUSD: usd, montantTotalCDF: cdf, ...extra,
});

describe("suivi en direct des comptoirs", () => {
  it("chaque point a sa journée en cours ; les ventes sans point vont au principal ; magasin et points désactivés exclus", () => {
    const ventes = [
      vente("2026-12-31T06:00:00Z", 2, 0),
      vente("2026-12-31T07:00:00Z", 0, 5000, { pointDeVenteId: "V", modePaiement: "MOBILE_MONEY" }),
      vente("2026-12-31T08:00:00Z", 0, 9000, { pointDeVenteId: "V", annuleLe: "2026-12-31T08:05:00Z" }),
      vente("2026-12-30T12:00:00Z", 4, 0), // hier : hors de la première journée
    ];
    const s = suiviEnDirect(points, ventes, [], "P", maintenant);
    expect(s.map((x) => x.pointDeVenteId)).toEqual(["P", "V"]);
    expect(s[0].argent.USD.ventes).toBe(2);
    expect(s[0].argent.nombreRecus).toBe(1);
    expect(s[1].argent.CDF).toMatchObject({ ventes: 5000, mobileMoney: 5000, especes: 0 });
    expect(s[1].derniereVente).toBe(new Date("2026-12-31T07:00:00Z").getTime());
    expect(totalDuSuivi(s)).toMatchObject({ USD: 2, CDF: 5000, nombreRecus: 2, especesUSD: 2 });
  });

  it("après une fermeture, la journée repart de sa fin ; les ventes déjà fermées ne comptent plus ; une fermeture rouverte est ignorée", () => {
    const ventes = [
      vente("2026-12-31T05:00:00Z", 3, 0, { pointDeVenteId: "V", fermetureId: "f1" }),
      vente("2026-12-31T09:00:00Z", 1, 0, { pointDeVenteId: "V" }),
    ];
    const fermetures = [
      { pointDeVenteId: "V", fin: "2026-12-31T06:00:00Z", statut: "FERMEE" },
      { pointDeVenteId: "V", fin: "2026-12-31T08:00:00Z", statut: "ROUVERTE" },
    ];
    const v = suiviEnDirect(points, ventes, fermetures, "P", maintenant)[1];
    expect(v.debut).toBe(new Date("2026-12-31T06:00:00Z").getTime());
    expect(v.derniereFermeture).toBe(v.debut);
    expect(v.argent.USD.ventes).toBe(1);
  });

  it("ventes par jour : jours vides à 0, du plus ancien au plus récent, filtre par point, annulés exclus", () => {
    const ventes = [
      vente("2026-12-29T21:30:00Z", 1, 1000), // 29/12 23 h 30 à Lubumbashi
      vente("2026-12-29T22:30:00Z", 2, 0), // 30/12 0 h 30 à Lubumbashi
      vente("2026-12-31T09:00:00Z", 5, 0, { pointDeVenteId: "V" }),
      vente("2026-12-31T09:30:00Z", 7, 0, { annuleLe: "2026-12-31T09:31:00Z" }),
      vente("2026-11-01T09:00:00Z", 50, 0), // hors période
    ];
    const tous = ventesParJour(ventes, 3, "P", null, maintenant);
    expect(tous.map((j) => [j.USD, j.CDF, j.nombreRecus])).toEqual([[1, 1000, 1], [2, 0, 1], [5, 0, 1]]);
    expect(tous[2].debut).toBe(new Date("2026-12-30T22:00:00Z").getTime());
    expect(ventesParJour(ventes, 3, "P", "P", maintenant).map((j) => j.USD)).toEqual([1, 2, 0]);
    expect(moyenneDesJoursPasses(tous, "USD")).toBe(1.5);
    expect(moyenneDesJoursPasses(tous, "CDF")).toBe(500);
  });
});
