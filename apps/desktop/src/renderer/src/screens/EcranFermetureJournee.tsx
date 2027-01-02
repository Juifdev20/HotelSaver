import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi, PreparationFermeture } from "@hotel-chicago/api-client";
import type { ArgentFermeture, FermetureJournee, LigneFermeture, PointDeVente, ProfilConnecte } from "@hotel-chicago/types";
import {
  appliquerComptage,
  aUneDifference,
  completerArgent,
  LIBELLE_STATUT_FERMETURE,
  peutRouvrirFermeture,
  pointDuVendeur,
  roleAffecteAUnPointDeVente,
  type ComptageArticle,
} from "@hotel-chicago/regles";
import { Button, StatusBadge, formatMontant as formatMontantUi } from "@hotel-chicago/ui";
import { Devise } from "@hotel-chicago/types";
import { MoonStar, RefreshCw } from "lucide-react";
import { ficheDeFermeture, nomFichierFiche, tableauDesFermetures, jourDeLaFiche } from "@hotel-chicago/regles";
import { enregistrerClasseur, feuillesDesFiches, imprimerFiches } from "../fiche-imprimable";

type Onglet = "fermer" | "historique";
type Saisie = { compte: string; moisie: string; casse: string };
const DEVISES = ["CDF", "USD"] as const;

const heure = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const nombre = (v: string): number | undefined => {
  const t = v.trim().replace(",", ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
/** Les fiches parlent en "USD" | "CDF" ; l'affichage partagé attend l'énumération Devise (mêmes valeurs). */
const formatMontant = (n: number, devise: "USD" | "CDF") => formatMontantUi(n, devise as Devise);
const signe = (n: number, devise: "USD" | "CDF") => (n > 0 ? `+${formatMontant(n, devise)}` : formatMontant(n, devise));

/**
 * Fermer la journée (lot 3, 31/12/2026). L'application remplit seule la fiche du papier (SI, entrée, ST, vente, moisie, casse, SF) ; le
 * vendeur compte (il ne corrige que ce qui diffère), déclare la moisie et la casse, et dit combien d'espèces il remet. L'écran montre tout de
 * suite le dû, le remis et la différence. Marche sans connexion ; le serveur refait la fiche à la synchronisation. Le comptable et le patron
 * peuvent fermer pour un vendeur absent et rouvrir la dernière fermeture d'un point (motif obligatoire).
 */
export function EcranFermetureJournee({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const vendeur = roleAffecteAUnPointDeVente(utilisateur.role);
  const peutRouvrir = peutRouvrirFermeture(utilisateur.role);
  const [onglet, setOnglet] = useState<Onglet>(utilisateur.role === "CAISSIER" ? "historique" : "fermer");
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [pointId, setPointId] = useState<string>(vendeur ? (pointDuVendeur(utilisateur) ?? "") : "");
  const [prep, setPrep] = useState<PreparationFermeture | null>(null);
  const [saisies, setSaisies] = useState<Record<string, Saisie>>({});
  const [especes, setEspeces] = useState<Record<string, string>>({ USD: "", CDF: "" });
  const [motif, setMotif] = useState("");
  const [fermetures, setFermetures] = useState<FermetureJournee[]>([]);
  const [detail, setDetail] = useState<FermetureJournee | null>(null);
  const [reouverture, setReouverture] = useState<{ id: string; motif: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);

  const [filtrePoint, setFiltrePoint] = useState("");
  const [filtreMois, setFiltreMois] = useState("");
  const pointsVente = points.filter((p) => p.actif && p.type !== "MAGASIN");
  const nomPoint = (id: string) => points.find((p) => p.id === id)?.nom ?? "Point de vente";

  function charger() {
    setErreur(null);
    client.listerPointsDeVente().then((liste) => {
      setPoints(liste);
      if (!vendeur && !pointId) setPointId(liste.find((p) => p.principal)?.id ?? liste.find((p) => p.actif && p.type !== "MAGASIN")?.id ?? "");
    }).catch(() => undefined);
    client.listerFermetures().then(setFermetures).catch(() => undefined);
  }
  useEffect(charger, [client]);

  function preparer() {
    if (!pointId) return;
    setPrep(null);
    setSaisies({});
    setEspeces({ USD: "", CDF: "" });
    setMotif("");
    client.preparerFermeture(pointId).then(setPrep).catch((e: Error) => setErreur(e.message));
  }
  useEffect(preparer, [client, pointId]);

  // Fiche et argent recalculés à chaque chiffre saisi (packages/regles : les mêmes calculs que le serveur).
  const comptages: ComptageArticle[] = useMemo(
    () =>
      Object.entries(saisies).map(([produitId, s]) => ({
        produitId,
        compte: nombre(s.compte) ?? null,
        moisie: nombre(s.moisie) ?? null,
        casse: nombre(s.casse) ?? null,
      })),
    [saisies],
  );
  const saisieInvalide = comptages.some((c) => [c.compte, c.moisie, c.casse].some((v) => v !== null && v !== undefined && (Number.isNaN(v) || v < 0)));
  const fiche = useMemo(() => (prep ? appliquerComptage(prep.lignes, saisieInvalide ? [] : comptages).lignes : []), [prep, comptages, saisieInvalide]);
  const especesRemises = { USD: nombre(especes.USD) ?? 0, CDF: nombre(especes.CDF) ?? 0 };
  const argent = prep ? completerArgent(prep.argent, fiche, especesRemises) : null;
  const difference = argent ? aUneDifference(argent) : false;

  const saisir = (produitId: string, champ: keyof Saisie, valeur: string) =>
    setSaisies((s) => ({ ...s, [produitId]: { ...(s[produitId] ?? { compte: "", moisie: "", casse: "" }), [champ]: valeur } }));

  async function fermer() {
    if (!prep || !argent) return;
    if (saisieInvalide) return setErreur("Les quantités comptées, la moisie et la casse ne peuvent pas être négatives.");
    if (difference && !motif.trim()) return setErreur("Il y a une différence entre l'argent remis et l'argent dû : indiquez pourquoi.");
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      const f = await client.fermerJournee({
        pointDeVenteId: prep.pointDeVenteId,
        comptages: comptages.map((c) => ({
          produitId: c.produitId,
          ...(c.compte !== null && c.compte !== undefined ? { compte: c.compte } : {}),
          ...(c.moisie ? { moisie: c.moisie } : {}),
          ...(c.casse ? { casse: c.casse } : {}),
        })),
        especesUSD: especesRemises.USD,
        especesCDF: especesRemises.CDF,
        ...(motif.trim() ? { motif: motif.trim() } : {}),
      });
      setMessage(`✓ Journée de ${nomPoint(prep.pointDeVenteId)} fermée. Le comptable est prévenu.`);
      setDetail(f);
      setOnglet("historique");
      charger();
      preparer();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  async function rouvrir() {
    if (!reouverture) return;
    if (!reouverture.motif.trim()) return setErreur("Indiquez pourquoi vous rouvrez cette journée.");
    setEnEnvoi(true);
    setErreur(null);
    try {
      const f = await client.rouvrirFermeture(reouverture.id, reouverture.motif.trim());
      setMessage("✓ Journée rouverte. Le vendeur peut compter et refermer.");
      setReouverture(null);
      setDetail(f);
      charger();
      preparer();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  // Lot 3.3 : fiche au format papier (impression, Excel), une ou plusieurs (filtre par point et par mois).
  const moisDe = (f: FermetureJournee) => new Date(jourDeLaFiche(f).getTime() + 2 * 3_600_000).toISOString().slice(0, 7);
  const mois = useMemo(() => [...new Set(fermetures.map(moisDe))].sort().reverse(), [fermetures]);
  const visibles = fermetures.filter((f) => (!filtrePoint || f.pointDeVenteId === filtrePoint) && (!filtreMois || moisDe(f) === filtreMois));
  const ficheDe = (f: FermetureJournee) => ficheDeFermeture(f, utilisateur.hotelNom, nomPoint(f.pointDeVenteId));
  const imprimer = (liste: FermetureJournee[]) => imprimerFiches([...liste].reverse().map(ficheDe));
  function exporter(liste: FermetureJournee[]) {
    if (liste.length === 1) {
      const f = liste[0];
      enregistrerClasseur(nomFichierFiche(nomPoint(f.pointDeVenteId), f), feuillesDesFiches([{ fiche: ficheDe(f), onglet: "Fiche" }]));
      return;
    }
    const t = tableauDesFermetures(liste, nomPoint);
    // Un onglet « Fermetures » (une ligne par journée) puis une fiche par journée, de la plus ancienne à la plus récente (62 au plus).
    const fiches = [...liste].slice(0, 62).reverse().map((f) => ({ fiche: ficheDe(f), onglet: `${nomPoint(f.pointDeVenteId).slice(0, 18)} ${jourDeLaFiche(f).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "Africa/Lubumbashi" })}` }));
    const suffixe = [filtrePoint ? nomPoint(filtrePoint) : "", filtreMois].filter(Boolean).join("-") || "toutes";
    enregistrerClasseur(`fermetures-${suffixe.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9-]+/g, "-")}.xlsx`, [
      { nom: "Fermetures", lignes: [t.colonnes, ...t.lignes], lignesEnGras: [0], largeurs: [12, 18, 16, 16, 10, 12, 12, 14, 10, 10, 12, 8, 40] },
      ...feuillesDesFiches(fiches),
    ]);
  }

  /** Dernière fermeture encore fermée de chaque point : seule celle-là peut être rouverte. */
  const dernieres = useMemo(() => {
    const ids = new Set<string>();
    const vus = new Set<string>();
    for (const f of fermetures) {
      if (f.statut !== "FERMEE" || vus.has(f.pointDeVenteId)) continue;
      vus.add(f.pointDeVenteId);
      ids.add(f.id);
    }
    return ids;
  }, [fermetures]);

  return (
    <div className="page" data-testid="fermeture-journee">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Fermer la journée</h1>
          <p className="hc-text-body page__sous-titre">L'application remplit la fiche de stock ; comptez, déclarez la moisie et la casse, puis remettez l'argent.</p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={() => { charger(); preparer(); }} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>

      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p className="hc-text-body texte-succes">{message}</p>}

      <div className="puces" role="group" aria-label="Vue">
        {utilisateur.role !== "CAISSIER" && (
          <button type="button" className="puce" aria-pressed={onglet === "fermer"} onClick={() => setOnglet("fermer")}>
            Journée en cours
          </button>
        )}
        <button type="button" className="puce" aria-pressed={onglet === "historique"} onClick={() => setOnglet("historique")}>
          Fermetures
        </button>
      </div>

      {onglet === "fermer" && (
        <>
          {!vendeur && pointsVente.length > 1 && (
            <div className="champ" style={{ maxWidth: 320 }}>
              <label className="hc-text-label" htmlFor="fermeture-point">Point de vente</label>
              <select id="fermeture-point" value={pointId} onChange={(e) => setPointId(e.target.value)}>
                {pointsVente.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!prep && !erreur && <p className="hc-text-body texte-discret">Préparation de la fiche…</p>}
          {prep && (
            <>
              <p className="hc-text-body">
                <strong>{nomPoint(prep.pointDeVenteId)}</strong> · journée depuis {heure(prep.debut)} · {prep.argent.nombreRecus} reçu{prep.argent.nombreRecus > 1 ? "s" : ""}
              </p>
              {prep.comptesOuverts.length > 0 && (
                <p role="alert" className="hc-text-body texte-erreur">
                  Encaissez ou annulez d'abord les comptes encore ouverts : {prep.comptesOuverts.join(", ")}.
                </p>
              )}

              {fiche.length === 0 ? (
                <div className="etat-vide">
                  <MoonStar size={32} strokeWidth={1.5} aria-hidden="true" />
                  <p className="hc-text-subheading">Aucun article à compter à ce point de vente.</p>
                </div>
              ) : (
                <div className="carte-tableau">
                  <table className="tableau tableau--une-ligne tableau--dense">
                    <thead>
                      <tr>
                        <th>Article</th>
                        <th style={{ textAlign: "right" }} title="Stock initial">SI</th>
                        <th style={{ textAlign: "right" }}>Entrée</th>
                        <th style={{ textAlign: "right" }} title="Stock total = SI + entrée">ST</th>
                        <th style={{ textAlign: "right" }}>Vente</th>
                        <th style={{ textAlign: "right" }} title="Envoyé, autres pertes, ajustements">Autres</th>
                        <th style={{ textAlign: "right" }} title="Stock final attendu">Attendu</th>
                        <th style={{ textAlign: "right" }}>Moisie</th>
                        <th style={{ textAlign: "right" }}>Casse</th>
                        <th style={{ textAlign: "right" }} title="Stock final compté (vide = attendu)">Compté</th>
                        <th style={{ textAlign: "right" }}>Écart</th>
                        <th style={{ textAlign: "right" }}>Valeur vente</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fiche.map((l) => {
                        const s = saisies[l.produitId] ?? { compte: "", moisie: "", casse: "" };
                        const autres = l.ajustement - l.envoye - l.autresPertes;
                        const base = prep.lignes.find((x) => x.produitId === l.produitId)!;
                        return (
                          <tr key={l.produitId}>
                            <td>{l.nom}</td>
                            <td style={{ textAlign: "right" }}>{l.si}</td>
                            <td style={{ textAlign: "right" }}>{l.entree || ""}</td>
                            <td style={{ textAlign: "right" }}>{l.st}</td>
                            <td style={{ textAlign: "right" }}>{l.vente || ""}</td>
                            <td style={{ textAlign: "right" }} className="texte-discret">{autres ? (autres > 0 ? `+${autres}` : autres) : ""}</td>
                            <td style={{ textAlign: "right" }}><strong>{l.sfAttendu}</strong></td>
                            <td style={{ textAlign: "right" }}>
                              <input className="inv-input-physique" style={{ width: 56 }} inputMode="decimal" value={s.moisie} placeholder={base.moisie ? String(base.moisie) : "0"} onChange={(e) => saisir(l.produitId, "moisie", e.target.value)} aria-label={`Moisie de ${l.nom}`} />
                            </td>
                            <td style={{ textAlign: "right" }}>
                              <input className="inv-input-physique" style={{ width: 56 }} inputMode="decimal" value={s.casse} placeholder={base.casse ? String(base.casse) : "0"} onChange={(e) => saisir(l.produitId, "casse", e.target.value)} aria-label={`Casse de ${l.nom}`} />
                            </td>
                            <td style={{ textAlign: "right" }}>
                              <input className="inv-input-physique" inputMode="decimal" value={s.compte} placeholder={String(l.sfCompte)} onChange={(e) => saisir(l.produitId, "compte", e.target.value)} aria-label={`Quantité comptée de ${l.nom}`} />
                            </td>
                            <td style={{ textAlign: "right" }} className={l.ecart < 0 ? "texte-erreur" : l.ecart > 0 ? "texte-succes" : "texte-discret"}>
                              {l.ecart === 0 ? "—" : l.ecart > 0 ? `+${l.ecart}` : l.ecart}
                            </td>
                            <td style={{ textAlign: "right" }}>{l.valeurVente ? formatMontant(l.valeurVente, l.devise) : ""}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {argent && <BlocArgent argent={argent} especes={especes} onEspeces={(d, v) => setEspeces((e) => ({ ...e, [d]: v }))} />}

              {difference && (
                <div className="champ">
                  <label className="hc-text-label" htmlFor="fermeture-motif">Pourquoi cette différence ? (obligatoire)</label>
                  <input id="fermeture-motif" value={motif} maxLength={300} onChange={(e) => setMotif(e.target.value)} placeholder="Ex. client parti sans payer, bouteille offerte…" />
                </div>
              )}

              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-3)" }}>
                <Button type="button" disabled={enEnvoi || prep.comptesOuverts.length > 0 || saisieInvalide} onClick={fermer}>
                  {enEnvoi ? "Fermeture…" : "Fermer la journée"}
                </Button>
              </div>
            </>
          )}
        </>
      )}

      {onglet === "historique" && (
        <>
          {fermetures.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--hc-space-3)", alignItems: "flex-end" }}>
              {!vendeur && pointsVente.length > 1 && (
                <div className="champ" style={{ minWidth: 180 }}>
                  <label className="hc-text-label" htmlFor="filtre-point">Point de vente</label>
                  <select id="filtre-point" value={filtrePoint} onChange={(e) => setFiltrePoint(e.target.value)}>
                    <option value="">Tous</option>
                    {pointsVente.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
                  </select>
                </div>
              )}
              {mois.length > 1 && (
                <div className="champ" style={{ minWidth: 160 }}>
                  <label className="hc-text-label" htmlFor="filtre-mois">Mois</label>
                  <select id="filtre-mois" value={filtreMois} onChange={(e) => setFiltreMois(e.target.value)}>
                    <option value="">Tous</option>
                    {mois.map((m) => <option key={m} value={m}>{new Date(`${m}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</option>)}
                  </select>
                </div>
              )}
              <Button type="button" size="sm" variant="secondary" disabled={visibles.length === 0} onClick={() => exporter(visibles)}>
                Excel ({visibles.length} journée{visibles.length > 1 ? "s" : ""})
              </Button>
              <Button type="button" size="sm" variant="secondary" disabled={visibles.length === 0 || visibles.length > 62} onClick={() => imprimer(visibles)} title={visibles.length > 62 ? "62 fiches au plus : choisissez un point ou un mois" : undefined}>
                Imprimer les fiches
              </Button>
            </div>
          )}
          {fermetures.length === 0 ? (
            <p className="hc-text-body texte-discret">Aucune journée fermée pour l'instant.</p>
          ) : (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>Fermée le</th>
                    <th>Point de vente</th>
                    <th>Par</th>
                    <th style={{ textAlign: "right" }}>Dû</th>
                    <th style={{ textAlign: "right" }}>Remis</th>
                    <th style={{ textAlign: "right" }}>Différence</th>
                    <th>Statut</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((f) => (
                    <tr key={f.id} aria-selected={detail?.id === f.id}>
                      <td>{heure(f.fin)}</td>
                      <td>{nomPoint(f.pointDeVenteId)}</td>
                      <td>{f.fermeeParNom}</td>
                      <td style={{ textAlign: "right" }}>{montants(f.argent, "du")}</td>
                      <td style={{ textAlign: "right" }}>{montants(f.argent, "remis")}</td>
                      <td style={{ textAlign: "right" }} className={aUneDifference(f.argent) ? "texte-erreur" : "texte-discret"}>{aUneDifference(f.argent) ? montants(f.argent, "difference", true) : "—"}</td>
                      <td>
                        <StatusBadge tone={f.statut === "FERMEE" ? "success" : "warning"} label={LIBELLE_STATUT_FERMETURE[f.statut]} />
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setDetail(detail?.id === f.id ? null : f)}>
                          {detail?.id === f.id ? "Masquer" : "Voir"}
                        </Button>{" "}
                        {peutRouvrir && dernieres.has(f.id) && (
                          <Button type="button" size="sm" variant="secondary" onClick={() => setReouverture({ id: f.id, motif: "" })}>
                            Rouvrir
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {reouverture && (
            <div className="champ" style={{ marginTop: "var(--hc-space-3)" }}>
              <label className="hc-text-label" htmlFor="reouverture-motif">Pourquoi rouvrir cette journée ? (obligatoire)</label>
              <input id="reouverture-motif" value={reouverture.motif} maxLength={300} onChange={(e) => setReouverture({ ...reouverture, motif: e.target.value })} placeholder="Ex. comptage oublié, erreur de saisie…" />
              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-2)" }}>
                <Button type="button" disabled={enEnvoi} onClick={rouvrir}>Rouvrir la journée</Button>
                <Button type="button" variant="secondary" onClick={() => setReouverture(null)}>Annuler</Button>
              </div>
              <p className="hc-text-caption texte-discret">La moisie, la casse et les écarts déclarés à cette fermeture sont annulés ; le vendeur compte à nouveau.</p>
            </div>
          )}

          {detail && (
            <>
              <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-4)" }}>
                <Button type="button" size="sm" onClick={() => imprimer([detail])}>Imprimer la fiche</Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => exporter([detail])}>Excel</Button>
              </div>
              <DetailFermeture f={detail} nomPoint={nomPoint(detail.pointDeVenteId)} />
            </>
          )}
        </>
      )}
    </div>
  );
}

function montants(a: ArgentFermeture, cle: "du" | "remis" | "difference", avecSigne = false): string {
  const parts = DEVISES.filter((d) => a[d][cle] !== 0).map((d) => (avecSigne ? signe(a[d][cle], d) : formatMontant(a[d][cle], d)));
  return parts.length ? parts.join(" + ") : "0";
}

/** L'argent de la journée, une colonne par devise (jamais additionnées). */
function BlocArgent({ argent, especes, onEspeces }: { argent: ArgentFermeture; especes?: Record<string, string>; onEspeces?: (devise: string, valeur: string) => void }) {
  const devises = DEVISES.filter((d) => argent[d].ventes || argent[d].manquants || argent[d].especesRemises || d === "CDF");
  const ligne = (libelle: string, cle: keyof ArgentFermeture["USD"], options: { gras?: boolean; discret?: boolean } = {}) => (
    <tr style={options.gras ? { fontWeight: 700 } : undefined} className={options.discret ? "texte-discret" : undefined}>
      <td>{libelle}</td>
      {devises.map((d) => (
        <td key={d} style={{ textAlign: "right" }}>
          {formatMontant(argent[d][cle] ?? 0, d)}
        </td>
      ))}
    </tr>
  );
  return (
    <div className="carte-tableau" style={{ marginTop: "var(--hc-space-3)", maxWidth: 640 }}>
      <table className="tableau tableau--dense">
        <thead>
          <tr>
            <th>Argent</th>
            {devises.map((d) => (
              <th key={d} style={{ textAlign: "right" }}>{d === "USD" ? "Dollars" : "Francs"}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ligne("Ventes de la journée", "ventes", { discret: true })}
          {ligne("Mis sur la note d'une chambre", "chambres", { discret: true })}
          {devises.some((d) => argent[d].credits) ? ligne("Crédits accordés (à payer par les clients)", "credits", { discret: true }) : null}
          {devises.some((d) => argent[d].recouvrements) ? ligne("Dont crédits payés aujourd'hui par les clients", "recouvrements", { discret: true }) : null}
          {ligne("Espèces encaissées", "especes")}
          {ligne("Mobile money", "mobileMoney")}
          {ligne("Manquants au comptage (prix de vente)", "manquants")}
          {ligne("Total dû", "du", { gras: true })}
          <tr>
            <td>Espèces remises</td>
            {devises.map((d) => (
              <td key={d} style={{ textAlign: "right" }}>
                {onEspeces ? (
                  <input className="inv-input-physique" style={{ width: 120 }} inputMode="decimal" value={especes?.[d] ?? ""} placeholder="0" onChange={(e) => onEspeces(d, e.target.value)} aria-label={`Espèces remises en ${d === "USD" ? "dollars" : "francs"}`} />
                ) : (
                  formatMontant(argent[d].especesRemises, d)
                )}
              </td>
            ))}
          </tr>
          {ligne("Remis (espèces + mobile money)", "remis", { gras: true })}
          <tr style={{ fontWeight: 700 }}>
            <td>Différence</td>
            {devises.map((d) => (
              <td key={d} style={{ textAlign: "right" }} className={argent[d].difference < 0 ? "texte-erreur" : argent[d].difference > 0 ? "texte-succes" : undefined}>
                {argent[d].difference === 0 ? "—" : signe(argent[d].difference, d)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function DetailFermeture({ f, nomPoint }: { f: FermetureJournee; nomPoint: string }) {
  return (
    <div style={{ marginTop: "var(--hc-space-4)" }}>
      <h2 className="hc-text-heading">
        {nomPoint} · fermée le {heure(f.fin)} par {f.fermeeParNom}
      </h2>
      {f.motifDifference && <p className="hc-text-body">Motif de la différence : {f.motifDifference}</p>}
      {f.statut === "ROUVERTE" && (
        <p className="hc-text-body texte-erreur">
          Rouverte le {heure(f.rouverteLe)} par {f.rouverteParNom} : {f.motifReouverture}
        </p>
      )}
      <div className="carte-tableau">
        <table className="tableau tableau--une-ligne tableau--dense">
          <thead>
            <tr>
              <th>Article</th>
              <th style={{ textAlign: "right" }}>SI</th>
              <th style={{ textAlign: "right" }}>Entrée</th>
              <th style={{ textAlign: "right" }}>ST</th>
              <th style={{ textAlign: "right" }}>Vente</th>
              <th style={{ textAlign: "right" }}>Moisie</th>
              <th style={{ textAlign: "right" }}>Casse</th>
              <th style={{ textAlign: "right" }}>SF</th>
              <th style={{ textAlign: "right" }}>Écart</th>
              <th style={{ textAlign: "right" }}>Valeur vente</th>
            </tr>
          </thead>
          <tbody>
            {(f.lignes as LigneFermeture[]).map((l) => (
              <tr key={l.produitId}>
                <td>{l.nom}</td>
                <td style={{ textAlign: "right" }}>{l.si}</td>
                <td style={{ textAlign: "right" }}>{l.entree || ""}</td>
                <td style={{ textAlign: "right" }}>{l.st}</td>
                <td style={{ textAlign: "right" }}>{l.vente || ""}</td>
                <td style={{ textAlign: "right" }}>{l.moisie || ""}</td>
                <td style={{ textAlign: "right" }}>{l.casse || ""}</td>
                <td style={{ textAlign: "right" }}>{l.sfCompte}</td>
                <td style={{ textAlign: "right" }} className={l.ecart < 0 ? "texte-erreur" : undefined}>{l.ecart ? (l.ecart > 0 ? `+${l.ecart}` : l.ecart) : ""}</td>
                <td style={{ textAlign: "right" }}>{l.valeurVente ? formatMontant(l.valeurVente, l.devise) : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <BlocArgent argent={f.argent} />
    </div>
  );
}
