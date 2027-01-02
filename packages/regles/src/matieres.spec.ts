import { MESSAGE_LIVRAISON_RESERVEE } from "./approvisionnement";
import {
  estVendable, libelleQuantite, MESSAGE_ACHAT_DIRECT_AUTRE_POINT, MESSAGE_ACHAT_DIRECT_MATIERES, MESSAGE_PRIX_POSITIF, MESSAGE_UNITE_INVALIDE,
  peutEnregistrerAchat, raisonRefusLivraison, raisonRefusPrixProduit, raisonRefusUnite,
} from "./matieres";

describe("matières premières (lot 6.2)", () => {
  it("une matière ne se vend pas ; un article et un plat, si", () => {
    expect(estVendable({ typeProduit: "MATIERE" })).toBe(false);
    expect(estVendable({ typeProduit: "ARTICLE" })).toBe(true);
    expect(estVendable({ typeProduit: "PLAT" })).toBe(true);
  });

  it("unités : liste fermée, vide accepté (à la pièce)", () => {
    expect(raisonRefusUnite("kg")).toBeNull();
    expect(raisonRefusUnite(null)).toBeNull();
    expect(raisonRefusUnite("tonne")).toBe(MESSAGE_UNITE_INVALIDE);
  });

  it("prix : 0 seulement pour une matière, jamais négatif", () => {
    expect(raisonRefusPrixProduit("MATIERE", 0)).toBeNull();
    expect(raisonRefusPrixProduit("ARTICLE", 0)).toBe(MESSAGE_PRIX_POSITIF);
    expect(raisonRefusPrixProduit(undefined, 3)).toBeNull();
    expect(raisonRefusPrixProduit("MATIERE", -1)).toBe(MESSAGE_PRIX_POSITIF);
  });

  describe("raisonRefusLivraison", () => {
    const resto = { pointDeVenteId: "resto", pointDeVentePrincipalId: "bar" };
    it("le magasin, le comptable et le patron enregistrent partout, tous articles", () => {
      expect(raisonRefusLivraison("MAGASINIER", {}, "bar", [{ typeProduit: "ARTICLE" }])).toBeNull();
      expect(raisonRefusLivraison("COMPTABLE", {}, "resto", [{ typeProduit: "MATIERE" }])).toBeNull();
    });
    it("le restaurant : chez lui, des matières seulement", () => {
      expect(peutEnregistrerAchat("RESTAURANT")).toBe(true);
      expect(raisonRefusLivraison("RESTAURANT", resto, "resto", [{ typeProduit: "MATIERE" }])).toBeNull();
      expect(raisonRefusLivraison("RESTAURANT", resto, "bar", [{ typeProduit: "MATIERE" }])).toBe(MESSAGE_ACHAT_DIRECT_AUTRE_POINT);
      expect(raisonRefusLivraison("RESTAURANT", resto, "resto", [{ typeProduit: "ARTICLE" }])).toBe(MESSAGE_ACHAT_DIRECT_MATIERES);
    });
    it("le comptoir, jamais", () => {
      expect(peutEnregistrerAchat("CAFETARIA")).toBe(false);
      expect(raisonRefusLivraison("CAFETARIA", resto, "resto", [{ typeProduit: "MATIERE" }])).toBe(MESSAGE_LIVRAISON_RESERVEE);
    });
  });

  it("libelleQuantite : virgule française, unité sauf à la pièce", () => {
    expect(libelleQuantite(2.5, "kg")).toBe("2,5 kg");
    expect(libelleQuantite("12", null)).toBe("12");
    expect(libelleQuantite(3, "pièce")).toBe("3");
  });
});
