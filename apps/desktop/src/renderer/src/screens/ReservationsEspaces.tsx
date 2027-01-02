import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { CatalogueEspaces, ProfilConnecte, ReservationEspace } from "@hotel-chicago/types";
import {
  LIBELLE_ETAT_PAIEMENT_ESPACE,
  MODE_ESPECES,
  decalerJour,
  instantLubumbashi,
  jourEtHeureLubumbashi,
  libellePeriode,
  periodeDepuisSaisie,
  semaineDe,
  libelleTarif,
  lireTarifs,
  modesDeLHotel,
  peutFaire,
  peutTenirCaisse,
  prixLocation,
  raisonRefusAjustement,
  raisonRefusModePaiement,
  raisonRefusPaiementEspace,
  raisonRefusReservation,
} from "@hotel-chicago/regles";
import { Button, StatusBadge } from "@hotel-chicago/ui";
import { CalendarDays } from "lucide-react";

type Devise = "USD" | "CDF";
type Paiement = { mode: string; reference: string };
const ESPECES: Paiement = { mode: MODE_ESPECES, reference: "" };

const montant = (n: number, d: Devise) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: d === "USD" ? 2 : 0, maximumFractionDigits: d === "USD" ? 2 : 0 })} ${d}`;
/** Heures et jours toujours à Lubumbashi (comme le serveur), quel que soit le fuseau de l'ordinateur. */
const heure = (iso: string) => jourEtHeureLubumbashi(iso).heure;
const aujourdhui = () => jourEtHeureLubumbashi(new Date()).jour;
const jourLong = (jour: string) => new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const lireNombre = (t: string) => Number(t.trim().replace(/\s/g, "").replace(",", "."));

const TONS: Record<ReservationEspace["etatPaiement"], "warning" | "info" | "success"> = { A_PAYER: "warning", ACOMPTE_PAYE: "info", SOLDEE: "success" };

interface Saisie {
  espaceId: string;
  typeActiviteId: string;
  clientNom: string;
  clientTelephone: string;
  jour: string;
  heureDebut: string;
  heureFin: string;
  invites: string;
  optionIds: string[];
  convenu: string;
  motif: string;
  note: string;
}

/**
 * Lot 7.2 : réservations d'espaces — calendrier de la semaine, réservation (prix calculé sur l'appareil par la même règle que le serveur, qui
 * a le dernier mot), encaissement par la caisse (une entrée de la caisse centrale, avec son bon d'entrée) et annulation motivée.
 */
export function ReservationsEspaces({ client, utilisateur, catalogue }: { client: ClientApi; utilisateur: ProfilConnecte; catalogue: CatalogueEspaces }) {
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];
  const reserve = peutFaire(utilisateur.role, "RESERVER_ESPACE", presents);
  const tientCaisse = peutTenirCaisse(utilisateur.role, presents);
  const modes = modesDeLHotel(utilisateur.organisation?.modesPaiement);

  const [lundi, setLundi] = useState(() => semaineDe(aujourdhui())[0]);
  const [liste, setListe] = useState<ReservationEspace[] | null>(null);
  const [choisie, setChoisie] = useState<ReservationEspace | null>(null);
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [paiement, setPaiement] = useState<{ montant: string; p: Paiement } | null>(null);
  const [motifAnnulation, setMotifAnnulation] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function charger() {
    client
      .listerReservationsEspaces({ du: instantLubumbashi(lundi, 0).toISOString(), au: instantLubumbashi(decalerJour(lundi, 7), 0).toISOString() })
      .then((l) => {
        setListe(l);
        setChoisie((c) => (c ? l.find((r) => r.id === c.id) ?? c : null));
      })
      .catch((e: Error) => setErreur(e.message));
  }
  useEffect(charger, [client, lundi]);

  async function executer<T>(action: () => Promise<T>, succes: (r: T) => string): Promise<T | null> {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      const r = await action();
      setMessage(succes(r));
      charger();
      return r;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return null;
    } finally {
      setEnEnvoi(false);
    }
  }

  // ─── Calendrier : les 7 jours, chaque réservation sous le jour où elle commence (et ceux qu'elle occupe).
  const jours = useMemo(
    () =>
      semaineDe(lundi).map((jour) => {
        const debut = instantLubumbashi(jour, 0);
        const fin = instantLubumbashi(decalerJour(jour, 1), 0);
        return { jour, reservations: (liste ?? []).filter((r) => new Date(r.debut) < fin && new Date(r.fin) > debut) };
      }),
    [liste, lundi]
  );

  // ─── Nouvelle réservation : prix calculé pendant la saisie.
  const espacesActifs = catalogue.espaces.filter((e) => e.actif && e.tarifs.length > 0);
  const espace = saisie ? catalogue.espaces.find((e) => e.id === saisie.espaceId) : undefined;
  const tarifs = espace ? lireTarifs(espace.tarifs) : [];
  const tarif = saisie ? tarifs.find((t) => t.typeActiviteId === saisie.typeActiviteId) : undefined;
  // Une fin avant le début = le lendemain (soirée de 18 h à 2 h).
  const periode = useMemo(() => (saisie ? periodeDepuisSaisie(saisie.jour, saisie.heureDebut, saisie.heureFin) : null), [saisie?.jour, saisie?.heureDebut, saisie?.heureFin]);
  const optionsPossibles = catalogue.options.filter((o) => o.actif && (!tarif || o.devise === tarif.devise));
  const detail =
    saisie && tarif && periode
      ? prixLocation(
          tarif,
          { ...periode, invites: Number(saisie.invites) || 0 },
          optionsPossibles.filter((o) => saisie.optionIds.includes(o.id)).map((o) => ({ id: o.id, nom: o.nom, prix: Number(o.prix), devise: o.devise, parInvite: o.parInvite })),
          catalogue.acomptePourcent
        )
      : null;

  function nouvelle() {
    const e = espacesActifs[0];
    setSaisie({
      espaceId: e?.id ?? "",
      typeActiviteId: e?.tarifs[0]?.typeActiviteId ?? "",
      clientNom: "",
      clientTelephone: "",
      jour: aujourdhui(),
      heureDebut: "16:00",
      heureFin: "23:00",
      invites: "",
      optionIds: [],
      convenu: "",
      motif: "",
      note: "",
    });
    setChoisie(null);
    setErreur(null);
    setMessage(null);
  }

  async function reserver() {
    if (!saisie || !espace || !periode) return setErreur("Choisissez l'espace, le jour et les heures.");
    if (!tarif) return setErreur("Cet espace n'a pas de prix pour cette activité : fixez-le d'abord dans la grille de tarifs.");
    const invites = saisie.invites.trim() ? lireNombre(saisie.invites) : 0;
    const refus = raisonRefusReservation({ clientNom: saisie.clientNom, debut: periode.debut, fin: periode.fin, invites, capacite: espace.capacite, espaceNom: espace.nom });
    if (refus) return setErreur(refus);
    const convenu = saisie.convenu.trim() ? lireNombre(saisie.convenu) : null;
    const refusPrix = detail ? raisonRefusAjustement(detail.total, convenu, saisie.motif) : null;
    if (refusPrix) return setErreur(refusPrix);
    const r = await executer(
      () =>
        client.reserverEspace({
          espaceId: espace.id,
          typeActiviteId: saisie.typeActiviteId,
          clientNom: saisie.clientNom.trim(),
          clientTelephone: saisie.clientTelephone.trim() || null,
          debut: periode.debut.toISOString(),
          fin: periode.fin.toISOString(),
          invites,
          optionIds: saisie.optionIds.filter((id) => optionsPossibles.some((o) => o.id === id)),
          montantConvenu: convenu,
          motifAjustement: saisie.motif.trim() || null,
          note: saisie.note.trim() || null,
        }),
      (x) => `✓ « ${x.espaceNom} » réservé pour ${x.clientNom}. ${x.acompteDu > 0 ? `Acompte à encaisser : ${montant(x.acompteDu, x.devise)} (la caisse est prévenue).` : ""}`
    );
    if (r) {
      setSaisie(null);
      setLundi(semaineDe(jourEtHeureLubumbashi(r.debut).jour)[0]);
      setChoisie(r);
    }
  }

  async function encaisser() {
    if (!choisie || !paiement) return;
    const m = lireNombre(paiement.montant);
    const refus = raisonRefusPaiementEspace(m, choisie.reste, choisie.devise) ?? raisonRefusModePaiement(paiement.p.mode, paiement.p.reference, modes);
    if (refus) return setErreur(refus);
    const r = await executer(
      () => client.payerReservationEspace(choisie.id, { montant: m, ...(paiement.p.mode === MODE_ESPECES ? {} : { modePaiement: paiement.p.mode, referencePaiement: paiement.p.reference.trim() }) }),
      (x) => {
        const bon = x.paiements[x.paiements.length - 1]?.numeroBon;
        return `✓ ${montant(m, x.devise)} encaissés${bon ? ` — bon d'entrée ${bon} (à imprimer dans « Caisse centrale », onglet « Bons »)` : ""}.`;
      }
    );
    if (r) {
      setChoisie(r);
      setPaiement(null);
    }
  }

  async function annuler() {
    if (!choisie || motifAnnulation === null) return;
    if (!motifAnnulation.trim()) return setErreur("Indiquez pourquoi vous annulez cette réservation.");
    const r = await executer(() => client.annulerReservationEspace(choisie.id, motifAnnulation.trim()), (x) => `Réservation de ${x.clientNom} annulée.${x.paye > 0 ? ` ${montant(x.paye, x.devise)} déjà reçus restent à la caisse.` : ""}`);
    if (r) {
      setChoisie(r);
      setMotifAnnulation(null);
    }
  }

  const nomActivite = (id: string) => catalogue.activites.find((a) => a.id === id)?.nom ?? "—";

  return (
    <>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p role="status" className="hc-text-body texte-succes">{message}</p>}

      <div style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "center", flexWrap: "wrap" }}>
        <Button type="button" variant="secondary" onClick={() => setLundi((l) => decalerJour(l, -7))}>
          ‹ Semaine d'avant
        </Button>
        <span className="hc-text-label">
          Semaine du {new Date(`${lundi}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}
        </span>
        <Button type="button" variant="secondary" onClick={() => setLundi((l) => decalerJour(l, 7))}>
          Semaine d'après ›
        </Button>
        <Button type="button" variant="secondary" onClick={() => setLundi(semaineDe(aujourdhui())[0])}>
          Cette semaine
        </Button>
        {reserve && !saisie && (
          <Button type="button" onClick={nouvelle} disabled={espacesActifs.length === 0}>
            Nouvelle réservation
          </Button>
        )}
      </div>
      {reserve && espacesActifs.length === 0 && <p className="hc-text-caption texte-discret">Aucun espace avec un prix : remplissez d'abord la grille de tarifs (onglet « Espaces »).</p>}

      {saisie && (
        <div className="carte-formulaire formulaire" role="region" aria-label="Nouvelle réservation">
          <span className="hc-text-label">Nouvelle réservation</span>
          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-espace">Espace</label>
              <select
                id="res-espace"
                value={saisie.espaceId}
                onChange={(e) => {
                  const esp = catalogue.espaces.find((x) => x.id === e.target.value);
                  setSaisie({ ...saisie, espaceId: e.target.value, typeActiviteId: esp?.tarifs.some((t) => t.typeActiviteId === saisie.typeActiviteId) ? saisie.typeActiviteId : esp?.tarifs[0]?.typeActiviteId ?? "" });
                }}
              >
                {espacesActifs.map((e) => (
                  <option key={e.id} value={e.id}>{e.nom}{e.capacite ? ` (${e.capacite} pers.)` : ""}</option>
                ))}
              </select>
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-activite">Activité</label>
              <select id="res-activite" value={saisie.typeActiviteId} onChange={(e) => setSaisie({ ...saisie, typeActiviteId: e.target.value, optionIds: [] })}>
                {tarifs.map((t) => (
                  <option key={t.typeActiviteId} value={t.typeActiviteId}>{nomActivite(t.typeActiviteId)} — {libelleTarif(t)}</option>
                ))}
              </select>
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-client">Client</label>
              <input id="res-client" value={saisie.clientNom} maxLength={120} onChange={(e) => setSaisie({ ...saisie, clientNom: e.target.value })} placeholder="Nom du client" />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-tel">Téléphone</label>
              <input id="res-tel" value={saisie.clientTelephone} maxLength={30} onChange={(e) => setSaisie({ ...saisie, clientTelephone: e.target.value })} placeholder="Facultatif" />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-jour">Jour</label>
              <input id="res-jour" type="date" value={saisie.jour} onChange={(e) => setSaisie({ ...saisie, jour: e.target.value })} />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-debut">De</label>
              <input id="res-debut" type="time" step={900} value={saisie.heureDebut} onChange={(e) => setSaisie({ ...saisie, heureDebut: e.target.value })} />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-fin">À</label>
              <input id="res-fin" type="time" step={900} value={saisie.heureFin} onChange={(e) => setSaisie({ ...saisie, heureFin: e.target.value })} />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-invites">Invités</label>
              <input id="res-invites" inputMode="numeric" value={saisie.invites} onChange={(e) => setSaisie({ ...saisie, invites: e.target.value })} placeholder="0" />
            </div>
          </div>
          {periode && <p className="hc-text-caption texte-discret">Réservé {libellePeriode(periode.debut, periode.fin)} (heure de Lubumbashi).</p>}

          {optionsPossibles.length > 0 && (
            <div style={{ display: "flex", gap: "var(--hc-space-3)", flexWrap: "wrap" }}>
              {optionsPossibles.map((o) => (
                <label key={o.id} className="hc-text-body" style={{ display: "flex", gap: "var(--hc-space-1)", alignItems: "center" }}>
                  <input
                    type="checkbox"
                    checked={saisie.optionIds.includes(o.id)}
                    onChange={(e) => setSaisie({ ...saisie, optionIds: e.target.checked ? [...saisie.optionIds, o.id] : saisie.optionIds.filter((x) => x !== o.id) })}
                  />
                  {o.nom} ({montant(Number(o.prix), o.devise)}{o.parInvite ? " par invité" : ""})
                </label>
              ))}
            </div>
          )}

          {detail && (
            <div className="hc-text-body" aria-live="polite">
              <div>Location : {detail.libelleUnites} → {montant(detail.location, detail.devise)}</div>
              {detail.options.map((o) => <div key={o.id}>{o.nom} : {montant(o.montant, detail.devise)}</div>)}
              <div><strong>Total calculé : {montant(detail.total, detail.devise)}</strong> · à la réservation ({catalogue.acomptePourcent} %) : {montant(detail.acompte, detail.devise)}</div>
            </div>
          )}

          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-convenu">Prix convenu (si différent)</label>
              <input id="res-convenu" inputMode="decimal" value={saisie.convenu} onChange={(e) => setSaisie({ ...saisie, convenu: e.target.value })} placeholder="Vide = prix calculé" />
            </div>
            {saisie.convenu.trim() && (
              <div className="champ">
                <label className="hc-text-label" htmlFor="res-motif">Pourquoi ce prix ?</label>
                <input id="res-motif" value={saisie.motif} maxLength={300} onChange={(e) => setSaisie({ ...saisie, motif: e.target.value })} placeholder="Client fidèle, geste commercial…" />
              </div>
            )}
            <div className="champ">
              <label className="hc-text-label" htmlFor="res-note">Note</label>
              <input id="res-note" value={saisie.note} maxLength={500} onChange={(e) => setSaisie({ ...saisie, note: e.target.value })} placeholder="Facultatif" />
            </div>
          </div>
          {saisie.convenu.trim() && detail && lireNombre(saisie.convenu) < detail.total && <p className="hc-text-caption texte-discret">Une baisse du prix est signalée au patron.</p>}

          <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
            <Button type="button" onClick={() => void reserver()} disabled={enEnvoi}>{enEnvoi ? "…" : "Réserver"}</Button>
            <Button type="button" variant="secondary" onClick={() => setSaisie(null)}>Annuler</Button>
          </div>
        </div>
      )}

      {choisie && (
        <div className="carte-formulaire formulaire" role="region" aria-label="Réservation">
          <span className="hc-text-label">
            {choisie.espaceNom} — {choisie.activiteNom} — {choisie.clientNom}
            {choisie.clientTelephone ? ` (${choisie.clientTelephone})` : ""}
          </span>
          <p className="hc-text-body">
            {libellePeriode(new Date(choisie.debut), new Date(choisie.fin))}
            {choisie.invites ? ` · ${choisie.invites} invités` : ""}
          </p>
          <p className="hc-text-body">
            Total : <strong>{montant(choisie.montantTotal, choisie.devise)}</strong>
            {choisie.montantTotal !== choisie.montantCalcule ? ` (calculé : ${montant(choisie.montantCalcule, choisie.devise)} — ${choisie.motifAjustement ?? ""})` : ""} · payé : {montant(choisie.paye, choisie.devise)} · reste : {montant(choisie.reste, choisie.devise)}
          </p>
          {choisie.options.length > 0 && <p className="hc-text-caption texte-discret">Options : {choisie.options.map((o) => `${o.nom} (${montant(o.montant, choisie.devise)})`).join(", ")}</p>}
          {choisie.note && <p className="hc-text-caption texte-discret">Note : {choisie.note}</p>}
          {choisie.statut === "ANNULEE" ? (
            <StatusBadge tone="neutral" label={`Annulée par ${choisie.annuleParNom ?? "—"} : ${choisie.motifAnnulation ?? ""}`} />
          ) : (
            <StatusBadge tone={TONS[choisie.etatPaiement]} label={LIBELLE_ETAT_PAIEMENT_ESPACE[choisie.etatPaiement]} />
          )}
          {choisie.paiements.length > 0 && (
            <table className="tableau">
              <thead><tr><th>Bon</th><th>Montant</th><th>Mode</th><th>Reçu par</th><th>Le</th></tr></thead>
              <tbody>
                {choisie.paiements.map((p) => (
                  <tr key={p.versementId}>
                    <td>{p.numeroBon ?? "—"}</td>
                    <td>{montant(p.montant, choisie.devise)}</td>
                    <td>{p.modePaiement ?? "Espèces"}{p.referencePaiement ? ` (${p.referencePaiement})` : ""}</td>
                    <td>{p.recuParNom ?? "—"}</td>
                    <td>{p.recuLe ? new Date(p.recuLe).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {choisie.statut !== "ANNULEE" && (
            <div style={{ display: "flex", gap: "var(--hc-space-2)", flexWrap: "wrap" }}>
              {tientCaisse && choisie.reste > 0 && !paiement && (
                <Button type="button" onClick={() => {
                  const du = Math.max(0, Math.round((choisie.acompteDu - choisie.paye) * 100) / 100);
                  setPaiement({ montant: String(du > 0 ? du : choisie.reste).replace(".", ","), p: ESPECES });
                }}>
                  Encaisser
                </Button>
              )}
              {reserve && motifAnnulation === null && (
                <Button type="button" variant="secondary" onClick={() => setMotifAnnulation("")}>Annuler la réservation</Button>
              )}
              <Button type="button" variant="secondary" onClick={() => setChoisie(null)}>Fermer</Button>
            </div>
          )}
          {!tientCaisse && choisie.statut !== "ANNULEE" && choisie.reste > 0 && <p className="hc-text-caption texte-discret">L'argent se paie à la caisse : c'est elle qui l'encaisse ici.</p>}

          {paiement && (
            <div className="champs-grille">
              <div className="champ">
                <label className="hc-text-label" htmlFor="pay-montant">Montant reçu ({choisie.devise})</label>
                <input id="pay-montant" inputMode="decimal" value={paiement.montant} onChange={(e) => setPaiement({ ...paiement, montant: e.target.value })} />
              </div>
              <div className="champ">
                <label className="hc-text-label" htmlFor="pay-mode">Mode de paiement</label>
                <select id="pay-mode" value={paiement.p.mode} onChange={(e) => setPaiement({ ...paiement, p: { ...paiement.p, mode: e.target.value } })}>
                  {modes.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </div>
              {paiement.p.mode !== MODE_ESPECES && (
                <div className="champ">
                  <label className="hc-text-label" htmlFor="pay-ref">N° de transaction (obligatoire)</label>
                  <input id="pay-ref" value={paiement.p.reference} maxLength={80} onChange={(e) => setPaiement({ ...paiement, p: { ...paiement.p, reference: e.target.value } })} />
                </div>
              )}
              <Button type="button" onClick={() => void encaisser()} disabled={enEnvoi}>{enEnvoi ? "…" : "Enregistrer le paiement"}</Button>
              <Button type="button" variant="secondary" onClick={() => setPaiement(null)}>Annuler</Button>
            </div>
          )}
          {motifAnnulation !== null && (
            <div style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "end" }}>
              <div className="champ" style={{ flex: 1 }}>
                <label className="hc-text-label" htmlFor="annul-motif">Pourquoi annuler ?</label>
                <input id="annul-motif" value={motifAnnulation} maxLength={300} onChange={(e) => setMotifAnnulation(e.target.value)} placeholder="Le client renonce, erreur de date…" />
              </div>
              <Button type="button" onClick={() => void annuler()} disabled={enEnvoi}>Confirmer l'annulation</Button>
              <Button type="button" variant="secondary" onClick={() => setMotifAnnulation(null)}>Retour</Button>
            </div>
          )}
        </div>
      )}

      {liste === null ? (
        <p className="hc-text-body texte-discret">Chargement…</p>
      ) : liste.length === 0 ? (
        <div className="etat-vide">
          <CalendarDays size={32} aria-hidden="true" />
          <p className="hc-text-body">Aucune réservation cette semaine.</p>
        </div>
      ) : (
        jours
          .filter((j) => j.reservations.length > 0)
          .map((j) => (
            <section key={j.jour} aria-label={jourLong(j.jour)}>
              <h2 className="hc-text-label" style={{ textTransform: "capitalize" }}>{jourLong(j.jour)}</h2>
              <table className="tableau">
                <tbody>
                  {j.reservations.map((r) => (
                    <tr key={r.id} onClick={() => { setChoisie(r); setSaisie(null); setPaiement(null); setMotifAnnulation(null); }} style={{ cursor: "pointer", opacity: r.statut === "ANNULEE" ? 0.55 : 1 }}>
                      <td>{heure(r.debut)} – {heure(r.fin)}</td>
                      <td><strong>{r.espaceNom}</strong></td>
                      <td>{r.activiteNom} — {r.clientNom}</td>
                      <td>{r.invites ? `${r.invites} invités` : ""}</td>
                      <td>{montant(r.montantTotal, r.devise)}</td>
                      <td>
                        {r.statut === "ANNULEE" ? <StatusBadge tone="neutral" label="Annulée" /> : <StatusBadge tone={TONS[r.etatPaiement]} label={LIBELLE_ETAT_PAIEMENT_ESPACE[r.etatPaiement]} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))
      )}
    </>
  );
}
