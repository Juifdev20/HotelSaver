import { MESSAGE_CLOTURE_DEJA_FAITE, MESSAGE_MOTIF_ECART_CLOTURE, MESSAGE_CAISSE_RESERVEE } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 4.4, HORS LIGNE : clôture de la caisse — attendu = solde du livre sur l'appareil ; écart → motif ; une seule par jour. */
const presents = ["PATRON", "COMPTABLE", "CAISSIER", "CAFETARIA"];
const caissier: UtilisateurLocal = { userId: "u-cai", hotelId: "h1", role: "CAISSIER" as any, nom: "Kim", rolesPresents: presents };
const vendeur: UtilisateurLocal = { userId: "u-v", hotelId: "h1", role: "CAFETARIA", nom: "Vic", rolesPresents: presents };

describe("clôture de la caisse, hors ligne", () => {
  it("compte, écart avec motif, ligne du livre ; pas deux fois le même jour", async () => {
    const magasin = new MagasinDocuments(new PersistanceMemoire());
    await magasin.ouvrir();
    const stockage = new StockageDocuments(magasin);
    let qui = vendeur;
    const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => qui, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date("2027-01-01T18:00:00Z") });
    await magasin.ecrire("VersementCaisse", { id: "v1", hotelId: "h1", statut: "RECU", source: "COMPTOIR", libelle: "Recette VIP", recuLe: "2027-01-01T08:00:00Z", recuUSD: "0", recuCDF: "373000", historique: [], syncVersion: 1 });
    await magasin.ecrire("Depense", { id: "d1", hotelId: "h1", statut: "PAYEE", annulee: false, departement: "CAFETERIA", motif: "Glace", montant: "23000", devise: "CDF", date: "2027-01-01", payeeLe: "2027-01-01T10:00:00Z", creeParId: "u-v", creeParNom: "Vic", syncVersion: 1 });

    await expect(ecritures.cloturerCaisse({ compteUSD: 0, compteCDF: 350000 })).rejects.toThrow(MESSAGE_CAISSE_RESERVEE);
    qui = caissier;
    await expect(ecritures.cloturerCaisse({ compteUSD: 0, compteCDF: 340000 })).rejects.toThrow(MESSAGE_MOTIF_ECART_CLOTURE);
    const c: any = await ecritures.cloturerCaisse({ compteUSD: 0, compteCDF: 340000, motif: "billet faux" });
    expect(c).toMatchObject({ jour: "2027-01-01", attenduCDF: "350000", ecartCDF: "-10000", motif: "billet faux", clotureParNom: "Kim" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ClotureCaisse");
    expect(op.payload).toEqual({ compteUSD: 0, compteCDF: 340000, le: "2027-01-01T18:00:00.000Z", motif: "billet faux" });
    await expect(ecritures.cloturerCaisse({ compteUSD: 0, compteCDF: 340000 })).rejects.toThrow(MESSAGE_CLOTURE_DEJA_FAITE);
  });
});
