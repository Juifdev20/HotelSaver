import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { DemandeStock, LivraisonStock, MouvementStock, Produit, ProfilConnecte, TransfertStock } from "@hotel-chicago/types";
import {
  aFaireMagasin,
  aReapprovisionner,
  articlesDormants,
  filtrerMouvements,
  JOURS_ARTICLE_DORMANT,
  peutEnregistrerLivraison,
  peutValiderLivraison,
  valeurDuStock,
  type LigneRepartition,
  type PointRepartition,
  type ValeurPoint,
} from "@hotel-chicago/regles";
import { Button } from "@hotel-chicago/ui";
import { AlertTriangle, ClipboardList, PackageCheck, RefreshCw, Truck } from "lucide-react";
import type { IdPage } from "../navigation";

const montant = (n: number, devise: string) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
/** Deux devises jamais additionnées : « 120 $ + 45 000 FC ». */
const montants = (m: Record<string, number>) => {
  const d = Object.keys(m).sort();
  return d.length ? d.map((x) => montant(m[x], x)).join(" + ") : "—";
};
const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const heure = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const depuis = (h: number) => (h < 1 ? "à l'instant" : h < 48 ? `depuis ${h} h` : `depuis ${Math.floor(h / 24)} jours`);

const LIBELLE_MOUVEMENT: Record<string, string> = {
  ENTREE: "Entrée",
  SORTIE_VENTE: "Vente",
  PERTE: "Perte",
  AJUSTEMENT: "Ajustement",
  TRANSFERT: "Envoi / réception",
};

/**
 * Tableau du magasin (lot 2, étape 4, 31/12/2026) : l'accueil du magasinier et du comptable, ouvert aussi au patron. Ce qui attend quelqu'un,
 * la valeur du stock de chaque point de vente, ce qu'il faut envoyer, ce qui ne se vend pas et les mouvements filtrés. Tout est calculé sur
 * l'appareil (packages/regles) depuis les données locales : l'écran marche aussi sans connexion.
 */
export function EcranTableauMagasin({ client, utilisateur, onNaviguer }: { client: ClientApi; utilisateur: ProfilConnecte; onNaviguer: (page: IdPage) => void }) {
  const role = utilisateur.role;
  const voitLivraisons = peutEnregistrerLivraison(role);
  const valideLesPrix = peutValiderLivraison(role);

  const [repartition, setRepartition] = useState<{ pointsDeVente: PointRepartition[]; produits: LigneRepartition[] } | null>(null);
  const [produits, setProduits] = useState<Produit[]>([]);
  const [mouvements, setMouvements] = useState<MouvementStock[]>([]);
  const [transferts, setTransferts] = useState<TransfertStock[]>([]);
  const [demandes, setDemandes] = useState<DemandeStock[]>([]);
  const [livraisons, setLivraisons] = useState<LivraisonStock[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [maintenant, setMaintenant] = useState(() => new Date());

  // Filtres des mouvements.
  const [filtreProduit, setFiltreProduit] = useState("");
  const [filtrePoint, setFiltrePoint] = useState("");
  const [filtreJours, setFiltreJours] = useState(7);

  function charger() {
    setErreur(null);
    setMaintenant(new Date());
    client.repartitionStock().then(setRepartition).catch((e: Error) => setErreur(e.message));
    client.listerProduits().then(setProduits).catch(() => undefined);
    client.listerMouvementsStock().then(setMouvements).catch(() => undefined);
    client.listerTransferts().then(setTransferts).catch(() => undefined);
    client.listerDemandesStock().then(setDemandes).catch(() => undefined);
    if (voitLivraisons) client.listerLivraisons().then(setLivraisons).catch(() => undefined);
  }
  useEffect(charger, [client]);

  const points = repartition?.pointsDeVente ?? [];
  const nomPoint = (id: string | null | undefined) => points.find((p) => p.id === id)?.nom ?? (id ? "Point de vente" : points.find((p) => p.principal)?.nom ?? "Comptoir principal");
  const principalId = points.find((p) => p.principal)?.id ?? null;
  const produitParId = useMemo(() => new Map(produits.map((p) => [p.id, p])), [produits]);

  const aFaire = useMemo(() => aFaireMagasin({ demandes, transferts, livraisons }, maintenant), [demandes, transferts, livraisons, maintenant]);
  const valeurs = useMemo(
    () =>
      repartition
        ? valeurDuStock(repartition.produits, repartition.pointsDeVente.map((p) => p.id), (id) => {
            const p = produitParId.get(id);
            return p ? { prix: p.prix, devise: p.devise, prixAchat: p.prixAchat ?? null } : undefined;
          })
        : null,
    [repartition, produitParId],
  );
  const aEnvoyer = useMemo(() => (repartition ? aReapprovisionner(repartition.produits, repartition.pointsDeVente) : []), [repartition]);
  const dormants = useMemo(
    () => articlesDormants(produits.filter((p) => p.actif && p.typeProduit === "ARTICLE"), mouvements, maintenant),
    [produits, mouvements, maintenant],
  );
  const mouvementsFiltres = useMemo(
    () => filtrerMouvements(mouvements, { produitId: filtreProduit || undefined, pointDeVenteId: filtrePoint || undefined, principalId, jours: filtreJours }, maintenant).slice(0, 200),
    [mouvements, filtreProduit, filtrePoint, filtreJours, principalId, maintenant],
  );

  const tuile = (nombre: number, libelle: string, Icone: typeof Truck, retard: number, page: IdPage) => (
    <button type="button" className={`stock-tuile${retard ? " stock-tuile--danger" : nombre ? " stock-tuile--alerte" : ""}`} onClick={() => onNaviguer(page)} style={{ textAlign: "left", cursor: "pointer" }}>
      <Icone size={20} className={`stock-tuile__icone stock-tuile__icone--${retard ? "danger" : nombre ? "alerte" : "ok"}`} aria-hidden="true" />
      <div>
        <p className={`hc-text-display-sm stock-tuile__valeur${retard ? " stock-tuile__valeur--danger" : ""}`}>{nombre}</p>
        <p className="hc-text-caption texte-discret">{libelle}{retard ? ` · ${retard} en retard` : ""}</p>
      </div>
    </button>
  );

  const ligneValeur = (nom: string, v: ValeurPoint, gras = false) => (
    <tr key={v.pointDeVenteId ?? "total"} style={gras ? { fontWeight: 700 } : undefined}>
      <td>{nom}</td>
      <td style={{ textAlign: "right" }}>{v.articles}</td>
      <td style={{ textAlign: "right" }}>{montants(v.achat)}</td>
      <td style={{ textAlign: "right" }}>{montants(v.vente)}</td>
      <td style={{ textAlign: "right" }}>{montants(v.benefice)}</td>
    </tr>
  );

  const enRetard = (l: { enRetard: boolean }[]) => l.filter((x) => x.enRetard).length;
  const attentes = [
    ...aFaire.demandesEnAttente.map((x) => ({ cle: `d${x.element.id}`, texte: `Demande de ${nomPoint(x.element.pointDeVenteId)} (${x.element.lignes.length} article${x.element.lignes.length > 1 ? "s" : ""})`, ...x })),
    ...aFaire.envoisEnRoute.map((x) => ({ cle: `t${x.element.id}`, texte: `Envoi ${nomPoint(x.element.sourceId)} → ${nomPoint(x.element.destinationId)}, pas encore confirmé`, ...x })),
    ...aFaire.livraisonsAValider.map((x) => ({ cle: `l${x.element.id}`, texte: `Livraison${x.element.fournisseurNom ? ` de ${x.element.fournisseurNom}` : ""} : prix à valider${valideLesPrix ? "" : " par le comptable"}`, ...x })),
  ]
    .sort((a, b) => b.heures - a.heures)
    .slice(0, 8);

  return (
    <div className="page" data-testid="tableau-magasin">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Tableau du magasin</h1>
          <p className="hc-text-body page__sous-titre">Ce qui attend, ce que vaut le stock de chaque point de vente, ce qu'il faut envoyer et ce qui ne se vend pas.</p>
        </div>
        <button type="button" className="kds-rafraichir" onClick={charger} title="Actualiser" aria-label="Actualiser">
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>

      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}

      <h2 className="hc-text-heading">À faire</h2>
      <div className="stock-tuiles">
        {tuile(aFaire.demandesEnAttente.length, "Demandes à servir", ClipboardList, enRetard(aFaire.demandesEnAttente), "approvisionnement")}
        {tuile(aFaire.envoisEnRoute.length, "Envois en route", Truck, enRetard(aFaire.envoisEnRoute), "approvisionnement")}
        {voitLivraisons && tuile(aFaire.livraisonsAValider.length, "Livraisons à valider", PackageCheck, 0, "approvisionnement")}
        {tuile(aEnvoyer.length, "Vides à un comptoir", AlertTriangle, 0, "stock")}
      </div>
      {attentes.length > 0 && (
        <ul className="hc-text-body" style={{ margin: "0 0 var(--hc-space-4)", paddingLeft: "var(--hc-space-4)" }}>
          {attentes.map((a) => (
            <li key={a.cle} className={a.enRetard ? "texte-erreur" : undefined}>
              {a.texte} — {depuis(a.heures)}
            </li>
          ))}
        </ul>
      )}

      <h2 className="hc-text-heading">Valeur du stock</h2>
      {valeurs && repartition ? (
        <>
          <div className="carte-tableau">
            <table className="tableau tableau--une-ligne tableau--dense">
              <thead>
                <tr>
                  <th>Point de vente</th>
                  <th style={{ textAlign: "right" }}>Articles</th>
                  <th style={{ textAlign: "right" }}>Au prix d'achat</th>
                  <th style={{ textAlign: "right" }}>Au prix de vente</th>
                  <th style={{ textAlign: "right" }}>Bénéfice attendu</th>
                </tr>
              </thead>
              <tbody>
                {valeurs.parPoint.map((v, i) => ligneValeur(repartition.pointsDeVente[i]?.nom ?? "", v))}
                {repartition.pointsDeVente.length > 1 && ligneValeur("Tout l'hôtel", valeurs.total, true)}
              </tbody>
            </table>
          </div>
          {valeurs.total.sansPrixAchat > 0 && (
            <p className="hc-text-caption texte-discret">
              {valeurs.total.sansPrixAchat} article{valeurs.total.sansPrixAchat > 1 ? "s" : ""} sans prix d'achat : ni dans la valeur d'achat, ni dans le bénéfice. Le comptable peut le saisir dans Produits.
            </p>
          )}
        </>
      ) : (
        !erreur && <p className="hc-text-body texte-discret">Chargement…</p>
      )}

      {aEnvoyer.length > 0 && (
        <>
          <h2 className="hc-text-heading">À envoyer</h2>
          <div className="carte-tableau">
            <table className="tableau tableau--une-ligne tableau--dense">
              <thead>
                <tr>
                  <th>Article</th>
                  <th>Vide à</th>
                  <th>Disponible à</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {aEnvoyer.slice(0, 30).map((a) => (
                  <tr key={`${a.produitId}:${a.pointDeVenteId}`}>
                    <td>{a.nom}</td>
                    <td className={a.quantite < 0 ? "texte-erreur" : undefined}>
                      {nomPoint(a.pointDeVenteId)}
                      {a.quantite < 0 ? ` (${a.quantite})` : ""}
                    </td>
                    <td>
                      {nomPoint(a.disponibleA.pointDeVenteId)} : {a.disponibleA.quantite}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Button type="button" size="sm" variant="secondary" onClick={() => onNaviguer("approvisionnement")}>
                        Envoyer
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {aEnvoyer.length > 30 && <p className="hc-text-caption texte-discret">… et {aEnvoyer.length - 30} autres.</p>}
        </>
      )}

      <h2 className="hc-text-heading">Ne se vendent pas ({JOURS_ARTICLE_DORMANT} jours)</h2>
      {dormants.length === 0 ? (
        <p className="hc-text-body texte-discret">Aucun : tout ce qui est en stock est sorti au moins une fois ces {JOURS_ARTICLE_DORMANT} derniers jours.</p>
      ) : (
        <div className="carte-tableau">
          <table className="tableau tableau--une-ligne tableau--dense">
            <thead>
              <tr>
                <th>Article</th>
                <th style={{ textAlign: "right" }}>En stock</th>
                <th>Dernière sortie</th>
              </tr>
            </thead>
            <tbody>
              {dormants.slice(0, 30).map((d) => (
                <tr key={d.produitId}>
                  <td>{d.nom}</td>
                  <td style={{ textAlign: "right" }}>{d.stock}</td>
                  <td>{d.derniereSortie ? jour(d.derniereSortie) : "Jamais (sur cet appareil)"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 className="hc-text-heading">Mouvements</h2>
      <div className="champs-grille">
        <div className="champ">
          <label className="hc-text-label" htmlFor="filtre-mvt-article">Article</label>
          <select id="filtre-mvt-article" value={filtreProduit} onChange={(e) => setFiltreProduit(e.target.value)}>
            <option value="">Tous</option>
            {produits
              .filter((p) => p.typeProduit === "ARTICLE")
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}
                </option>
              ))}
          </select>
        </div>
        {points.length > 1 && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="filtre-mvt-point">Point de vente</label>
            <select id="filtre-mvt-point" value={filtrePoint} onChange={(e) => setFiltrePoint(e.target.value)}>
              <option value="">Tous</option>
              {points.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="champ">
          <label className="hc-text-label" htmlFor="filtre-mvt-periode">Période</label>
          <select id="filtre-mvt-periode" value={filtreJours} onChange={(e) => setFiltreJours(Number(e.target.value))}>
            <option value={1}>Aujourd'hui et hier</option>
            <option value={7}>7 derniers jours</option>
            <option value={30}>30 derniers jours</option>
            <option value={0}>Tout</option>
          </select>
        </div>
      </div>
      {mouvementsFiltres.length === 0 ? (
        <p className="hc-text-body texte-discret">Aucun mouvement pour ces filtres.</p>
      ) : (
        <div className="carte-tableau">
          <table className="tableau tableau--une-ligne tableau--dense">
            <thead>
              <tr>
                <th>Date</th>
                <th>Article</th>
                {points.length > 1 && <th>Où</th>}
                <th>Type</th>
                <th style={{ textAlign: "right" }}>Quantité</th>
                <th>Motif</th>
              </tr>
            </thead>
            <tbody>
              {mouvementsFiltres.map((m) => (
                <tr key={m.id}>
                  <td>{heure(m.createdAt)}</td>
                  <td>{m.produit?.nom ?? produitParId.get(m.produitId)?.nom ?? ""}</td>
                  {points.length > 1 && <td>{nomPoint(m.pointDeVenteId)}</td>}
                  <td>{LIBELLE_MOUVEMENT[m.type] ?? m.type}</td>
                  <td style={{ textAlign: "right" }}>{Number(m.quantite)}</td>
                  <td className="texte-discret">{m.motif ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
