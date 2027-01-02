import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import { Devise, Role, peutOperer, type Creance, type PaiementCreance, type PointDeVente, type ProfilConnecte, type SejourNonPaye } from "@hotel-chicago/types";
import {
  ancienneteJours,
  creanciers,
  creditEnRetard,
  LIBELLE_MOYEN_RELANCE,
  MOYENS_RELANCE,
  raisonRefusRelance,
  raisonRefusSeuilAlerteCredit,
  seuilAlerteCredit,
  type MoyenRelance,
  LIBELLE_STATUT_CREANCE,
  MESSAGE_PLAFOND_INVALIDE,
  raisonRefusPaiementCreance,
  raisonRefusRolePaiementCreance,
  resteDu,
  type StatutCreance,
} from "@hotel-chicago/regles";
import { construireRecuPaiementCredit, enteteHotel } from "@hotel-chicago/receipts";
import { lireMontant } from "@hotel-chicago/miroir-local";
import { ApercuRecu } from "../components/ApercuRecu";
import { Button, formatMontant } from "@hotel-chicago/ui";
import { HandCoins, RefreshCw } from "lucide-react";

/**
 * Lot 5.1 : les crédits accordés aux clients (créances). Le vendeur donne le crédit à l'encaissement (mode « Crédit ») ; cet écran montre qui
 * doit combien, depuis combien de jours, et chaque reçu. Le comptable et le patron y règlent aussi le plafond de chaque comptoir.
 */
interface Props {
  client: ClientApi;
  utilisateur: ProfilConnecte;
  interfaceImprimante?: string | null;
}

type Onglet = "clients" | "toutes" | "paiements" | "plafonds";
const VOIENT_SEJOURS: string[] = [Role.COMPTABLE, Role.CAISSIER, Role.PATRON, Role.RECEPTIONNISTE];
type Paiement = { creance: Creance; USD: string; CDF: string; mode: "CASH" | "MOBILE_MONEY"; reference: string };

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

export function EcranCredits({ client, utilisateur, interfaceImprimante = null }: Props) {
  const [creances, setCreances] = useState<Creance[]>([]);
  const [paiements, setPaiements] = useState<PaiementCreance[]>([]);
  // Lot 5.2 : le paiement en cours de saisie, puis le reçu du dernier paiement (à imprimer ou à montrer).
  const [paiement, setPaiement] = useState<Paiement | null>(null);
  const [recu, setRecu] = useState<{ paiement: PaiementCreance; creance: Creance } | null>(null);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [onglet, setOnglet] = useState<Onglet>("clients");
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saisie, setSaisie] = useState<Record<string, { USD: string; CDF: string }>>({});
  const [enEnvoi, setEnEnvoi] = useState<string | null>(null);
  const reglePlafond = utilisateur.role === Role.COMPTABLE || utilisateur.role === Role.PATRON;
  // Lot 5.3 : délai d'alerte (null = jamais en retard), relance en cours de saisie, séjours partis sans payer.
  const [seuil, setSeuil] = useState<number | null>(seuilAlerteCredit(undefined));
  const [saisieSeuil, setSaisieSeuil] = useState("");
  const [relance, setRelance] = useState<{ creance: Creance; moyen: MoyenRelance; note: string } | null>(null);
  const [sejours, setSejours] = useState<SejourNonPaye[]>([]);
  const relancePermise = (c: Creance) => raisonRefusRelance(utilisateur.role, utilisateur, c, "APPEL") === null;
  const recoitPaiement = (c: Creance) => c.statut === "OUVERTE" && peutOperer(utilisateur) && raisonRefusRolePaiementCreance(utilisateur.role, utilisateur, c.pointDeVenteId) === null;

  async function charger() {
    setErreur(null);
    try {
      const [liste, recus, reglages] = await Promise.all([client.listerCreances(), client.listerPaiementsCreances(), client.lireReglagesCredits().catch(() => null)]);
      setCreances(liste);
      setPaiements(recus);
      if (reglages) {
        setSeuil(reglages.joursAlerteCredit);
        setSaisieSeuil(reglages.joursAlerteCredit === null ? "" : String(reglages.joursAlerteCredit));
      }
      if (VOIENT_SEJOURS.includes(utilisateur.role)) setSejours(await client.listerSejoursNonPayes().catch(() => []));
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

  async function enregistrerRelance() {
    if (!relance) return;
    setErreur(null);
    try {
      await client.relancerCreance(relance.creance.id, { moyen: relance.moyen, ...(relance.note.trim() ? { note: relance.note.trim() } : {}) });
      setMessage(`Relance de ${relance.creance.clientNom} notée.`);
      setRelance(null);
      await charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    }
  }

  async function enregistrerSeuil() {
    const jours = saisieSeuil.trim() === "" ? null : Number(saisieSeuil.trim());
    const refus = raisonRefusSeuilAlerteCredit(jours);
    if (refus) return setErreur(refus);
    setErreur(null);
    try {
      const r = await client.modifierReglagesCredits({ joursAlerteCredit: jours });
      setSeuil(r.joursAlerteCredit);
      setMessage(r.joursAlerteCredit === null ? "Plus d'alerte pour les crédits anciens." : `Alerte au comptable et au patron après ${r.joursAlerteCredit} jours.`);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    }
  }

  function ouvrirPaiement(c: Creance) {
    const r = resteDu(c);
    setRecu(null);
    setMessage(null);
    setErreur(null);
    // Pré-rempli avec tout le reste : le vendeur corrige si le client ne paie qu'une partie.
    setPaiement({ creance: c, USD: r.USD ? String(r.USD) : "", CDF: r.CDF ? String(r.CDF) : "", mode: "CASH", reference: "" });
  }

  async function enregistrerPaiement() {
    if (!paiement) return;
    const lire = (v: string, d: Devise) => {
      if (v.trim() === "") return 0;
      const l = lireMontant(v, d, { max: 1_000_000_000 });
      return l.ok ? l.valeur : NaN;
    };
    const montant = { USD: lire(paiement.USD, Devise.USD), CDF: lire(paiement.CDF, Devise.CDF) };
    const refus = raisonRefusPaiementCreance(paiement.creance, montant, paiement.mode);
    if (refus) {
      setErreur(refus);
      return;
    }
    if (paiement.mode === "MOBILE_MONEY" && !paiement.reference.trim()) {
      setErreur("Indiquez le n° de la transaction Mobile Money.");
      return;
    }
    setEnEnvoi(paiement.creance.id);
    setErreur(null);
    try {
      const p = await client.payerCreance(paiement.creance.id, {
        montantUSD: montant.USD || undefined,
        montantCDF: montant.CDF || undefined,
        modePaiement: paiement.mode,
        ...(paiement.mode === "MOBILE_MONEY" ? { referencePaiement: paiement.reference.trim() } : {}),
      });
      setRecu({ paiement: p, creance: paiement.creance });
      setPaiement(null);
      setMessage(Number(p.resteUSD) || Number(p.resteCDF) ? "Paiement enregistré. Il compte dans la recette d'aujourd'hui." : "Crédit soldé. Le paiement compte dans la recette d'aujourd'hui.");
      await charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(null);
    }
  }

  async function imprimerRecu() {
    if (!recu) return;
    if (!interfaceImprimante) {
      setMessage("Aucune imprimante configurée — réglez-la depuis Réglages > Imprimante.");
      return;
    }
    try {
      await window.hotelChicago.imprimer(interfaceImprimante, construireRecuPaiementCredit(recu.paiement, recu.creance, enteteHotel(utilisateur)));
      setMessage("Reçu envoyé à l'imprimante.");
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Impression impossible.");
    }
  }

  const formulairePaiement = paiement && (
    <div className="carte-formulaire" style={{ maxWidth: 560, marginTop: "var(--hc-space-3)" }}>
      <p className="hc-text-label">
        Paiement de {paiement.creance.clientNom} — {paiement.creance.libelle}
      </p>
      <p className="hc-text-body texte-discret">
        Reste à payer : <strong>{deux(resteDu(paiement.creance).USD, resteDu(paiement.creance).CDF)}</strong>. L'argent entre dans la recette d'aujourd'hui.
      </p>
      <div className="formulaire" style={{ display: "flex", flexDirection: "column", gap: "var(--hc-space-2)" }}>
        {(["USD", "CDF"] as const)
          .filter((d) => resteDu(paiement.creance)[d] > 0)
          .map((d) => (
            <React.Fragment key={d}>
              <label className="hc-text-label" htmlFor={`paye-${d}`}>
                Payé en {d === "USD" ? "dollars" : "francs"}
              </label>
              <input id={`paye-${d}`} type="text" inputMode="decimal" value={paiement[d]} onChange={(e) => setPaiement({ ...paiement, [d]: e.target.value })} />
            </React.Fragment>
          ))}
        <div className="puces" role="group" aria-label="Mode de paiement">
          {(["CASH", "MOBILE_MONEY"] as const).map((m) => (
            <button key={m} type="button" className="puce" aria-pressed={paiement.mode === m} onClick={() => setPaiement({ ...paiement, mode: m })}>
              {m === "CASH" ? "Espèces" : "Mobile money"}
            </button>
          ))}
        </div>
        {paiement.mode === "MOBILE_MONEY" && (
          <>
            <label className="hc-text-label" htmlFor="paye-reference">
              N° de la transaction
            </label>
            <input id="paye-reference" type="text" value={paiement.reference} maxLength={60} onChange={(e) => setPaiement({ ...paiement, reference: e.target.value })} />
          </>
        )}
        <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
          <Button type="button" onClick={enregistrerPaiement} disabled={enEnvoi !== null}>
            Enregistrer le paiement
          </Button>
          <Button type="button" variant="secondary" onClick={() => setPaiement(null)}>
            Annuler
          </Button>
        </div>
      </div>
    </div>
  );

  const blocRecu = recu && (
    <div className="carte-formulaire" style={{ maxWidth: 420, marginTop: "var(--hc-space-3)" }}>
      <ApercuRecu lignes={construireRecuPaiementCredit(recu.paiement, recu.creance, enteteHotel(utilisateur))} />
      <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-2)" }}>
        <Button type="button" variant="secondary" onClick={imprimerRecu}>
          Imprimer le reçu
        </Button>
        <Button type="button" variant="secondary" onClick={() => setRecu(null)}>
          Fermer
        </Button>
      </div>
    </div>
  );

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
          <th></th>
        </tr>
      </thead>
      <tbody>
        {liste.map((c) => {
          const r = resteDu(c);
          return (
            <tr key={c.id}>
              <td>
                {date(c.createdAt)}
                {c.statut === "OUVERTE" && (
                  <span className={creditEnRetard(c, seuil, maintenant) ? "texte-erreur" : "texte-discret"}>
                    {" "}· {jours(ancienneteJours(c.createdAt, maintenant))}
                    {creditEnRetard(c, seuil, maintenant) ? " — en retard" : ""}
                  </span>
                )}
                {c.nombreRelances ? (
                  <span className="texte-discret">
                    {" "}· relancé {c.nombreRelances} fois{c.derniereRelanceLe ? ` (dernière le ${date(c.derniereRelanceLe)})` : ""}
                  </span>
                ) : null}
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
              <td style={{ textAlign: "right" }}>
                {recoitPaiement(c) && (
                  <Button type="button" size="sm" onClick={() => ouvrirPaiement(c)}>
                    Recevoir un paiement
                  </Button>
                )}
                {relancePermise(c) && (
                  <Button type="button" size="sm" variant="secondary" onClick={() => setRelance({ creance: c, moyen: "APPEL", note: "" })}>
                    Noter une relance
                  </Button>
                )}
              </td>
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
        <button type="button" className="puce" aria-pressed={onglet === "paiements"} onClick={() => setOnglet("paiements")}>Paiements reçus</button>
        {reglePlafond && (
          <button type="button" className="puce" aria-pressed={onglet === "plafonds"} onClick={() => setOnglet("plafonds")}>Réglages</button>
        )}
      </div>

      {formulairePaiement}
      {blocRecu}
      {relance && (
        <div className="carte-formulaire" style={{ maxWidth: 560, marginTop: "var(--hc-space-3)" }}>
          <p className="hc-text-label">
            Relance de {relance.creance.clientNom} ({relance.creance.clientTelephone}) — {relance.creance.libelle}
          </p>
          <div className="puces" role="group" aria-label="Comment">
            {MOYENS_RELANCE.map((m) => (
              <button key={m} type="button" className="puce" aria-pressed={relance.moyen === m} onClick={() => setRelance({ ...relance, moyen: m })}>
                {LIBELLE_MOYEN_RELANCE[m]}
              </button>
            ))}
          </div>
          <label className="hc-text-label" htmlFor="relance-note">
            Ce que le client a répondu (facultatif)
          </label>
          <input id="relance-note" type="text" maxLength={300} value={relance.note} onChange={(e) => setRelance({ ...relance, note: e.target.value })} placeholder="Ex. il passe payer samedi" />
          <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-2)" }}>
            <Button type="button" onClick={enregistrerRelance}>
              Enregistrer la relance
            </Button>
            <Button type="button" variant="secondary" onClick={() => setRelance(null)}>
              Annuler
            </Button>
          </div>
        </div>
      )}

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
                        <td className={seuil !== null && l.plusAncienne > seuil ? "texte-erreur" : undefined}>
                          {jours(l.plusAncienne)}
                          {seuil !== null && l.plusAncienne > seuil ? " — en retard" : ""}
                        </td>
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

      {onglet === "clients" && sejours.length > 0 && (
        <>
          <h2 className="hc-text-subheading" style={{ marginTop: "var(--hc-space-4)" }}>
            Séjours partis sans payer
          </h2>
          <p className="hc-text-body texte-discret">Le client est parti sans facture : le reste s'encaisse à la réception (Séjours › « Encaisser le séjour »), le jour où il paie.</p>
          <div className="carte-tableau">
            <table className="tableau tableau--dense">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Téléphone</th>
                  <th>Chambre</th>
                  <th style={{ textAlign: "right" }}>Doit</th>
                  <th>Parti</th>
                </tr>
              </thead>
              <tbody>
                {sejours.map((s) => (
                  <tr key={s.reservationId}>
                    <td>
                      <strong>{s.nom}</strong>
                    </td>
                    <td>{s.telephone || "—"}</td>
                    <td>{s.chambre}</td>
                    <td style={{ textAlign: "right" }}>
                      <strong>{deux(s.du.USD, s.du.CDF)}</strong>
                    </td>
                    <td className={seuil !== null && s.depuis > seuil ? "texte-erreur" : undefined}>
                      {date(s.parti)} · {jours(s.depuis)}
                      {seuil !== null && s.depuis > seuil ? " — en retard" : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {onglet === "toutes" && (creances.length === 0 ? <p className="hc-text-body texte-discret">Aucun crédit pour l'instant.</p> : <div className="carte-tableau">{tableauCreances(creances)}</div>)}

      {onglet === "paiements" &&
        (paiements.length === 0 ? (
          <p className="hc-text-body texte-discret">Aucun paiement de crédit reçu pour l'instant.</p>
        ) : (
          <div className="carte-tableau">
            <table className="tableau tableau--dense">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Client</th>
                  <th style={{ textAlign: "right" }}>Payé</th>
                  <th>Mode</th>
                  <th>Reçu par</th>
                  <th style={{ textAlign: "right" }}>Reste</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {paiements.map((p) => {
                  const c = creances.find((x) => x.id === p.creanceId);
                  return (
                    <tr key={p.id}>
                      <td>{date(p.le)}</td>
                      <td>{p.clientNom}</td>
                      <td style={{ textAlign: "right" }}>
                        <strong>{deux(Number(p.montantUSD), Number(p.montantCDF))}</strong>
                      </td>
                      <td>
                        {p.modePaiement === "CASH" ? "Espèces" : "Mobile money"}
                        {p.referencePaiement ? <span className="texte-discret"> · {p.referencePaiement}</span> : null}
                      </td>
                      <td>{p.recuParNom}</td>
                      <td style={{ textAlign: "right" }}>{Number(p.resteUSD) || Number(p.resteCDF) ? deux(Number(p.resteUSD), Number(p.resteCDF)) : "Soldé"}</td>
                      <td style={{ textAlign: "right" }}>
                        {c && (
                          <Button type="button" size="sm" variant="secondary" onClick={() => setRecu({ paiement: p, creance: c })}>
                            Reçu
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}

      {onglet === "plafonds" && reglePlafond && (
        <>
          <div className="carte-formulaire" style={{ maxWidth: 560, marginBottom: "var(--hc-space-3)" }}>
            <label className="hc-text-label" htmlFor="seuil-credit">
              Alerter le comptable et le patron quand un crédit attend depuis plus de (jours)
            </label>
            <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
              <input id="seuil-credit" inputMode="numeric" style={{ width: 120 }} value={saisieSeuil} placeholder="Jamais" onChange={(e) => setSaisieSeuil(e.target.value)} />
              <Button type="button" size="sm" onClick={enregistrerSeuil}>
                Enregistrer
              </Button>
            </div>
            <p className="hc-text-caption texte-discret">Une seule alerte par crédit, chaque matin à 8 h. Laissez vide pour ne jamais être alerté.</p>
          </div>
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
