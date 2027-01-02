import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import { Devise, Role, type Creance, type PointDeVente, type ProfilConnecte } from "@hotel-chicago/types";
import { ancienneteJours, creanciers, LIBELLE_STATUT_CREANCE, MESSAGE_PLAFOND_INVALIDE, resteDu, type StatutCreance } from "@hotel-chicago/regles";
import { Button, formatMontant } from "@hotel-chicago/ui";
import { HandCoins, RefreshCw } from "lucide-react";

/**
 * Lot 5.1 : les crédits accordés aux clients (créances). Le vendeur donne le crédit à l'encaissement (mode « Crédit ») ; cet écran montre qui
 * doit combien, depuis combien de jours, et chaque reçu. Le comptable et le patron y règlent aussi le plafond de chaque comptoir.
 */
interface Props {
  client: ClientApi;
  utilisateur: ProfilConnecte;
}

type Onglet = "clients" | "toutes" | "plafonds";

function deux(usd: number, cdf: number): string {
  const parts = [usd ? formatMontant(usd, Devise.USD) : "", cdf ? formatMontant(cdf, Devise.CDF) : ""].filter(Boolean);
  return parts.length ? parts.join(" + ") : "0";
}

function date(iso: string): string {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

function jours(n: number): string {
  return n === 0 ? "aujourd'hui" : n === 1 ? "1 jour" : `${n} jours`;
}

export function EcranCredits({ client, utilisateur }: Props) {
  const [creances, setCreances] = useState<Creance[]>([]);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [onglet, setOnglet] = useState<Onglet>("clients");
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saisie, setSaisie] = useState<Record<string, { USD: string; CDF: string }>>({});
  const [enEnvoi, setEnEnvoi] = useState<string | null>(null);
  const reglePlafond = utilisateur.role === Role.COMPTABLE || utilisateur.role === Role.PATRON;

  async function charger() {
    setErreur(null);
    try {
      setCreances(await client.listerCreances());
      if (reglePlafond) {
        const liste = (await client.listerPointsDeVente()).filter((p) => p.type !== "MAGASIN" && p.actif);
        setPoints(liste);
        setSaisie(Object.fromEntries(liste.map((p) => [p.id, { USD: p.plafondCreditUSD ?? "", CDF: p.plafondCreditCDF ?? "" }])));
      }
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    }
  }

  useEffect(() => {
    void charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const maintenant = Date.now();
  const lignes = useMemo(
    () => creanciers(creances.filter((c) => c.clientId || c.clientTelephone).map((c) => ({ ...c, clientId: c.clientId ?? `tel:${c.clientTelephone}` })), maintenant),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [creances],
  );
  const total = lignes.reduce((t, l) => ({ USD: t.USD + l.du.USD, CDF: t.CDF + l.du.CDF }), { USD: 0, CDF: 0 });
  const nomPoint = (id: string | null) => points.find((p) => p.id === id)?.nom ?? "";

  async function enregistrerPlafond(p: PointDeVente) {
    const s = saisie[p.id] ?? { USD: "", CDF: "" };
    const lire = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".").replace(/\s/g, "")));
    const usd = lire(s.USD), cdf = lire(s.CDF);
    if ((usd !== null && !(usd >= 0)) || (cdf !== null && !(cdf >= 0))) {
      setErreur(MESSAGE_PLAFOND_INVALIDE);
      return;
    }
    setEnEnvoi(p.id);
    setErreur(null);
    try {
      await client.modifierPlafondCredit(p.id, { plafondCreditUSD: usd, plafondCreditCDF: cdf });
      setMessage(`Plafond de « ${p.nom} » enregistré.`);
      await charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(null);
    }
  }

  const tableauCreances = (liste: Creance[]) => (
    <table className="tableau tableau--dense">
      <thead>
        <tr>
          <th>Date</th>
          <th>Reçu</th>
          <th>Client</th>
          <th>Accordé par</th>
          <th style={{ textAlign: "right" }}>Montant</th>
          <th style={{ textAlign: "right" }}>Reste à payer</th>
          <th>État</th>
        </tr>
      </thead>
      <tbody>
        {liste.map((c) => {
          const r = resteDu(c);
          return (
            <tr key={c.id}>
              <td>
                {date(c.createdAt)}
                {c.statut === "OUVERTE" && <span className="texte-discret"> · {jours(ancienneteJours(c.createdAt, maintenant))}</span>}
              </td>
              <td>{c.libelle}</td>
              <td>
                {c.clientNom} <span className="texte-discret">{c.clientTelephone}</span>
              </td>
              <td>{c.accordeeParNom ?? "—"}</td>
              <td style={{ textAlign: "right" }}>{deux(Number(c.montantUSD), Number(c.montantCDF))}</td>
              <td style={{ textAlign: "right" }}>
                <strong>{deux(r.USD, r.CDF)}</strong>
              </td>
              <td>{LIBELLE_STATUT_CREANCE[c.statut as StatutCreance] ?? c.statut}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="page" data-testid="credits">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Crédits</h1>
          <p className="hc-text-body page__sous-titre">Ce que les clients doivent encore : qui, combien, depuis quand, et pour quels reçus.</p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={charger} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p className="hc-text-body texte-succes">{message}</p>}

      <div className="puces" role="group" aria-label="Vue">
        <button type="button" className="puce" aria-pressed={onglet === "clients"} onClick={() => setOnglet("clients")}>
          À payer{lignes.length ? ` (${lignes.length})` : ""}
        </button>
        <button type="button" className="puce" aria-pressed={onglet === "toutes"} onClick={() => setOnglet("toutes")}>Tous les crédits</button>
        {reglePlafond && (
          <button type="button" className="puce" aria-pressed={onglet === "plafonds"} onClick={() => setOnglet("plafonds")}>Plafonds</button>
        )}
      </div>

      {onglet === "clients" &&
        (lignes.length === 0 ? (
          <div className="etat-vide">
            <HandCoins size={32} strokeWidth={1.5} aria-hidden="true" />
            <p className="hc-text-subheading">Aucun client ne doit d'argent.</p>
            <p className="hc-text-body texte-discret">Un crédit se donne à l'encaissement d'une table : choisissez « Crédit » et saisissez le nom et le téléphone du client.</p>
          </div>
        ) : (
          <>
            <p className="hc-text-body">
              Total à recevoir : <strong>{deux(total.USD, total.CDF)}</strong>
            </p>
            <div className="carte-tableau">
              <table className="tableau tableau--dense">
                <thead>
                  <tr>
                    <th>Client</th>
                    <th>Téléphone</th>
                    <th style={{ textAlign: "right" }}>Doit</th>
                    <th>Reçus</th>
                    <th>Plus ancien</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {lignes.map((l) => (
                    <React.Fragment key={l.clientId}>
                      <tr aria-selected={ouvert === l.clientId}>
                        <td>
                          <strong>{l.nom}</strong>
                        </td>
                        <td>{l.telephone}</td>
                        <td style={{ textAlign: "right" }}>
                          <strong>{deux(l.du.USD, l.du.CDF)}</strong>
                        </td>
                        <td>{l.nombre}</td>
                        <td>{jours(l.plusAncienne)}</td>
                        <td style={{ textAlign: "right" }}>
                          <Button type="button" size="sm" variant="secondary" onClick={() => setOuvert(ouvert === l.clientId ? null : l.clientId)}>
                            {ouvert === l.clientId ? "Masquer" : "Voir les reçus"}
                          </Button>
                        </td>
                      </tr>
                      {ouvert === l.clientId && (
                        <tr>
                          <td colSpan={6}>
                            {tableauCreances(creances.filter((c) => c.statut === "OUVERTE" && (c.clientId ?? `tel:${c.clientTelephone}`) === l.clientId))}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ))}

      {onglet === "toutes" && (creances.length === 0 ? <p className="hc-text-body texte-discret">Aucun crédit pour l'instant.</p> : <div className="carte-tableau">{tableauCreances(creances)}</div>)}

      {onglet === "plafonds" && reglePlafond && (
        <>
          <p className="hc-text-body texte-discret">
            Le plafond est ce qu'un même client peut devoir au total à un comptoir. Laissez vide pour ne fixer aucun plafond.
          </p>
          <div className="carte-tableau" style={{ maxWidth: 720 }}>
            <table className="tableau tableau--dense">
              <thead>
                <tr>
                  <th>Comptoir</th>
                  <th>Plafond en dollars</th>
                  <th>Plafond en francs</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={p.id}>
                    <td>{nomPoint(p.id)}</td>
                    {(["USD", "CDF"] as const).map((d) => (
                      <td key={d}>
                        <input
                          className="inv-input-physique"
                          style={{ width: 140 }}
                          inputMode="decimal"
                          value={saisie[p.id]?.[d] ?? ""}
                          placeholder="Aucun"
                          onChange={(e) => setSaisie({ ...saisie, [p.id]: { ...(saisie[p.id] ?? { USD: "", CDF: "" }), [d]: e.target.value } })}
                          aria-label={`Plafond de ${p.nom} en ${d === "USD" ? "dollars" : "francs"}`}
                        />
                      </td>
                    ))}
                    <td style={{ textAlign: "right" }}>
                      <Button type="button" size="sm" onClick={() => enregistrerPlafond(p)} disabled={enEnvoi === p.id}>
                        Enregistrer
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
