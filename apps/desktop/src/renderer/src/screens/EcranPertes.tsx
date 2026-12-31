import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { DeclarationPerte, Devise, PointDeVente, ProfilConnecte, Produit } from "@hotel-chicago/types";
import {
  CATEGORIES_DECLARATION_PERTE,
  LIBELLE_CATEGORIE_DECLARATION,
  LIBELLE_STATUT_PERTE,
  raisonRefusDeclarationPerte,
  valeurPerte,
  type CategorieDeclarationPerte,
  type StatutPerte,
} from "@hotel-chicago/regles";
import { Button, StatusBadge, formatMontant as formatMontantUi } from "@hotel-chicago/ui";
import { PackageX } from "lucide-react";

const formatMontant = (n: number | string, d: string) => formatMontantUi(Number(n), d as Devise);
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });

/**
 * Pertes et casse (lot 4.2) : un comptoir, le restaurant ou le magasin déclare ce qui est cassé, abîmé ou perdu. Le comptable (le patron
 * au-dessus du seuil) valide : c'est seulement là que le stock baisse. Marche sans connexion.
 */
export function EcranPertes({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const [pertes, setPertes] = useState<DeclarationPerte[]>([]);
  const [produits, setProduits] = useState<Produit[]>([]);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [f, setF] = useState({ produitId: "", quantite: "", categorie: "CASSE" as CategorieDeclarationPerte, motif: "", pointDeVenteId: "" });
  const choisitLEndroit = utilisateur.role === "MAGASINIER";

  function charger() {
    client.listerPertes().then(setPertes).catch((e: Error) => setErreur(e.message));
  }
  useEffect(() => {
    charger();
    client.listerProduits().then((l) => setProduits(l.filter((p) => p.actif && p.typeProduit !== "PLAT"))).catch(() => undefined);
    if (choisitLEndroit) {
      client.listerPointsDeVente().then((l) => {
        const actifs = l.filter((p) => p.actif);
        setPoints(actifs);
        const magasin = actifs.find((p) => p.type === "MAGASIN");
        if (magasin) setF((x) => ({ ...x, pointDeVenteId: magasin.id }));
      }).catch(() => undefined);
    }
  }, [client]);

  const produit = produits.find((p) => p.id === f.produitId);
  const quantite = Number(f.quantite.replace(",", "."));
  const valeur = useMemo(() => (produit && quantite > 0 ? valeurPerte(quantite, produit.prixAchat, produit.prix, produit.devise) : 0), [produit, quantite]);

  async function declarer() {
    const refus = !f.produitId ? "Choisissez l'article perdu." : raisonRefusDeclarationPerte({ quantite, categorie: f.categorie, motif: f.motif });
    if (refus) return setErreur(refus);
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await client.declarerPerte({ produitId: f.produitId, quantite, categorie: f.categorie, motif: f.motif.trim(), ...(choisitLEndroit && f.pointDeVenteId ? { pointDeVenteId: f.pointDeVenteId } : {}) });
      setMessage(`✓ Perte déclarée : ${quantite} × ${produit?.nom}. Le comptable va la valider ; le stock ne bouge pas avant.`);
      setF({ ...f, produitId: "", quantite: "", motif: "" });
      charger();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  return (
    <div className="page" data-testid="pertes">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Pertes et casse</h1>
          <p className="hc-text-body page__sous-titre">Déclarez ce qui est cassé, abîmé ou perdu. Le stock baisse seulement quand le comptable valide.</p>
        </div>
      </header>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p className="hc-text-body texte-succes">{message}</p>}

      <div className="carte-tableau" style={{ padding: "var(--hc-space-4)", maxWidth: 640 }}>
        <h2 className="hc-text-heading">Déclarer une perte</h2>
        {choisitLEndroit && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="perte-point">Où ?</label>
            <select id="perte-point" value={f.pointDeVenteId} onChange={(e) => setF({ ...f, pointDeVenteId: e.target.value })}>
              {points.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
            </select>
          </div>
        )}
        <div className="champ">
          <label className="hc-text-label" htmlFor="perte-produit">Article</label>
          <select id="perte-produit" value={f.produitId} onChange={(e) => setF({ ...f, produitId: e.target.value })}>
            <option value="">— Choisir —</option>
            {produits.map((p) => <option key={p.id} value={p.id}>{p.nom}</option>)}
          </select>
        </div>
        <div className="champ">
          <label className="hc-text-label" htmlFor="perte-quantite">Quantité perdue</label>
          <input id="perte-quantite" inputMode="decimal" value={f.quantite} onChange={(e) => setF({ ...f, quantite: e.target.value })} placeholder="0" />
        </div>
        <div className="puces" role="group" aria-label="Genre de perte">
          {CATEGORIES_DECLARATION_PERTE.map((c) => (
            <button key={c} type="button" className="puce" aria-pressed={f.categorie === c} onClick={() => setF({ ...f, categorie: c })}>{LIBELLE_CATEGORIE_DECLARATION[c]}</button>
          ))}
        </div>
        <div className="champ">
          <label className="hc-text-label" htmlFor="perte-motif">Que s'est-il passé ?</label>
          <input id="perte-motif" value={f.motif} maxLength={300} onChange={(e) => setF({ ...f, motif: e.target.value })} placeholder="Ex. casier tombé pendant le rangement" />
        </div>
        {valeur > 0 && produit && <p className="hc-text-body">Valeur de la perte : <strong>{formatMontant(valeur, produit.devise)}</strong></p>}
        <Button type="button" disabled={enEnvoi} onClick={declarer}>{enEnvoi ? "Enregistrement…" : "Déclarer la perte"}</Button>
      </div>

      <h2 className="hc-text-heading" style={{ marginTop: "var(--hc-space-4)" }}>Mes déclarations</h2>
      {pertes.length === 0 ? (
        <div className="etat-vide">
          <PackageX size={32} strokeWidth={1.5} aria-hidden="true" />
          <p className="hc-text-body texte-discret">Aucune perte déclarée.</p>
        </div>
      ) : (
        <div className="carte-tableau">
          <table className="tableau tableau--une-ligne tableau--dense">
            <thead>
              <tr><th>Date</th><th>Article</th><th style={{ textAlign: "right" }}>Valeur</th><th>Statut</th></tr>
            </thead>
            <tbody>
              {pertes.map((p) => (
                <tr key={p.id}>
                  <td>{quand(p.createdAt)}</td>
                  <td>
                    {Number(p.quantite)} × {p.produitNom} — {LIBELLE_CATEGORIE_DECLARATION[p.categorie as CategorieDeclarationPerte]}
                    <div className="hc-text-caption texte-discret">{p.motif}</div>
                    {p.statut === "REFUSEE" && <div className="hc-text-caption texte-erreur">Refusée par {p.valideParNom} : {p.motifRefus}</div>}
                  </td>
                  <td style={{ textAlign: "right" }}>{formatMontant(p.valeur, p.devise)}</td>
                  <td><StatusBadge tone={p.statut === "VALIDEE" ? "success" : p.statut === "REFUSEE" ? "danger" : "warning"} label={LIBELLE_STATUT_PERTE[p.statut as StatutPerte]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
