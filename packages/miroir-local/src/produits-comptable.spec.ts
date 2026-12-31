import { MESSAGE_PIECES_PAR_COLIS } from "@hotel-chicago/regles";
import { Ecritures } from "./ecritures";
import { MagasinDocuments } from "./magasin";
import { PersistanceMemoire } from "./persistance-memoire";
import { StockageDocuments } from "./stockage-documents";
import { Vues } from "./vues";
import type { UtilisateurLocal } from "./contexte";

/** Lot 2 (31/12/2026), HORS LIGNE : le comptable fixe les prix comme le patron ; conditionnement contrôlé avec le message du serveur. */
async function ecritures(role: string) {
  const magasin = new MagasinDocuments(new PersistanceMemoire());
  await magasin.ouvrir();
  const stockage = new StockageDocuments(magasin);
  const utilisateur: UtilisateurLocal = { userId: "u1", hotelId: "h1", role, nom: "Kahindo" };
  return { e: new Ecritures({ stockage, vues: new Vues(stockage), utilisateur: () => utilisateur, declencher: () => undefined, codePoste: () => "P1", maintenant: () => new Date() }), stockage };
}

const primus = { nom: "Primus", categorie: "Bières", prix: 1500, devise: "CDF" };

describe("produits hors ligne : comptable et conditionnement", () => {
  it("le comptable crée et modifie un produit ; le magasin et le vendeur ne le peuvent pas", async () => {
    const { e } = await ecritures("COMPTABLE");
    const p = await e.creerProduit({ ...primus, nomColis: " Casier ", piecesParColis: 24 });
    expect(p).toMatchObject({ nomColis: "Casier", piecesParColis: 24 });
    const maj = await e.modifierProduit(p.id, { prix: 2000 });
    expect(maj.prix).toBe("2000");
    for (const role of ["MAGASINIER", "CAFETARIA"]) {
      const autre = await ecritures(role);
      await expect(autre.e.creerProduit(primus)).rejects.toThrow("Votre rôle n'a pas accès à cette fonction.");
    }
  });

  it("refuse un conditionnement impossible ; retirer les pièces efface le nom du colis", async () => {
    const { e } = await ecritures("PATRON");
    await expect(e.creerProduit({ ...primus, nomColis: "Casier", piecesParColis: 1 })).rejects.toThrow(MESSAGE_PIECES_PAR_COLIS);
    const p = await e.creerProduit({ ...primus, nomColis: "Casier", piecesParColis: 24 });
    const maj = await e.modifierProduit(p.id, { piecesParColis: null });
    expect(maj).toMatchObject({ nomColis: null, piecesParColis: null });
  });
});
