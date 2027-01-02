import { MESSAGE_CLIENT_CREDIT, MESSAGE_CREANCE_FERMEE, MESSAGE_MODE_CREDIT, messagePaiementTropEleve, messagePlafondCredit } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 5.1 : vente à crédit sans connexion — mêmes règles et messages que le serveur, créance visible tout de suite. */
async function monter() {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  const utilisateur: UtilisateurLocal = { userId: "u-vendeur", hotelId: "h1", role: "CAFETARIA", nom: "Grace", pointDeVentePrincipalId: "pv-1" } as UtilisateurLocal;
  const ecritures = new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => utilisateur, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date() });
  await magasin.ecrire("Produit", { id: "p-biere", hotelId: "h1", nom: "Primus", categorie: "Boissons", prix: "3", devise: "USD", typeProduit: "ARTICLE", stockActuel: "50", actif: true, syncVersion: 1 });
  return { ecritures, stockage };
}

async function table(e: Ecritures, nom = "Table 2", quantite = 2) {
  const compte: any = await e.ouvrirCompteCafeteria({ tableOuNom: nom });
  await e.ajouterLigne(compte.id, { sousCompteId: compte.sousComptes[0].id, produitId: "p-biere", quantite });
  return compte;
}

const client = { nom: "Papa Jean", telephone: "+243 81 234 5678" };

describe("vente à crédit, hors ligne", () => {
  it("refuse un crédit sans client ou avec un paiement en autre devise", async () => {
    const { ecritures } = await monter();
    const compte = await table(ecritures);
    await expect(ecritures.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT" })).rejects.toThrow(MESSAGE_CLIENT_CREDIT);
    await expect(ecritures.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT", credit: { nom: "Jo", telephone: "123" } })).rejects.toThrow(MESSAGE_CLIENT_CREDIT);
    await expect(ecritures.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT", credit: client, deviseRegleeParClient: "CDF", montantRegleParClient: 20000 })).rejects.toThrow(MESSAGE_MODE_CREDIT);
  });

  it("crée le reçu CREDIT et la créance locale, et envoie le client et l'identifiant de la créance", async () => {
    const { ecritures, stockage } = await monter();
    const compte = await table(ecritures);
    const [vente]: any[] = await ecritures.encaisserCompte(compte.id, { mode: "GROUPE", modePaiement: "CREDIT", credit: client });
    expect(vente.modePaiement).toBe("CREDIT");
    const [creance] = stockage.lister("Creance");
    expect(creance).toMatchObject({ venteId: vente.id, clientNom: "Papa Jean", clientTelephone: "243812345678", montantUSD: "6", statut: "OUVERTE", accordeeParNom: "Grace" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "VenteCafeteria");
    expect(op.payload).toMatchObject({ modePaiement: "CREDIT", credit: client, creanceId: creance.id });
    expect(op.payload.plafonds).toBeUndefined();
  });

  it("applique le plafond du comptoir à ce que le client doit déjà (retrouvé par téléphone)", async () => {
    const { ecritures } = await monter();
    const plafonds = [{ id: "pv-1", plafondCreditUSD: "10", plafondCreditCDF: null }];
    await ecritures.encaisserCompte((await table(ecritures, "T1", 2)).id, { mode: "GROUPE", modePaiement: "CREDIT", credit: client, plafonds });
    const deuxieme = await table(ecritures, "T2", 2);
    await expect(ecritures.encaisserCompte(deuxieme.id, { mode: "GROUPE", modePaiement: "CREDIT", credit: { nom: "Jean", telephone: "243812345678" }, plafonds })).rejects.toThrow(
      messagePlafondCredit("USD", 10, 6),
    );
    // Un autre client n'est pas gêné par la dette du premier.
    await ecritures.encaisserCompte(deuxieme.id, { mode: "GROUPE", modePaiement: "CREDIT", credit: { nom: "Maman Rose", telephone: "0991112223" }, plafonds });
  });
});

describe("paiement d'un crédit, hors ligne (lot 5.2)", () => {
  it("paiement partiel puis total : la créance se solde, l'argent entre dans la journée du comptoir", async () => {
    const { ecritures, stockage } = await monter();
    const [vente]: any[] = await ecritures.encaisserCompte((await table(ecritures)).id, { mode: "GROUPE", modePaiement: "CREDIT", credit: client });
    const creance: any = stockage.lister("Creance").find((c) => c.venteId === vente.id);
    expect(creance.pointDeVenteId).toBe("pv-1");

    await expect(ecritures.payerCreance(creance.id, { montantUSD: 7, modePaiement: "CASH" })).rejects.toThrow(messagePaiementTropEleve("USD", 6));
    const p: any = await ecritures.payerCreance(creance.id, { montantUSD: 2, modePaiement: "CASH" });
    expect(p).toMatchObject({ creanceId: creance.id, pointDeVenteId: "pv-1", montantUSD: "2", resteUSD: "4", recuParNom: "Grace" });
    expect(stockage.obtenir("Creance", creance.id)).toMatchObject({ payeUSD: "2", statut: "OUVERTE" });
    const op: any = (await stockage.listerFileAttente()).find((o: any) => o.entiteType === "PaiementCreance");
    expect(op.payload).toMatchObject({ creanceId: creance.id, montantUSD: 2, montantCDF: 0, modePaiement: "CASH", id: p.id });

    // Fermeture : le crédit (6 $) ne se remet pas, les 2 $ payés oui.
    const f: any = await ecritures.fermerJournee({ pointDeVenteId: "pv-1", especesUSD: 2 });
    expect(f.argent.USD).toMatchObject({ ventes: 6, credits: 6, recouvrements: 2, du: 2, difference: 0 });

    await ecritures.payerCreance(creance.id, { montantUSD: 4, modePaiement: "MOBILE_MONEY", referencePaiement: "MP-9" });
    expect(stockage.obtenir("Creance", creance.id)).toMatchObject({ payeUSD: "6", statut: "SOLDEE" });
    await expect(ecritures.payerCreance(creance.id, { montantUSD: 1, modePaiement: "CASH" })).rejects.toThrow(MESSAGE_CREANCE_FERMEE);
  });
});
