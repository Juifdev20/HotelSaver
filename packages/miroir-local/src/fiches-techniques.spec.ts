import { MESSAGE_RECETTE_MATIERES, MESSAGE_RECETTE_PLAT } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 6.3 (02/01/2027), HORS LIGNE : fiches techniques — mêmes règles et mêmes messages que le serveur. */
const PRINCIPAL = "pdv-cafeteria";
const RESTO = "pdv-resto";
const patron: UtilisateurLocal = { userId: "u-pat", hotelId: "h1", role: "PATRON", nom: "Patron", pointDeVentePrincipalId: PRINCIPAL, patronPeutOperer: true };

async function monter() {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => patron, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date() });
  await magasin.ecrire("Produit", { id: "m-poulet", hotelId: "h1", nom: "Poulet", categorie: "Viandes", prix: "0", devise: "USD", typeProduit: "MATIERE", unite: "kg", stockActuel: "10", actif: true, syncVersion: 1 });
  await magasin.ecrire("StockEmplacement", { id: `m-poulet:${RESTO}`, hotelId: "h1", produitId: "m-poulet", pointDeVenteId: RESTO, quantite: "10", syncVersion: 1 });
  await magasin.ecrire("Produit", { id: "p-biere", hotelId: "h1", nom: "Primus", categorie: "Boissons", prix: "2", devise: "USD", typeProduit: "ARTICLE", stockActuel: "5", actif: true, syncVersion: 1 });
  return { ecritures, stockage };
}

describe("fiches techniques, hors ligne", () => {
  it("la fiche n'accepte que des matières, et seulement pour un plat", async () => {
    const { ecritures } = await monter();
    const plat: any = await ecritures.creerProduit({ nom: "Poulet braisé", categorie: "Plats", prix: 8, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "m-poulet", quantite: 0.25 }] });
    expect(plat.recette).toEqual([{ produitId: "m-poulet", quantite: 0.25 }]);
    await expect(ecritures.creerProduit({ nom: "Riz", categorie: "Plats", prix: 5, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "p-biere", quantite: 1 }] })).rejects.toThrow(MESSAGE_RECETTE_MATIERES);
    await expect(ecritures.creerProduit({ nom: "Fanta", categorie: "Boissons", prix: 1, devise: "USD", recette: [{ produitId: "m-poulet", quantite: 1 }] })).rejects.toThrow(MESSAGE_RECETTE_PLAT);
    const article: any = await ecritures.modifierProduit(plat.id, { typeProduit: "ARTICLE" });
    expect(article.recette).toBeNull();
  });

  it("chaque plat commandé retire la viande du restaurant ; le compte annulé la rend", async () => {
    const { ecritures, stockage } = await monter();
    const plat: any = await ecritures.creerProduit({ nom: "Poulet braisé", categorie: "Plats", prix: 8, devise: "USD", typeProduit: "PLAT", recette: [{ produitId: "m-poulet", quantite: 0.25 }] });
    const compte: any = await ecritures.ouvrirCompteCafeteria({ tableOuNom: "Table 4" });
    await ecritures.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: plat.id, quantite: 3 }, { cuisine: RESTO });
    expect(stockage.obtenir("StockEmplacement", `m-poulet:${RESTO}`)!.quantite).toBe("9.25");
    expect(stockage.obtenir("Produit", "m-poulet")!.stockActuel).toBe("9.25");
    await ecritures.annulerCompte(compte.id, "erreur de table", { cuisine: RESTO });
    expect(stockage.obtenir("StockEmplacement", `m-poulet:${RESTO}`)!.quantite).toBe("10");
    expect(stockage.obtenir("Produit", "m-poulet")!.stockActuel).toBe("10");
  });
});
