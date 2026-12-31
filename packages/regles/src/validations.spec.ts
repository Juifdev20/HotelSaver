import {
  MESSAGE_PROPRE_DEMANDE, MESSAGE_SEUIL_PATRON, MESSAGE_VALIDATION_DEPENSE_RESERVEE, MESSAGE_DEPENSE_PAYEE_FIGEE, MESSAGE_DEPARTEMENT_DEPENSE,
  departementDeDepense, depasseSeuil, depenseComptee, raisonRefusDeclarationPerte, raisonRefusModificationDepense, raisonRefusSeuil,
  raisonRefusValidation, sortiesDesDepenses, statutInitialDepense, validateurAttendu, valeurPerte,
} from "./validations";
import { livreDeCaisse } from "./caisse-centrale";

const GRAND = ["PATRON", "COMPTABLE", "CAISSIER", "CAFETARIA"];
const seuils = { seuilApprobationUSD: 100, seuilApprobationCDF: "250000" };

describe("dépenses et pertes validées (lot 4.2)", () => {
  it("seuil : strictement au-dessus, par devise, vide = aucun seuil", () => {
    expect(depasseSeuil(100, "USD", seuils)).toBe(false);
    expect(depasseSeuil(100.01, "USD", seuils)).toBe(true);
    expect(depasseSeuil(300000, "CDF", seuils)).toBe(true);
    expect(depasseSeuil(1e9, "USD", {})).toBe(false);
    expect(raisonRefusSeuil("")).toBeNull();
    expect(raisonRefusSeuil(-1)).not.toBeNull();
  });

  it("qui valide : le comptable sous le seuil, le patron au-dessus ; jamais sa propre demande", () => {
    const base = { userId: "c1", auteurId: "v1", devise: "USD", seuils, rolesPresents: GRAND };
    expect(raisonRefusValidation({ ...base, role: "COMPTABLE", montant: 50 })).toBeNull();
    expect(raisonRefusValidation({ ...base, role: "COMPTABLE", montant: 500 })).toBe(MESSAGE_SEUIL_PATRON);
    expect(raisonRefusValidation({ ...base, role: "COMPTABLE", montant: 500, refus: true })).toBeNull();
    expect(raisonRefusValidation({ ...base, role: "PATRON", montant: 500 })).toBeNull();
    expect(raisonRefusValidation({ ...base, role: "CAISSIER", montant: 5 })).toBe(MESSAGE_VALIDATION_DEPENSE_RESERVEE);
    expect(raisonRefusValidation({ ...base, role: "COMPTABLE", montant: 5, auteurId: "c1" })).toBe(MESSAGE_PROPRE_DEMANDE);
    // Petit hôtel : pas de comptable, le patron valide tout.
    expect(validateurAttendu(5, "USD", seuils, ["PATRON", "CAFETARIA"])).toBe("PATRON");
    expect(validateurAttendu(5, "USD", seuils, GRAND)).toBe("COMPTABLE");
    expect(validateurAttendu(500, "USD", seuils, GRAND)).toBe("PATRON");
  });

  it("département et statut de départ", () => {
    expect(statutInitialDepense(false)).toBe("PAYEE");
    expect(statutInitialDepense(true)).toBe("DEMANDEE");
    expect(departementDeDepense("MAGASINIER")).toEqual({ departement: "CAFETERIA" });
    expect(departementDeDepense("COMPTABLE")).toEqual({ erreur: MESSAGE_DEPARTEMENT_DEPENSE });
    expect(departementDeDepense("CAISSIER", "RECEPTION")).toEqual({ departement: "RECEPTION" });
  });

  it("une dépense payée par la caisse est figée ; celle d'un petit hôtel reste annulable", () => {
    expect(raisonRefusModificationDepense("PAYEE", true, true)).toBe(MESSAGE_DEPENSE_PAYEE_FIGEE);
    expect(raisonRefusModificationDepense("PAYEE", true, false)).toBeNull();
    expect(raisonRefusModificationDepense("VALIDEE", true, false)).toBeNull();
    expect(raisonRefusModificationDepense("VALIDEE", false, false)).not.toBeNull();
    expect(depenseComptee({ statut: "VALIDEE" })).toBe(false);
    expect(depenseComptee({})).toBe(true);
  });

  it("perte : contrôles et valeur au prix d'achat", () => {
    expect(raisonRefusDeclarationPerte({ quantite: 2, categorie: "CASSE", motif: "tombé" })).toBeNull();
    expect(raisonRefusDeclarationPerte({ quantite: 0, categorie: "CASSE", motif: "tombé" })).not.toBeNull();
    expect(raisonRefusDeclarationPerte({ quantite: 1, categorie: "VOL", motif: "tombé" })).not.toBeNull();
    expect(valeurPerte(3, "0.8", 2, "USD")).toBe(2.4);
    expect(valeurPerte(3, null, 1500, "CDF")).toBe(4500);
  });

  it("le livre de caisse reçoit les dépenses payées comme sorties", () => {
    const sorties = sortiesDesDepenses([
      { id: "a", statut: "PAYEE", motif: "Savon", montant: "10", devise: "USD", payeeLe: "2027-01-01T10:00:00Z" },
      { id: "b", statut: "VALIDEE", motif: "Carburant", montant: "20", devise: "USD", payeeLe: null },
    ]);
    const livre = livreDeCaisse([{ date: "2027-01-01T08:00:00Z", devise: "USD", sens: "ENTREE", montant: 50, libelle: "Bar", reference: null }, ...sorties], "USD");
    expect(livre.soldeFinal).toBe(40);
    expect(livre.totalSorties).toBe(10);
  });
});
