import { MESSAGE_REFERENCE_PAIEMENT, MESSAGE_VISA_PROPRE_BON, MESSAGE_VISA_RESERVE, bonDEntree, bonDeSortie } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 4.3, HORS LIGNE : mode de paiement et n° de transaction, visa du comptable ; le numéro du bon reste « provisoire » (il vient du serveur). */
const presents = ["PATRON", "COMPTABLE", "CAISSIER"];
const organisation = { caisseCentraleActive: true, modesPaiement: ["Espèces", "M-Pesa"] };
const comptable: UtilisateurLocal = { userId: "u-cpt", hotelId: "h1", role: "COMPTABLE" as any, nom: "Cora", rolesPresents: presents, organisation };
const caissier: UtilisateurLocal = { userId: "u-cai", hotelId: "h1", role: "CAISSIER" as any, nom: "Kim", rolesPresents: presents, organisation };

async function monter() {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  let qui = caissier;
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => qui, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date("2027-01-01T10:00:00Z") });
  return { ecritures, stockage, magasin, en: (u: UtilisateurLocal) => (qui = u) };
}

describe("bons de caisse, hors ligne", () => {
  it("entrée par M-Pesa : n° de transaction exigé ; le bon est provisoire ; le comptable vise, jamais le caissier", async () => {
    const { ecritures, stockage, en } = await monter();
    await expect(ecritures.creerVersement({ source: "AUTRE", libelle: "Vente cartons", recuCDF: 50000, modePaiement: "M-Pesa" })).rejects.toThrow(MESSAGE_REFERENCE_PAIEMENT);
    await expect(ecritures.creerVersement({ source: "AUTRE", libelle: "Vente cartons", recuCDF: 50000, modePaiement: "Airtel Money", referencePaiement: "X" })).rejects.toThrow("liste de l'hôtel");
    const v: any = await ecritures.creerVersement({ source: "AUTRE", libelle: "Vente cartons", recuCDF: 50000, modePaiement: "M-Pesa", referencePaiement: "MP-77" });
    expect(v).toMatchObject({ numeroBon: null, modePaiement: "M-Pesa", referencePaiement: "MP-77" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "VersementCaisse");
    expect(op.payload).toMatchObject({ modePaiement: "M-Pesa", referencePaiement: "MP-77" });
    expect(bonDEntree(v)!.montants[0].lettres).toBe("Cinquante-mille francs congolais");

    await expect(ecritures.viserVersement(v.id)).rejects.toThrow(MESSAGE_VISA_RESERVE);
    en(comptable);
    expect(await ecritures.viserVersement(v.id)).toMatchObject({ viseParNom: "Cora" });
    const visa: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ActionVersement");
    expect(visa.payload).toEqual({ versementId: v.id, action: "VISER" });
  });

  it("le comptable qui tient lui-même la caisse ne vise pas son propre bon", async () => {
    const { ecritures, en } = await monter();
    const seul = { ...comptable, rolesPresents: ["PATRON", "COMPTABLE"] };
    en(seul);
    const v: any = await ecritures.creerVersement({ source: "RECEPTION", libelle: "Logement", recuUSD: 30 });
    await expect(ecritures.viserVersement(v.id)).rejects.toThrow(MESSAGE_VISA_PROPRE_BON);
  });

  it("dépense payée : à qui, par quel mode ; le bon de sortie reprend la validation du comptable", async () => {
    const { ecritures, stockage, magasin } = await monter();
    await magasin.ecrire("Depense", {
      id: "d-1", hotelId: "h1", departement: "CAFETERIA", date: "2027-01-01", motif: "Glace", montant: "15", devise: "USD", creeParId: "u-v", creeParNom: "Vic",
      annulee: false, statut: "VALIDEE", valideParNom: "Cora", valideLe: "2027-01-01T09:00:00Z", historique: [], syncVersion: 1,
    } as any);
    const d: any = await ecritures.payerDepense("d-1", { payeA: "Glacier", modePaiement: "M-Pesa", referencePaiement: "MP-1" });
    expect(d).toMatchObject({ statut: "PAYEE", payeA: "Glacier", modePaiement: "M-Pesa" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ActionDepense");
    expect(op.payload).toEqual({ depenseId: "d-1", action: "PAYER", payeA: "Glacier", modePaiement: "M-Pesa", referencePaiement: "MP-1" });
    expect(bonDeSortie(d)!.signatures.map((s) => s.nom)).toEqual(["Kim", "Glacier", "Cora"]);
  });
});
