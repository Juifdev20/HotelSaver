import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { Devise, FermetureJournee, PointDeVente, ProfilConnecte, VenteCafeteria } from "@hotel-chicago/types";
import { moyenneDesJoursPasses, suiviEnDirect, totalDuSuivi, ventesParJour, type JourDeVentes } from "@hotel-chicago/regles";
import { Button, StatusBadge, formatMontant as formatMontantUi } from "@hotel-chicago/ui";
import { RefreshCw } from "lucide-react";

type Code = "USD" | "CDF";
const formatMontant = (n: number, d: Code) => formatMontantUi(n, d as Devise);
const heure = (t: number | null) => (t === null ? "—" : new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
const jourCourt = (t: number) => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Africa/Lubumbashi" });
const ACTUALISATION_MS = 30_000;
const PERIODES = [7, 14, 30] as const;

/**
 * Suivi en direct des comptoirs (lot 3, étape 2) : pour le comptable et le patron, ce que chaque point de vente a déjà vendu et encaissé depuis
 * sa dernière fermeture, avant même qu'il ferme ; puis les ventes des derniers jours. Tout est calculé sur l'appareil à partir des reçus
 * synchronisés (marche sans connexion ; les ventes des autres postes arrivent à chaque synchronisation). Relu toutes les 30 secondes.
 */
export function EcranSuiviComptoirs({ client, utilisateur, onOuvrirFermetures }: { client: ClientApi; utilisateur: ProfilConnecte; onOuvrirFermetures?: () => void }) {
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [ventes, setVentes] = useState<VenteCafeteria[]>([]);
  const [fermetures, setFermetures] = useState<FermetureJournee[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [lu, setLu] = useState<number | null>(null);
  const [maintenant, setMaintenant] = useState(() => new Date());
  const [jours, setJours] = useState<(typeof PERIODES)[number]>(7);
  const [devise, setDevise] = useState<Code>("CDF");
  const [pointGraphique, setPointGraphique] = useState<string>("");

  async function charger() {
    try {
      const [p, v, f] = await Promise.all([client.listerPointsDeVente(), client.listerVentesCafeteria(), client.listerFermetures()]);
      setPoints(p);
      setVentes(v);
      setFermetures(f);
      setErreur(null);
      setLu(Date.now());
      setMaintenant(new Date());
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    }
  }
  useEffect(() => {
    void charger();
    const t = setInterval(() => void charger(), ACTUALISATION_MS);
    return () => clearInterval(t);
  }, [client]);

  const principalId = utilisateur.pointDeVentePrincipalId ?? points.find((p) => p.principal)?.id ?? null;
  const suivi = useMemo(() => suiviEnDirect(points, ventes, fermetures, principalId, maintenant), [points, ventes, fermetures, principalId, maintenant]);
  const total = totalDuSuivi(suivi);
  const historique = useMemo(() => ventesParJour(ventes, jours, principalId, pointGraphique || null, maintenant), [ventes, jours, principalId, pointGraphique, maintenant]);
  const moyenne = moyenneDesJoursPasses(historique, devise);
  // La devise par défaut suit les ventes : un hôtel qui vend en dollars voit d'abord les dollars.
  useEffect(() => {
    if (total.CDF === 0 && total.USD > 0) setDevise("USD");
  }, [total.CDF, total.USD]);
  const debutDuJour = historique[historique.length - 1]?.debut ?? 0;

  return (
    <div className="page" data-testid="suivi-comptoirs">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Suivi des comptoirs</h1>
          <p className="hc-text-body page__sous-titre">
            Ce que chaque comptoir a déjà vendu depuis sa dernière fermeture. {lu !== null && <span className="texte-discret">Mis à jour à {heure(lu)}.</span>}
          </p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={() => void charger()} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}

      <div className="carte-tableau">
        <table className="tableau tableau--une-ligne tableau--dense">
          <thead>
            <tr>
              <th>Comptoir</th>
              <th>Journée</th>
              <th style={{ textAlign: "right" }}>Reçus</th>
              <th style={{ textAlign: "right" }}>Ventes (francs)</th>
              <th style={{ textAlign: "right" }}>Ventes (dollars)</th>
              <th style={{ textAlign: "right" }} title="Espèces que le vendeur doit avoir en caisse">Espèces attendues</th>
              <th style={{ textAlign: "right" }}>Mobile money</th>
              <th style={{ textAlign: "right" }}>Dernier reçu</th>
            </tr>
          </thead>
          <tbody>
            {suivi.map((s) => {
              const fermeeAujourdhui = s.derniereFermeture !== null && s.derniereFermeture >= debutDuJour && s.argent.nombreRecus === 0;
              return (
                <tr key={s.pointDeVenteId}>
                  <td><strong>{s.nom}</strong></td>
                  <td>
                    {fermeeAujourdhui ? (
                      <StatusBadge tone="success" label={`Fermée à ${heure(s.derniereFermeture)}`} />
                    ) : (
                      <StatusBadge tone="info" label={`Ouverte depuis ${s.debut >= debutDuJour ? heure(s.debut) : jourCourt(s.debut) + " " + heure(s.debut)}`} />
                    )}
                  </td>
                  <td style={{ textAlign: "right" }}>{s.argent.nombreRecus}</td>
                  <td style={{ textAlign: "right" }}>{s.argent.CDF.ventes ? formatMontant(s.argent.CDF.ventes, "CDF") : "—"}</td>
                  <td style={{ textAlign: "right" }}>{s.argent.USD.ventes ? formatMontant(s.argent.USD.ventes, "USD") : "—"}</td>
                  <td style={{ textAlign: "right" }}>{especes(s.argent.CDF.especes, s.argent.USD.especes)}</td>
                  <td style={{ textAlign: "right" }}>{especes(s.argent.CDF.mobileMoney, s.argent.USD.mobileMoney)}</td>
                  <td style={{ textAlign: "right" }}>{heure(s.derniereVente)}</td>
                </tr>
              );
            })}
            {suivi.length > 1 && (
              <tr style={{ fontWeight: 700 }}>
                <td>Tous les comptoirs</td>
                <td></td>
                <td style={{ textAlign: "right" }}>{total.nombreRecus}</td>
                <td style={{ textAlign: "right" }}>{formatMontant(total.CDF, "CDF")}</td>
                <td style={{ textAlign: "right" }}>{formatMontant(total.USD, "USD")}</td>
                <td style={{ textAlign: "right" }}>{especes(total.especesCDF, total.especesUSD)}</td>
                <td></td>
                <td></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {suivi.length === 0 && <p className="hc-text-body texte-discret">Aucun comptoir actif.</p>}
      {onOuvrirFermetures && (
        <p className="hc-text-caption texte-discret" style={{ display: "flex", alignItems: "center", gap: "var(--hc-space-2)" }}>
          Journées déjà fermées (fiche, dû, remis, différence) :
          <Button type="button" size="sm" variant="secondary" onClick={onOuvrirFermetures}>Voir les fermetures</Button>
        </p>
      )}

      <h2 className="hc-text-heading" style={{ marginTop: "var(--hc-space-5)" }}>Ventes des derniers jours</h2>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--hc-space-3)", alignItems: "flex-end" }}>
        <div className="puces" role="group" aria-label="Période">
          {PERIODES.map((n) => (
            <button key={n} type="button" className="puce" aria-pressed={jours === n} onClick={() => setJours(n)}>{n} jours</button>
          ))}
        </div>
        <div className="puces" role="group" aria-label="Devise">
          {(["CDF", "USD"] as const).map((d) => (
            <button key={d} type="button" className="puce" aria-pressed={devise === d} onClick={() => setDevise(d)}>{d === "CDF" ? "Francs" : "Dollars"}</button>
          ))}
        </div>
        {suivi.length > 1 && (
          <div className="champ" style={{ minWidth: 200 }}>
            <label className="hc-text-label" htmlFor="suivi-point">Comptoir</label>
            <select id="suivi-point" value={pointGraphique} onChange={(e) => setPointGraphique(e.target.value)}>
              <option value="">Tous les comptoirs</option>
              {suivi.map((s) => (
                <option key={s.pointDeVenteId} value={s.pointDeVenteId}>{s.nom}</option>
              ))}
            </select>
          </div>
        )}
      </div>
      <GraphiqueJours jours={historique} devise={devise} moyenne={moyenne} />
      <details style={{ marginTop: "var(--hc-space-2)" }}>
        <summary className="hc-text-label">Voir les chiffres en tableau</summary>
        <div className="carte-tableau">
          <table className="tableau tableau--dense">
            <thead>
              <tr>
                <th>Jour</th>
                <th style={{ textAlign: "right" }}>Reçus</th>
                <th style={{ textAlign: "right" }}>Francs</th>
                <th style={{ textAlign: "right" }}>Dollars</th>
              </tr>
            </thead>
            <tbody>
              {[...historique].reverse().map((j) => (
                <tr key={j.debut}>
                  <td>{jourCourt(j.debut)}{j.debut === debutDuJour ? " (en cours)" : ""}</td>
                  <td style={{ textAlign: "right" }}>{j.nombreRecus}</td>
                  <td style={{ textAlign: "right" }}>{formatMontant(j.CDF, "CDF")}</td>
                  <td style={{ textAlign: "right" }}>{formatMontant(j.USD, "USD")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function especes(cdf: number, usd: number): string {
  const parts = [cdf ? formatMontant(cdf, "CDF") : "", usd ? formatMontant(usd, "USD") : ""].filter(Boolean);
  return parts.length ? parts.join(" + ") : "—";
}

/**
 * Une barre par jour, une seule série (une devise, tous les comptoirs ou un seul) : pas de légende à lire, la couleur ne porte rien d'autre que
 * « les ventes ». Aujourd'hui (journée pas finie) est hachuré. Ligne pointillée = moyenne des jours passés. Survol : le détail du jour.
 */
export function GraphiqueJours({ jours, devise, moyenne }: { jours: JourDeVentes[]; devise: Code; moyenne: number }) {
  const [survol, setSurvol] = useState<number | null>(null);
  const L = 760, H = 220, G = 64, D = 12, HAUT = 16, BAS = 28;
  const max = Math.max(1, ...jours.map((j) => j[devise]), moyenne);
  const pas = echelle(max);
  const plafond = Math.ceil(max / pas) * pas;
  const y = (v: number) => HAUT + (H - HAUT - BAS) * (1 - v / plafond);
  const largeur = (L - G - D) / jours.length;
  const barre = Math.max(4, Math.min(40, largeur - 2 * Math.max(2, largeur * 0.2)));
  const graduations = Array.from({ length: Math.round(plafond / pas) + 1 }, (_, i) => i * pas);
  const etiquetteTous = jours.length <= 14 ? 1 : 3;
  const j = survol === null ? null : jours[survol];

  return (
    <div style={{ position: "relative", maxWidth: L }}>
      <svg viewBox={`0 0 ${L} ${H}`} width="100%" role="img" aria-label={`Ventes par jour en ${devise === "CDF" ? "francs" : "dollars"}`} onMouseLeave={() => setSurvol(null)}>
        <defs>
          <pattern id="hachure-en-cours" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="var(--hc-blue-light)" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--hc-blue)" strokeWidth="2" />
          </pattern>
        </defs>
        {graduations.map((v) => (
          <g key={v}>
            <line x1={G} x2={L - D} y1={y(v)} y2={y(v)} stroke="var(--hc-border)" strokeWidth={v === 0 ? 1 : 0.5} />
            <text x={G - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill="var(--hc-ink-muted)">{abrege(v)}</text>
          </g>
        ))}
        {jours.map((jour, i) => {
          const x = G + i * largeur + (largeur - barre) / 2;
          const v = jour[devise];
          const enCours = i === jours.length - 1;
          const h = Math.max(0, y(0) - y(v));
          return (
            <g key={jour.debut}>
              {v > 0 && (
                <path
                  d={barreArrondie(x, y(0), barre, h, Math.min(4, barre / 2, h))}
                  fill={enCours ? "url(#hachure-en-cours)" : "var(--hc-blue)"}
                  stroke={enCours ? "var(--hc-blue)" : "none"}
                  strokeWidth={enCours ? 1 : 0}
                  opacity={survol === null || survol === i ? 1 : 0.55}
                />
              )}
              {i % etiquetteTous === 0 || enCours ? (
                <text x={G + i * largeur + largeur / 2} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--hc-ink-muted)">
                  {enCours ? "auj." : new Date(jour.debut).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", timeZone: "Africa/Lubumbashi" })}
                </text>
              ) : null}
              {/* Zone de survol plus large que la barre. */}
              <rect x={G + i * largeur} y={HAUT} width={largeur} height={H - HAUT - BAS} fill="transparent" onMouseEnter={() => setSurvol(i)} />
            </g>
          );
        })}
        {moyenne > 0 && (
          <g pointerEvents="none">
            <line x1={G} x2={L - D} y1={y(moyenne)} y2={y(moyenne)} stroke="var(--hc-ink-muted)" strokeWidth="1.5" strokeDasharray="4 4" />
            <text x={L - D} y={y(moyenne) - 4} textAnchor="end" fontSize="11" fill="var(--hc-ink-muted)" stroke="var(--hc-surface-100)" strokeWidth="3" paintOrder="stroke">moyenne {abrege(moyenne)}</text>
          </g>
        )}
      </svg>
      {j && survol !== null && (
        <div
          role="status"
          style={{
            position: "absolute",
            top: 0,
            left: `${((G + survol * largeur + largeur / 2) / L) * 100}%`,
            transform: survol > jours.length / 2 ? "translateX(-105%)" : "translateX(5%)",
            background: "var(--hc-surface-100)",
            border: "1px solid var(--hc-border)",
            borderRadius: "var(--hc-radius-sm)",
            padding: "var(--hc-space-2) var(--hc-space-3)",
            pointerEvents: "none",
            whiteSpace: "nowrap",
            boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
          }}
        >
          <div className="hc-text-label">{jourCourt(j.debut)}{survol === jours.length - 1 ? " (en cours)" : ""}</div>
          <div className="hc-text-body"><strong>{formatMontant(j[devise], devise)}</strong></div>
          <div className="hc-text-caption texte-discret">{j.nombreRecus} reçu{j.nombreRecus > 1 ? "s" : ""}{moyenne > 0 ? ` · moyenne ${formatMontant(moyenne, devise)}` : ""}</div>
        </div>
      )}
    </div>
  );
}

/** Barre ancrée sur la ligne de base, coins du haut arrondis. */
function barreArrondie(x: number, base: number, l: number, h: number, r: number): string {
  if (h <= 0) return "";
  return `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + l - r} Q${x + l},${base - h} ${x + l},${base - h + r} V${base} Z`;
}

/** Un pas « rond » (1, 2, 5 × 10ⁿ) pour 3 à 5 graduations. */
function echelle(max: number): number {
  const brut = max / 4;
  const p = 10 ** Math.floor(Math.log10(brut));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= brut) ?? 10 * p;
}

function abrege(v: number): string {
  if (v >= 1_000_000) return `${Math.round(v / 100_000) / 10} M`;
  if (v >= 1_000) return `${Math.round(v / 100) / 10} k`;
  return String(Math.round(v * 100) / 100);
}
