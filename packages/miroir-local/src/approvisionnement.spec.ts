import { MESSAGE_ACHAT_DIRECT_AUTRE_POINT, MESSAGE_ACHAT_DIRECT_MATIERES, MESSAGE_LIVRAISON_RESERVEE, MESSAGE_DEMANDE_AUTRE_POINT, MESSAGE_ENVOI_RESERVE, MESSAGE_MOTIF_ECART, MESSAGE_RECEPTION_AUTRE_POINT, MESSAGE_TRANSFERT_DEJA_TRAITE } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import { reecrireReferences } from "./references";
import type { UtilisateurLocal } from "./contexte";

/** Lot 2.3 (31/12/2026), HORS LIGNE : envois, réceptions, demandes et livraisons — mêmes règles et mêmes messages que le serveur. */
const PRINCIPAL = "pdv-cafeteria";
const VIP = "pdv-vip";
const MAGASIN = "pdv-magasin";

const magasinier: UtilisateurLocal = { userId: "u-mag", hotelId: "h1", role: "MAGASINIER", nom: "Jules", pointDeVentePrincipalId: PRINCIPAL };
const vendeurVip: UtilisateurLocal = { userId: "u-vip", hotelId: "h1", role: "CAFETARIA", nom: "Grace", pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL };

async function monter(stockMagasin = "48") {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  let utilisateur = magasinier;
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => utilisateur, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date() });
  // Total 60 : 48 au magasin, donc 12 au comptoir principal.
  await magasin.ecrire("Produit", { id: "p-biere", hotelId: "h1", nom: "Primus", categorie: "Boissons", prix: "2", devise: "USD", typeProduit: "ARTICLE", stockActuel: "60", actif: true, syncVersion: 1 });
  await magasin.ecrire("Produit", { id: "p-plat", hotelId: "h1", nom: "Poulet", categorie: "Plats", prix: "8", devise: "USD", typeProduit: "PLAT", stockActuel: "0", actif: true, syncVersion: 1 });
  await magasin.ecrire("StockEmplacement", { id: `p-biere:${MAGASIN}`, hotelId: "h1", produitId: "p-biere", pointDeVenteId: MAGASIN, quantite: stockMagasin, syncVersion: 1 });
  await magasin.ecrire("Fournisseur", { id: "f-1", hotelId: "h1", nom: "Brasimba", actif: true, syncVersion: 1 });
  return { ecritures, stockage, devenir: (u: UtilisateurLocal) => (utilisateur = u) };
}

const quantite = (stockage: StockageDocuments, id: string) => stockage.obtenir("StockEmplacement", id)?.quantite;

describe("approvisionnement, hors ligne", () => {
  it("le magasin envoie 24 bouteilles au VIP : elles quittent le magasin et le total (en route, comptées nulle part)", async () => {
    const { ecritures, stockage } = await monter();
    const t: any = await ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "p-biere", quantite: 24 }] });
    expect(t).toMatchObject({ statut: "ENVOYE", envoyeParNom: "Jules", lignes: [{ produitId: "p-biere", nom: "Primus", quantiteEnvoyee: 24, quantiteRecue: null }] });
    expect(quantite(stockage, `p-biere:${MAGASIN}`)).toBe("24");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("36");
    const [op]: any[] = await stockage.listerFileAttente();
    expect(op).toMatchObject({ entiteType: "TransfertStock", operation: "CREATE", payload: { sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "p-biere", quantite: 24 }] } });
    expect(op.touche).toEqual(expect.arrayContaining([{ entiteType: "StockEmplacement", id: `p-biere:${MAGASIN}` }, { entiteType: "Produit", id: "p-biere" }]));
  });

  it("refuse plus que le stock du départ, un plat, un vendeur qui envoie", async () => {
    const { ecritures, devenir } = await monter("10");
    await expect(ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "p-biere", quantite: 11 }] })).rejects.toThrow('Stock insuffisant pour "Primus" : 10 en stock, 11 demandé(s).');
    // Le principal n'a que sa part (60 − 10 au magasin = 50), pas le total.
    await expect(ecritures.creerTransfert({ sourceId: PRINCIPAL, destinationId: VIP, lignes: [{ produitId: "p-biere", quantite: 51 }] })).rejects.toThrow("50 en stock");
    await expect(ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "p-plat", quantite: 1 }] })).rejects.toThrow("Les plats n'ont pas de stock");
    devenir(vendeurVip);
    await expect(ecritures.creerTransfert({ sourceId: VIP, destinationId: MAGASIN, lignes: [{ produitId: "p-biere", quantite: 1 }] })).rejects.toThrow(MESSAGE_ENVOI_RESERVE);
  });

  it("le vendeur VIP reçoit : il manque 2 bouteilles → motif obligatoire, puis 22 entrent à SON comptoir", async () => {
    const { ecritures, stockage, devenir } = await monter();
    const t: any = await ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, lignes: [{ produitId: "p-biere", quantite: 24 }] });
    devenir(vendeurVip);
    await expect(ecritures.recevoirTransfert(t.id, { lignes: [{ produitId: "p-biere", quantiteRecue: 22 }] })).rejects.toThrow(MESSAGE_MOTIF_ECART);
    const recu: any = await ecritures.recevoirTransfert(t.id, { lignes: [{ produitId: "p-biere", quantiteRecue: 22 }], motif: "2 cassées" });
    expect(recu).toMatchObject({ statut: "RECU", recuParNom: "Grace", motifEcart: "2 cassées", lignes: [expect.objectContaining({ quantiteRecue: 22 })] });
    expect(quantite(stockage, `p-biere:${VIP}`)).toBe("22");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("58");
    const ordre: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "ActionTransfert");
    expect(ordre.payload).toEqual({ transfertId: t.id, action: "RECEVOIR", lignes: [{ produitId: "p-biere", quantiteRecue: 22 }], motif: "2 cassées" });
    await expect(ecritures.recevoirTransfert(t.id, {})).rejects.toThrow(MESSAGE_TRANSFERT_DEJA_TRAITE);
  });

  it("un autre comptoir ne peut pas confirmer l'envoi", async () => {
    const { ecritures, devenir } = await monter();
    const t: any = await ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: PRINCIPAL, lignes: [{ produitId: "p-biere", quantite: 6 }] });
    devenir(vendeurVip);
    await expect(ecritures.recevoirTransfert(t.id, {})).rejects.toThrow(MESSAGE_RECEPTION_AUTRE_POINT);
  });

  it("demande du VIP servie par un envoi, puis envoi annulé : la marchandise revient et la demande repasse en attente", async () => {
    const { ecritures, stockage, devenir } = await monter();
    devenir(vendeurVip);
    await expect(ecritures.creerDemandeStock({ pointDeVenteId: PRINCIPAL, lignes: [{ produitId: "p-biere", quantite: 4 }] })).rejects.toThrow(MESSAGE_DEMANDE_AUTRE_POINT);
    const d: any = await ecritures.creerDemandeStock({ pointDeVenteId: VIP, lignes: [{ produitId: "p-biere", quantite: 4 }], note: "Pour ce soir" });
    expect(d).toMatchObject({ statut: "EN_ATTENTE", demandeParNom: "Grace", lignes: [{ produitId: "p-biere", nom: "Primus", quantite: 4 }] });
    devenir(magasinier);
    const t: any = await ecritures.creerTransfert({ sourceId: MAGASIN, destinationId: VIP, demandeId: d.id, lignes: [{ produitId: "p-biere", quantite: 4 }] });
    expect(stockage.obtenir("DemandeStock", d.id)).toMatchObject({ statut: "SERVIE", transfertId: t.id, traiteeParNom: "Jules" });
    await ecritures.annulerTransfert(t.id, "Mauvais comptoir");
    expect(stockage.obtenir("TransfertStock", t.id)).toMatchObject({ statut: "ANNULE", motifAnnulation: "Mauvais comptoir" });
    expect(stockage.obtenir("DemandeStock", d.id)).toMatchObject({ statut: "EN_ATTENTE", transfertId: null });
    expect(quantite(stockage, `p-biere:${MAGASIN}`)).toBe("48");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("60");
  });

  it("refuser une demande exige un motif ; le vendeur annule la sienne", async () => {
    const { ecritures, stockage, devenir } = await monter();
    devenir(vendeurVip);
    const d1: any = await ecritures.creerDemandeStock({ pointDeVenteId: VIP, lignes: [{ produitId: "p-biere", quantite: 4 }] });
    const d2: any = await ecritures.creerDemandeStock({ pointDeVenteId: VIP, lignes: [{ produitId: "p-biere", quantite: 2 }] });
    await ecritures.annulerDemandeStock(d2.id);
    devenir(magasinier);
    await expect(ecritures.refuserDemandeStock(d1.id, " ")).rejects.toThrow("Le motif est obligatoire.");
    await ecritures.refuserDemandeStock(d1.id, "Rupture");
    expect(stockage.obtenir("DemandeStock", d1.id)).toMatchObject({ statut: "REFUSEE", motifRefus: "Rupture" });
    expect(stockage.obtenir("DemandeStock", d2.id)).toMatchObject({ statut: "ANNULEE" });
  });

  it("livraison : 10 casiers de 24 entrent au magasin, prix d'achat à la pièce et devise du produit gardés", async () => {
    const { ecritures, stockage } = await monter();
    const l: any = await ecritures.creerLivraison({ fournisseurId: "f-1", pointDeVenteId: MAGASIN, reference: "FAC-12", lignes: [{ produitId: "p-biere", quantite: 240, colis: 10, prixAchatUnitaire: 0.75 }] });
    expect(l).toMatchObject({ statut: "ENREGISTREE", fournisseurNom: "Brasimba", lignes: [{ produitId: "p-biere", quantite: 240, colis: 10, prixAchatUnitaire: "0.75", devise: "USD" }] });
    expect(quantite(stockage, `p-biere:${MAGASIN}`)).toBe("288");
    expect(stockage.obtenir("Produit", "p-biere")!.stockActuel).toBe("300");
    await expect(ecritures.creerLivraison({ fournisseurId: "inconnu", pointDeVenteId: MAGASIN, lignes: [{ produitId: "p-biere", quantite: 1 }] })).rejects.toThrow("Ce fournisseur n'existe pas.");
  });

  it("lot 6.2 — le restaurant achète du poulet (kg) sans connexion, chez lui seulement et des matières seulement", async () => {
    const { ecritures, stockage, devenir } = await monter();
    const RESTO = "pdv-resto";
    await stockage.magasin.ecrire("Produit", { id: "m-poulet", hotelId: "h1", nom: "Poulet", categorie: "Viandes", prix: "0", devise: "USD", typeProduit: "MATIERE", unite: "kg", stockActuel: "0", actif: true, syncVersion: 1 });
    devenir({ userId: "u-cuis", hotelId: "h1", role: "RESTAURANT", nom: "Chef", pointDeVenteId: RESTO, pointDeVentePrincipalId: PRINCIPAL });
    const l: any = await ecritures.creerLivraison({ pointDeVenteId: RESTO, lignes: [{ produitId: "m-poulet", quantite: 12.5, prixAchatUnitaire: 4 }] });
    expect(l).toMatchObject({ statut: "ENREGISTREE", creeParNom: "Chef", lignes: [{ produitId: "m-poulet", quantite: 12.5 }] });
    expect(quantite(stockage, `m-poulet:${RESTO}`)).toBe("12.5");
    await expect(ecritures.creerLivraison({ pointDeVenteId: MAGASIN, lignes: [{ produitId: "m-poulet", quantite: 1 }] })).rejects.toThrow(MESSAGE_ACHAT_DIRECT_AUTRE_POINT);
    await expect(ecritures.creerLivraison({ pointDeVenteId: RESTO, lignes: [{ produitId: "p-biere", quantite: 1 }] })).rejects.toThrow(MESSAGE_ACHAT_DIRECT_MATIERES);
    devenir(vendeurVip);
    await expect(ecritures.creerLivraison({ pointDeVenteId: VIP, lignes: [{ produitId: "m-poulet", quantite: 1 }] })).rejects.toThrow(MESSAGE_LIVRAISON_RESERVEE);
  });

  it("l'identifiant serveur d'un article créé sans connexion remplace aussi celui des lignes", () => {
    expect(reecrireReferences({ lignes: [{ produitId: "local", quantite: 2 }, { produitId: "autre", quantite: 1 }] }, "local", "serveur")).toEqual({
      lignes: [{ produitId: "serveur", quantite: 2 }, { produitId: "autre", quantite: 1 }],
    });
  });
});
