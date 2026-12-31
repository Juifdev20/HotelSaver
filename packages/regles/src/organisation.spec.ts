import { peutFaire, responsableDe, roleAffecteAUnPointDeVente, roleUnique, typePointDeVenteDuRole } from "./organisation";

const PETIT_HOTEL = ["PATRON", "RECEPTIONNISTE", "CAFETARIA"];
const GRAND_HOTEL = ["PATRON", "RECEPTIONNISTE", "CAFETARIA", "COMPTABLE", "CAISSIER", "MAGASINIER", "RESTAURANT"];

describe("responsableDe : chaque tâche a un responsable, et le patron remplace un poste absent", () => {
  it("petit hôtel (réception + cafétaria) : tout ce qui demande un poste absent revient au patron", () => {
    expect(responsableDe("FIXER_PRIX", PETIT_HOTEL)).toBe("PATRON");
    expect(responsableDe("VALIDER_DEPENSE", PETIT_HOTEL)).toBe("PATRON");
    expect(responsableDe("CONTROLER_JOURNEE", PETIT_HOTEL)).toBe("PATRON");
    expect(responsableDe("TENIR_CAISSE", PETIT_HOTEL)).toBe("PATRON");
    expect(responsableDe("GERER_MAGASIN", PETIT_HOTEL)).toBe("PATRON");
  });

  it("grand hôtel : chaque tâche va à son poste", () => {
    expect(responsableDe("FIXER_PRIX", GRAND_HOTEL)).toBe("COMPTABLE");
    expect(responsableDe("TENIR_CAISSE", GRAND_HOTEL)).toBe("CAISSIER");
    expect(responsableDe("GERER_MAGASIN", GRAND_HOTEL)).toBe("MAGASINIER");
    expect(responsableDe("RESERVER_ESPACE", GRAND_HOTEL)).toBe("COMPTABLE");
  });

  it("poste vacant : la tâche passe au suivant de la liste (caisse sans caissier → comptable ; espaces sans comptable → réception)", () => {
    expect(responsableDe("TENIR_CAISSE", ["PATRON", "COMPTABLE"])).toBe("COMPTABLE");
    expect(responsableDe("RESERVER_ESPACE", PETIT_HOTEL)).toBe("RECEPTIONNISTE");
  });

  it("jamais de réponse vide, même sans aucun rôle connu", () => {
    expect(responsableDe("GERER_MAGASIN", [])).toBe("PATRON");
  });

  it("peutFaire : le responsable et le patron, personne d'autre", () => {
    expect(peutFaire("COMPTABLE", "FIXER_PRIX", GRAND_HOTEL)).toBe(true);
    expect(peutFaire("PATRON", "FIXER_PRIX", GRAND_HOTEL)).toBe(true);
    expect(peutFaire("MAGASINIER", "FIXER_PRIX", GRAND_HOTEL)).toBe(false);
    expect(peutFaire("CAFETARIA", "FIXER_PRIX", PETIT_HOTEL)).toBe(false);
  });
});

describe("comptes et points de vente", () => {
  it("seul le patron est unique ; les autres postes peuvent avoir plusieurs personnes", () => {
    expect(roleUnique("PATRON")).toBe(true);
    expect(roleUnique("CAFETARIA")).toBe(false);
    expect(roleUnique("COMPTABLE")).toBe(false);
  });

  it("le vendeur travaille à un comptoir, la cuisine à un restaurant, les autres nulle part en particulier", () => {
    expect(roleAffecteAUnPointDeVente("CAFETARIA")).toBe(true);
    expect(typePointDeVenteDuRole("CAFETARIA")).toBe("COMPTOIR");
    expect(typePointDeVenteDuRole("RESTAURANT")).toBe("RESTAURANT");
    expect(roleAffecteAUnPointDeVente("CAISSIER")).toBe(false);
    expect(typePointDeVenteDuRole("PATRON")).toBeNull();
  });
});
