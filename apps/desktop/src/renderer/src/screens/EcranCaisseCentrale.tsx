import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { Depense, Devise, ProfilConnecte, VersementCaisse } from "@hotel-chicago/types";
import {
  bonDEntree,
  bonDeSortie,
  ecartVersement,
  MODE_ESPECES,
  modesDeLHotel,
  peutFaire,
  raisonRefusModePaiement,
  type BonDeCaisse,
  LIBELLE_SOURCE_VERSEMENT,
  LIBELLE_STATUT_VERSEMENT,
  livreDeCaisse,
  mouvementsDesVersements,
  peutTenirCaisse,
  raisonRefusNouveauVersement,
  raisonRefusReceptionVersement,
  sortiesDesDepenses,
  type SourceVersement,
} from "@hotel-chicago/regles";
import { Button, StatusBadge, formatMontant as formatMontantUi } from "@hotel-chicago/ui";
import { Landmark, RefreshCw } from "lucide-react";
import { enregistrerClasseur, imprimerBon, imprimerTableau } from "../fiche-imprimable";

type Code = "USD" | "CDF";
type Onglet = "recevoir" | "payer" | "bons" | "livre" | "versements" | "entree";
type Paiement = { mode: string; reference: string };
const ESPECES: Paiement = { mode: MODE_ESPECES, reference: "" };

/** Lot 4.3 : mode de paiement (liste de l'hôtel) et n° de transaction hors espèces. */
function ChoixPaiement({ id, modes, valeur, changer }: { id: string; modes: string[]; valeur: Paiement; changer: (p: Paiement) => void }) {
  return (
    <div className="champs-grille">
      <div className="champ">
        <label className="hc-text-label" htmlFor={`${id}-mode`}>Mode de paiement</label>
        <select id={`${id}-mode`} value={valeur.mode} onChange={(e) => changer({ ...valeur, mode: e.target.value })}>
          {modes.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      {valeur.mode !== MODE_ESPECES && (
        <div className="champ">
          <label className="hc-text-label" htmlFor={`${id}-ref`}>N° de transaction (obligatoire)</label>
          <input id={`${id}-ref`} value={valeur.reference} maxLength={80} onChange={(e) => changer({ ...valeur, reference: e.target.value })} placeholder="Ex. code M-Pesa, n° de virement" />
        </div>
      )}
    </div>
  );
}
const donneesPaiement = (p: Paiement) => (p.mode === MODE_ESPECES ? {} : { modePaiement: p.mode, referencePaiement: p.reference.trim() });
const formatMontant = (n: number, d: Code) => formatMontantUi(n, d as Devise);
const deux = (usd: number, cdf: number) => [cdf ? formatMontant(cdf, "CDF") : "", usd ? formatMontant(usd, "USD") : ""].filter(Boolean).join(" + ") || "0";
const heure = (iso: string | number | null) =>
  iso === null ? "" : new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });
const jour = (t: number) => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Africa/Lubumbashi" });
const nombre = (v: string): number | undefined => {
  const t = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const moisCourant = () => new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 7);
/** Bornes (ms) d'un mois « AAAA-MM » à Lubumbashi. */
const bornesMois = (m: string) => {
  const [a, mo] = m.split("-").map(Number);
  return { du: Date.UTC(a, mo - 1, 1) - 2 * 3_600_000, au: Date.UTC(a, mo, 1) - 2 * 3_600_000 };
};

/**
 * Caisse centrale (lot 4.1) : la caisse reçoit l'argent des comptoirs (versements nés des fermetures) et des autres services, compte et
 * confirme ; le livre de caisse (un par devise) se tient tout seul. Tout marche sans connexion.
 */
export function EcranCaisseCentrale({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];
  const tient = peutTenirCaisse(utilisateur.role, presents);
  // Lot 4.3 : le comptable (à défaut le patron) vise les bons d'entrée.
  const vise = peutFaire(utilisateur.role, "CONTROLER_JOURNEE", presents);
  const modes = modesDeLHotel(utilisateur.organisation?.modesPaiement);
  const [paiementRecu, setPaiementRecu] = useState<Paiement>(ESPECES);
  const [paiementEntree, setPaiementEntree] = useState<Paiement>(ESPECES);
  const [aRegler, setARegler] = useState<{ id: string; payeA: string; paiement: Paiement } | null>(null);
  const [onglet, setOnglet] = useState<Onglet>(tient ? "recevoir" : "livre");
  const [versements, setVersements] = useState<VersementCaisse[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  // Réception en cours
  const [choisi, setChoisi] = useState<string | null>(null);
  const [recu, setRecu] = useState({ USD: "", CDF: "", motif: "" });
  // Annulation d'une réception
  const [annulation, setAnnulation] = useState<{ id: string; motif: string } | null>(null);
  // Livre
  const [devise, setDevise] = useState<Code>("CDF");
  const [mois, setMois] = useState(moisCourant());
  // Nouvelle entrée
  const [entree, setEntree] = useState({ source: "RECEPTION" as Exclude<SourceVersement, "COMPTOIR">, libelle: "", remisParNom: "", USD: "", CDF: "" });

  // Lot 4.2 : dépenses validées (à payer) et payées par la caisse (sorties du livre).
  const [aPayer, setAPayer] = useState<Depense[]>([]);
  const [payees, setPayees] = useState<Depense[]>([]);
  const [envoiPhoto, setEnvoiPhoto] = useState<string | null>(null);

  function charger() {
    client.listerVersements().then(setVersements).catch((e: Error) => setErreur(e.message));
    client.listerDepensesEnCours("VALIDEE").then(setAPayer).catch(() => undefined);
    client.listerDepensesEnCours("PAYEE").then(setPayees).catch(() => undefined);
  }

  async function joindrePhoto(d: Depense, fichier: File | undefined) {
    if (!fichier) return;
    setEnvoiPhoto(d.id);
    setErreur(null);
    try {
      const corps = new FormData();
      corps.append("fichier", fichier);
      await client.joindreJustificatif(d.id, corps);
      setMessage(`✓ Pièce justificative jointe à « ${d.motif} ».`);
      charger();
    } catch (e) {
      setErreur(e instanceof Error ? `${e.message} (la photo demande une connexion)` : "Erreur inconnue.");
    } finally {
      setEnvoiPhoto(null);
    }
  }

  async function voirPhoto(d: Depense) {
    try {
      const { url } = await client.lienJustificatif(d.id);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    }
  }
  useEffect(() => {
    charger();
    const t = setInterval(charger, 30_000);
    return () => clearInterval(t);
  }, [client]);

  const aRecevoir = versements.filter((v) => v.statut === "A_RECEVOIR");
  const versementChoisi = aRecevoir.find((v) => v.id === choisi) ?? null;

  async function agir(action: () => Promise<unknown>, ok: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
      charger();
      return true;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  // ─── Réception
  const attendu = versementChoisi ? { USD: Number(versementChoisi.attenduUSD), CDF: Number(versementChoisi.attenduCDF) } : { USD: 0, CDF: 0 };
  // Case vide = « j'ai compté exactement l'annonce ».
  const saisi = { USD: recu.USD.trim() ? nombre(recu.USD) : attendu.USD, CDF: recu.CDF.trim() ? nombre(recu.CDF) : attendu.CDF };
  const ecart = ecartVersement(attendu, { USD: saisi.USD ?? 0, CDF: saisi.CDF ?? 0 });
  const aEcart = ecart.USD !== 0 || ecart.CDF !== 0;
  async function recevoir() {
    if (!versementChoisi) return;
    const refus =
      raisonRefusReceptionVersement(attendu, { USD: Number.isNaN(saisi.USD) ? -1 : saisi.USD, CDF: Number.isNaN(saisi.CDF) ? -1 : saisi.CDF }, recu.motif) ??
      raisonRefusModePaiement(paiementRecu.mode, paiementRecu.reference, modes);
    if (refus) return setErreur(refus);
    const fait = await agir(
      () => client.recevoirVersement(versementChoisi.id, { recuUSD: saisi.USD ?? 0, recuCDF: saisi.CDF ?? 0, ...(recu.motif.trim() ? { motif: recu.motif.trim() } : {}), ...donneesPaiement(paiementRecu) }),
      `✓ ${deux(saisi.USD ?? 0, saisi.CDF ?? 0)} reçus de « ${versementChoisi.libelle} ».${aEcart ? " Le comptable est prévenu de l'écart." : ""}`,
    );
    if (fait) {
      setChoisi(null);
      setRecu({ USD: "", CDF: "", motif: "" });
      setPaiementRecu(ESPECES);
    }
  }

  // ─── Paiement d'une dépense (lot 4.3 : à qui, par quel mode)
  async function payer() {
    if (!aRegler) return;
    const d = aPayer.find((x) => x.id === aRegler.id);
    if (!d) return;
    const refus = raisonRefusModePaiement(aRegler.paiement.mode, aRegler.paiement.reference, modes);
    if (refus) return setErreur(refus);
    const fait = await agir(
      () => client.payerDepense(d.id, { ...(aRegler.payeA.trim() ? { payeA: aRegler.payeA.trim() } : {}), ...donneesPaiement(aRegler.paiement) }),
      `✓ ${formatMontant(Number(d.montant), d.devise as Code)} payés pour « ${d.motif} ». Le bon de sortie est dans l'onglet « Bons » ; joignez la photo du reçu ci-dessous.`,
    );
    if (fait) setARegler(null);
  }

  // ─── Bons d'entrée et de sortie (lot 4.3)
  const bons = useMemo(() => {
    const liste: { id: string; bon: BonDeCaisse; versement?: VersementCaisse }[] = [
      ...versements.flatMap((v) => {
        const bon = bonDEntree(v);
        return bon ? [{ id: v.id, bon, versement: v }] : [];
      }),
      ...payees.flatMap((d) => {
        const bon = bonDeSortie(d);
        return bon ? [{ id: d.id, bon }] : [];
      }),
    ];
    return liste.sort((a, b) => (b.bon.date ?? "").localeCompare(a.bon.date ?? ""));
  }, [versements, payees]);

  // ─── Nouvelle entrée
  async function enregistrerEntree() {
    const d = { source: entree.source, libelle: entree.libelle.trim(), remisParNom: entree.remisParNom.trim() || undefined, recuUSD: nombre(entree.USD) ?? 0, recuCDF: nombre(entree.CDF) ?? 0 };
    const refus =
      raisonRefusNouveauVersement({ ...d, recuUSD: Number.isNaN(d.recuUSD) ? -1 : d.recuUSD, recuCDF: Number.isNaN(d.recuCDF) ? -1 : d.recuCDF }) ??
      raisonRefusModePaiement(paiementEntree.mode, paiementEntree.reference, modes);
    if (refus) return setErreur(refus);
    const fait = await agir(() => client.creerVersement({ ...d, ...donneesPaiement(paiementEntree) }), `✓ Entrée enregistrée : ${deux(d.recuUSD, d.recuCDF)}. Son bon d'entrée est dans l'onglet « Bons ».`);
    if (fait) {
      setEntree({ source: entree.source, libelle: "", remisParNom: "", USD: "", CDF: "" });
      setPaiementEntree(ESPECES);
    }
  }

  // ─── Livre
  const livre = useMemo(() => {
    const { du, au } = bornesMois(mois);
    return livreDeCaisse([...mouvementsDesVersements(versements), ...sortiesDesDepenses(payees)], devise, du, au);
  }, [versements, payees, devise, mois]);
  const moisDisponibles = useMemo(() => {
    const dates = [...versements.map((v) => v.recuLe), ...payees.map((d) => d.payeeLe)].filter((x): x is string => !!x);
    const m = new Set([moisCourant(), ...dates.map((t) => new Date(new Date(t).getTime() + 2 * 3_600_000).toISOString().slice(0, 7))]);
    return [...m].sort().reverse();
  }, [versements, payees]);
  const libelleMois = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const lignesLivre = livre.lignes.map((l) => [
    l.genre === "MOUVEMENT" ? heure(l.date) : jour(l.jour),
    l.libelle,
    l.reference,
    l.entree,
    l.sortie,
    l.solde,
  ]);
  const titreLivre = `Livre de caisse — ${devise === "CDF" ? "francs (FC)" : "dollars ($)"} — ${libelleMois(mois)}`;
  const fortes = livre.lignes.flatMap((l, i) => (l.genre === "MOUVEMENT" ? [] : [i]));
  const colonnesLivre = ["Date", "Libellé", "Référence", "Entrées", "Sorties", "Solde"];

  return (
    <div className="page" data-testid="caisse-centrale">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Caisse centrale</h1>
          <p className="hc-text-body page__sous-titre">L'argent des comptoirs et des services arrive ici ; le livre de caisse se tient tout seul, une devise à la fois.</p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={charger} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p className="hc-text-body texte-succes">{message}</p>}

      <div className="puces" role="group" aria-label="Vue">
        {tient && (
          <button type="button" className="puce" aria-pressed={onglet === "recevoir"} onClick={() => setOnglet("recevoir")}>
            À recevoir{aRecevoir.length ? ` (${aRecevoir.length})` : ""}
          </button>
        )}
        {tient && (
          <button type="button" className="puce" aria-pressed={onglet === "payer"} onClick={() => setOnglet("payer")}>
            À payer{aPayer.length ? ` (${aPayer.length})` : ""}
          </button>
        )}
        <button type="button" className="puce" aria-pressed={onglet === "bons"} onClick={() => setOnglet("bons")}>
          Bons{vise && bons.some((b) => b.versement && !b.versement.viseParNom && !b.bon.annule) ? " (à viser)" : ""}
        </button>
        <button type="button" className="puce" aria-pressed={onglet === "livre"} onClick={() => setOnglet("livre")}>Livre de caisse</button>
        <button type="button" className="puce" aria-pressed={onglet === "versements"} onClick={() => setOnglet("versements")}>Tous les versements</button>
        {tient && (
          <button type="button" className="puce" aria-pressed={onglet === "entree"} onClick={() => setOnglet("entree")}>Nouvelle entrée</button>
        )}
      </div>

      {onglet === "recevoir" && (
        <>
          {aRecevoir.length === 0 ? (
            <div className="etat-vide">
              <Landmark size={32} strokeWidth={1.5} aria-hidden="true" />
              <p className="hc-text-subheading">Aucun argent en attente.</p>
              <p className="hc-text-body texte-discret">Quand un comptoir ferme sa journée, ce qu'il doit remettre apparaît ici.</p>
            </div>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>Annoncé le</th>
                    <th>Versement</th>
                    <th>Remis par</th>
                    <th style={{ textAlign: "right" }}>Montant annoncé</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {aRecevoir.map((v) => (
                    <tr key={v.id} aria-selected={choisi === v.id}>
                      <td>{heure(v.createdAt)}</td>
                      <td>{v.libelle}</td>
                      <td>{v.remisParNom ?? "—"}</td>
                      <td style={{ textAlign: "right" }}><strong>{deux(Number(v.attenduUSD), Number(v.attenduCDF))}</strong></td>
                      <td style={{ textAlign: "right" }}>
                        <Button type="button" size="sm" variant={choisi === v.id ? "primary" : "secondary"} onClick={() => { setChoisi(v.id); setRecu({ USD: "", CDF: "", motif: "" }); }}>
                          Compter et recevoir
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {versementChoisi && (
            <div className="carte-tableau" style={{ padding: "var(--hc-space-4)", marginTop: "var(--hc-space-3)", maxWidth: 640 }}>
              <h2 className="hc-text-heading">{versementChoisi.libelle}</h2>
              <p className="hc-text-body texte-discret">Comptez les billets. Laissez une case vide si vous avez exactement le montant annoncé.</p>
              <div className="champs-grille">
                {(["CDF", "USD"] as const).filter((d) => d === "CDF" || attendu.USD > 0).map((d) => (
                  <div className="champ" key={d}>
                    <label className="hc-text-label" htmlFor={`recu-${d}`}>{d === "CDF" ? "Francs comptés" : "Dollars comptés"} (annoncé : {formatMontant(attendu[d], d)})</label>
                    <input id={`recu-${d}`} inputMode="decimal" value={recu[d]} placeholder={String(attendu[d])} onChange={(e) => setRecu({ ...recu, [d]: e.target.value })} />
                  </div>
                ))}
              </div>
              {aEcart && (
                <>
                  <p className="hc-text-body texte-erreur" role="status">
                    Écart : {(["CDF", "USD"] as const).filter((d) => ecart[d]).map((d) => `${ecart[d] > 0 ? "+" : ""}${formatMontant(ecart[d], d)}`).join(" et ")}
                  </p>
                  <div className="champ">
                    <label className="hc-text-label" htmlFor="recu-motif">Pourquoi ? (obligatoire)</label>
                    <input id="recu-motif" value={recu.motif} maxLength={300} onChange={(e) => setRecu({ ...recu, motif: e.target.value })} placeholder="Ex. billet déchiré refusé, monnaie manquante…" />
                  </div>
                </>
              )}
              <ChoixPaiement id="recu" modes={modes} valeur={paiementRecu} changer={setPaiementRecu} />
              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-3)" }}>
                <Button type="button" disabled={enEnvoi} onClick={recevoir}>{enEnvoi ? "Enregistrement…" : "Confirmer la réception"}</Button>
                <Button type="button" variant="secondary" onClick={() => setChoisi(null)}>Annuler</Button>
              </div>
            </div>
          )}
        </>
      )}

      {onglet === "payer" && (
        <>
          {aPayer.length === 0 ? (
            <div className="etat-vide">
              <Landmark size={32} strokeWidth={1.5} aria-hidden="true" />
              <p className="hc-text-subheading">Aucune dépense à payer.</p>
              <p className="hc-text-body texte-discret">Une dépense apparaît ici quand le comptable (ou le patron) l'a validée.</p>
            </div>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>Demandée par</th>
                    <th>Motif</th>
                    <th>Validée par</th>
                    <th style={{ textAlign: "right" }}>Montant</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {aPayer.map((d) => (
                    <tr key={d.id}>
                      <td>{d.creeParNom}</td>
                      <td>{d.motif}</td>
                      <td>{d.valideParNom ?? "—"}</td>
                      <td style={{ textAlign: "right" }}><strong>{formatMontant(Number(d.montant), d.devise as Code)}</strong></td>
                      <td style={{ textAlign: "right" }}>
                        <Button type="button" size="sm" variant={aRegler?.id === d.id ? "primary" : "secondary"} disabled={enEnvoi}
                          onClick={() => setARegler({ id: d.id, payeA: "", paiement: ESPECES })}>
                          Payer
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {aRegler && aPayer.some((d) => d.id === aRegler.id) && (
            <div className="carte-tableau" style={{ padding: "var(--hc-space-4)", marginTop: "var(--hc-space-3)", maxWidth: 640 }}>
              <h2 className="hc-text-heading">Payer « {aPayer.find((d) => d.id === aRegler.id)!.motif} »</h2>
              <div className="champ">
                <label className="hc-text-label" htmlFor="payer-a">Payé à (facultatif : sinon la personne qui a demandé)</label>
                <input id="payer-a" value={aRegler.payeA} maxLength={120} onChange={(e) => setARegler({ ...aRegler, payeA: e.target.value })} placeholder="Ex. Blanchisserie Neema, fournisseur de glace" />
              </div>
              <ChoixPaiement id="payer" modes={modes} valeur={aRegler.paiement} changer={(p) => setARegler({ ...aRegler, paiement: p })} />
              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-3)" }}>
                <Button type="button" disabled={enEnvoi} onClick={payer}>{enEnvoi ? "Enregistrement…" : "Confirmer le paiement"}</Button>
                <Button type="button" variant="secondary" onClick={() => setARegler(null)}>Annuler</Button>
              </div>
            </div>
          )}
          {payees.filter((d) => !d.justificatif).length > 0 && (
            <>
              <h2 className="hc-text-heading" style={{ marginTop: "var(--hc-space-4)" }}>Payées sans pièce justificative</h2>
              <p className="hc-text-body texte-discret">Prenez en photo la facture ou le reçu et joignez-la (connexion nécessaire).</p>
              <div className="carte-tableau">
                <table className="tableau tableau--une-ligne tableau--dense">
                  <tbody>
                    {payees.filter((d) => !d.justificatif).slice(-30).reverse().map((d) => (
                      <tr key={d.id}>
                        <td>{heure(d.payeeLe ?? null)}</td>
                        <td>{d.motif}</td>
                        <td style={{ textAlign: "right" }}>{formatMontant(Number(d.montant), d.devise as Code)}</td>
                        <td style={{ textAlign: "right" }}>
                          <label className="hc-text-label" style={{ cursor: "pointer" }}>
                            {envoiPhoto === d.id ? "Envoi…" : "Joindre la photo"}
                            <input type="file" accept="image/*" hidden onChange={(e) => void joindrePhoto(d, e.target.files?.[0])} />
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {payees.some((d) => d.justificatif) && (
            <p className="hc-text-caption texte-discret">
              Dernières pièces jointes :{" "}
              {payees.filter((d) => d.justificatif).slice(-5).reverse().map((d) => (
                <Button key={d.id} type="button" size="sm" variant="secondary" onClick={() => void voirPhoto(d)} style={{ marginRight: 8 }}>{d.motif}</Button>
              ))}
            </p>
          )}
        </>
      )}

      {onglet === "bons" && (
        <>
          <p className="hc-text-body texte-discret">
            Chaque argent reçu donne un bon d'entrée, chaque dépense payée un bon de sortie. Le numéro est donné par le serveur : « provisoire » tant que l'appareil ne s'est pas synchronisé.
            {vise ? " Visez les bons d'entrée : c'est la signature de la comptabilité." : ""}
          </p>
          {bons.length === 0 ? (
            <p className="hc-text-body texte-discret">Aucun bon pour l'instant.</p>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>Date</th>
                    <th>Motif</th>
                    <th>Reçu de / payé à</th>
                    <th>Mode</th>
                    <th style={{ textAlign: "right" }}>Montant</th>
                    <th>Comptabilité</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {bons.slice(0, 300).map(({ id, bon, versement }) => (
                    <tr key={`${bon.genre}-${id}`}>
                      <td><strong>{bon.numero ?? "provisoire"}</strong>{bon.annule && <div className="hc-text-caption texte-erreur">annulé</div>}</td>
                      <td>{heure(bon.date)}</td>
                      <td>{bon.motif}</td>
                      <td>{bon.personne ?? "—"}</td>
                      <td>{bon.mode}{bon.reference ? <div className="hc-text-caption texte-discret">n° {bon.reference}</div> : null}</td>
                      <td style={{ textAlign: "right" }} className={bon.genre === "SORTIE" ? "texte-erreur" : undefined}>
                        {bon.genre === "SORTIE" ? "− " : ""}{bon.montants.map((m) => formatMontant(m.montant, m.devise)).join(" + ")}
                      </td>
                      <td>{bon.signatures[2].nom ? `✓ ${bon.signatures[2].nom}` : <span className="texte-discret">à viser</span>}</td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {vise && versement && !versement.viseParNom && !bon.annule && (versement.recuParId !== utilisateur.userId || utilisateur.role === "PATRON") && (
                          <Button type="button" size="sm" disabled={enEnvoi} onClick={() => agir(() => client.viserVersement(id), `✓ Bon ${bon.numero ?? ""} visé.`)} style={{ marginRight: 6 }}>Viser</Button>
                        )}
                        <Button type="button" size="sm" variant="secondary" onClick={() => imprimerBon(bon, utilisateur.hotelNom)}>Imprimer</Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="hc-text-caption texte-discret">Le bon de sortie est visé par la validation de la dépense (comptable ou patron). L'impression donne l'original et la copie sur la même feuille.</p>
        </>
      )}

      {onglet === "livre" && (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--hc-space-3)", alignItems: "flex-end" }}>
            <div className="puces" role="group" aria-label="Devise">
              {(["CDF", "USD"] as const).map((d) => (
                <button key={d} type="button" className="puce" aria-pressed={devise === d} onClick={() => setDevise(d)}>{d === "CDF" ? "Francs" : "Dollars"}</button>
              ))}
            </div>
            <div className="champ" style={{ minWidth: 180 }}>
              <label className="hc-text-label" htmlFor="livre-mois">Mois</label>
              <select id="livre-mois" value={mois} onChange={(e) => setMois(e.target.value)}>
                {moisDisponibles.map((m) => <option key={m} value={m}>{libelleMois(m)}</option>)}
              </select>
            </div>
            <Button type="button" size="sm" variant="secondary" disabled={livre.lignes.length === 0}
              onClick={() => imprimerTableau({ titre: titreLivre, entete: [["Hôtel", utilisateur.hotelNom], ["Solde à la fin", formatMontant(livre.soldeFinal, devise)]], colonnes: colonnesLivre, numeriques: [false, false, false, true, true, true], lignes: lignesLivre, fortes })}>
              Imprimer
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled={livre.lignes.length === 0}
              onClick={() => enregistrerClasseur(`livre-caisse-${devise}-${mois}.xlsx`, [{ nom: `Livre ${devise} ${mois}`, lignes: [[titreLivre], [], colonnesLivre, ...lignesLivre], lignesEnGras: [0, 2, ...fortes.map((i) => i + 3)], largeurs: [18, 40, 16, 14, 14, 14] }])}>
              Excel
            </Button>
          </div>
          <p className="hc-text-body">
            Entrées du mois : <strong>{formatMontant(livre.totalEntrees, devise)}</strong> · sorties : <strong>{formatMontant(livre.totalSorties, devise)}</strong> · solde : <strong>{formatMontant(livre.soldeFinal, devise)}</strong>
          </p>
          {livre.lignes.length === 0 ? (
            <p className="hc-text-body texte-discret">Rien n'est entré ni sorti en {devise === "CDF" ? "francs" : "dollars"} ce mois-ci.</p>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--dense">
                <thead>
                  <tr>{colonnesLivre.map((c, i) => <th key={c} style={i >= 3 ? { textAlign: "right" } : undefined}>{c}</th>)}</tr>
                </thead>
                <tbody>
                  {livre.lignes.map((l, i) => (
                    <tr key={i} style={l.genre === "MOUVEMENT" ? undefined : { fontWeight: 700, background: "var(--hc-surface-200)" }}>
                      <td>{l.genre === "MOUVEMENT" ? heure(l.date) : jour(l.jour)}</td>
                      <td>{l.libelle}</td>
                      <td className="texte-discret">{l.reference}</td>
                      <td style={{ textAlign: "right" }}>{l.entree ? formatMontant(l.entree, devise) : ""}</td>
                      <td style={{ textAlign: "right" }}>{l.sortie ? formatMontant(l.sortie, devise) : ""}</td>
                      <td style={{ textAlign: "right" }}>{formatMontant(l.solde, devise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="hc-text-caption texte-discret">Entrées : l'argent reçu par la caisse. Sorties : les dépenses validées et payées par la caisse.</p>
        </>
      )}

      {onglet === "versements" && (
        <>
          {versements.length === 0 ? (
            <p className="hc-text-body texte-discret">Aucun versement pour l'instant.</p>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Versement</th>
                    <th>Source</th>
                    <th style={{ textAlign: "right" }}>Annoncé</th>
                    <th style={{ textAlign: "right" }}>Reçu</th>
                    <th>Statut</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {versements.map((v) => {
                    const e = v.statut === "RECU" ? ecartVersement({ USD: Number(v.attenduUSD), CDF: Number(v.attenduCDF) }, { USD: Number(v.recuUSD ?? 0), CDF: Number(v.recuCDF ?? 0) }) : null;
                    return (
                      <tr key={v.id}>
                        <td>{heure(v.recuLe ?? v.createdAt)}</td>
                        <td>
                          {v.libelle}
                          {v.motifEcart && <div className="hc-text-caption texte-erreur">Écart : {v.motifEcart}</div>}
                        </td>
                        <td>{LIBELLE_SOURCE_VERSEMENT[v.source]}</td>
                        <td style={{ textAlign: "right" }}>{deux(Number(v.attenduUSD), Number(v.attenduCDF))}</td>
                        <td style={{ textAlign: "right" }} className={e && (e.USD || e.CDF) ? "texte-erreur" : undefined}>{v.statut === "RECU" ? deux(Number(v.recuUSD ?? 0), Number(v.recuCDF ?? 0)) : "—"}</td>
                        <td><StatusBadge tone={v.statut === "RECU" ? "success" : v.statut === "ANNULE" ? "neutral" : "warning"} label={LIBELLE_STATUT_VERSEMENT[v.statut]} /></td>
                        <td style={{ textAlign: "right" }}>
                          {tient && v.statut === "RECU" && (
                            <Button type="button" size="sm" variant="secondary" onClick={() => setAnnulation({ id: v.id, motif: "" })}>Annuler la réception</Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {annulation && (
            <div className="champ" style={{ marginTop: "var(--hc-space-3)", maxWidth: 560 }}>
              <label className="hc-text-label" htmlFor="annulation-motif">Pourquoi annuler cette réception ? (obligatoire)</label>
              <input id="annulation-motif" value={annulation.motif} maxLength={300} onChange={(e) => setAnnulation({ ...annulation, motif: e.target.value })} placeholder="Ex. saisie en double, mauvais montant…" />
              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-2)" }}>
                <Button type="button" disabled={enEnvoi || !annulation.motif.trim()}
                  onClick={async () => { if (await agir(() => client.annulerReceptionVersement(annulation.id, annulation.motif.trim()), "✓ Réception annulée (gardée dans l'historique du versement).")) setAnnulation(null); }}>
                  Annuler la réception
                </Button>
                <Button type="button" variant="secondary" onClick={() => setAnnulation(null)}>Retour</Button>
              </div>
              <p className="hc-text-caption texte-discret">Un versement de comptoir redevient « à recevoir » ; une entrée directe est annulée.</p>
            </div>
          )}
        </>
      )}

      {onglet === "entree" && (
        <div style={{ maxWidth: 640 }}>
          <p className="hc-text-body texte-discret">Pour l'argent qui ne vient pas d'une fermeture de comptoir : recette du logement, location d'une salle, autre entrée.</p>
          <div className="puces" role="group" aria-label="D'où vient l'argent">
            {(["RECEPTION", "ESPACE", "AUTRE"] as const).map((s) => (
              <button key={s} type="button" className="puce" aria-pressed={entree.source === s} onClick={() => setEntree({ ...entree, source: s })}>{LIBELLE_SOURCE_VERSEMENT[s]}</button>
            ))}
          </div>
          <div className="champ">
            <label className="hc-text-label" htmlFor="entree-libelle">Libellé</label>
            <input id="entree-libelle" value={entree.libelle} maxLength={200} onChange={(e) => setEntree({ ...entree, libelle: e.target.value })} placeholder="Ex. Recette logement du 31/12" />
          </div>
          <div className="champ">
            <label className="hc-text-label" htmlFor="entree-remis">Remis par (facultatif)</label>
            <input id="entree-remis" value={entree.remisParNom} maxLength={120} onChange={(e) => setEntree({ ...entree, remisParNom: e.target.value })} placeholder="Nom de la personne qui apporte l'argent" />
          </div>
          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="entree-cdf">Francs reçus</label>
              <input id="entree-cdf" inputMode="decimal" value={entree.CDF} placeholder="0" onChange={(e) => setEntree({ ...entree, CDF: e.target.value })} />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="entree-usd">Dollars reçus</label>
              <input id="entree-usd" inputMode="decimal" value={entree.USD} placeholder="0" onChange={(e) => setEntree({ ...entree, USD: e.target.value })} />
            </div>
          </div>
          <ChoixPaiement id="entree" modes={modes} valeur={paiementEntree} changer={setPaiementEntree} />
          <Button type="button" disabled={enEnvoi} onClick={enregistrerEntree}>{enEnvoi ? "Enregistrement…" : "Enregistrer l'entrée"}</Button>
        </div>
      )}
    </div>
  );
}
