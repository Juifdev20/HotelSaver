import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { DeclarationPerte, Depense, Devise, ProfilConnecte } from "@hotel-chicago/types";
import { depasseSeuil, LIBELLE_CATEGORIE_DECLARATION, raisonRefusValidation, type CategorieDeclarationPerte } from "@hotel-chicago/regles";
import { Button, formatMontant as formatMontantUi } from "@hotel-chicago/ui";
import { ClipboardCheck, RefreshCw } from "lucide-react";

const formatMontant = (n: number | string, d: string) => formatMontantUi(Number(n), d as Devise);
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });

type Refus = { genre: "depense" | "perte"; id: string; motif: string };

/**
 * « À valider » (lot 4.2) : le comptable (le patron au-dessus du seuil) valide ou refuse les dépenses demandées et les pertes déclarées.
 * Une dépense validée part à la caisse ; une perte validée fait baisser le stock. Personne ne valide sa propre demande. Marche sans connexion.
 */
export function EcranValidations({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const [depenses, setDepenses] = useState<Depense[]>([]);
  const [pertes, setPertes] = useState<DeclarationPerte[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [refus, setRefus] = useState<Refus | null>(null);
  const seuils = utilisateur.organisation ?? {};
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];

  function charger() {
    client.listerDepensesEnCours("DEMANDEE").then(setDepenses).catch((e: Error) => setErreur(e.message));
    client.listerPertes("DECLAREE").then(setPertes).catch((e: Error) => setErreur(e.message));
  }
  useEffect(() => {
    charger();
    const t = setInterval(charger, 30_000);
    return () => clearInterval(t);
  }, [client]);

  async function agir(action: () => Promise<unknown>, ok: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
      setRefus(null);
      charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  /** Pourquoi CETTE personne ne peut pas valider (affiché à la place du bouton). */
  const blocage = (auteurId: string, montant: string, devise: string) =>
    raisonRefusValidation({ role: utilisateur.role, userId: utilisateur.userId, auteurId, montant, devise, seuils, rolesPresents: presents });

  const zoneRefus = (genre: Refus["genre"], id: string) =>
    refus?.genre === genre && refus.id === id ? (
      <tr>
        <td colSpan={6}>
          <div style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "center" }}>
            <input aria-label="Raison du refus" value={refus.motif} maxLength={300} style={{ flex: 1 }} placeholder="Pourquoi refusez-vous ? (obligatoire)" onChange={(e) => setRefus({ ...refus, motif: e.target.value })} />
            <Button type="button" size="sm" disabled={enEnvoi || refus.motif.trim().length < 3}
              onClick={() => agir(() => (genre === "depense" ? client.refuserDepense(id, refus.motif.trim()) : client.refuserPerte(id, refus.motif.trim())), "✓ Refus enregistré ; la personne est prévenue.")}>
              Refuser
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => setRefus(null)}>Retour</Button>
          </div>
        </td>
      </tr>
    ) : null;

  return (
    <div className="page" data-testid="validations">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">À valider</h1>
          <p className="hc-text-body page__sous-titre">
            Les dépenses demandées et les pertes déclarées par les services. Au-dessus du seuil d'approbation, seul le patron décide.
          </p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={charger} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p className="hc-text-body texte-succes">{message}</p>}

      <h2 className="hc-text-heading">Dépenses demandées ({depenses.length})</h2>
      {depenses.length === 0 ? (
        <div className="etat-vide">
          <ClipboardCheck size={32} strokeWidth={1.5} aria-hidden="true" />
          <p className="hc-text-body texte-discret">Aucune dépense en attente.</p>
        </div>
      ) : (
        <div className="carte-tableau">
          <table className="tableau tableau--une-ligne tableau--dense">
            <thead>
              <tr><th>Demandée le</th><th>Par</th><th>Motif</th><th style={{ textAlign: "right" }}>Montant</th><th></th><th></th></tr>
            </thead>
            <tbody>
              {depenses.map((d) => {
                const b = blocage(d.creeParId, d.montant, d.devise);
                return (
                  <React.Fragment key={d.id}>
                    <tr>
                      <td>{quand(d.createdAt)}</td>
                      <td>{d.creeParNom}</td>
                      <td>{d.motif}</td>
                      <td style={{ textAlign: "right" }}>
                        <strong>{formatMontant(d.montant, d.devise)}</strong>
                        {depasseSeuil(d.montant, d.devise, seuils) && <div className="hc-text-caption texte-erreur">Au-dessus du seuil : le patron décide</div>}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {b ? <span className="hc-text-caption texte-discret">{b}</span> : (
                          <Button type="button" size="sm" disabled={enEnvoi} onClick={() => agir(() => client.validerDepense(d.id), `✓ « ${d.motif} » validée : la caisse va la payer.`)}>Valider</Button>
                        )}
                      </td>
                      <td>
                        <Button type="button" size="sm" variant="secondary" disabled={enEnvoi} onClick={() => setRefus({ genre: "depense", id: d.id, motif: "" })}>Refuser</Button>
                      </td>
                    </tr>
                    {zoneRefus("depense", d.id)}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="hc-text-heading" style={{ marginTop: "var(--hc-space-4)" }}>Pertes et casse déclarées ({pertes.length})</h2>
      <p className="hc-text-caption texte-discret">Le stock ne baisse qu'au moment où vous validez.</p>
      {pertes.length === 0 ? (
        <p className="hc-text-body texte-discret">Aucune perte en attente.</p>
      ) : (
        <div className="carte-tableau">
          <table className="tableau tableau--une-ligne tableau--dense">
            <thead>
              <tr><th>Déclarée le</th><th>Par</th><th>Article</th><th style={{ textAlign: "right" }}>Valeur</th><th></th><th></th></tr>
            </thead>
            <tbody>
              {pertes.map((p) => {
                const b = blocage(p.declareParId, p.valeur, p.devise);
                return (
                  <React.Fragment key={p.id}>
                    <tr>
                      <td>{quand(p.createdAt)}</td>
                      <td>{p.declareParNom}</td>
                      <td>
                        {Number(p.quantite)} × {p.produitNom} — {LIBELLE_CATEGORIE_DECLARATION[p.categorie as CategorieDeclarationPerte]}
                        <div className="hc-text-caption texte-discret">{p.motif}</div>
                      </td>
                      <td style={{ textAlign: "right" }}><strong>{formatMontant(p.valeur, p.devise)}</strong></td>
                      <td style={{ textAlign: "right" }}>
                        {b ? <span className="hc-text-caption texte-discret">{b}</span> : (
                          <Button type="button" size="sm" disabled={enEnvoi} onClick={() => agir(() => client.validerPerte(p.id), `✓ Perte validée : le stock a baissé de ${Number(p.quantite)} × ${p.produitNom}.`)}>Valider</Button>
                        )}
                      </td>
                      <td>
                        <Button type="button" size="sm" variant="secondary" disabled={enEnvoi} onClick={() => setRefus({ genre: "perte", id: p.id, motif: "" })}>Refuser</Button>
                      </td>
                    </tr>
                    {zoneRefus("perte", p.id)}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
