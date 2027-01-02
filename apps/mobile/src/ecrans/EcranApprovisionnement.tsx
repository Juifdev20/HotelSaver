import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { PackageCheck } from "lucide-react-native";
import type { DemandeStock, Fournisseur, LivraisonStock, PointDeVente, Produit, TransfertStock } from "@hotel-chicago/types";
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
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { SelecteurProduit } from "../composants/SelecteurProduit";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

type Onglet = "envois" | "demandes" | "livraisons";
type Formulaire = null | { type: "envoi"; demandeId?: string } | { type: "demande" } | { type: "livraison" };

interface LigneSaisie {
  cle: number;
  produitId: string;
  quantite: string;
  colis: string;
  /** Livraison : prix d'achat saisi, du casier (s'il y en a un) ou de la pièce. */
  prix: string;
}

let compteur = 0;
const nouvelleLigne = (produitId = "", quantite = ""): LigneSaisie => ({ cle: ++compteur, produitId, quantite, colis: "", prix: "" });
const nombre = (v: string) => Number(v.replace(",", "."));
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const montant = (n: number, devise: string) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;

const COULEUR_STATUT: Record<string, string> = {
  ENVOYE: couleurs.alerte, EN_ATTENTE: couleurs.alerte, ENREGISTREE: couleurs.alerte,
  RECU: couleurs.succes, SERVIE: couleurs.succes, VALIDEE: couleurs.succes,
  REFUSEE: couleurs.danger, ANNULE: couleurs.encreFaible, ANNULEE: couleurs.encreFaible,
};

/**
 * Approvisionnement (lot 2.3) — même écran que le bureau (EcranApprovisionnement.tsx) : le magasin envoie et reçoit les livraisons, le comptoir
 * confirme ce qu'il reçoit et demande ce qui lui manque. Fonctionne sans connexion (sauf « Valider les prix », pour le comptable).
 */
export function EcranApprovisionnement({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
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
  const [transferts, setTransferts] = useState<TransfertStock[]>([]);
  const [demandes, setDemandes] = useState<DemandeStock[]>([]);
  const [livraisons, setLivraisons] = useState<LivraisonStock[]>([]);
  const [fournisseurs, setFournisseurs] = useState<Fournisseur[]>([]);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);

  const [formulaire, setFormulaire] = useState<Formulaire>(null);
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [fournisseurId, setFournisseurId] = useState("");
  const [reference, setReference] = useState("");
  const [lignes, setLignes] = useState<LigneSaisie[]>([nouvelleLigne()]);
  const [ligneAChoisir, setLigneAChoisir] = useState<number | null>(null);
  const [reception, setReception] = useState<{ id: string; comptes: Record<string, string>; motif: string } | null>(null);
  const [motifAction, setMotifAction] = useState<{ type: "annuler-envoi" | "refuser-demande"; id: string; motif: string } | null>(null);

  const pointsActifs = points.filter((p) => p.actif);
  const pointMagasin = pointsActifs.find((p) => p.type === "MAGASIN");
  const principal = pointsActifs.find((p) => p.principal);
  const nomPoint = (id: string) => points.find((p) => p.id === id)?.nom ?? "Point de vente";
  const articles = useMemo(() => produits.filter((p) => p.actif && p.typeProduit !== "PLAT"), [produits]);
  const produit = (id: string) => produits.find((p) => p.id === id);

  function charger() {
    setChargement(true);
    setErreur(null);
    const appels: Promise<unknown>[] = [
      client.listerPointsDeVente().then(setPoints).catch(() => undefined),
      client.listerProduits().then(setProduits),
      client.listerTransferts().then(setTransferts),
      client.listerDemandesStock().then(setDemandes),
    ];
    if (achete) appels.push(client.listerLivraisons().then(setLivraisons), client.listerFournisseurs().then(setFournisseurs).catch(() => undefined));
    Promise.all(appels)
      .catch((e: unknown) => setErreur(messageErreur(e, "L'approvisionnement n'a pas pu être chargé.")))
      .finally(() => setChargement(false));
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
      setErreur(messageErreur(e, "L'action n'a pas pu être faite. Réessayez."));
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  function ouvrir(type: "envoi" | "demande" | "livraison", demande?: DemandeStock) {
    setMessage(null);
    setErreur(null);
    setReference("");
    setFournisseurId("");
    if (type === "envoi") {
      setSource(pointMagasin?.id ?? principal?.id ?? "");
      setDestination(demande?.pointDeVenteId ?? "");
      setLignes(demande ? demande.lignes.map((l) => nouvelleLigne(l.produitId, String(l.quantite))) : [nouvelleLigne()]);
      setFormulaire({ type: "envoi", demandeId: demande?.id });
    } else {
      setDestination(type === "demande" || achatDirect ? (monPoint ?? "") : (pointMagasin?.id ?? principal?.id ?? ""));
      setLignes([nouvelleLigne()]);
      setFormulaire({ type });
    }
  }

  const majLigne = (cle: number, champ: Partial<LigneSaisie>) => setLignes((ls) => ls.map((l) => (l.cle === cle ? { ...l, ...champ } : l)));

  function lignesValides() {
    return lignes
      .filter((l) => l.produitId && nombre(l.quantite) > 0)
      .map((l) => {
        const parColis = produit(l.produitId)?.piecesParColis ?? 0;
        const prix = l.prix.trim() === "" ? undefined : nombre(l.prix);
        const prixAchat = prix === undefined || !Number.isFinite(prix) ? undefined : parColis > 1 ? prixAchatUnitaire(prix, parColis) : prix;
        return { produitId: l.produitId, quantite: nombre(l.quantite), colis: l.colis ? Number(l.colis) : undefined, prixAchatUnitaire: prixAchat };
      });
  }

  async function enregistrer() {
    if (!formulaire) return;
    const saisies = lignesValides();
    const simples = saisies.map(({ produitId, quantite }) => ({ produitId, quantite }));
    const ok =
      formulaire.type === "envoi"
        ? await executer(() => client.creerTransfert({ sourceId: source, destinationId: destination, demandeId: formulaire.demandeId, lignes: simples }), `✓ Envoi vers ${nomPoint(destination)} enregistré.`)
        : formulaire.type === "demande"
          ? await executer(() => client.creerDemandeStock({ pointDeVenteId: destination, lignes: simples }), "✓ Demande envoyée au magasin.")
          : await executer(
              () => client.creerLivraison({ fournisseurId: fournisseurId || undefined, pointDeVenteId: destination, reference: reference || undefined, lignes: saisies }),
              `✓ Livraison enregistrée : le stock de ${nomPoint(destination)} a augmenté.`
            );
    if (ok) setFormulaire(null);
  }

  async function confirmerReception(t: TransfertStock) {
    if (!reception) return;
    const comptees = t.lignes
      .map((l) => ({ produitId: l.produitId, quantiteRecue: nombre(reception.comptes[l.produitId] ?? String(l.quantiteEnvoyee)) }))
      .filter((l, i) => l.quantiteRecue !== t.lignes[i].quantiteEnvoyee);
    const ok = await executer(
      () => client.recevoirTransfert(t.id, { lignes: comptees.length ? comptees : undefined, motif: reception.motif || undefined }),
      comptees.length ? "✓ Réception confirmée. Le manque a été signalé au comptable." : "✓ Réception confirmée : tout est arrivé."
    );
    if (ok) setReception(null);
  }

  async function validerMotif() {
    if (!motifAction) return;
    const ok =
      motifAction.type === "annuler-envoi"
        ? await executer(() => client.annulerTransfert(motifAction.id, motifAction.motif), "✓ Envoi annulé : la marchandise revient au départ.")
        : await executer(() => client.refuserDemandeStock(motifAction.id, motifAction.motif), "✓ Demande refusée.");
    if (ok) setMotifAction(null);
  }

  const puces = (choix: PointDeVente[], valeur: string, choisir: (id: string) => void, verrouille = false) => (
    <View style={styles.puces}>
      {choix.map((p) => (
        <Pressable
          key={p.id}
          style={[styles.puce, valeur === p.id && styles.puceActive]}
          onPress={() => !verrouille && choisir(p.id)}
          accessibilityRole="radio"
          accessibilityState={{ checked: valeur === p.id, disabled: verrouille }}
        >
          <Text style={[styles.puceTexte, valeur === p.id && styles.puceTexteActive]}>{p.nom}</Text>
        </Pressable>
      ))}
    </View>
  );

  const motifEnCours = (id: string) =>
    motifAction?.id === id && (
      <View style={{ gap: espacements.s2 }}>
        <TextInput style={styles.champ} value={motifAction.motif} onChangeText={(v) => setMotifAction({ ...motifAction, motif: v })} placeholder="Motif (obligatoire)" placeholderTextColor={couleurs.encreFaible} maxLength={300} accessibilityLabel="Motif" />
        <View style={styles.ligneBoutons}>
          <Pressable style={styles.bouton} onPress={validerMotif} disabled={enEnvoi} accessibilityRole="button">
            <Text style={styles.boutonTexte}>{motifAction.type === "annuler-envoi" ? "Annuler l'envoi" : "Refuser"}</Text>
          </Pressable>
          <Pressable style={styles.boutonSecondaire} onPress={() => setMotifAction(null)} accessibilityRole="button">
            <Text style={styles.boutonSecondaireTexte}>Retour</Text>
          </Pressable>
        </View>
      </View>
    );

  const statut = (code: string, libelle: string) => <Text style={[styles.statut, { color: COULEUR_STATUT[code] ?? couleurs.encre }]}>{libelle}</Text>;
  const resume = (ls: { nom: string; quantite?: number; quantiteEnvoyee?: number; quantiteRecue?: number | null }[]) => ls.map((l) => `${l.quantiteRecue ?? l.quantite ?? l.quantiteEnvoyee} × ${l.nom}`).join(", ");
  const aRecevoir = transferts.filter((t) => t.statut === "ENVOYE" && t.destinationId === monPoint).length;
  const peutDemander = raisonRefusDemande(role, utilisateur, monPoint ?? principal?.id ?? "") === null;

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Approvisionnement" sousTitre={magasin ? "Livraisons, envois, demandes." : "Ce que le magasin vous envoie."} onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={charger} />} keyboardShouldPersistTaps="handled">
        <View style={styles.ligneBoutons}>
          {magasin && (
            <Pressable style={styles.bouton} onPress={() => ouvrir("envoi")} accessibilityRole="button">
              <Text style={styles.boutonTexte}>Envoyer</Text>
            </Pressable>
          )}
          {peutDemander && (
            <Pressable style={magasin ? styles.boutonSecondaire : styles.bouton} onPress={() => ouvrir("demande")} accessibilityRole="button">
              <Text style={magasin ? styles.boutonSecondaireTexte : styles.boutonTexte}>Demander</Text>
            </Pressable>
          )}
          {achete && (
            <Pressable style={styles.boutonSecondaire} onPress={() => ouvrir("livraison")} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>{achatDirect ? "Achat de matières" : "Livraison"}</Text>
            </Pressable>
          )}
        </View>

        {formulaire && (
          <View style={styles.carte}>
            <Text style={styles.titre}>
              {formulaire.type === "envoi" ? (formulaire.demandeId ? "Servir la demande" : "Nouvel envoi") : formulaire.type === "demande" ? "Demande au magasin" : achatDirect ? "Achat de matières premières" : "Livraison d'un fournisseur"}
            </Text>
            {formulaire.type === "envoi" && (
              <>
                <Text style={styles.label}>DEPUIS</Text>
                {puces(pointsActifs, source, setSource)}
              </>
            )}
            {formulaire.type === "livraison" && fournisseurs.length > 0 && (
              <>
                <Text style={styles.label}>FOURNISSEUR</Text>
                <View style={styles.puces}>
                  {fournisseurs.filter((f) => f.actif).map((f) => (
                    <Pressable key={f.id} style={[styles.puce, fournisseurId === f.id && styles.puceActive]} onPress={() => setFournisseurId(fournisseurId === f.id ? "" : f.id)} accessibilityRole="radio" accessibilityState={{ checked: fournisseurId === f.id }}>
                      <Text style={[styles.puceTexte, fournisseurId === f.id && styles.puceTexteActive]}>{f.nom}</Text>
                    </Pressable>
                  ))}
                </View>
              </>
            )}
            <Text style={styles.label}>{formulaire.type === "demande" ? "POUR" : formulaire.type === "livraison" ? "REÇUE À" : "VERS"}</Text>
            {puces(pointsActifs, destination, setDestination, (formulaire.type === "demande" && vendeur) || (formulaire.type === "livraison" && achatDirect) || (formulaire.type === "envoi" && !!formulaire.demandeId))}
            {formulaire.type === "livraison" && (
              <TextInput style={styles.champ} value={reference} onChangeText={setReference} placeholder="N° de facture du fournisseur (facultatif)" placeholderTextColor={couleurs.encreFaible} maxLength={80} accessibilityLabel="Numéro de facture du fournisseur" />
            )}

            <Text style={styles.label}>ARTICLES</Text>
            {lignes.map((l) => {
              const p = produit(l.produitId);
              const parColis = p?.piecesParColis ?? 0;
              const nomColis = (p?.nomColis ?? "casier").toLowerCase();
              return (
                <View key={l.cle} style={styles.ligneArticle}>
                  <Pressable style={styles.champProduit} onPress={() => setLigneAChoisir(l.cle)} accessibilityRole="button" accessibilityLabel={p ? `Article : ${p.nom}. Changer` : "Choisir un article"}>
                    <Text style={p ? styles.nom : styles.detail}>{p?.nom ?? "Choisir un article"}</Text>
                  </Pressable>
                  <View style={styles.ligneBoutons}>
                    {parColis > 1 && (
                      <TextInput
                        style={[styles.champ, styles.champCourt]}
                        value={l.colis}
                        keyboardType="number-pad"
                        onChangeText={(v) => majLigne(l.cle, { colis: v, quantite: v ? String(piecesDepuisColis(Number(v), 0, parColis)) : l.quantite })}
                        placeholder={`${nomColis}s ×${parColis}`}
                        placeholderTextColor={couleurs.encreFaible}
                        accessibilityLabel={`Nombre de ${nomColis}s`}
                      />
                    )}
                    <TextInput style={[styles.champ, styles.champCourt]} value={l.quantite} keyboardType="decimal-pad" onChangeText={(v) => majLigne(l.cle, { quantite: v })} placeholder="pièces" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nombre de pièces" />
                    {formulaire.type === "livraison" && (
                      <TextInput
                        style={[styles.champ, styles.champCourt]}
                        value={l.prix}
                        keyboardType="decimal-pad"
                        onChangeText={(v) => majLigne(l.cle, { prix: v })}
                        placeholder={parColis > 1 ? `prix du ${nomColis}` : "prix pièce"}
                        placeholderTextColor={couleurs.encreFaible}
                        accessibilityLabel={parColis > 1 ? `Prix d'achat du ${nomColis}` : "Prix d'achat de la pièce"}
                      />
                    )}
                    {lignes.length > 1 && (
                      <Pressable style={styles.zoneLien} onPress={() => setLignes((ls) => ls.filter((x) => x.cle !== l.cle))} accessibilityRole="button" accessibilityLabel="Retirer cet article">
                        <Text style={styles.lienDanger}>Retirer</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
            <Pressable style={styles.zoneLien} onPress={() => setLignes((ls) => [...ls, nouvelleLigne()])} accessibilityRole="button">
              <Text style={styles.lien}>+ Ajouter un article</Text>
            </Pressable>
            {formulaire.type === "livraison" && (() => {
              const v = valeurLivraison(lignesValides().map((l) => ({ quantite: l.quantite, prixAchatUnitaire: l.prixAchatUnitaire ?? null, prixVente: produit(l.produitId)?.prix ?? 0, devise: produit(l.produitId)?.devise ?? "USD" })));
              const devises = Object.keys(v.cout);
              return devises.length > 0 ? (
                <Text style={styles.detail}>
                  Coût {devises.map((d) => montant(v.cout[d], d)).join(" + ")} · bénéfice attendu {devises.map((d) => montant(v.beneficeAttendu[d], d)).join(" + ")}
                </Text>
              ) : null;
            })()}
            <View style={styles.ligneBoutons}>
              <Pressable style={styles.bouton} onPress={enregistrer} disabled={enEnvoi} accessibilityRole="button">
                <Text style={styles.boutonTexte}>{enEnvoi ? "…" : "Enregistrer"}</Text>
              </Pressable>
              <Pressable style={styles.boutonSecondaire} onPress={() => setFormulaire(null)} accessibilityRole="button">
                <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
              </Pressable>
            </View>
          </View>
        )}

        {erreur && <Text style={styles.erreur} accessibilityRole="alert">{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}

        <View style={styles.puces} accessibilityRole="tablist">
          {([["envois", `Envois${aRecevoir ? ` · ${aRecevoir} à recevoir` : ""}`], ["demandes", "Demandes"], ...(achete ? ([["livraisons", achatDirect ? "Mes achats" : "Livraisons"]] as const) : [])] as const).map(([id, nom]) => (
            <Pressable key={id} style={[styles.puce, onglet === id && styles.puceActive]} onPress={() => setOnglet(id)} accessibilityRole="tab" accessibilityState={{ selected: onglet === id }}>
              <Text style={[styles.puceTexte, onglet === id && styles.puceTexteActive]}>{nom}</Text>
            </Pressable>
          ))}
        </View>

        {onglet === "envois" && transferts.length === 0 && (
          <View style={styles.vide}>
            <PackageCheck size={28} color={couleurs.encreFaible} />
            <Text style={styles.detail}>Aucun envoi pour l'instant.</Text>
          </View>
        )}
        {onglet === "envois" &&
          transferts.map((t) => (
            <View key={t.id} style={styles.carte}>
              <View style={styles.ligneEntete}>
                <Text style={styles.nom}>{nomPoint(t.sourceId)} → {nomPoint(t.destinationId)}</Text>
                {statut(t.statut, LIBELLE_STATUT_TRANSFERT[t.statut])}
              </View>
              <Text style={styles.detail}>{date(t.createdAt)} · {t.envoyeParNom}</Text>
              <Text style={styles.detail}>{resume(t.lignes.map((l) => ({ nom: l.nom, quantiteEnvoyee: l.quantiteEnvoyee, quantiteRecue: t.statut === "RECU" ? l.quantiteRecue : null })))}</Text>
              {t.motifEcart && <Text style={styles.erreur}>Manque : {t.motifEcart}</Text>}
              {t.recuParNom && <Text style={styles.detail}>Reçu par {t.recuParNom} · {date(t.recuLe)}</Text>}
              {reception?.id === t.id && (
                <View style={{ gap: espacements.s2 }}>
                  <Text style={styles.label}>COMPTEZ CE QUI EST ARRIVÉ</Text>
                  {t.lignes.map((l) => (
                    <View key={l.produitId} style={styles.ligneBoutons}>
                      <Text style={[styles.detail, { flex: 1 }]}>{l.nom} (envoyé {l.quantiteEnvoyee})</Text>
                      <TextInput
                        style={[styles.champ, styles.champCourt]}
                        keyboardType="decimal-pad"
                        value={reception.comptes[l.produitId] ?? String(l.quantiteEnvoyee)}
                        onChangeText={(v) => setReception({ ...reception, comptes: { ...reception.comptes, [l.produitId]: v } })}
                        accessibilityLabel={`Reçu : ${l.nom}`}
                      />
                    </View>
                  ))}
                  <TextInput style={styles.champ} value={reception.motif} onChangeText={(v) => setReception({ ...reception, motif: v })} placeholder="S'il manque quelque chose : pourquoi ?" placeholderTextColor={couleurs.encreFaible} maxLength={300} accessibilityLabel="Motif du manque" />
                  <View style={styles.ligneBoutons}>
                    <Pressable style={styles.bouton} onPress={() => confirmerReception(t)} disabled={enEnvoi} accessibilityRole="button">
                      <Text style={styles.boutonTexte}>Confirmer</Text>
                    </Pressable>
                    <Pressable style={styles.boutonSecondaire} onPress={() => setReception(null)} accessibilityRole="button">
                      <Text style={styles.boutonSecondaireTexte}>Retour</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              {motifEnCours(t.id)}
              {t.statut === "ENVOYE" && reception?.id !== t.id && motifAction?.id !== t.id && (
                <View style={styles.ligneBoutons}>
                  {peutRecevoir(role, utilisateur, t.destinationId) && (
                    <Pressable style={styles.zoneLien} onPress={() => setReception({ id: t.id, comptes: {}, motif: "" })} accessibilityRole="button">
                      <Text style={styles.lien}>Recevoir</Text>
                    </Pressable>
                  )}
                  {magasin && (
                    <Pressable style={styles.zoneLien} onPress={() => setMotifAction({ type: "annuler-envoi", id: t.id, motif: "" })} accessibilityRole="button">
                      <Text style={styles.lienDanger}>Annuler</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          ))}

        {onglet === "demandes" && demandes.length === 0 && (
          <View style={styles.vide}>
            <PackageCheck size={28} color={couleurs.encreFaible} />
            <Text style={styles.detail}>Aucune demande pour l'instant.</Text>
          </View>
        )}
        {onglet === "demandes" &&
          demandes.map((d) => (
            <View key={d.id} style={styles.carte}>
              <View style={styles.ligneEntete}>
                <Text style={styles.nom}>{nomPoint(d.pointDeVenteId)}</Text>
                {statut(d.statut, LIBELLE_STATUT_DEMANDE[d.statut])}
              </View>
              <Text style={styles.detail}>{date(d.createdAt)} · {d.demandeParNom}</Text>
              <Text style={styles.detail}>{resume(d.lignes)}</Text>
              {d.motifRefus && <Text style={styles.erreur}>Refusée : {d.motifRefus}</Text>}
              {motifEnCours(d.id)}
              {d.statut === "EN_ATTENTE" && motifAction?.id !== d.id && (
                <View style={styles.ligneBoutons}>
                  {magasin && (
                    <>
                      <Pressable style={styles.zoneLien} onPress={() => ouvrir("envoi", d)} accessibilityRole="button">
                        <Text style={styles.lien}>Servir</Text>
                      </Pressable>
                      <Pressable style={styles.zoneLien} onPress={() => setMotifAction({ type: "refuser-demande", id: d.id, motif: "" })} accessibilityRole="button">
                        <Text style={styles.lienDanger}>Refuser</Text>
                      </Pressable>
                    </>
                  )}
                  {peutAnnulerDemande(role, utilisateur, d.pointDeVenteId) && (
                    <Pressable style={styles.zoneLien} disabled={enEnvoi} onPress={() => void executer(() => client.annulerDemandeStock(d.id), "✓ Demande annulée.")} accessibilityRole="button">
                      <Text style={styles.lienDanger}>Annuler</Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          ))}

        {onglet === "livraisons" &&
          livraisons.map((l) => {
            const v = valeurLivraison(l.lignes.map((x) => ({ quantite: x.quantite, prixAchatUnitaire: x.prixAchatUnitaire, prixVente: produit(x.produitId)?.prix ?? 0, devise: x.devise })));
            const devises = Object.keys(v.cout);
            return (
              <View key={l.id} style={styles.carte}>
                <View style={styles.ligneEntete}>
                  <Text style={styles.nom}>{l.fournisseurNom ?? "Fournisseur"}{l.reference ? ` · ${l.reference}` : ""}</Text>
                  {statut(l.statut, LIBELLE_STATUT_LIVRAISON[l.statut])}
                </View>
                <Text style={styles.detail}>{date(l.createdAt)} · {l.creeParNom} · {nomPoint(l.pointDeVenteId)}</Text>
                <Text style={styles.detail}>{resume(l.lignes)}</Text>
                <Text style={styles.detail}>{devises.length ? devises.map((d) => `Coût ${montant(v.cout[d], d)} · +${montant(v.beneficeAttendu[d], d)}`).join(" ; ") : "Prix non saisis"}</Text>
                {l.statut === "ENREGISTREE" && peutValiderLivraison(role) && (
                  <Pressable style={styles.zoneLien} disabled={enEnvoi} onPress={() => void executer(() => client.validerLivraison(l.id), "✓ Prix validés : prix d'achat des produits mis à jour.")} accessibilityRole="button">
                    <Text style={styles.lien}>Valider les prix</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        {onglet === "livraisons" && livraisons.length === 0 && (
          <View style={styles.vide}>
            <PackageCheck size={28} color={couleurs.encreFaible} />
            <Text style={styles.detail}>Aucune livraison enregistrée.</Text>
          </View>
        )}
      </ScrollView>

      <SelecteurProduit
        visible={ligneAChoisir !== null}
        produits={formulaire?.type === "livraison" && achatDirect ? articles.filter((a) => a.typeProduit === "MATIERE") : articles}
        onFermer={() => setLigneAChoisir(null)}
        onChoisir={(p) => {
          if (ligneAChoisir !== null) majLigne(ligneAChoisir, { produitId: p.id });
          setLigneAChoisir(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s2 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  champCourt: { minWidth: 80, flexGrow: 1 },
  champProduit: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, padding: espacements.s3, minHeight: 44, justifyContent: "center", backgroundColor: couleurs.surface100 },
  ligneArticle: { gap: espacements.s2, paddingBottom: espacements.s2, borderBottomWidth: 1, borderBottomColor: couleurs.bordure },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  ligneBoutons: { flexDirection: "row", gap: espacements.s2, alignItems: "center", flexWrap: "wrap" },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  bouton: { flexGrow: 1, minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
  boutonSecondaire: { flexGrow: 1, minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, alignItems: "center", justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill ?? 999, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700" },
  zoneLien: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: espacements.s2 },
  lien: { fontSize: 13, fontWeight: "600", color: couleurs.bleu },
  lienDanger: { fontSize: 13, fontWeight: "600", color: couleurs.danger },
  vide: { alignItems: "center", gap: espacements.s2, padding: espacements.s5 },
});
