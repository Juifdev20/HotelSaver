import {
  beneficeUnitaire,
  decomposerEnColis,
  margePourcent,
  MESSAGE_NOM_COLIS,
  MESSAGE_PIECES_PAR_COLIS,
  piecesDepuisColis,
  prixAchatUnitaire,
  raisonRefusConditionnement,
} from "./index";

describe("conditionnement d'achat", () => {
  it("accepte l'absence de conditionnement et un casier de 24", () => {
    expect(raisonRefusConditionnement({})).toBeNull();
    expect(raisonRefusConditionnement({ nomColis: null, piecesParColis: null })).toBeNull();
    expect(raisonRefusConditionnement({ nomColis: "Casier", piecesParColis: 24 })).toBeNull();
  });

  it("refuse un nombre de pièces impossible ou un colis sans nom", () => {
    expect(raisonRefusConditionnement({ nomColis: "Casier", piecesParColis: 1 })).toBe(MESSAGE_PIECES_PAR_COLIS);
    expect(raisonRefusConditionnement({ nomColis: "Casier", piecesParColis: 2.5 })).toBe(MESSAGE_PIECES_PAR_COLIS);
    expect(raisonRefusConditionnement({ nomColis: " ", piecesParColis: 12 })).toBe(MESSAGE_NOM_COLIS);
  });

  it("convertit des casiers en pièces et l'inverse", () => {
    expect(piecesDepuisColis(10, 0, 24)).toBe(240);
    expect(piecesDepuisColis(10, 3, 24)).toBe(243);
    expect(piecesDepuisColis(10, 3, null)).toBe(3);
    expect(decomposerEnColis(243, 24)).toEqual({ colis: 10, pieces: 3 });
    expect(decomposerEnColis(5, null)).toEqual({ colis: 0, pieces: 5 });
  });

  it("calcule le prix d'achat à la pièce, le bénéfice et la marge", () => {
    expect(prixAchatUnitaire(25000, 24)).toBe(1041.67);
    expect(prixAchatUnitaire(12, 12)).toBe(1);
    expect(beneficeUnitaire(1500, 1041.67)).toBe(458.33);
    expect(beneficeUnitaire(1500, null)).toBeNull();
    expect(margePourcent(1500, 1041.67)).toBe(31);
    expect(margePourcent(0, 10)).toBeNull();
  });
});
