import {
  emplacementDuPoint,
  lignesRecues,
  manquesTransfert,
  MESSAGE_AUCUNE_LIGNE,
  MESSAGE_DEMANDE_AUTRE_POINT,
  MESSAGE_DEMANDE_RESERVEE,
  MESSAGE_LIGNE_EN_DOUBLE,
  MESSAGE_MOTIF_ECART,
  MESSAGE_QUANTITE_LIGNE,
  MESSAGE_RECU_TROP,
  peutEnvoyer,
  peutRecevoir,
  peutValiderLivraison,
  raisonRefusDemande,
  raisonRefusLignes,
  raisonRefusReception,
  valeurLivraison,
} from "./approvisionnement";

describe("approvisionnement (lot 2.3)", () => {
  const vip = { pointDeVenteId: "vip", pointDeVentePrincipalId: "principal" };
  const principal = { pointDeVenteId: null, pointDeVentePrincipalId: "principal" };

  it("seuls le magasin, le comptable et le patron envoient ; seuls le comptable et le patron valident les prix", () => {
    expect(["PATRON", "COMPTABLE", "MAGASINIER"].every(peutEnvoyer)).toBe(true);
    expect(peutEnvoyer("CAFETARIA")).toBe(false);
    expect(peutValiderLivraison("COMPTABLE")).toBe(true);
    expect(peutValiderLivraison("MAGASINIER")).toBe(false);
  });

  it("le vendeur ne reçoit que ce qui arrive à son comptoir (le principal pour un vendeur non affecté)", () => {
    expect(peutRecevoir("CAFETARIA", vip, "vip")).toBe(true);
    expect(peutRecevoir("CAFETARIA", vip, "principal")).toBe(false);
    expect(peutRecevoir("CAFETARIA", principal, "principal")).toBe(true);
    expect(peutRecevoir("MAGASINIER", {}, "vip")).toBe(true);
  });

  it("demandes : le vendeur pour son comptoir, le patron et le comptable pour tous, jamais le magasin", () => {
    expect(raisonRefusDemande("CAFETARIA", vip, "vip")).toBeNull();
    expect(raisonRefusDemande("CAFETARIA", vip, "autre")).toBe(MESSAGE_DEMANDE_AUTRE_POINT);
    expect(raisonRefusDemande("PATRON", {}, "vip")).toBeNull();
    expect(raisonRefusDemande("MAGASINIER", {}, "vip")).toBe(MESSAGE_DEMANDE_RESERVEE);
  });

  it("lignes : au moins une, quantités positives, pas de doublon", () => {
    expect(raisonRefusLignes([])).toBe(MESSAGE_AUCUNE_LIGNE);
    expect(raisonRefusLignes([{ produitId: "a", quantite: 0 }])).toBe(MESSAGE_QUANTITE_LIGNE);
    expect(raisonRefusLignes([{ produitId: "a", quantite: 2 }, { produitId: "a", quantite: 1 }])).toBe(MESSAGE_LIGNE_EN_DOUBLE);
    expect(raisonRefusLignes([{ produitId: "a", quantite: 0.25 }, { produitId: "b", quantite: 3 }])).toBeNull();
  });

  it("réception : jamais plus que l'envoyé, motif obligatoire s'il manque quelque chose", () => {
    const lignes = [{ produitId: "a", quantiteEnvoyee: 24 }, { produitId: "b", quantiteEnvoyee: 6 }];
    expect(raisonRefusReception(lignes, {}, null)).toBeNull();
    expect(raisonRefusReception(lignes, { a: 25 }, "x")).toBe(MESSAGE_RECU_TROP);
    expect(raisonRefusReception(lignes, { a: 22 }, "  ")).toBe(MESSAGE_MOTIF_ECART);
    expect(raisonRefusReception(lignes, { a: 22 }, "2 bouteilles cassées")).toBeNull();
    const recues = lignesRecues(lignes, { a: 22 });
    expect(recues.map((l) => l.quantiteRecue)).toEqual([22, 6]);
    expect(manquesTransfert(recues)).toEqual([{ produitId: "a", nom: "", manque: 2 }]);
  });

  it("le comptoir principal n'a pas de ligne de stock à lui (emplacement null)", () => {
    expect(emplacementDuPoint("principal", "principal")).toBeNull();
    expect(emplacementDuPoint("vip", "principal")).toBe("vip");
  });

  it("valeur d'une livraison par devise, bénéfice attendu au prix de vente actuel", () => {
    const v = valeurLivraison([
      { quantite: 240, prixAchatUnitaire: "0.75", prixVente: 1.5, devise: "USD" },
      { quantite: 12, prixAchatUnitaire: 2500, prixVente: 4000, devise: "CDF" },
      { quantite: 5, prixAchatUnitaire: null, prixVente: 3, devise: "USD" },
    ]);
    expect(v.cout).toEqual({ USD: 180, CDF: 30000 });
    expect(v.beneficeAttendu).toEqual({ USD: 180, CDF: 18000 });
    expect(v.lignesSansPrix).toBe(1);
  });
});
