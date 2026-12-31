import { MESSAGE_EMPLACEMENT_VENDEUR } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import { ClientHorsLigne } from "./client-hors-ligne";
import type { UtilisateurLocal } from "./contexte";

/** Lot 2.2 (31/12/2026), HORS LIGNE : stock par emplacement, mêmes règles et mêmes identifiants que le serveur. */
const PRINCIPAL = "pdv-cafeteria";
const VIP = "pdv-vip";

async function monter(utilisateur: UtilisateurLocal, stockVip?: string) {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => utilisateur, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date() });
  await magasin.ecrire("Produit", { id: "p-biere", hotelId: "h1", nom: "Primus", categorie: "Boissons", prix: "2", devise: "USD", typeProduit: "ARTICLE", stockActuel: "30", actif: true, syncVersion: 1 });
  if (stockVip !== undefined) {
    await magasin.ecrire("StockEmplacement", { id: `p-biere:${VIP}`, hotelId: "h1", produitId: "p-biere", pointDeVenteId: VIP, quantite: stockVip, syncVersion: 1 });
  }
  return { ecritures, stockage };
}

const vendeurVip: UtilisateurLocal = { userId: "u-vip", hotelId: "h1", role: "CAFETARIA", nom: "Grace", pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL };
const vendeurPrincipal: UtilisateurLocal = { ...vendeurVip, userId: "u-caf", pointDeVenteId: PRINCIPAL };

describe("stock par emplacement, hors ligne", () => {
  it("le vendeur du comptoir principal vend dans le total, comme avant (aucune ligne d'emplacement)", async () => {
    const { ecritures, stockage } = await monter(vendeurPrincipal);
    const compte: any = await ecritures.ouvrirCompteCafeteria({ tableOuNom: "Table 1" });
    await ecritures.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: "p-biere", quantite: 3 });
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("27");
    expect(stockage.lister("StockEmplacement")).toHaveLength(0);
  });

  it("le vendeur VIP vend dans SON stock : refusé au-delà, même si le total suffit ; le total suit", async () => {
    const { ecritures, stockage } = await monter(vendeurVip, "2");
    const compte: any = await ecritures.ouvrirCompteCafeteria({ tableOuNom: "VIP 1" });
    const sc = compte.sousComptes[0].id;
    await expect(ecritures.ajouterLigne(compte.id, { sousCompteId: sc, produitId: "p-biere", quantite: 3 })).rejects.toThrow('Stock insuffisant pour "Primus" : 2 en stock, 3 demandé(s).');
    const ligne: any = await ecritures.ajouterLigne(compte.id, { sousCompteId: sc, produitId: "p-biere", quantite: 2 });
    expect(stockage.obtenir("StockEmplacement", `p-biere:${VIP}`)!.quantite).toBe("0");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("28");
    expect(stockage.obtenir("LigneCommande", ligne.id)!.pointDeVenteId).toBe(VIP);
    const file = await stockage.listerFileAttente();
    const envoi: any = file.find((o: any) => o.entiteType === "LigneCommande");
    expect(envoi.touche).toEqual(expect.arrayContaining([{ entiteType: "StockEmplacement", id: `p-biere:${VIP}` }, { entiteType: "Produit", id: "p-biere" }]));
  });

  it("annuler le compte rend l'article au comptoir VIP et au total", async () => {
    const { ecritures, stockage } = await monter(vendeurVip, "5");
    const compte: any = await ecritures.ouvrirCompteCafeteria({ tableOuNom: "VIP 2" });
    await ecritures.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: "p-biere", quantite: 4 });
    await ecritures.annulerCompte(compte.id, "Erreur");
    expect(stockage.obtenir("StockEmplacement", `p-biere:${VIP}`)!.quantite).toBe("5");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("30");
  });

  it("une entrée du vendeur VIP crée la ligne de son comptoir ; il ne peut pas viser un autre comptoir", async () => {
    const { ecritures, stockage } = await monter(vendeurVip);
    await ecritures.creerMouvementStock({ produitId: "p-biere", type: "ENTREE", quantite: 6 });
    expect(stockage.obtenir("StockEmplacement", `p-biere:${VIP}`)).toMatchObject({ quantite: "6", pointDeVenteId: VIP, produitId: "p-biere" });
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("36");
    await expect(ecritures.creerMouvementStock({ produitId: "p-biere", type: "ENTREE", quantite: 1, pointDeVenteId: PRINCIPAL })).rejects.toThrow(MESSAGE_EMPLACEMENT_VENDEUR);
  });

  it("la liste des produits du vendeur VIP montre le stock de son comptoir", async () => {
    const { stockage } = await monter(vendeurVip, "4");
    const client = new ClientHorsLigne("http://x", () => null, {
      stockage,
      vues: new Vues(stockage),
      utilisateur: () => vendeurVip,
      declencher: () => undefined,
      codePoste: () => "P1",
      maintenant: () => new Date(),
      amorce: () => true,
    } as any);
    const produits = await client.listerProduits();
    expect(produits[0].stockActuel).toBe("4");
  });

  it("lot 2.4 : la répartition par comptoir se calcule sur l'appareil, sans connexion (points de vente pris dans le cache)", async () => {
    const magasinier: UtilisateurLocal = { userId: "u-mag", hotelId: "h1", role: "MAGASINIER", nom: "Jules", pointDeVentePrincipalId: PRINCIPAL };
    const { stockage } = await monter(magasinier, "12");
    const points = [
      { id: PRINCIPAL, nom: "Cafétéria", type: "COMPTOIR", actif: true, ordre: 0, nombreEmployes: 1, principal: true },
      { id: VIP, nom: "VIP", type: "COMPTOIR", actif: true, ordre: 1, nombreEmployes: 1 },
      { id: "pdv-ferme", nom: "Ancien", type: "COMPTOIR", actif: false, ordre: 2, nombreEmployes: 0 },
    ];
    await stockage.ecrireMeta("cache:pointsDeVente", { valeur: points, le: Date.now() });
    const client = new ClientHorsLigne("http://localhost:0", () => null, {
      stockage, vues: new Vues(stockage), utilisateur: () => magasinier, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date(), amorce: () => true,
    } as any);
    const r = await client.repartitionStock();
    expect(r.pointsDeVente.map((p) => [p.id, p.principal])).toEqual([[PRINCIPAL, true], [VIP, false]]);
    expect(r.produits).toEqual([{ produitId: "p-biere", nom: "Primus", categorie: "Boissons", total: 30, parEmplacement: [{ pointDeVenteId: PRINCIPAL, quantite: 18 }, { pointDeVenteId: VIP, quantite: 12 }] }]);
  });
});
