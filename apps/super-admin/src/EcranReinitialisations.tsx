import * as React from "react";
import { useEffect, useState } from "react";
import { Button } from "@hotel-chicago/ui";
import type { ClientSuperAdmin, ReinitialisationMotDePasseAdmin } from "@hotel-chicago/api-client";
import { EnteteApp, type Onglet } from "./EnteteApp";

export interface EcranReinitialisationsProps {
  client: ClientSuperAdmin;
  onChangerOnglet: (onglet: Onglet) => void;
  onDeconnexion: () => void;
}

const LIBELLE_SOURCE: Record<ReinitialisationMotDePasseAdmin["source"], string> = {
  PATRON: "Par le patron",
  SUPER_ADMIN: "Par le support HotelSaver",
  LIEN_EMAIL: "Par la personne, lien reçu par e-mail",
};
const LIBELLE_ROLE: Record<string, string> = { PATRON: "Patron", RECEPTIONNISTE: "Réceptionniste", CAFETARIA: "Cafétaria", COMPTABLE: "Comptable", CAISSIER: "Caisse", MAGASINIER: "Magasin", RESTAURANT: "Restaurant" };
const formatDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Africa/Lubumbashi" });

/**
 * Mots de passe réinitialisés, tous hôtels confondus (27/12/2026) : qui a changé le mot de passe de quel compte, dans quel hôtel, quand,
 * et comment. Les 200 dernières. Jamais le mot de passe lui-même. Les employés ne voient pas cette liste ; chaque patron voit celle de son hôtel.
 */
export function EcranReinitialisations({ client, onChangerOnglet, onDeconnexion }: EcranReinitialisationsProps) {
  const [lignes, setLignes] = useState<ReinitialisationMotDePasseAdmin[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    client.listerReinitialisationsMotDePasse().then(setLignes).catch((e: Error) => setErreur(e.message));
  }, [client]);

  return (
    <div className="page">
      <EnteteApp titre="Mots de passe réinitialisés" onglet="motsdepasse" onChangerOnglet={onChangerOnglet}>
        <Button variant="secondary" onClick={onDeconnexion}>
          Déconnexion
        </Button>
      </EnteteApp>

      {erreur && (
        <p className="erreur" role="alert">
          {erreur}
        </p>
      )}
      {!erreur && lignes === null && (
        <p role="status" className="chargement">
          Chargement…
        </p>
      )}
      {lignes?.length === 0 && <p className="chargement">Aucune réinitialisation pour le moment.</p>}
      {lignes && lignes.length > 0 && (
        <div className="tableau-defilant" style={{ overflowX: "auto" }}>
          <table className="tableau" data-testid="tableau-reinitialisations">
            <thead>
              <tr>
                <th>Date</th>
                <th>Hôtel</th>
                <th>Compte</th>
                <th>Qui</th>
                <th>Comment</th>
              </tr>
            </thead>
            <tbody>
              {lignes.map((l) => (
                <tr key={l.id}>
                  <td>{formatDate.format(new Date(l.createdAt))}</td>
                  <td>{l.hotelNom}</td>
                  <td>
                    {l.cibleNom} ({LIBELLE_ROLE[l.cibleRole] ?? l.cibleRole})
                  </td>
                  <td>{l.auteurNom}</td>
                  <td>{LIBELLE_SOURCE[l.source]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
