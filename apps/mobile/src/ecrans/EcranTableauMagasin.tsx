import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { DemandeStock, LivraisonStock, MouvementStock, Produit, TransfertStock } from "@hotel-chicago/types";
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
} from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { useNotifications } from "../notifications/ContexteNotifications";
import { messageErreur } from "../messagesErreur";

const montant = (n: number, devise: string) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${devise === "USD" ? "$" : "FC"}`;
const montants = (m: Record<string, number>) => {
  const d = Object.keys(m).sort();
  return d.length ? d.map((x) => montant(m[x], x)).join(" + ") : "—";
};
const jour = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
const heure = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const depuis = (h: number) => (h < 1 ? "à l'instant" : h < 48 ? `depuis ${h} h` : `depuis ${Math.floor(h / 24)} jours`);
const LIBELLE_MOUVEMENT: Record<string, string> = { ENTREE: "Entrée", SORTIE_VENTE: "Vente", PERTE: "Perte", AJUSTEMENT: "Ajustement", TRANSFERT: "Envoi / réception" };
const PERIODES = [
  { jours: 1, libelle: "Hier et aujourd'hui" },
  { jours: 7, libelle: "7 jours" },
  { jours: 30, libelle: "30 jours" },
  { jours: 0, libelle: "Tout" },
];

/**
 * Tableau du magasin (lot 2.4) — même contenu que le bureau (EcranTableauMagasin.tsx), calculé sur le téléphone : ce qui attend, valeur du
 * stock par point de vente, ce qu'il faut envoyer, ce qui ne se vend pas, mouvements filtrés. Accueil du magasinier et du comptable ; le patron
 * l'ouvre depuis « Plus » (`onRetour`).
 */
export function EcranTableauMagasin({ onRetour }: { onRetour?: () => void }) {
  const { client, utilisateur } = useSession();
  const { ouvrirEcran } = useNotifications();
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
  const [chargement, setChargement] = useState(false);
  const [maintenant, setMaintenant] = useState(() => new Date());
  const [filtrePoint, setFiltrePoint] = useState("");
  const [filtreJours, setFiltreJours] = useState(7);

  async function charger() {
    setChargement(true);
    setErreur(null);
    setMaintenant(new Date());
    await Promise.all([
      client.repartitionStock().then(setRepartition).catch((e) => setErreur(messageErreur(e))),
      client.listerProduits().then(setProduits).catch(() => undefined),
      client.listerMouvementsStock().then(setMouvements).catch(() => undefined),
      client.listerTransferts().then(setTransferts).catch(() => undefined),
      client.listerDemandesStock().then(setDemandes).catch(() => undefined),
      voitLivraisons ? client.listerLivraisons().then(setLivraisons).catch(() => undefined) : Promise.resolve(),
    ]);
    setChargement(false);
  }
  useEffect(() => {
    void charger();
  }, [client]);

  const points = repartition?.pointsDeVente ?? [];
  const principalId = points.find((p) => p.principal)?.id ?? null;
  const nomPoint = (id: string | null | undefined) => points.find((p) => p.id === (id ?? principalId))?.nom ?? "Point de vente";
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
  const dormants = useMemo(() => articlesDormants(produits.filter((p) => p.actif && p.typeProduit === "ARTICLE"), mouvements, maintenant), [produits, mouvements, maintenant]);
  const mvts = useMemo(
    () => filtrerMouvements(mouvements, { pointDeVenteId: filtrePoint || undefined, principalId, jours: filtreJours }, maintenant).slice(0, 50),
    [mouvements, filtrePoint, filtreJours, principalId, maintenant],
  );

  const attentes = [
    ...aFaire.demandesEnAttente.map((x) => ({ cle: `d${x.element.id}`, texte: `Demande de ${nomPoint(x.element.pointDeVenteId)}`, ...x })),
    ...aFaire.envoisEnRoute.map((x) => ({ cle: `t${x.element.id}`, texte: `Envoi vers ${nomPoint(x.element.destinationId)}, pas confirmé`, ...x })),
    ...aFaire.livraisonsAValider.map((x) => ({ cle: `l${x.element.id}`, texte: `Livraison${x.element.fournisseurNom ? ` de ${x.element.fournisseurNom}` : ""} : prix à valider${valideLesPrix ? "" : " (comptable)"}`, ...x })),
  ]
    .sort((a, b) => b.heures - a.heures)
    .slice(0, 6);

  const tuile = (nombre: number, libelle: string, retard: number, ecran: "approvisionnement" | "stock") => (
    <Pressable
      key={libelle}
      style={[styles.tuile, retard ? styles.tuileDanger : nombre ? styles.tuileAlerte : null]}
      onPress={() => ouvrirEcran({ ecran })}
      accessibilityRole="button"
      accessibilityLabel={`${libelle} : ${nombre}${retard ? `, dont ${retard} en retard` : ""}`}
    >
      <Text style={[styles.tuileValeur, retard ? { color: couleurs.danger } : null]}>{nombre}</Text>
      <Text style={styles.detail}>{libelle}{retard ? ` · ${retard} en retard` : ""}</Text>
    </Pressable>
  );
  const retards = (l: { enRetard: boolean }[]) => l.filter((x) => x.enRetard).length;

  return (
    <View style={styles.page}>
      <EnteteMobile />
      {onRetour ? (
        <EnteteRetour titre="Tableau du magasin" sousTitre="Ce qui attend, ce que vaut le stock." onRetour={onRetour} />
      ) : (
        <View style={styles.entete}>
          <Text style={styles.titrePage}>Bonjour, {utilisateur.nom}</Text>
          <Text style={styles.detail}>Tableau du magasin · {utilisateur.hotelNom}</Text>
        </View>
      )}
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={charger} />}>
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}

        <Text style={styles.titre}>À faire</Text>
        <View style={styles.tuiles}>
          {tuile(aFaire.demandesEnAttente.length, "Demandes à servir", retards(aFaire.demandesEnAttente), "approvisionnement")}
          {tuile(aFaire.envoisEnRoute.length, "Envois en route", retards(aFaire.envoisEnRoute), "approvisionnement")}
          {voitLivraisons && tuile(aFaire.livraisonsAValider.length, "Livraisons à valider", 0, "approvisionnement")}
          {tuile(aEnvoyer.length, "Vides à un comptoir", 0, "stock")}
        </View>
        {attentes.map((a) => (
          <Text key={a.cle} style={a.enRetard ? styles.erreur : styles.detail}>
            • {a.texte} — {depuis(a.heures)}
          </Text>
        ))}

        <Text style={styles.titre}>Valeur du stock</Text>
        {valeurs && repartition ? (
          <View style={styles.carte}>
            {[...valeurs.parPoint.map((v, i) => ({ nom: repartition.pointsDeVente[i]?.nom ?? "", v })), ...(points.length > 1 ? [{ nom: "Tout l'hôtel", v: valeurs.total }] : [])].map(({ nom, v }) => (
              <View key={v.pointDeVenteId ?? "total"} style={styles.ligne}>
                <Text style={[styles.nom, v.pointDeVenteId === null && { fontWeight: "800" }]}>
                  {nom} · {v.articles} article{v.articles > 1 ? "s" : ""}
                </Text>
                <Text style={styles.detail}>Achat {montants(v.achat)} · Vente {montants(v.vente)}</Text>
                <Text style={[styles.detail, { color: couleurs.succes }]}>Bénéfice attendu {montants(v.benefice)}</Text>
              </View>
            ))}
            {valeurs.total.sansPrixAchat > 0 && (
              <Text style={styles.detail}>{valeurs.total.sansPrixAchat} article(s) sans prix d'achat, hors valeur d'achat et bénéfice.</Text>
            )}
          </View>
        ) : (
          !erreur && <Text style={styles.detail}>Chargement…</Text>
        )}

        {aEnvoyer.length > 0 && (
          <>
            <Text style={styles.titre}>À envoyer</Text>
            <View style={styles.carte}>
              {aEnvoyer.slice(0, 15).map((a) => (
                <Pressable key={`${a.produitId}:${a.pointDeVenteId}`} style={styles.ligne} onPress={() => ouvrirEcran({ ecran: "approvisionnement" })} accessibilityRole="button">
                  <Text style={styles.nom}>{a.nom}</Text>
                  <Text style={a.quantite < 0 ? styles.erreur : styles.detail}>
                    Vide à {nomPoint(a.pointDeVenteId)}
                    {a.quantite < 0 ? ` (${a.quantite})` : ""} · {a.disponibleA.quantite} à {nomPoint(a.disponibleA.pointDeVenteId)}
                  </Text>
                </Pressable>
              ))}
              {aEnvoyer.length > 15 && <Text style={styles.detail}>… et {aEnvoyer.length - 15} autres.</Text>}
            </View>
          </>
        )}

        <Text style={styles.titre}>Ne se vendent pas ({JOURS_ARTICLE_DORMANT} jours)</Text>
        {dormants.length === 0 ? (
          <Text style={styles.detail}>Aucun : tout ce qui est en stock est sorti au moins une fois.</Text>
        ) : (
          <View style={styles.carte}>
            {dormants.slice(0, 15).map((d) => (
              <View key={d.produitId} style={styles.ligne}>
                <Text style={styles.nom}>{d.nom} · {d.stock} en stock</Text>
                <Text style={styles.detail}>Dernière sortie : {d.derniereSortie ? jour(d.derniereSortie) : "jamais (sur ce téléphone)"}</Text>
              </View>
            ))}
          </View>
        )}

        <Text style={styles.titre}>Mouvements</Text>
        <View style={styles.puces}>
          {PERIODES.map((p) => (
            <Pressable key={p.jours} style={[styles.puce, filtreJours === p.jours && styles.puceActive]} onPress={() => setFiltreJours(p.jours)} accessibilityRole="button" accessibilityState={{ selected: filtreJours === p.jours }}>
              <Text style={[styles.puceTexte, filtreJours === p.jours && styles.puceTexteActive]}>{p.libelle}</Text>
            </Pressable>
          ))}
        </View>
        {points.length > 1 && (
          <View style={styles.puces}>
            {[{ id: "", nom: "Partout" }, ...points].map((p) => (
              <Pressable key={p.id || "tous"} style={[styles.puce, filtrePoint === p.id && styles.puceActive]} onPress={() => setFiltrePoint(p.id)} accessibilityRole="button" accessibilityState={{ selected: filtrePoint === p.id }}>
                <Text style={[styles.puceTexte, filtrePoint === p.id && styles.puceTexteActive]}>{p.nom}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {mvts.length === 0 ? (
          <Text style={styles.detail}>Aucun mouvement pour ces filtres.</Text>
        ) : (
          <View style={styles.carte}>
            {mvts.map((m) => (
              <View key={m.id} style={styles.ligne}>
                <Text style={styles.nom}>
                  {m.produit?.nom ?? produitParId.get(m.produitId)?.nom ?? ""} · {LIBELLE_MOUVEMENT[m.type] ?? m.type} {Number(m.quantite)}
                </Text>
                <Text style={styles.detail}>
                  {heure(m.createdAt)}
                  {points.length > 1 ? ` · ${nomPoint(m.pointDeVenteId)}` : ""}
                  {m.motif ? ` · ${m.motif}` : ""}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  entete: { paddingHorizontal: espacements.s4, paddingTop: espacements.s3, gap: 2 },
  titrePage: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre, marginTop: espacements.s2 },
  tuiles: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  tuile: { flexBasis: "47%", flexGrow: 1, minHeight: 64, padding: espacements.s3, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, backgroundColor: couleurs.surface200, justifyContent: "center" },
  tuileAlerte: { borderColor: couleurs.alerte },
  tuileDanger: { borderColor: couleurs.danger },
  tuileValeur: { fontSize: 22, fontWeight: "800", color: couleurs.encre },
  ligne: { gap: 2, paddingBottom: espacements.s2, borderBottomWidth: 1, borderBottomColor: couleurs.bordure },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  erreur: { color: couleurs.danger, fontSize: 13 },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill ?? 999, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
});
