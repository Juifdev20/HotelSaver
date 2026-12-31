import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { ChangementPrix, Devise } from "@hotel-chicago/types";
import { formatMontant } from "@hotel-chicago/ui";

const montant = (v: string | null, devise: string) => (v === null ? "—" : formatMontant(v, devise as Devise));

/** Historique des prix d'un produit (lot 2) : qui a changé quel prix, quand. Lecture seule, jamais effacé. */
export function HistoriquePrix({ client, produitId }: { client: ClientApi; produitId: string }) {
  const [lignes, setLignes] = useState<ChangementPrix[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    setLignes(null);
    client.historiquePrixProduit(produitId).then(setLignes).catch((e: Error) => setErreur(e.message));
  }, [client, produitId]);

  if (erreur) return <p className="hc-text-caption texte-discret">Historique des prix indisponible : {erreur}</p>;
  if (!lignes) return <p className="hc-text-caption texte-discret">Chargement de l'historique des prix…</p>;
  if (lignes.length === 0) return <p className="hc-text-caption texte-discret">Aucun changement de prix enregistré pour ce produit.</p>;
  return (
    <div className="carte-formulaire" role="region" aria-label="Historique des prix">
      <span className="hc-text-label">Historique des prix</span>
      <table className="tableau">
        <thead>
          <tr>
            <th>Date</th>
            <th>Prix</th>
            <th>Avant</th>
            <th>Après</th>
            <th>Par</th>
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => (
            <tr key={l.id}>
              <td>{new Date(l.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</td>
              <td>{l.champ === "PRIX" ? "Vente" : "Achat"}</td>
              <td>{montant(l.ancien, l.devise)}</td>
              <td>{montant(l.nouveau, l.devise)}</td>
              <td>{l.auteurNom ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
