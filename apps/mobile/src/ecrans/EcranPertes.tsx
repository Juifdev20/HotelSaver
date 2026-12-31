import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { DeclarationPerte, PointDeVente, Produit } from "@hotel-chicago/types";
import {
  CATEGORIES_DECLARATION_PERTE,
  LIBELLE_CATEGORIE_DECLARATION,
  LIBELLE_STATUT_PERTE,
  raisonRefusDeclarationPerte,
  valeurPerte,
  type CategorieDeclarationPerte,
  type StatutPerte,
} from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

const montant = (n: number | string, d: string) => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });

/** Pertes et casse (lot 4.2) — même écran que le bureau (EcranPertes.tsx) ; le stock ne baisse qu'à la validation. Marche sans connexion. */
export function EcranPertes({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const [pertes, setPertes] = useState<DeclarationPerte[]>([]);
  const [produits, setProduits] = useState<Produit[]>([]);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [recherche, setRecherche] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [f, setF] = useState({ produitId: "", quantite: "", categorie: "CASSE" as CategorieDeclarationPerte, motif: "", pointDeVenteId: "" });
  const choisitLEndroit = utilisateur.role === "MAGASINIER";

  async function charger() {
    setChargement(true);
    try {
      setPertes(await client.listerPertes());
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargement(false);
    }
  }
  useEffect(() => {
    void charger();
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
  const proposes = produits.filter((p) => !recherche.trim() || p.nom.toLowerCase().includes(recherche.trim().toLowerCase())).slice(0, 12);

  async function declarer() {
    const refus = !f.produitId ? "Choisissez l'article perdu." : raisonRefusDeclarationPerte({ quantite, categorie: f.categorie, motif: f.motif });
    if (refus) return setErreur(refus);
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await client.declarerPerte({ produitId: f.produitId, quantite, categorie: f.categorie, motif: f.motif.trim(), ...(choisitLEndroit && f.pointDeVenteId ? { pointDeVenteId: f.pointDeVenteId } : {}) });
      setMessage(`✓ Perte déclarée : ${quantite} × ${produit?.nom}. Le comptable va la valider.`);
      setF({ ...f, produitId: "", quantite: "", motif: "" });
      setRecherche("");
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  const puce = (actif: boolean, libelle: string, onPress: () => void) => (
    <Pressable key={libelle} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{libelle}</Text>
    </Pressable>
  );

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Pertes et casse" sousTitre="Le stock baisse quand le comptable valide." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <View style={styles.carte}>
          {choisitLEndroit && (
            <>
              <Text style={styles.label}>Où ?</Text>
              <View style={styles.puces}>{points.map((p) => puce(f.pointDeVenteId === p.id, p.nom, () => setF({ ...f, pointDeVenteId: p.id })))}</View>
            </>
          )}
          <Text style={styles.label}>Article</Text>
          {produit ? (
            puce(true, `${produit.nom}  ✕`, () => setF({ ...f, produitId: "" }))
          ) : (
            <>
              <TextInput style={styles.champ} value={recherche} onChangeText={setRecherche} placeholder="Chercher un article" />
              <View style={styles.puces}>{proposes.map((p) => puce(false, p.nom, () => setF({ ...f, produitId: p.id })))}</View>
            </>
          )}
          <Text style={styles.label}>Quantité perdue</Text>
          <TextInput style={styles.champ} keyboardType="decimal-pad" value={f.quantite} placeholder="0" onChangeText={(t) => setF({ ...f, quantite: t })} />
          <View style={styles.puces}>{CATEGORIES_DECLARATION_PERTE.map((c) => puce(f.categorie === c, LIBELLE_CATEGORIE_DECLARATION[c], () => setF({ ...f, categorie: c })))}</View>
          <Text style={styles.label}>Que s'est-il passé ?</Text>
          <TextInput style={styles.champ} value={f.motif} maxLength={300} onChangeText={(t) => setF({ ...f, motif: t })} placeholder="Ex. casier tombé pendant le rangement" />
          {valeur > 0 && produit && <Text style={styles.detail}>Valeur : {montant(valeur, produit.devise)}</Text>}
          <Pressable style={[styles.bouton, enEnvoi && { opacity: 0.5 }]} disabled={enEnvoi} onPress={() => void declarer()} accessibilityRole="button">
            <Text style={styles.boutonTexte}>{enEnvoi ? "Enregistrement…" : "Déclarer la perte"}</Text>
          </Pressable>
        </View>
        <Text style={styles.titre}>Mes déclarations</Text>
        {pertes.length === 0 && <Text style={styles.detail}>Aucune perte déclarée.</Text>}
        {pertes.map((p) => (
          <View key={p.id} style={styles.carte}>
            <Text style={styles.nom}>{Number(p.quantite)} × {p.produitNom} — {LIBELLE_CATEGORIE_DECLARATION[p.categorie as CategorieDeclarationPerte]}</Text>
            <Text style={styles.detail}>{montant(p.valeur, p.devise)} · {quand(p.createdAt)} · {p.motif}</Text>
            <Text style={[styles.statut, { color: p.statut === "VALIDEE" ? couleurs.succes : p.statut === "REFUSEE" ? couleurs.danger : couleurs.alerte }]}>{LIBELLE_STATUT_PERTE[p.statut as StatutPerte]}</Text>
            {p.statut === "REFUSEE" && <Text style={styles.erreur}>Refusée par {p.valideParNom} : {p.motifRefus}</Text>}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre, marginTop: espacements.s2 },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s1 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700" },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  bouton: { minHeight: 48, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center", marginTop: espacements.s2 },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
