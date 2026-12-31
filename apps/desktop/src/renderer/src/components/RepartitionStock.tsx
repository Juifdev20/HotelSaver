import * as React from "react";
import type { RepartitionStock as Ligne } from "@hotel-chicago/types";

export interface DonneesRepartition {
  pointsDeVente: { id: string; nom: string; type: string; principal: boolean }[];
  produits: Ligne[];
}

/**
 * Stock par comptoir (lot 2.2) : une ligne par article, une colonne par point de vente actif, et le total. Le comptoir principal porte
 * le stock de départ (total − les autres). Lecture seule ; les chiffres viennent du serveur (GET /stock/emplacements).
 */
export function RepartitionStock({ donnees, recherche }: { donnees: DonneesRepartition; recherche: string }) {
  const terme = recherche.toLowerCase().trim();
  const lignes = terme ? donnees.produits.filter((p) => p.nom.toLowerCase().includes(terme) || p.categorie.toLowerCase().includes(terme)) : donnees.produits;
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="tableau">
        <thead>
          <tr>
            <th>Produit</th>
            {donnees.pointsDeVente.map((p) => (
              <th key={p.id} style={{ textAlign: "right" }}>
                {p.nom}
                {p.principal ? " (principal)" : ""}
              </th>
            ))}
            <th style={{ textAlign: "right" }}>Total</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((p) => (
            <tr key={p.produitId}>
              <td>
                {p.nom}
                <span className="hc-text-caption texte-discret"> · {p.categorie}</span>
              </td>
              {p.parEmplacement.map((e) => (
                <td key={e.pointDeVenteId} style={{ textAlign: "right" }} className={e.quantite < 0 ? "texte-erreur" : e.quantite === 0 ? "texte-discret" : undefined}>
                  {e.quantite}
                </td>
              ))}
              <td style={{ textAlign: "right", fontWeight: 700 }}>{p.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hc-text-caption texte-discret">
        Chaque comptoir vend dans son propre stock. Un chiffre négatif vient d'une vente faite sans connexion alors que le comptoir était vide : corrigez-le.
      </p>
    </div>
  );
}
