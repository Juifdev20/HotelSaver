import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { Fournisseur } from "@hotel-chicago/types";
import { Button, StatusBadge } from "@hotel-chicago/ui";
import { Truck } from "lucide-react";

interface Saisie {
  nom: string;
  telephone: string;
  note: string;
}

const VIDE: Saisie = { nom: "", telephone: "", note: "" };

/**
 * Fournisseurs de l'hôtel (lot 2, 31/12/2026) : ceux qui livrent les boissons, la viande, le savon… Le patron, le comptable et le magasin
 * les tiennent à jour. Jamais de suppression : on désactive (les livraisons garderont leur fournisseur).
 */
export function EcranFournisseurs({ client }: { client: ClientApi }) {
  const [liste, setListe] = useState<Fournisseur[] | null>(null);
  const [saisie, setSaisie] = useState<Saisie>(VIDE);
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function charger() {
    client.listerFournisseurs().then(setListe).catch((e: Error) => setErreur(e.message));
  }
  useEffect(charger, [client]);

  async function executer(action: () => Promise<unknown>, succes: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(succes);
      charger();
      return true;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  async function enregistrer() {
    if (!saisie.nom.trim()) {
      setErreur("Le nom du fournisseur est obligatoire.");
      return;
    }
    const donnees = { nom: saisie.nom.trim(), telephone: saisie.telephone.trim() || null, note: saisie.note.trim() || null };
    const ok = enEdition
      ? await executer(() => client.modifierFournisseur(enEdition, donnees), `✓ « ${donnees.nom} » modifié.`)
      : await executer(() => client.creerFournisseur(donnees), `✓ « ${donnees.nom} » ajouté.`);
    if (ok) {
      setSaisie(VIDE);
      setEnEdition(null);
    }
  }

  function modifier(f: Fournisseur) {
    setEnEdition(f.id);
    setSaisie({ nom: f.nom, telephone: f.telephone ?? "", note: f.note ?? "" });
    setErreur(null);
    setMessage(null);
  }

  return (
    <div className="page">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Fournisseurs</h1>
          <p className="hc-text-body page__sous-titre">Ceux qui livrent l'hôtel. Ils serviront aux livraisons et aux bons de commande.</p>
        </div>
      </header>

      <div className="carte-formulaire formulaire" role="region" aria-label={enEdition ? "Modifier le fournisseur" : "Nouveau fournisseur"}>
        <span className="hc-text-label">{enEdition ? "Modifier le fournisseur" : "Ajouter un fournisseur"}</span>
        <div className="champs-grille">
          <div className="champ">
            <label className="hc-text-label" htmlFor="champ-nom-fournisseur">
              Nom
            </label>
            <input id="champ-nom-fournisseur" value={saisie.nom} onChange={(e) => setSaisie((s) => ({ ...s, nom: e.target.value }))} placeholder="Bralima Butembo" />
          </div>
          <div className="champ">
            <label className="hc-text-label" htmlFor="champ-tel-fournisseur">
              Téléphone
            </label>
            <input
              id="champ-tel-fournisseur"
              value={saisie.telephone}
              onChange={(e) => setSaisie((s) => ({ ...s, telephone: e.target.value }))}
              placeholder="Facultatif"
            />
          </div>
          <div className="champ">
            <label className="hc-text-label" htmlFor="champ-note-fournisseur">
              Note
            </label>
            <input
              id="champ-note-fournisseur"
              value={saisie.note}
              onChange={(e) => setSaisie((s) => ({ ...s, note: e.target.value }))}
              placeholder="Ce qu'il livre, jours de passage…"
            />
          </div>
        </div>
        <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
          <Button type="button" onClick={() => void enregistrer()} disabled={enEnvoi}>
            {enEnvoi ? "…" : enEdition ? "Enregistrer" : "Ajouter"}
          </Button>
          {enEdition && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setEnEdition(null);
                setSaisie(VIDE);
              }}
            >
              Annuler
            </Button>
          )}
        </div>
        {erreur && (
          <p role="alert" className="hc-text-body texte-erreur">
            {erreur}
          </p>
        )}
        {message && (
          <p role="status" className="hc-text-body texte-succes">
            {message}
          </p>
        )}
      </div>

      {liste === null ? (
        <p className="hc-text-body texte-discret">Chargement…</p>
      ) : liste.length === 0 ? (
        <div className="etat-vide">
          <Truck size={32} aria-hidden="true" />
          <p className="hc-text-body">Aucun fournisseur pour l'instant. Ajoutez le premier ci-dessus.</p>
        </div>
      ) : (
        <table className="tableau">
          <thead>
            <tr>
              <th>Nom</th>
              <th>Téléphone</th>
              <th>Note</th>
              <th>État</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {liste.map((f) => (
              <tr key={f.id}>
                <td>{f.nom}</td>
                <td>{f.telephone ?? "—"}</td>
                <td>{f.note ?? "—"}</td>
                <td>
                  <StatusBadge tone={f.actif ? "success" : "neutral"} label={f.actif ? "Actif" : "Désactivé"} />
                </td>
                <td style={{ display: "flex", gap: "var(--hc-space-2)" }}>
                  <Button type="button" variant="secondary" onClick={() => modifier(f)} disabled={enEnvoi}>
                    Modifier
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={enEnvoi}
                    onClick={() =>
                      void executer(
                        () => client.modifierFournisseur(f.id, { actif: !f.actif }),
                        f.actif ? `« ${f.nom} » désactivé.` : `« ${f.nom} » réactivé.`
                      )
                    }
                  >
                    {f.actif ? "Désactiver" : "Réactiver"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
