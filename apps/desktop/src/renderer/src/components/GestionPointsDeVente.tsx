import * as React from "react";
import { useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import { LIBELLE_TYPE_POINT_DE_VENTE, type PointDeVente, type TypePointDeVente } from "@hotel-chicago/types";
import { Button, StatusBadge } from "@hotel-chicago/ui";
import { Store } from "lucide-react";

/**
 * Points de vente de l'hôtel (lot 1, 31/12/2026) : comptoirs (Salle VIP, Terrasse…), restaurant, magasin. Le patron les nomme lui-même ;
 * un petit hôtel garde son unique « Cafétéria » et n'a rien à faire ici. Jamais de suppression : on désactive (la trace reste).
 */
export function GestionPointsDeVente({
  client,
  points,
  onChange,
}: {
  client: ClientApi;
  points: PointDeVente[];
  onChange: () => void;
}) {
  const [nom, setNom] = useState("");
  const [type, setType] = useState<TypePointDeVente>("COMPTOIR");
  const [renomme, setRenomme] = useState<{ id: string; nom: string } | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function executer(action: () => Promise<unknown>) {
    setEnEnvoi(true);
    setErreur(null);
    try {
      await action();
      onChange();
      return true;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  async function ajouter() {
    if (!nom.trim()) {
      setErreur("Donnez un nom au point de vente (ex. Salle VIP, Terrasse).");
      return;
    }
    if (await executer(() => client.creerPointDeVente({ nom: nom.trim(), type }))) setNom("");
  }

  async function enregistrerNom() {
    if (!renomme) return;
    if (await executer(() => client.modifierPointDeVente(renomme.id, { nom: renomme.nom.trim() }))) setRenomme(null);
  }

  return (
    <section className="carte-tableau" style={{ padding: 16, marginBottom: 16 }} data-testid="points-de-vente">
      <h2 className="hc-text-subheading" style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
        <Store size={18} aria-hidden="true" /> Points de vente
      </h2>
      <p className="hc-text-body texte-discret" style={{ marginTop: 4 }}>
        Les comptoirs, le restaurant et le magasin de l'hôtel. Chaque vendeur est rattaché à un comptoir. Un seul comptoir suffit pour un petit hôtel.
      </p>
      {erreur && (
        <p role="alert" className="hc-text-body texte-erreur">
          {erreur}
        </p>
      )}
      <table className="tableau">
        <thead>
          <tr>
            <th>Nom</th>
            <th>Type</th>
            <th>Personnel</th>
            <th>Statut</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.id}>
              <td className="hc-text-body-strong">
                {renomme?.id === p.id ? (
                  <input
                    aria-label={`Nouveau nom de ${p.nom}`}
                    value={renomme.nom}
                    maxLength={40}
                    autoFocus
                    onChange={(e) => setRenomme({ id: p.id, nom: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void enregistrerNom();
                      if (e.key === "Escape") setRenomme(null);
                    }}
                  />
                ) : (
                  p.nom
                )}
              </td>
              <td className="texte-discret">
                {LIBELLE_TYPE_POINT_DE_VENTE[p.type]}
                {p.principal ? " · principal (stock de départ)" : ""}
              </td>
              <td className="texte-discret">{p.nombreEmployes === 0 ? "—" : p.nombreEmployes === 1 ? "1 compte" : `${p.nombreEmployes} comptes`}</td>
              <td>
                <StatusBadge tone={p.actif ? "success" : "danger"} label={p.actif ? "Actif" : "Désactivé"} />
              </td>
              <td style={{ whiteSpace: "nowrap" }}>
                {renomme?.id === p.id ? (
                  <>
                    <Button type="button" size="sm" onClick={enregistrerNom} disabled={enEnvoi}>
                      Enregistrer
                    </Button>{" "}
                    <Button type="button" size="sm" variant="secondary" onClick={() => setRenomme(null)}>
                      Annuler
                    </Button>
                  </>
                ) : (
                  <>
                    <Button type="button" size="sm" variant="secondary" aria-label={`Renommer ${p.nom}`} onClick={() => setRenomme({ id: p.id, nom: p.nom })}>
                      Renommer
                    </Button>{" "}
                    {!p.principal && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        aria-label={`${p.actif ? "Désactiver" : "Réactiver"} ${p.nom}`}
                        disabled={enEnvoi}
                        onClick={() => executer(() => client.modifierPointDeVente(p.id, { actif: !p.actif }))}
                      >
                        {p.actif ? "Désactiver" : "Réactiver"}
                      </Button>
                    )}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 12 }}>
        <div className="champ" style={{ flex: "1 1 220px" }}>
          <label className="hc-text-label" htmlFor="champ-nouveau-point">
            Nouveau point de vente
          </label>
          <input
            id="champ-nouveau-point"
            value={nom}
            maxLength={40}
            placeholder="Ex. Salle VIP, Terrasse, Casino"
            onChange={(e) => setNom(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void ajouter()}
          />
        </div>
        <div className="puces" role="group" aria-label="Type de point de vente">
          {(["COMPTOIR", "RESTAURANT"] as const).map((t) => (
            <button key={t} type="button" className="puce" aria-pressed={type === t} onClick={() => setType(t)}>
              {LIBELLE_TYPE_POINT_DE_VENTE[t]}
            </button>
          ))}
        </div>
        <Button type="button" onClick={ajouter} disabled={enEnvoi}>
          Ajouter
        </Button>
      </div>
    </section>
  );
}
