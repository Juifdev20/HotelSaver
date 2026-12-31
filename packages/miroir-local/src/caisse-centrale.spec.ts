import { MESSAGE_CAISSE_RESERVEE, MESSAGE_MOTIF_ECART_VERSEMENT, MESSAGE_VERSEMENT_DEJA_RECU } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 4.1, HORS LIGNE : la caisse reçoit un versement et enregistre une entrée sans connexion — mêmes règles et messages que le serveur. */
const caissier: UtilisateurLocal = { userId: "u-cai", hotelId: "h1", role: "CAISSIER" as any, nom: "Kavira", rolesPresents: ["PATRON", "COMPTABLE", "CAISSIER"] };
const comptable: UtilisateurLocal = { userId: "u-cpt", hotelId: "h1", role: "COMPTABLE" as any, nom: "Cpt", rolesPresents: ["PATRON", "COMPTABLE", "CAISSIER"] };

async function monter(u: UtilisateurLocal = caissier) {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => u, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date("2026-12-31T21:00:00Z") });
  await magasin.ecrire("VersementCaisse", {
    id: "v-1", hotelId: "h1", source: "COMPTOIR", pointDeVenteId: "vip", fermetureId: "f-1", libelle: "Recette VIP", attenduUSD: "0", attenduCDF: "76000",
    recuUSD: null, recuCDF: null, statut: "A_RECEVOIR", historique: [], createdAt: "2026-12-31T20:00:00Z", syncVersion: 1,
  });
  return { ecritures, stockage };
}

describe("caisse centrale, hors ligne", () => {
  it("recevoir avec un écart : motif obligatoire, versement reçu, ordre en file ; pas deux fois", async () => {
    const { ecritures, stockage } = await monter();
    await expect(ecritures.recevoirVersement("v-1", { recuCDF: 71000 })).rejects.toThrow(MESSAGE_MOTIF_ECART_VERSEMENT);
    const v: any = await ecritures.recevoirVersement("v-1", { recuCDF: 71000, motif: "billet déchiré" });
    expect(v).toMatchObject({ statut: "RECU", recuCDF: "71000", motifEcart: "billet déchiré", recuParNom: "Kavira" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ActionVersement");
    expect(op.payload).toEqual({ versementId: "v-1", action: "RECEVOIR", recuUSD: 0, recuCDF: 71000, motif: "billet déchiré" });
    await expect(ecritures.recevoirVersement("v-1", { recuCDF: 71000, motif: "x" })).rejects.toThrow(MESSAGE_VERSEMENT_DEJA_RECU);
    const annule: any = await ecritures.annulerReceptionVersement("v-1", "compté deux fois");
    expect(annule).toMatchObject({ statut: "A_RECEVOIR", recuCDF: null });
    expect(annule.historique.map((h: any) => h.action)).toEqual(["RECU", "RECEPTION_ANNULEE"]);
  });

  it("le comptable ne tient pas la caisse quand l'hôtel a un caissier ; la caisse enregistre une entrée de la réception", async () => {
    const parComptable = await monter(comptable);
    await expect(parComptable.ecritures.recevoirVersement("v-1", { recuCDF: 76000 })).rejects.toThrow(MESSAGE_CAISSE_RESERVEE);
    const { ecritures, stockage } = await monter();
    const v: any = await ecritures.creerVersement({ source: "RECEPTION", libelle: "Logement du 31/12", recuUSD: 120 });
    expect(v).toMatchObject({ statut: "RECU", recuUSD: "120", source: "RECEPTION" });
    expect(stockage.obtenir("VersementCaisse", v.id)).toBeTruthy();
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "VersementCaisse");
    expect(op.payload).toEqual({ source: "RECEPTION", libelle: "Logement du 31/12", recuUSD: 120, recuCDF: 0 });
  });
});
