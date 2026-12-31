import { MESSAGE_DEPENSE_PAS_A_PAYER, MESSAGE_PROPRE_DEMANDE, MESSAGE_SEUIL_PATRON } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 4.2, HORS LIGNE : demande de dépense, validation, paiement ; perte déclarée puis validée — mêmes règles et messages que le serveur. */
const presents = ["PATRON", "COMPTABLE", "CAISSIER", "CAFETARIA"];
const organisation = { caisseCentraleActive: true, seuilApprobationUSD: "100", seuilApprobationCDF: null };
const vendeur: UtilisateurLocal = { userId: "u-ven", hotelId: "h1", role: "CAFETARIA", nom: "Vic", pointDeVenteId: "bar", pointDeVentePrincipalId: "pdv-1", rolesPresents: presents, organisation };
const comptable: UtilisateurLocal = { userId: "u-cpt", hotelId: "h1", role: "COMPTABLE" as any, nom: "Cora", rolesPresents: presents, organisation };
const caissier: UtilisateurLocal = { userId: "u-cai", hotelId: "h1", role: "CAISSIER" as any, nom: "Kim", rolesPresents: presents, organisation };

async function monter() {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  let qui = vendeur;
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => qui, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date("2027-01-01T10:00:00Z") });
  await magasin.ecrire("Produit", { id: "pr-1", hotelId: "h1", nom: "Primus", prix: "2", prixAchat: "1.5", devise: "USD", typeProduit: "ARTICLE", stockActuel: "30", actif: true, syncVersion: 1 });
  await magasin.ecrire("StockEmplacement", { id: "pr-1:bar", hotelId: "h1", produitId: "pr-1", pointDeVenteId: "bar", quantite: "10", syncVersion: 1 });
  return { ecritures, stockage, en: (u: UtilisateurLocal) => (qui = u) };
}

describe("dépenses et pertes validées, hors ligne", () => {
  it("le vendeur demande, le comptable valide (pas au-dessus du seuil), la caisse paie", async () => {
    const { ecritures, stockage, en } = await monter();
    const petite: any = await ecritures.creerDepense({ date: "2027-01-01", motif: "Glace", montant: 20, devise: "USD" });
    const grosse: any = await ecritures.creerDepense({ date: "2027-01-01", motif: "Frigo", montant: 400, devise: "USD" });
    expect(petite).toMatchObject({ statut: "DEMANDEE", departement: "CAFETERIA", pointDeVenteId: "bar" });
    en(comptable);
    await expect(ecritures.validerDepense(grosse.id)).rejects.toThrow(MESSAGE_SEUIL_PATRON);
    en(caissier);
    await expect(ecritures.payerDepense(petite.id)).rejects.toThrow(MESSAGE_DEPENSE_PAS_A_PAYER);
    en(comptable);
    expect(await ecritures.validerDepense(petite.id)).toMatchObject({ statut: "VALIDEE", valideParNom: "Cora" });
    en(caissier);
    expect(await ecritures.payerDepense(petite.id)).toMatchObject({ statut: "PAYEE", payeeParNom: "Kim" });
    const ops = (await stockage.listerFileAttente()).filter((o: any) => o.entiteType === "ActionDepense").map((o: any) => o.payload.action);
    expect(ops).toEqual(["VALIDER", "PAYER"]);
    // Le comptable ne valide pas sa propre demande.
    en(comptable);
    const sienne: any = await ecritures.creerDepense({ date: "2027-01-01", motif: "Papier", montant: 5, devise: "USD", departement: "RECEPTION" });
    await expect(ecritures.validerDepense(sienne.id)).rejects.toThrow(MESSAGE_PROPRE_DEMANDE);
  });

  it("perte : le stock du comptoir ne bouge qu'à la validation", async () => {
    const { ecritures, stockage, en } = await monter();
    const p: any = await ecritures.declarerPerte({ produitId: "pr-1", quantite: 3, categorie: "CASSE", motif: "casier tombé" });
    expect(p).toMatchObject({ statut: "DECLAREE", pointDeVenteId: "bar", valeur: "4.5" });
    expect(stockage.obtenir("StockEmplacement", "pr-1:bar")!.quantite).toBe("10");
    en(comptable);
    expect(await ecritures.validerPerte(p.id)).toMatchObject({ statut: "VALIDEE" });
    expect(Number(stockage.obtenir("StockEmplacement", "pr-1:bar")!.quantite)).toBe(7);
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ActionPerte");
    expect(op.payload).toEqual({ perteId: p.id, action: "VALIDER" });
  });
});
