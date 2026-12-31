import {
  attenduDeLaFermeture, ecartVersement, livreDeCaisse, MESSAGE_MOTIF_ECART_VERSEMENT, MESSAGE_SOURCE_VERSEMENT, MESSAGE_VERSEMENT_VIDE,
  mouvementsDesVersements, peutTenirCaisse, raisonRefusNouveauVersement, raisonRefusReceptionVersement,
} from "./caisse-centrale";

describe("caisse centrale", () => {
  it("qui tient la caisse : le caissier ; sans lui le comptable ; sans eux le patron (qui garde toujours la main)", () => {
    expect(peutTenirCaisse("CAISSIER", ["CAISSIER", "COMPTABLE"])).toBe(true);
    expect(peutTenirCaisse("COMPTABLE", ["CAISSIER", "COMPTABLE"])).toBe(false);
    expect(peutTenirCaisse("COMPTABLE", ["COMPTABLE"])).toBe(true);
    expect(peutTenirCaisse("PATRON", ["CAISSIER"])).toBe(true);
    expect(peutTenirCaisse("CAFETARIA", ["CAFETARIA"])).toBe(false);
  });

  it("recevoir : écart par devise, motif obligatoire seulement s'il y a un écart", () => {
    const attendu = { USD: 10, CDF: 76000 };
    expect(ecartVersement(attendu, { USD: 10, CDF: 71000 })).toEqual({ USD: 0, CDF: -5000 });
    expect(raisonRefusReceptionVersement(attendu, { USD: 10, CDF: 76000 })).toBeNull();
    expect(raisonRefusReceptionVersement(attendu, { USD: 10, CDF: 71000 })).toBe(MESSAGE_MOTIF_ECART_VERSEMENT);
    expect(raisonRefusReceptionVersement(attendu, { USD: 10, CDF: 71000 }, "billet déchiré")).toBeNull();
    expect(raisonRefusReceptionVersement(attendu, { USD: -1, CDF: 0 })).not.toBeNull();
    expect(attenduDeLaFermeture({ USD: { especesRemises: 4.005 }, CDF: { especesRemises: 76000.4 } })).toEqual({ USD: 4.01, CDF: 76000 });
  });

  it("une entrée directe : source autre que comptoir, libellé, au moins un montant", () => {
    expect(raisonRefusNouveauVersement({ source: "COMPTOIR", libelle: "x", recuCDF: 1 })).toBe(MESSAGE_SOURCE_VERSEMENT);
    expect(raisonRefusNouveauVersement({ source: "RECEPTION", libelle: "Logement 31/12", recuCDF: 0 })).toBe(MESSAGE_VERSEMENT_VIDE);
    expect(raisonRefusNouveauVersement({ source: "RECEPTION", libelle: "Logement 31/12", recuUSD: 120 })).toBeNull();
  });

  it("livre par devise : solde à nouveau, solde après chaque ligne, total du jour ; ce qui précède la période donne le solde de départ", () => {
    // 30/12 et 31/12 à Lubumbashi (UTC+2).
    const m = [
      { date: "2026-12-30T08:00:00Z", devise: "CDF" as const, sens: "ENTREE" as const, montant: 100000, libelle: "VIP" },
      { date: "2026-12-30T09:00:00Z", devise: "USD" as const, sens: "ENTREE" as const, montant: 50, libelle: "Logement" },
      { date: "2026-12-30T10:00:00Z", devise: "CDF" as const, sens: "SORTIE" as const, montant: 20000, libelle: "Savon" },
      { date: "2026-12-31T07:00:00Z", devise: "CDF" as const, sens: "ENTREE" as const, montant: 30000, libelle: "Terrasse" },
    ];
    const l = livreDeCaisse(m, "CDF");
    expect(l.lignes.map((x) => [x.genre, x.entree, x.sortie, x.solde])).toEqual([
      ["SOLDE_A_NOUVEAU", null, null, 0],
      ["MOUVEMENT", 100000, null, 100000],
      ["MOUVEMENT", null, 20000, 80000],
      ["TOTAL_DU_JOUR", 100000, 20000, 80000],
      ["SOLDE_A_NOUVEAU", null, null, 80000],
      ["MOUVEMENT", 30000, null, 110000],
      ["TOTAL_DU_JOUR", 30000, 0, 110000],
    ]);
    expect([l.soldeFinal, l.totalEntrees, l.totalSorties]).toEqual([110000, 130000, 20000]);
    const periode = livreDeCaisse(m, "CDF", new Date("2026-12-30T22:00:00Z").getTime());
    expect(periode.lignes[0]).toMatchObject({ genre: "SOLDE_A_NOUVEAU", solde: 80000 });
    expect(livreDeCaisse(m, "USD").soldeFinal).toBe(50);
  });

  it("les versements reçus donnent une entrée par devise ; à recevoir et annulés n'entrent pas", () => {
    const v = [
      { id: "1", statut: "RECU", libelle: "VIP", recuLe: "2026-12-31T07:00:00Z", recuUSD: "4", recuCDF: "76000" },
      { id: "2", statut: "A_RECEVOIR", libelle: "Bar", recuLe: null, recuUSD: null, recuCDF: null },
      { id: "3", statut: "ANNULE", libelle: "Terrasse", recuLe: "2026-12-31T07:00:00Z", recuUSD: "1", recuCDF: "0" },
    ];
    expect(mouvementsDesVersements(v).map((x) => [x.devise, x.montant])).toEqual([["USD", 4], ["CDF", 76000]]);
  });
});
