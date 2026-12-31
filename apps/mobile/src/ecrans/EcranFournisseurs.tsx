import * as React from "react";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Truck } from "lucide-react-native";
import type { Fournisseur } from "@hotel-chicago/types";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { useSyncEtat } from "../hooks/useSyncEtat";
import { messageErreur } from "../messagesErreur";

interface Saisie {
  nom: string;
  telephone: string;
  note: string;
}
const VIDE: Saisie = { nom: "", telephone: "", note: "" };

/**
 * Fournisseurs de l'hôtel (lot 2, 31/12/2026) — même écran que le bureau (EcranFournisseurs.tsx). Jamais de suppression : on désactive.
 * Demande la connexion pour l'instant (les livraisons hors ligne arrivent avec le magasin).
 */
export function EcranFournisseurs({ onRetour }: { onRetour: () => void }) {
  const { client } = useSession();
  const etatSync = useSyncEtat();
  const [liste, setListe] = useState<Fournisseur[] | null>(null);
  const [saisie, setSaisie] = useState<Saisie>(VIDE);
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  function charger() {
    setChargement(true);
    client
      .listerFournisseurs()
      .then((l) => {
        setListe(l);
        setErreur(null);
      })
      .catch((e: unknown) => setErreur(messageErreur(e, "La liste des fournisseurs n'a pas pu être chargée.")))
      .finally(() => setChargement(false));
  }
  useEffect(charger, [client]);

  async function executer(action: () => Promise<unknown>): Promise<boolean> {
    setEnEnvoi(true);
    setErreur(null);
    try {
      await action();
      charger();
      return true;
    } catch (e) {
      setErreur(messageErreur(e, "Le changement n'a pas pu être fait. Réessayez."));
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  async function enregistrer() {
    if (!saisie.nom.trim()) {
      setErreur("Le nom du fournisseur est obligatoire.");
      return;
    }
    const donnees = { nom: saisie.nom.trim(), telephone: saisie.telephone.trim() || null, note: saisie.note.trim() || null };
    const ok = await executer(() => (enEdition ? client.modifierFournisseur(enEdition, donnees) : client.creerFournisseur(donnees)));
    if (ok) {
      setSaisie(VIDE);
      setEnEdition(null);
    }
  }

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Fournisseurs" sousTitre="Ceux qui livrent l'hôtel." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={charger} />}>
        {!etatSync.enLigne && <Text style={styles.horsLigne}>Hors ligne — la liste des fournisseurs demande une connexion.</Text>}

        <View style={styles.carte}>
          <Text style={styles.titre}>{enEdition ? "Modifier le fournisseur" : "Ajouter un fournisseur"}</Text>
          <Text style={styles.label}>Nom</Text>
          <TextInput
            style={styles.champ}
            value={saisie.nom}
            maxLength={80}
            onChangeText={(v) => setSaisie((s) => ({ ...s, nom: v }))}
            placeholder="Bralima Butembo"
            placeholderTextColor={couleurs.encreFaible}
            accessibilityLabel="Nom du fournisseur"
          />
          <Text style={styles.label}>Téléphone (optionnel)</Text>
          <TextInput
            style={styles.champ}
            value={saisie.telephone}
            maxLength={30}
            keyboardType="phone-pad"
            onChangeText={(v) => setSaisie((s) => ({ ...s, telephone: v }))}
            accessibilityLabel="Téléphone du fournisseur"
          />
          <Text style={styles.label}>Note (optionnel)</Text>
          <TextInput
            style={styles.champ}
            value={saisie.note}
            maxLength={300}
            onChangeText={(v) => setSaisie((s) => ({ ...s, note: v }))}
            placeholder="Ce qu'il livre, jours de passage…"
            placeholderTextColor={couleurs.encreFaible}
            accessibilityLabel="Note sur le fournisseur"
          />
          {erreur && (
            <Text style={styles.erreur} accessibilityRole="alert">
              {erreur}
            </Text>
          )}
          <View style={styles.ligneBoutons}>
            <Pressable style={styles.bouton} onPress={enregistrer} disabled={enEnvoi} accessibilityRole="button">
              <Text style={styles.boutonTexte}>{enEnvoi ? "…" : enEdition ? "Enregistrer" : "Ajouter"}</Text>
            </Pressable>
            {enEdition && (
              <Pressable
                style={styles.boutonSecondaire}
                onPress={() => {
                  setEnEdition(null);
                  setSaisie(VIDE);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
              </Pressable>
            )}
          </View>
        </View>

        {liste !== null && liste.length === 0 && (
          <View style={styles.vide}>
            <Truck size={28} color={couleurs.encreFaible} />
            <Text style={styles.detail}>Aucun fournisseur pour l'instant.</Text>
          </View>
        )}
        {(liste ?? []).map((f) => (
          <View key={f.id} style={styles.carte}>
            <Text style={[styles.nom, !f.actif && styles.inactif]}>
              {f.nom}
              {f.actif ? "" : " (désactivé)"}
            </Text>
            {f.telephone && <Text style={styles.detail}>{f.telephone}</Text>}
            {f.note && <Text style={styles.detail}>{f.note}</Text>}
            <View style={styles.ligneBoutons}>
              <Pressable
                style={styles.zoneLien}
                onPress={() => {
                  setEnEdition(f.id);
                  setSaisie({ nom: f.nom, telephone: f.telephone ?? "", note: f.note ?? "" });
                }}
                accessibilityRole="button"
                accessibilityLabel={`Modifier ${f.nom}`}
              >
                <Text style={styles.lien}>Modifier</Text>
              </Pressable>
              <Pressable
                style={styles.zoneLien}
                disabled={enEnvoi}
                onPress={() => void executer(() => client.modifierFournisseur(f.id, { actif: !f.actif }))}
                accessibilityRole="button"
                accessibilityLabel={f.actif ? `Désactiver ${f.nom}` : `Réactiver ${f.nom}`}
              >
                <Text style={styles.lien}>{f.actif ? "Désactiver" : "Réactiver"}</Text>
              </Pressable>
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  horsLigne: { color: couleurs.alerte, fontSize: 13 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s2 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  erreur: { color: couleurs.danger, fontSize: 13 },
  ligneBoutons: { flexDirection: "row", gap: espacements.s2, alignItems: "center" },
  bouton: { flex: 1, minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
  boutonSecondaire: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  inactif: { color: couleurs.encreFaible },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  zoneLien: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: espacements.s2 },
  lien: { fontSize: 13, fontWeight: "600", color: couleurs.bleu },
  vide: { alignItems: "center", gap: espacements.s2, padding: espacements.s5 },
});
