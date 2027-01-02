import { useMemo, useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import { Devise, MouvementStock, Produit } from "@hotel-chicago/types";
import { Button, formatMontant } from "@hotel-chicago/ui";
import { AlertTriangle, ArrowDown, ArrowUp, BarChart2, Package, RefreshCw, Search, X } from "lucide-react";
import { lireQuantite } from "@hotel-chicago/miroir-local";
import { piecesDepuisColis, roleAffecteAUnPointDeVente, typesMouvementAutorises, libelleQuantite } from "@hotel-chicago/regles";
import { RepartitionStock, type DonneesRepartition } from "../components/RepartitionStock";
import { CarteEtiquettes } from "../components/CarteEtiquettes";
import { PanneauFormulaire } from "../components/PanneauFormulaire";
import { useTri } from "../components/useTri";
import { usePagination } from "../components/Pagination";
import { EcranInventaire } from "./EcranInventaire";
import type { UtilisateurAuthentifie } from "@hotel-chicago/types";

export interface EcranStockProps {
  client: ClientApi;
  /** Caisse : ENTRÉES seulement ; perte et ajustement réservés au patron (même règle que le serveur, 18/10/2026). */
  role: string;
  interfaceImprimante?: string | null;
  /** Pour l'onglet « Inventaire » (comptage physique), ouvert dans cet écran depuis le 12/11/2026. */
  utilisateur?: UtilisateurAuthentifie;
  /** Ancien lien « Inventaire » : ouvre directement l'onglet de comptage. */
  vueInitiale?: "inventaire" | "mouvements" | "comptage";
}

const TYPES: { valeur: "ENTREE" | "PERTE" | "AJUSTEMENT"; libelle: string }[] = [
  { valeur: "ENTREE",      libelle: "Réception"         },
  { valeur: "PERTE",       libelle: "Perte ou casse"    },
  { valeur: "AJUSTEMENT",  libelle: "Correction"        },
];

const LIBELLE_TYPE: Record<string, string> = {
  ENTREE:      "Réception",
  SORTIE_VENTE:"Vente",
  RETOUR_VENTE:"Retour (annulation)",
  PERTE:       "Perte",
  AJUSTEMENT:  "Correction",
};

type Vue = "inventaire" | "mouvements" | "comptage" | "emplacements";

function niveauStock(produit: Produit): "epuise" | "bas" | "ok" {
  const stock = Number(produit.stockActuel);
  const seuil = Number(produit.seuilAlerte);
  if (stock <= 0)           return "epuise";
  if (stock <= seuil)       return "bas";
  return "ok";
}

/**
 * Écran Stock enrichi : deux vues
 *  - Inventaire  : liste de tous les produits avec niveau de stock, seuil et évolution du jour
 *  - Mouvements  : historique complet des entrées / sorties / pertes / ajustements
 */
export function EcranStock({ client, role, interfaceImprimante = null, utilisateur, vueInitiale }: EcranStockProps) {
  const typesPermis = TYPES.filter((t) => typesMouvementAutorises(role).includes(t.valeur));
  // Après une entrée : étiquettes de prix, une par article entré.
  const [etiquettes, setEtiquettes] = useState<{ produit: Produit; nombre: number; entete?: string } | null>(null);
  const [vue, setVue]               = useState<Vue>(vueInitiale ?? "inventaire");
  const [produits, setProduits]     = useState<Produit[]>([]);
  const [mouvements, setMouvements] = useState<MouvementStock[]>([]);
  const [erreur, setErreur]         = useState<string | null>(null);
  const [recherche, setRecherche]   = useState("");

  // Formulaire nouveau mouvement
  const [formulaireOuvert, setFormulaireOuvert] = useState(false);
  const [produitId,  setProduitId]  = useState("");
  const [type,       setType]       = useState<(typeof TYPES)[number]["valeur"]>("ENTREE");
  const [quantite,   setQuantite]   = useState("");
  const [motif,      setMotif]      = useState("");
  // Lot 3 : genre de la perte (colonnes Moisie et Casse de la fiche de fermeture).
  const [categorie,  setCategorie]  = useState<"" | "MOISIE" | "CASSE">("");
  const [enEnvoi,    setEnEnvoi]    = useState(false);
  const [erreurForm, setErreurForm] = useState<string | null>(null);
  // Lot 2.2 : stock par comptoir (patron, comptable, magasin) et emplacement visé par une entrée. Un vendeur ne touche qu'à son comptoir.
  const vendeur = roleAffecteAUnPointDeVente(role);
  const [repartition, setRepartition] = useState<DonneesRepartition | null>(null);
  const [emplacementId, setEmplacementId] = useState("");
  const [colis, setColis] = useState("");
  const plusieursEmplacements = !vendeur && (repartition?.pointsDeVente.length ?? 0) > 1;

  function charger() {
    // Les plats n'ont pas de stock compté (préparés à la commande) : hors de
    // la gestion de stock, comme côté mobile et dans l'inventaire.
    client.listerProduits().then((liste) => setProduits(liste.filter((p) => p.typeProduit !== "PLAT"))).catch((e: Error) => setErreur(e.message));
    client.listerMouvementsStock().then(setMouvements).catch((e: Error) => setErreur(e.message));
    // En ligne seulement : sans connexion, l'écran reste celui d'avant (stock total).
    if (!vendeur) client.repartitionStock().then(setRepartition).catch(() => setRepartition(null));
  }

  useEffect(charger, [client]);

  function ouvrirFormulaire(pId?: string) {
    setProduitId(pId ?? "");
    setType("ENTREE");
    setCategorie("");
    setQuantite("");
    setMotif("");
    setColis("");
    setEmplacementId(repartition?.pointsDeVente.find((p) => p.principal)?.id ?? "");
    setErreurForm(null);
    setFormulaireOuvert(true);
  }

  async function enregistrer() {
    if (!produitId) {
      setErreurForm("Choisissez un produit.");
      return;
    }
    const negatif = type === "AJUSTEMENT" && quantite.trim().startsWith("-");
    const qteLue = lireQuantite(negatif ? quantite.trim().slice(1) : quantite, { max: 1_000_000 });
    if (!qteLue.ok) {
      setErreurForm(qteLue.message);
      return;
    }
    const qte = negatif ? -qteLue.valeur : qteLue.valeur;
    setEnEnvoi(true);
    setErreurForm(null);
    try {
      await client.creerMouvementStock({
        produitId,
        type,
        quantite: qte,
        motif: motif.trim() || undefined,
        ...(plusieursEmplacements && emplacementId ? { pointDeVenteId: emplacementId } : {}),
        ...(type === "PERTE" && categorie ? { categorie } : {}),
      });
      setFormulaireOuvert(false);
      charger();
      const produit = produits.find((p) => p.id === produitId);
      if (type === "ENTREE" && produit) {
        setEtiquettes({ produit, nombre: qte, entete: `✓ ${qte} × ${produit.nom} entré${qte > 1 ? "s" : ""} en stock. Imprimez leurs étiquettes de prix.` });
      }
    } catch (e) {
      setErreurForm(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnEnvoi(false);
    }
  }

  // Résumé global pour les tuiles en tête
  const nbEpuises = produits.filter((p) => Number(p.stockActuel) <= 0).length;
  const nbBas     = produits.filter((p) => {
    const s = Number(p.stockActuel); const seuil = Number(p.seuilAlerte);
    return s > 0 && s <= seuil;
  }).length;
  const nbOk      = produits.length - nbEpuises - nbBas;

  // Évolution du jour par produit (à partir des mouvements)
  const evolutionJour = useMemo(() => {
    const today = new Date().toDateString();
    const map = new Map<string, number>();
    for (const m of mouvements) {
      if (new Date(m.createdAt).toDateString() !== today) continue;
      const delta =
        m.type === "ENTREE" || m.type === "AJUSTEMENT"
          ? Number(m.quantite)
          : -Math.abs(Number(m.quantite));
      map.set(m.produitId, (map.get(m.produitId) ?? 0) + delta);
    }
    return map;
  }, [mouvements]);

  // Filtre de recherche
  const terme = recherche.toLowerCase().trim();
  const produitsFiltres = terme
    ? produits.filter((p) => p.nom.toLowerCase().includes(terme) || p.categorie.toLowerCase().includes(terme))
    : produits;

  // Totaux valeur marchande / coût d'acquisition par devise
  const totaux = useMemo(() => {
    const valUsd = produits.filter((p) => p.devise === "USD").reduce((s, p) => s + Number(p.prix) * Number(p.stockActuel), 0);
    const valCdf = produits.filter((p) => p.devise === "CDF").reduce((s, p) => s + Number(p.prix) * Number(p.stockActuel), 0);
    const coutUsd = produits.filter((p) => p.devise === "USD" && p.prixAchat).reduce((s, p) => s + Number(p.prixAchat) * Number(p.stockActuel), 0);
    const coutCdf = produits.filter((p) => p.devise === "CDF" && p.prixAchat).reduce((s, p) => s + Number(p.prixAchat) * Number(p.stockActuel), 0);
    return { valUsd, valCdf, coutUsd, coutCdf };
  }, [produits]);

  // Tri : épuisés en tête, puis bas stock, puis ok — alphabétique au sein de chaque groupe
  const produitsTriés = [...produitsFiltres].sort((a, b) => {
    const ordre = { epuise: 0, bas: 1, ok: 2 };
    const diff = ordre[niveauStock(a)] - ordre[niveauStock(b)];
    return diff !== 0 ? diff : a.nom.localeCompare(b.nom, "fr");
  });

  const { lignes: produitsAffiches, entete } = useTri(produitsTriés, {
    produit: (p) => p.nom,
    categorie: (p) => p.categorie,
    prix: (p) => Number(p.prix),
    stock: (p) => Number(p.stockActuel),
    seuil: (p) => Number(p.seuilAlerte),
    valeur: (p) => Number(p.prix) * Number(p.stockActuel),
    cout: (p) => (p.prixAchat ? Number(p.prixAchat) * Number(p.stockActuel) : null),
    evolution: (p) => evolutionJour.get(p.id) ?? 0,
  });
  const { visibles: produitsVisibles, pied: piedProduits } = usePagination(produitsAffiches, 30);

  return (
    <div className="page">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Stock</h1>
          <p className="hc-text-body page__sous-titre">Ce qu'il y a en rayon, ce qui est entré ou sorti, et le comptage physique.</p>
        </div>
        <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
          <button type="button" className="kds-rafraichir" onClick={charger} title="Actualiser" aria-label="Actualiser">
            <RefreshCw size={18} aria-hidden="true" />
          </button>
          <Button type="button" onClick={() => ouvrirFormulaire()}>
            Ajouter du stock
          </Button>
        </div>
      </header>

      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}

      {/* Tuiles résumé */}
      {vue !== "comptage" && (
      <div className="stock-tuiles">
        <div className="stock-tuile">
          <Package size={20} className="stock-tuile__icone stock-tuile__icone--ok" aria-hidden="true" />
          <div>
            <p className="hc-text-display-sm stock-tuile__valeur">{nbOk}</p>
            <p className="hc-text-caption texte-discret">En stock</p>
          </div>
        </div>
        <div className="stock-tuile stock-tuile--alerte">
          <AlertTriangle size={20} className="stock-tuile__icone stock-tuile__icone--alerte" aria-hidden="true" />
          <div>
            <p className="hc-text-display-sm stock-tuile__valeur stock-tuile__valeur--alerte">{nbBas}</p>
            <p className="hc-text-caption texte-discret">Stock bas</p>
          </div>
        </div>
        <div className="stock-tuile stock-tuile--danger">
          <X size={20} className="stock-tuile__icone stock-tuile__icone--danger" aria-hidden="true" />
          <div>
            <p className="hc-text-display-sm stock-tuile__valeur stock-tuile__valeur--danger">{nbEpuises}</p>
            <p className="hc-text-caption texte-discret">Épuisés</p>
          </div>
        </div>
        <div className="stock-tuile">
          <BarChart2 size={20} className="stock-tuile__icone stock-tuile__icone--ok" aria-hidden="true" />
          <div>
            <p className="hc-text-display-sm stock-tuile__valeur">{mouvements.length}</p>
            <p className="hc-text-caption texte-discret">Mouvements</p>
          </div>
        </div>
      </div>
      )}

      {/* Onglets */}
      <div className="puces" role="group" aria-label="Vue">
        <button type="button" className="puce" aria-pressed={vue === "inventaire"} onClick={() => setVue("inventaire")}>
          En stock
        </button>
        <button type="button" className="puce" aria-pressed={vue === "mouvements"} onClick={() => setVue("mouvements")}>
          Historique
        </button>
        {utilisateur && (
          <button type="button" className="puce" aria-pressed={vue === "comptage"} onClick={() => setVue("comptage")}>
            Inventaire
          </button>
        )}
        {plusieursEmplacements && (
          <button type="button" className="puce" aria-pressed={vue === "emplacements"} onClick={() => setVue("emplacements")}>
            Par comptoir
          </button>
        )}
      </div>

      {/* Formulaire nouveau mouvement */}
      {formulaireOuvert && (
        <PanneauFormulaire
          titre="Ajouter du stock"
          sousTitre="Que s'est-il passé ? Le stock du produit est mis à jour aussitôt."
          onFermer={() => !enEnvoi && setFormulaireOuvert(false)}
          erreur={erreurForm}
          actions={
            <>
              <Button type="button" variant="secondary" onClick={() => setFormulaireOuvert(false)} disabled={enEnvoi}>
                Annuler
              </Button>
              <Button type="button" onClick={enregistrer} disabled={enEnvoi}>
                {enEnvoi ? "Enregistrement…" : "Enregistrer"}
              </Button>
            </>
          }
        >
          <div className="champ">
            <label className="hc-text-label" htmlFor="champ-produit-stock">Produit</label>
            <select id="champ-produit-stock" value={produitId} onChange={(e) => setProduitId(e.target.value)}>
              <option value="">Choisir un produit</option>
              {produits.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nom} — stock actuel : {p.stockActuel}
                </option>
              ))}
            </select>
          </div>

          {typesPermis.length > 1 && (
            <div className="puces" role="group" aria-label="Type de mouvement">
              {typesPermis.map((t) => (
                <button key={t.valeur} type="button" className="puce" aria-pressed={type === t.valeur} onClick={() => setType(t.valeur)}>
                  {t.libelle}
                </button>
              ))}
            </div>
          )}

          {type === "PERTE" && (
            <div className="puces" role="group" aria-label="Genre de perte">
              {([["", "Autre perte"], ["MOISIE", "Moisie (abîmé, périmé)"], ["CASSE", "Casse"]] as const).map(([valeur, libelle]) => (
                <button key={valeur || "autre"} type="button" className="puce" aria-pressed={categorie === valeur} onClick={() => setCategorie(valeur)}>
                  {libelle}
                </button>
              ))}
            </div>
          )}

          {plusieursEmplacements && repartition && (
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-emplacement-stock">Où ?</label>
              <select id="champ-emplacement-stock" value={emplacementId} onChange={(e) => setEmplacementId(e.target.value)}>
                {repartition.pointsDeVente.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nom}
                    {p.principal ? " (comptoir principal)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(() => {
            const choisi = produits.find((p) => p.id === produitId);
            if (!choisi?.piecesParColis || type !== "ENTREE") return null;
            const nom = (choisi.nomColis ?? "colis").toLowerCase();
            return (
              <div className="champ">
                <label className="hc-text-label" htmlFor="champ-colis-stock">
                  Nombre de {nom}s ({choisi.piecesParColis} pièces chacun)
                </label>
                <input
                  id="champ-colis-stock"
                  type="number"
                  min="0"
                  step="1"
                  value={colis}
                  onChange={(e) => {
                    setColis(e.target.value);
                    const n = Number(e.target.value);
                    if (n > 0) setQuantite(String(piecesDepuisColis(n, 0, choisi.piecesParColis)));
                  }}
                  placeholder="0"
                />
                <span className="hc-text-caption texte-discret">Remplit la quantité en pièces (modifiable).</span>
              </div>
            );
          })()}

          <div className="champs-grille">
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-quantite-stock">Quantité</label>
              <input id="champ-quantite-stock" type="number" step="0.01" min="0.01" value={quantite} onChange={(e) => setQuantite(e.target.value)} placeholder="0" />
            </div>
            <div className="champ">
              <label className="hc-text-label" htmlFor="champ-motif-stock">Motif (optionnel)</label>
              <input id="champ-motif-stock" value={motif} onChange={(e) => setMotif(e.target.value)} placeholder="Ex. livraison fournisseur" />
            </div>
          </div>
        </PanneauFormulaire>
      )}

      {etiquettes && (
        <CarteEtiquettes
          client={client}
          produit={etiquettes.produit}
          interfaceImprimante={interfaceImprimante}
          exemplairesParDefaut={etiquettes.nombre}
          entete={etiquettes.entete}
          onFermer={() => setEtiquettes(null)}
          onProduitMisAJour={charger}
        />
      )}

      {vue === "emplacements" && repartition && <RepartitionStock donnees={repartition} recherche={recherche} />}

      {/* ── VUE INVENTAIRE ── */}
      {vue === "inventaire" && (
        <>
          <label className="champ-recherche" style={{ marginBottom: "var(--hc-space-2)" }}>
            <Search size={18} aria-hidden="true" />
            <span className="visuellement-cache">Rechercher un produit</span>
            <input
              type="search"
              placeholder="Rechercher par nom ou catégorie…"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
            />
            {recherche && (
              <button type="button" className="champ-recherche__effacer" onClick={() => setRecherche("")} aria-label="Effacer">
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </label>

          {produitsTriés.length === 0 && !erreur && (
            <div className="etat-vide">
              <Package size={32} strokeWidth={1.5} aria-hidden="true" />
              <p className="hc-text-subheading">{recherche ? "Aucun produit ne correspond." : "Aucun produit dans le catalogue."}</p>
            </div>
          )}

          {produitsTriés.length > 0 && (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    {entete("produit", "Produit")}
                    {entete("categorie", "Catégorie")}
                    {entete("prix", "Prix")}
                    {entete("stock", "Stock actuel")}
                    {entete("seuil", "Seuil")}
                    {entete("valeur", "Valeur", { aDroite: true })}
                    {entete("cout", "Coût", { aDroite: true })}
                    {entete("evolution", "Aujourd'hui")}
                    <th>Statut</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {produitsVisibles.map((p) => {
                    const niveau    = niveauStock(p);
                    const stock     = Number(p.stockActuel);
                    const seuil     = Number(p.seuilAlerte);
                    const evolution = evolutionJour.get(p.id) ?? 0;
                    return (
                      <tr key={p.id} className={niveau === "epuise" ? "ligne-danger" : niveau === "bas" ? "ligne-alerte" : ""}>
                        <td className="hc-text-body-strong">{p.nom}</td>
                        <td className="texte-discret">{p.categorie || "—"}</td>
                        <td>{p.typeProduit === "MATIERE" ? "Matière" : formatMontant(p.prix, p.devise)}</td>
                        <td>
                          <span className={`stock-valeur stock-valeur--${niveau}`}>
                            {libelleQuantite(stock, p.unite)}
                          </span>
                        </td>
                        <td className="texte-discret">{seuil > 0 ? seuil : "—"}</td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                          {formatMontant(String(Number(p.prix) * stock), p.devise)}
                        </td>
                        <td style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }} className="texte-discret">
                          {p.prixAchat ? formatMontant(String(Number(p.prixAchat) * stock), p.devise) : "—"}
                        </td>
                        <td>
                          {evolution === 0 ? (
                            <span className="texte-discret">—</span>
                          ) : evolution > 0 ? (
                            <span className="texte-succes stock-evolution">
                              <ArrowUp size={13} aria-hidden="true" />+{evolution}
                            </span>
                          ) : (
                            <span className="texte-erreur stock-evolution">
                              <ArrowDown size={13} aria-hidden="true" />{evolution}
                            </span>
                          )}
                        </td>
                        <td>
                          {niveau === "epuise" && <span className="badge-stock badge-stock--epuise">Épuisé</span>}
                          {niveau === "bas"    && <span className="badge-stock badge-stock--bas">Stock bas</span>}
                          {niveau === "ok"     && <span className="badge-stock badge-stock--ok">OK</span>}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="lien-action"
                            onClick={() => ouvrirFormulaire(p.id)}
                          >
                            {typesPermis.length > 1 ? "Ajouter" : "Réception"}
                          </button>
                          {" "}
                          <button
                            type="button"
                            className="lien-action"
                            onClick={() => setEtiquettes({ produit: p, nombre: Math.max(1, Math.round(stock) || 1) })}
                          >
                            Étiquettes
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr style={{ fontWeight: 700, borderTop: "2px solid var(--hc-border)" }}>
                    <td colSpan={5} className="hc-text-caption texte-discret">Total ({produits.length} produits)</td>
                    <td style={{ textAlign: "right" }}>
                      {totaux.valUsd > 0 && <div>{formatMontant(String(totaux.valUsd), Devise.USD)}</div>}
                      {totaux.valCdf > 0 && <div>{formatMontant(String(totaux.valCdf), Devise.CDF)}</div>}
                      {totaux.valUsd === 0 && totaux.valCdf === 0 && "—"}
                    </td>
                    <td style={{ textAlign: "right" }} className="texte-discret">
                      {totaux.coutUsd > 0 && <div>{formatMontant(String(totaux.coutUsd), Devise.USD)}</div>}
                      {totaux.coutCdf > 0 && <div>{formatMontant(String(totaux.coutCdf), Devise.CDF)}</div>}
                      {totaux.coutUsd === 0 && totaux.coutCdf === 0 && "—"}
                    </td>
                    <td colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
              {piedProduits}
            </div>
          )}
        </>
      )}

      {/* ── VUE INVENTAIRE (comptage physique) ── */}
      {vue === "comptage" && utilisateur && <EcranInventaire client={client} utilisateur={utilisateur} integre />}

      {/* ── VUE HISTORIQUE (mouvements) ── */}
      {vue === "mouvements" && (
        <>
          {mouvements.length === 0 && !erreur && (
            <div className="etat-vide">
              <Package size={32} strokeWidth={1.5} aria-hidden="true" />
              <p className="hc-text-subheading">Aucun mouvement enregistré</p>
            </div>
          )}

          {mouvements.length > 0 && (
            <div className="carte-tableau">
              <table className="tableau tableau--une-ligne tableau--dense">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Produit</th>
                    <th>Type</th>
                    <th>Quantité</th>
                    <th>Motif</th>
                    <th>Par</th>
                  </tr>
                </thead>
                <tbody>
                  {mouvements.map((m) => {
                    const negatif = m.type === "SORTIE_VENTE" || m.type === "PERTE" || Number(m.quantite) < 0;
                    const date    = new Date(m.createdAt);
                    return (
                      <tr key={m.id}>
                        <td className="texte-discret" style={{ whiteSpace: "nowrap" }}>
                          {date.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" })}
                          {" "}
                          <span style={{ opacity: 0.6 }}>{date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</span>
                        </td>
                        <td className="hc-text-body-strong">{m.produit.nom}</td>
                        <td>
                          <span className={`badge-mouvement badge-mouvement--${m.type.toLowerCase().replace("_", "-")}`}>
                            {LIBELLE_TYPE[m.type] ?? m.type}
                          </span>
                        </td>
                        <td className={negatif ? "texte-erreur" : "texte-succes"} style={{ fontWeight: 700 }}>
                          {negatif ? "" : "+"}{m.quantite}
                        </td>
                        <td className="texte-discret">{m.motif ?? "—"}</td>
                        <td className="texte-discret">{m.createdBy}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
