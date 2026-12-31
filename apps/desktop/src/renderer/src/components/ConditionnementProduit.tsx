import * as React from "react";
import { useState } from "react";
import { beneficeUnitaire, margePourcent, prixAchatUnitaire } from "@hotel-chicago/regles";
import type { Devise } from "@hotel-chicago/types";
import { Button, formatMontant } from "@hotel-chicago/ui";

/**
 * Conditionnement d'achat et bénéfice d'un article (lot 2, 31/12/2026) : « on achète par casier de 24, on vend à la pièce ».
 * Le prix d'un casier calcule tout seul le prix d'achat à la pièce (packages/regles : mêmes nombres partout).
 */
export function ConditionnementProduit({
  nomColis,
  piecesParColis,
  prix,
  prixAchat,
  devise,
  onChange,
}: {
  nomColis: string;
  piecesParColis: string;
  prix: string;
  prixAchat: string;
  devise: Devise;
  onChange: (champs: Partial<{ nomColis: string; piecesParColis: string; prixAchat: string }>) => void;
}) {
  const [prixColis, setPrixColis] = useState("");
  const pieces = Number(piecesParColis);
  const conditionne = Number.isInteger(pieces) && pieces >= 2;
  const venteNombre = Number(prix);
  const achatNombre = prixAchat.trim() === "" ? null : Number(prixAchat);
  const benefice = prix.trim() !== "" && Number.isFinite(venteNombre) ? beneficeUnitaire(venteNombre, achatNombre) : null;
  const marge = benefice === null ? null : margePourcent(venteNombre, achatNombre);

  return (
    <div className="carte-formulaire formulaire" role="region" aria-label="Achat par colis">
      <span className="hc-text-label">Achat par colis (facultatif)</span>
      <div className="champs-grille">
        <div className="champ">
          <label className="hc-text-label" htmlFor="champ-nom-colis">
            Nom du colis
          </label>
          <input id="champ-nom-colis" value={nomColis} onChange={(e) => onChange({ nomColis: e.target.value })} placeholder="Casier, carton…" />
        </div>
        <div className="champ">
          <label className="hc-text-label" htmlFor="champ-pieces-colis">
            Pièces par colis
          </label>
          <input
            id="champ-pieces-colis"
            type="number"
            min="2"
            step="1"
            value={piecesParColis}
            onChange={(e) => onChange({ piecesParColis: e.target.value })}
            placeholder="24"
          />
          <span className="hc-text-caption texte-discret">Vide = acheté à la pièce.</span>
        </div>
        {conditionne && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="champ-prix-colis">
              Prix d'achat d'un {nomColis.trim().toLowerCase() || "colis"}
            </label>
            <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
              <input id="champ-prix-colis" type="number" min="0" step="0.01" value={prixColis} onChange={(e) => setPrixColis(e.target.value)} placeholder="0" />
              <Button
                type="button"
                variant="secondary"
                disabled={!(Number(prixColis) > 0)}
                onClick={() => onChange({ prixAchat: String(prixAchatUnitaire(Number(prixColis), pieces)) })}
              >
                Calculer
              </Button>
            </div>
            <span className="hc-text-caption texte-discret">Remplit le prix d'achat à la pièce.</span>
          </div>
        )}
      </div>
      {benefice !== null && (
        <p className={`hc-text-body ${benefice < 0 ? "texte-erreur" : "texte-succes"}`}>
          Bénéfice par pièce : {formatMontant(benefice, devise)}
          {marge !== null ? ` (${marge} % du prix de vente)` : ""}
          {benefice < 0 ? " — vendu à perte !" : ""}
        </p>
      )}
    </div>
  );
}
