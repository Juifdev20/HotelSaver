import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { DemandeStock, Fournisseur, LivraisonStock, PointDeVente, Produit, ProfilConnecte, TransfertStock } from "@hotel-chicago/types";
import {
  LIBELLE_STATUT_DEMANDE,
  LIBELLE_STATUT_LIVRAISON,
  LIBELLE_STATUT_TRANSFERT,
  peutAnnulerDemande,
  peutEnregistrerAchat,
  peutEnvoyer,
  peutRecevoir,
  peutValiderLivraison,
  piecesDepuisColis,
  pointDuVendeur,
  prixAchatUnitaire,
  raisonRefusDemande,
  roleAffecteAUnPointDeVente,
  valeurLivraison,
} from "@hotel-chicago/regles";
import { Button, StatusBadge, type StatusTone } from "@hotel-chicago/ui";
import { PackageCheck } from "lucide-react";

type Onglet = "envois" | "demandes" | "livraisons";

interface LigneSaisie {
  cle: number;
  produitId: string;
  /** Pièces saisies (ou calculées depuis les casiers). */
  quantite: string;
  colis: string;
  /** Livraison : prix saisi, du casier ou de la pièce. */
  prix: string;
  prixDuColis: boolean;
}

let compteurLignes = 0;
const nouvelleLigne = (produitId = "", quantite = ""): LigneSaisie => ({ cle: ++compteurLignes, produitId, quantite, colis: "", prix: "", prixDuColis: true });

const TON_TRANSFERT: Record<TransfertStock["statut"], StatusTone> = { ENVOYE: "warning", RECU: "success", ANNULE: "neutral" };
const TON_DEMANDE: Record<DemandeStock["statut"], StatusTone> = { EN_ATTENTE: "warning", SERVIE: "success", REFUSEE: "danger", ANNULEE: "neutral" };
const TON_LIVRAISON: Record<LivraisonStock["statut"], StatusTone> = { ENREGISTREE: "warning", VALIDEE: "success" };

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const montant = (n: number, devise: string) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;

/**
 * Approvisionnement (lot 2.3, 31/12/2026) : le magasin reçoit les livraisons des fournisseurs et envoie la marchandise aux comptoirs ; chaque
 * comptoir confirme ce qu'il a VRAIMENT reçu (un manque exige un motif et prévient le comptable) et demande ce qui lui manque. Tout se fait
 * aussi sans connexion, sauf la validation des prix par le comptable.
 */
export function EcranApprovisionnement({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const role = utilisateur.role;
  const magasin = peutEnvoyer(role);
  const vendeur = roleAffecteAUnPointDeVente(role);
  const monPoint = vendeur ? pointDuVendeur(utilisateur) : null;
  // Lot 6.2 : le restaurant note ses achats directs de matières premières (livrés chez lui) ; le magasin, toutes les livraisons.
  const achete = peutEnregistrerAchat(role);
  const achatDirect = achete && !magasin;

  const [onglet, setOnglet] = useState<Onglet>("envois");
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [produits, setProduits] = useState<Produit[]>([]);
  const [transferts, setTransferts] = useState<TransfertStock[] | null>(null);
  const [demandes, setDemandes] = useState<DemandeStock[] | null>(null);
  const [livraisons, setLivraisons] = useState<LivraisonStock[] | null>(null);
  const [fournisseurs, setFournisseurs] = useState<Fournisseur[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);

  // Formulaire ouvert : envoi (éventuellement pour servir une demande), demande, livraison.
  const [formulaire, setFormulaire] = useState<null | { type: "envoi"; demandeId?: string } | { type: "demande" } | { type: "livraison" }>(null);
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [fournisseurId, setFournisseurId] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [lignes, setLignes] = useState<LigneSaisie[]>([nouvelleLigne()]);

  // Réception en cours (quantités comptées) et motifs (refus, annulation, écart).
  const [reception, setReception] = useState<{ id: string; comptes: Record<string, string>; motif: string } | null>(null);
  const [motifAction, setMotifAction] = useState<{ type: "annuler-envoi" | "refuser-demande"; id: string; motif: string } | null>(null);

  const nomPoint = (id: string) => points.find((p) => p.id === id)?.nom ?? "Point de vente";
  const articles = useMemo(() => produits.filter((p) => p.typeProduit !== "PLAT" && p.actif), [produits]);
  const produit = (id: string) => produits.find((p) => p.id === id);
  const pointsActifs = points.filter((p) => p.actif);
  const pointMagasin = pointsActifs.find((p) => p.type === "MAGASIN");
  const principal = pointsActifs.find((p) => p.principal);

  function charger() {
    setErreur(null);
    client.listerPointsDeVente().then(setPoints).catch(() => undefined);
    client.listerProduits().then(setProduits).catch((e: Error) => setErreur(e.message));
    client.listerTransferts().then(setTransferts).catch((e: Error) => setErreur(e.message));
    client.listerDemandesStock().then(setDemandes).catch((e: Error) => setErreur(e.message));
    if (achete) {
      client.listerLivraisons().then(setLivraisons).catch((e: Error) => setErreur(e.message));
      client.listerFournisseurs().then(setFournisseurs).catch(() => undefined);
    }
  }
  useEffect(charger, [client]);

  async function executer(action: () => Promise<unknown>, succes: string): Promise<boolean> {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(succes);
      charger();
      return true;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  function ouvrir(type: "envoi" | "demande" | "livraison", demande?: DemandeStock) {
    setMessage(null);
    setErreur(null);
    setNote("");
    setReference("");
    setFournisseurId("");
    if (type === "envoi") {
      setSource(pointMagasin?.id ?? principal?.id ?? "");
      setDestination(demande?.pointDeVenteId ?? "");
      setLignes(demande ? demande.lignes.map((l) => nouvelleLigne(l.produitId, String(l.quantite))) : [nouvelleLigne()]);
      setFormulaire({ type: "envoi", demandeId: demande?.id });
    } else if (type === "demande") {
      setDestination(monPoint ?? "");
      setLignes([nouvelleLigne()]);
      setFormulaire({ type: "demande" });
    } else {
      setDestination(achatDirect ? (monPoint ?? "") : (pointMagasin?.id ?? principal?.id ?? ""));
      setLignes([nouvelleLigne()]);
      setFormulaire({ type: "livraison" });
    }
  }

  const majLigne = (cle: number, champ: Partial<LigneSaisie>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...champ } : l)));

  /** Lignes saisies, prêtes pour l'API (les lignes vides sont ignorées). */
  function lignesValides() {
    return lignes
      .filter((l) => l.produitId && Number(l.quantite) > 0)
      .map((l) => {
        const p = produit(l.produitId);
        const parColis = p?.piecesParColis ?? 0;
        const prix = l.prix.trim() === "" ? undefined : Number(l.prix.replace(",", "."));
        const prixAchat = prix === undefined || !Number.isFinite(prix) ? undefined : l.prixDuColis && parColis > 1 ? prixAchatUnitaire(prix, parColis) : prix;
        return { produitId: l.produitId, quantite: Number(l.quantite), colis: l.colis ? Number(l.colis) : undefined, prixAchatUnitaire: prixAchat };
      });
  }

  async function enregistrerFormulaire() {
    if (!formulaire) return;
    const saisies = lignesValides();
    const ok =
      formulaire.type === "envoi"
        ? await executer(
            () => client.creerTransfert({ sourceId: source, destinationId: destination, demandeId: formulaire.demandeId, note: note || undefined, lignes: saisies.map(({ produitId, quantite }) => ({ produitId, quantite })) }),
            `✓ Envoi vers ${nomPoint(destination)} enregistré. Le comptoir doit confirmer la réception.`
          )
        : formulaire.type === "demande"
          ? await executer(
              () => client.creerDemandeStock({ pointDeVenteId: destination, note: note || undefined, lignes: saisies.map(({ produitId, quantite }) => ({ produitId, quantite })) }),
              "✓ Demande envoyée au magasin."
            )
          : await executer(
              () =>
                client.creerLivraison({
                  fournisseurId: fournisseurId || undefined,
                  pointDeVenteId: destination,
                  reference: reference || undefined,
                  note: note || undefined,
                  lignes: saisies,
                }),
              `✓ Livraison enregistrée : le stock de ${nomPoint(destination)} a augmenté. Le comptable vérifiera les prix.`
            );
    if (ok) setFormulaire(null);
  }

  async function confirmerReception(t: TransfertStock) {
    if (!reception) return;
    const lignesComptees = t.lignes
      .map((l) => ({ produitId: l.produitId, quantiteRecue: Number((reception.comptes[l.produitId] ?? String(l.quantiteEnvoyee)).replace(",", ".")) }))
      .filter((l, i) => l.quantiteRecue !== t.lignes[i].quantiteEnvoyee);
    const ok = await executer(
      () => client.recevoirTransfert(t.id, { lignes: lignesComptees.length ? lignesComptees : undefined, motif: reception.motif || undefined }),
      lignesComptees.length ? "✓ Réception confirmée. Le manque a été signalé au comptable." : "✓ Réception confirmée : tout est arrivé."
    );
    if (ok) setReception(null);
  }

  async function validerMotif() {
    if (!motifAction) return;
    const ok =
      motifAction.type === "annuler-envoi"
        ? await executer(() => client.annulerTransfert(motifAction.id, motifAction.motif), "✓ Envoi annulé : la marchandise revient au point de départ.")
        : await executer(() => client.refuserDemandeStock(motifAction.id, motifAction.motif), "✓ Demande refusée. Le comptoir est prévenu.");
    if (ok) setMotifAction(null);
  }

  const resumeLignes = (ls: { nom: string; quantite?: number; quantiteEnvoyee?: number; quantiteRecue?: number | null }[]) =>
    ls.map((l) => `${l.quantiteRecue ?? l.quantite ?? l.quantiteEnvoyee} × ${l.nom}`).join(", ");

  const enAttente = (transferts ?? []).filter((t) => t.statut === "ENVOYE" && t.destinationId === monPoint).length;
  const demandesEnAttente = (demandes ?? []).filter((d) => d.statut === "EN_ATTENTE").length;
  const peutDemander = raisonRefusDemande(role, utilisateur, monPoint ?? principal?.id ?? "") === null;

  // ─────────────────────────────────────────────── Formulaire (envoi, demande, livraison)
  const editeur = formulaire && (
    <div className="carte-formulaire formulaire" role="region" aria-label="Nouveau document">
      <span className="hc-text-label">
        {formulaire.type === "envoi" ? (formulaire.demandeId ? "Servir la demande" : "Nouvel envoi") : formulaire.type === "demande" ? "Nouvelle demande au magasin" : achatDirect ? "Achat de matières premières" : "Livraison d'un fournisseur"}
      </span>
      <div className="champs-grille">
        {formulaire.type === "envoi" && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="appro-source">Depuis</label>
            <select id="appro-source" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Choisir…</option>
              {pointsActifs.map((p) => (
                <option key={p.id} value={p.id}>{p.nom}</option>
              ))}
            </select>
          </div>
        )}
        {formulaire.type === "livraison" && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="appro-fournisseur">Fournisseur</label>
            <select id="appro-fournisseur" value={fournisseurId} onChange={(e) => setFournisseurId(e.target.value)}>
              <option value="">Non précisé</option>
              {fournisseurs.filter((f) => f.actif).map((f) => (
                <option key={f.id} value={f.id}>{f.nom}</option>
              ))}
            </select>
          </div>
        )}
        <div className="champ">
          <label className="hc-text-label" htmlFor="appro-destination">{formulaire.type === "demande" ? "Pour" : formulaire.type === "livraison" ? "Reçue à" : "Vers"}</label>
          <select id="appro-destination" value={destination} onChange={(e) => setDestination(e.target.value)} disabled={(formulaire.type === "demande" && vendeur) || (formulaire.type === "livraison" && achatDirect) || (formulaire.type === "envoi" && !!formulaire.demandeId)}>
            <option value="">Choisir…</option>
            {pointsActifs.map((p) => (
              <option key={p.id} value={p.id}>{p.nom}{p.principal ? " (principal)" : ""}</option>
            ))}
          </select>
        </div>
        {formulaire.type === "livraison" && (
          <div className="champ">
            <label className="hc-text-label" htmlFor="appro-reference">N° de facture du fournisseur</label>
            <input id="appro-reference" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Facultatif" maxLength={80} />
          </div>
        )}
        <div className="champ">
          <label className="hc-text-label" htmlFor="appro-note">Note</label>
          <input id="appro-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Facultatif" maxLength={300} />
        </div>
      </div>

      <table className="tableau">
        <thead>
          <tr>
            <th>Article</th>
            <th>Casiers</th>
            <th>Pièces</th>
            {formulaire.type === "livraison" && <th>Prix d'achat</th>}
            <th />
          </tr>
        </thead>
        <tbody>
          {lignes.map((l) => {
            const p = produit(l.produitId);
            const parColis = p?.piecesParColis ?? 0;
            return (
              <tr key={l.cle}>
                <td>
                  <select aria-label="Article" value={l.produitId} onChange={(e) => majLigne(l.cle, { produitId: e.target.value })}>
                    <option value="">Choisir…</option>
                    {(formulaire.type === "livraison" && achatDirect ? articles.filter((a) => a.typeProduit === "MATIERE") : articles).map((a) => (
                      <option key={a.id} value={a.id}>{a.nom}{a.unite ? ` (${a.unite})` : ""}</option>
                    ))}
                  </select>
                </td>
                <td>
                  {parColis > 1 ? (
                    <input
                      aria-label={`Nombre de ${(p?.nomColis ?? "casier").toLowerCase()}s`}
                      type="number"
                      min="0"
                      step="1"
                      style={{ width: 80 }}
                      value={l.colis}
                      onChange={(e) => majLigne(l.cle, { colis: e.target.value, quantite: e.target.value ? String(piecesDepuisColis(Number(e.target.value), 0, parColis)) : l.quantite })}
                      placeholder={`× ${parColis}`}
                    />
                  ) : (
                    <span className="texte-discret">—</span>
                  )}
                </td>
                <td>
                  <input aria-label="Pièces" type="number" min="0" step="any" style={{ width: 90 }} value={l.quantite} onChange={(e) => majLigne(l.cle, { quantite: e.target.value })} />
                </td>
                {formulaire.type === "livraison" && (
                  <td>
                    <input aria-label="Prix d'achat" type="number" min="0" step="any" style={{ width: 100 }} value={l.prix} onChange={(e) => majLigne(l.cle, { prix: e.target.value })} placeholder={p?.devise === "USD" ? "$" : "FC"} />{" "}
                    {parColis > 1 && (
                      <select aria-label="Le prix est celui" value={l.prixDuColis ? "colis" : "piece"} onChange={(e) => majLigne(l.cle, { prixDuColis: e.target.value === "colis" })}>
                        <option value="colis">du {(p?.nomColis ?? "casier").toLowerCase()}</option>
                        <option value="piece">de la pièce</option>
                      </select>
                    )}
                  </td>
                )}
                <td>
                  {lignes.length > 1 && (
                    <Button type="button" size="sm" variant="secondary" onClick={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))} aria-label="Retirer la ligne">
                      Retirer
                    </Button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {formulaire.type === "livraison" && (() => {
        const v = valeurLivraison(
          lignesValides().map((l) => ({ quantite: l.quantite, prixAchatUnitaire: l.prixAchatUnitaire ?? null, prixVente: produit(l.produitId)?.prix ?? 0, devise: produit(l.produitId)?.devise ?? "USD" }))
        );
        const devises = Object.keys(v.cout);
        return devises.length > 0 ? (
          <p className="hc-text-body">
            Coût : {devises.map((d) => montant(v.cout[d], d)).join(" + ")} · Bénéfice attendu si tout est vendu : {devises.map((d) => montant(v.beneficeAttendu[d], d)).join(" + ")}
          </p>
        ) : null;
      })()}
      <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
        <Button type="button" variant="secondary" onClick={() => setLignes((ls) => [...ls, nouvelleLigne()])}>
          + Ajouter un article
        </Button>
        <Button type="button" onClick={() => void enregistrerFormulaire()} disabled={enEnvoi}>
          {enEnvoi ? "…" : formulaire.type === "envoi" ? "Envoyer" : formulaire.type === "demande" ? "Envoyer la demande" : "Enregistrer la livraison"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setFormulaire(null)}>
          Annuler
        </Button>
      </div>
    </div>
  );

  const panneauMotif = (id: string) =>
    motifAction?.id === id && (
      <div style={{ display: "flex", gap: "var(--hc-space-2)", marginTop: "var(--hc-space-2)" }}>
        <input aria-label="Motif" value={motifAction.motif} onChange={(e) => setMotifAction({ ...motifAction, motif: e.target.value })} placeholder="Motif (obligatoire)" maxLength={300} />
        <Button type="button" size="sm" onClick={() => void validerMotif()} disabled={enEnvoi}>
          {motifAction.type === "annuler-envoi" ? "Annuler l'envoi" : "Refuser"}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setMotifAction(null)}>
          Retour
        </Button>
      </div>
    );

  return (
    <div className="page">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Approvisionnement</h1>
          <p className="hc-text-body page__sous-titre">
            {magasin ? "Livraisons des fournisseurs, envois aux comptoirs et demandes des comptoirs." : "Ce que le magasin vous envoie, et ce que vous lui demandez."}
          </p>
        </div>
        <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
          {magasin && <Button type="button" onClick={() => ouvrir("envoi")}>Nouvel envoi</Button>}
          {peutDemander && <Button type="button" variant={magasin ? "secondary" : "primary"} onClick={() => ouvrir("demande")}>Demander du stock</Button>}
          {achete && <Button type="button" variant="secondary" onClick={() => ouvrir("livraison")}>{achatDirect ? "Achat de matières" : "Livraison reçue"}</Button>}
        </div>
      </header>

      {editeur}
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {message && <p role="status" className="hc-text-body texte-succes">{message}</p>}

      <div className="puces" role="tablist" style={{ display: "flex", gap: "var(--hc-space-2)" }}>
        <button type="button" className="puce" aria-pressed={onglet === "envois"} onClick={() => setOnglet("envois")}>
          Envois{enAttente > 0 ? ` · ${enAttente} à recevoir` : ""}
        </button>
        <button type="button" className="puce" aria-pressed={onglet === "demandes"} onClick={() => setOnglet("demandes")}>
          Demandes{demandesEnAttente > 0 ? ` · ${demandesEnAttente} en attente` : ""}
        </button>
        {achete && (
          <button type="button" className="puce" aria-pressed={onglet === "livraisons"} onClick={() => setOnglet("livraisons")}>
            {achatDirect ? "Mes achats" : "Livraisons"}
          </button>
        )}
      </div>

      {onglet === "envois" &&
        (transferts === null ? (
          <p className="hc-text-body texte-discret">Chargement…</p>
        ) : transferts.length === 0 ? (
          <div className="etat-vide">
            <PackageCheck size={32} aria-hidden="true" />
            <p className="hc-text-body">Aucun envoi pour l'instant.</p>
          </div>
        ) : (
          <table className="tableau">
            <thead>
              <tr>
                <th>Date</th>
                <th>Trajet</th>
                <th>Articles</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {transferts.map((t) => (
                <tr key={t.id}>
                  <td>{date(t.createdAt)}<br /><span className="hc-text-caption texte-discret">{t.envoyeParNom}</span></td>
                  <td>{nomPoint(t.sourceId)} → {nomPoint(t.destinationId)}</td>
                  <td>
                    {resumeLignes(t.lignes.map((l) => ({ nom: l.nom, quantiteEnvoyee: l.quantiteEnvoyee, quantiteRecue: t.statut === "RECU" ? l.quantiteRecue : null })))}
                    {t.motifEcart && <><br /><span className="hc-text-caption texte-erreur">Manque : {t.motifEcart}</span></>}
                    {t.motifAnnulation && <><br /><span className="hc-text-caption texte-discret">Annulé : {t.motifAnnulation}</span></>}
                    {reception?.id === t.id && (
                      <div className="formulaire" style={{ marginTop: "var(--hc-space-2)" }}>
                        <span className="hc-text-label">Comptez ce qui est arrivé</span>
                        {t.lignes.map((l) => (
                          <label key={l.produitId} className="hc-text-body" style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "center" }}>
                            {l.nom} (envoyé {l.quantiteEnvoyee}) :
                            <input
                              type="number"
                              min="0"
                              step="any"
                              style={{ width: 90 }}
                              value={reception.comptes[l.produitId] ?? String(l.quantiteEnvoyee)}
                              onChange={(e) => setReception({ ...reception, comptes: { ...reception.comptes, [l.produitId]: e.target.value } })}
                            />
                          </label>
                        ))}
                        <input aria-label="Motif du manque" value={reception.motif} onChange={(e) => setReception({ ...reception, motif: e.target.value })} placeholder="S'il manque quelque chose : pourquoi ?" maxLength={300} />
                        <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
                          <Button type="button" size="sm" onClick={() => void confirmerReception(t)} disabled={enEnvoi}>Confirmer la réception</Button>
                          <Button type="button" size="sm" variant="secondary" onClick={() => setReception(null)}>Retour</Button>
                        </div>
                      </div>
                    )}
                    {panneauMotif(t.id)}
                  </td>
                  <td>
                    <StatusBadge tone={TON_TRANSFERT[t.statut]} label={LIBELLE_STATUT_TRANSFERT[t.statut]} />
                    {t.recuParNom && <><br /><span className="hc-text-caption texte-discret">{t.recuParNom} · {date(t.recuLe)}</span></>}
                  </td>
                  <td>
                    {t.statut === "ENVOYE" && peutRecevoir(role, utilisateur, t.destinationId) && reception?.id !== t.id && (
                      <Button type="button" size="sm" onClick={() => setReception({ id: t.id, comptes: {}, motif: "" })}>Recevoir</Button>
                    )}{" "}
                    {t.statut === "ENVOYE" && magasin && motifAction?.id !== t.id && (
                      <Button type="button" size="sm" variant="secondary" onClick={() => setMotifAction({ type: "annuler-envoi", id: t.id, motif: "" })}>Annuler</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

      {onglet === "demandes" &&
        (demandes === null ? (
          <p className="hc-text-body texte-discret">Chargement…</p>
        ) : demandes.length === 0 ? (
          <div className="etat-vide">
            <PackageCheck size={32} aria-hidden="true" />
            <p className="hc-text-body">Aucune demande pour l'instant.</p>
          </div>
        ) : (
          <table className="tableau">
            <thead>
              <tr>
                <th>Date</th>
                <th>Comptoir</th>
                <th>Articles</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {demandes.map((d) => (
                <tr key={d.id}>
                  <td>{date(d.createdAt)}<br /><span className="hc-text-caption texte-discret">{d.demandeParNom}</span></td>
                  <td>{nomPoint(d.pointDeVenteId)}</td>
                  <td>
                    {resumeLignes(d.lignes)}
                    {d.note && <><br /><span className="hc-text-caption texte-discret">{d.note}</span></>}
                    {d.motifRefus && <><br /><span className="hc-text-caption texte-erreur">Refusée : {d.motifRefus}</span></>}
                    {panneauMotif(d.id)}
                  </td>
                  <td><StatusBadge tone={TON_DEMANDE[d.statut]} label={LIBELLE_STATUT_DEMANDE[d.statut]} /></td>
                  <td>
                    {d.statut === "EN_ATTENTE" && magasin && motifAction?.id !== d.id && (
                      <>
                        <Button type="button" size="sm" onClick={() => ouvrir("envoi", d)}>Servir</Button>{" "}
                        <Button type="button" size="sm" variant="secondary" onClick={() => setMotifAction({ type: "refuser-demande", id: d.id, motif: "" })}>Refuser</Button>{" "}
                      </>
                    )}
                    {d.statut === "EN_ATTENTE" && peutAnnulerDemande(role, utilisateur, d.pointDeVenteId) && (
                      <Button type="button" size="sm" variant="secondary" disabled={enEnvoi} onClick={() => void executer(() => client.annulerDemandeStock(d.id), "✓ Demande annulée.")}>
                        Annuler
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

      {onglet === "livraisons" &&
        achete &&
        (livraisons === null ? (
          <p className="hc-text-body texte-discret">Chargement…</p>
        ) : livraisons.length === 0 ? (
          <div className="etat-vide">
            <PackageCheck size={32} aria-hidden="true" />
            <p className="hc-text-body">Aucune livraison enregistrée. « Livraison reçue » ajoute la marchandise au stock.</p>
          </div>
        ) : (
          <table className="tableau">
            <thead>
              <tr>
                <th>Date</th>
                <th>Fournisseur</th>
                <th>Articles</th>
                <th>Coût · bénéfice attendu</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {livraisons.map((l) => {
                const v = valeurLivraison(l.lignes.map((x) => ({ quantite: x.quantite, prixAchatUnitaire: x.prixAchatUnitaire, prixVente: produit(x.produitId)?.prix ?? 0, devise: x.devise })));
                const devises = Object.keys(v.cout);
                return (
                  <tr key={l.id}>
                    <td>{date(l.createdAt)}<br /><span className="hc-text-caption texte-discret">{l.creeParNom} · {nomPoint(l.pointDeVenteId)}</span></td>
                    <td>{l.fournisseurNom ?? "—"}{l.reference && <><br /><span className="hc-text-caption texte-discret">{l.reference}</span></>}</td>
                    <td>{resumeLignes(l.lignes)}</td>
                    <td>
                      {devises.length ? devises.map((d) => `${montant(v.cout[d], d)} · +${montant(v.beneficeAttendu[d], d)}`).join(" ; ") : "Prix non saisis"}
                      {v.lignesSansPrix > 0 && devises.length > 0 && <><br /><span className="hc-text-caption texte-discret">{v.lignesSansPrix} article(s) sans prix</span></>}
                    </td>
                    <td>
                      <StatusBadge tone={TON_LIVRAISON[l.statut]} label={LIBELLE_STATUT_LIVRAISON[l.statut]} />
                      {l.valideeParNom && <><br /><span className="hc-text-caption texte-discret">{l.valideeParNom} · {date(l.valideeLe)}</span></>}
                    </td>
                    <td>
                      {l.statut === "ENREGISTREE" && peutValiderLivraison(role) && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={enEnvoi}
                          onClick={() => void executer(() => client.validerLivraison(l.id), "✓ Prix validés : les prix d'achat des produits sont à jour (historique gardé).")}
                        >
                          Valider les prix
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
    </div>
  );
}
