import { MESSAGE_FERMETURE_AUTRE_POINT, MESSAGE_MOTIF_DIFFERENCE } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 3 (31/12/2026), HORS LIGNE : fermer la journée du comptoir VIP sans connexion — mêmes calculs et mêmes messages que le serveur. */
const PRINCIPAL = "pdv-cafeteria";
const VIP = "pdv-vip";
const vendeurVip: UtilisateurLocal = { userId: "u-vip", hotelId: "h1", role: "CAFETARIA", nom: "Grace", pointDeVenteId: VIP, pointDeVentePrincipalId: PRINCIPAL };

async function monter() {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  let maintenant = new Date("2026-12-31T20:00:00Z");
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => vendeurVip, declencher: () => undefined, codePoste: () => "P1", maintenant: () => maintenant });
  // 30 Primus au total, 10 au VIP. Une réception de 10 plus tôt dans la journée (mouvement venu du serveur).
  await magasin.ecrire("Produit", { id: "p", hotelId: "h1", nom: "Primus", categorie: "Boissons", prix: "2500", devise: "CDF", typeProduit: "ARTICLE", stockActuel: "30", actif: true, syncVersion: 1 });
  await magasin.ecrire("StockEmplacement", { id: `p:${VIP}`, hotelId: "h1", produitId: "p", pointDeVenteId: VIP, quantite: "10", syncVersion: 1 });
  await magasin.ecrire("MouvementStock", { id: "m-recu", hotelId: "h1", produitId: "p", type: "TRANSFERT", quantite: "10", pointDeVenteId: VIP, fermetureId: null, createdAt: "2026-12-31T08:00:00Z", syncVersion: 1 });
  // Une vente d'un ancien jour déjà fermé : jamais recomptée.
  await magasin.ecrire("VenteCafeteria", { id: "v-vieux", hotelId: "h1", modePaiement: "CASH", montantTotalUSD: "0", montantTotalCDF: "99999", pointDeVenteId: VIP, fermetureId: "f-0", createdAt: "2026-12-30T20:00:00Z", syncVersion: 1 });
  return { ecritures, stockage, avancer: (iso: string) => (maintenant = new Date(iso)) };
}

describe("fermeture de journée, hors ligne", () => {
  it("vend 4 sans connexion, compte, déclare une casse : fiche, argent, stock corrigé et opération en file", async () => {
    const { ecritures, stockage } = await monter();
    const compte: any = await ecritures.ouvrirCompteCafeteria({ tableOuNom: "VIP 1" });
    await ecritures.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: "p", quantite: 4 });

    // Table encore ouverte : on ne ferme pas.
    await expect(ecritures.fermerJournee({ pointDeVenteId: VIP })).rejects.toThrow("VIP 1");
    await ecritures.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CASH" });
    const recu = stockage.lister("VenteCafeteria").find((v) => v.id !== "v-vieux")!;
    expect(recu.pointDeVenteId).toBe(VIP);

    const journee = ecritures.journeeDuPoint(VIP);
    expect(journee.lignes).toEqual([expect.objectContaining({ produitId: "p", si: 0, entree: 10, st: 10, vente: 4, sfAttendu: 6 })]);
    expect(journee.ventes).toHaveLength(1);

    // Compté 4 + 1 cassée = 5 sur 6 attendues → 1 manquant (2 500 FC) ; 10 000 FC remis → il manque 2 500 FC : motif obligatoire.
    const comptage = { pointDeVenteId: VIP, comptages: [{ produitId: "p", compte: 4, casse: 1 }], especesCDF: 10000 };
    await expect(ecritures.fermerJournee(comptage)).rejects.toThrow(MESSAGE_MOTIF_DIFFERENCE);
    const f: any = await ecritures.fermerJournee({ ...comptage, motif: "Une bouteille offerte au client" });
    expect(f.lignes[0]).toMatchObject({ casse: 1, sfCompte: 4, ecart: -1 });
    expect(f.argent.CDF).toMatchObject({ especes: 10000, manquants: 2500, du: 12500, remis: 10000, difference: -2500 });
    expect(stockage.obtenir("StockEmplacement", `p:${VIP}`)!.quantite).toBe("4");
    expect(stockage.obtenir("Produit", "p")!.stockActuel).toBe("24");
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "FermetureJournee");
    expect(op.payload).toEqual({ pointDeVenteId: VIP, comptages: [{ produitId: "p", compte: 4, casse: 1 }], especesUSD: 0, especesCDF: 10000, motif: "Une bouteille offerte au client" });
  });

  it("après la fermeture, la journée suivante repart de zéro ; un vendeur ne ferme pas un autre point", async () => {
    const { ecritures, avancer } = await monter();
    await expect(ecritures.fermerJournee({ pointDeVenteId: PRINCIPAL })).rejects.toThrow(MESSAGE_FERMETURE_AUTRE_POINT);
    await ecritures.fermerJournee({ pointDeVenteId: VIP });
    avancer("2026-12-31T21:00:00Z");
    const suite = ecritures.journeeDuPoint(VIP);
    expect(suite.ventes).toHaveLength(0);
    expect(suite.lignes).toEqual([expect.objectContaining({ si: 10, entree: 0, vente: 0, sfAttendu: 10 })]);
  });
});
