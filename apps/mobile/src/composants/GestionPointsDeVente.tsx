import * as React from "react";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Store } from "lucide-react-native";
import type { ClientApi } from "@hotel-chicago/api-client";
import { LIBELLE_TYPE_POINT_DE_VENTE, type PointDeVente, type TypePointDeVente } from "@hotel-chicago/types";
import { couleurs, espacements, rayons } from "../tokens";
import { messageErreur } from "../messagesErreur";

/**
 * Points de vente de l'hôtel (lot 1, 31/12/2026) — même écran que le bureau (GestionPointsDeVente.tsx) : comptoirs, restaurant, magasin,
 * nommés par le patron. Jamais de suppression : on désactive (la trace reste). Un petit hôtel garde son unique « Cafétéria ».
 */
export function GestionPointsDeVente({ client, points, onChange }: { client: ClientApi; points: PointDeVente[]; onChange: () => void }) {
  const [nom, setNom] = useState("");
  const [type, setType] = useState<TypePointDeVente>("COMPTOIR");
  const [renomme, setRenomme] = useState<{ id: string; nom: string } | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  async function executer(action: () => Promise<unknown>): Promise<boolean> {
    setEnEnvoi(true);
    setErreur(null);
    try {
      await action();
      onChange();
      return true;
    } catch (e) {
      setErreur(messageErreur(e, "Le changement n'a pas pu être fait. Réessayez."));
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  async function ajouter() {
    if (!nom.trim()) {
      setErreur("Donnez un nom au point de vente (ex. Salle VIP, Terrasse).");
      return;
    }
    if (await executer(() => client.creerPointDeVente({ nom: nom.trim(), type }))) setNom("");
  }

  async function enregistrerNom() {
    if (!renomme) return;
    if (await executer(() => client.modifierPointDeVente(renomme.id, { nom: renomme.nom.trim() }))) setRenomme(null);
  }

  return (
    <View style={styles.carte} testID="points-de-vente">
      <View style={styles.entete}>
        <Store size={18} color={couleurs.bleu} />
        <Text style={styles.titre}>Points de vente</Text>
      </View>
      <Text style={styles.aide}>Les comptoirs, le restaurant et le magasin. Chaque vendeur est rattaché à un comptoir. Un seul comptoir suffit pour un petit hôtel.</Text>
      {erreur && (
        <Text style={styles.erreur} accessibilityRole="alert">
          {erreur}
        </Text>
      )}
      {points.map((p) => (
        <View key={p.id} style={styles.ligne}>
          {renomme?.id === p.id ? (
            <TextInput
              style={[styles.champ, { flex: 1 }]}
              value={renomme.nom}
              maxLength={40}
              autoFocus
              onChangeText={(v) => setRenomme({ id: p.id, nom: v })}
              onSubmitEditing={enregistrerNom}
              accessibilityLabel={`Nouveau nom de ${p.nom}`}
            />
          ) : (
            <View style={{ flex: 1 }}>
              <Text style={[styles.nom, !p.actif && styles.inactif]}>{p.nom}</Text>
              <Text style={styles.detail}>
                {LIBELLE_TYPE_POINT_DE_VENTE[p.type]}
                {p.principal ? " · principal" : ""}
                {p.nombreEmployes > 0 ? ` · ${p.nombreEmployes} compte${p.nombreEmployes > 1 ? "s" : ""}` : ""}
                {p.actif ? "" : " · désactivé"}
              </Text>
            </View>
          )}
          {renomme?.id === p.id ? (
            <Pressable onPress={enregistrerNom} disabled={enEnvoi} hitSlop={8} style={styles.zoneLien} accessibilityRole="button">
              <Text style={styles.lien}>OK</Text>
            </Pressable>
          ) : (
            <>
              <Pressable onPress={() => setRenomme({ id: p.id, nom: p.nom })} hitSlop={8} style={styles.zoneLien} accessibilityRole="button" accessibilityLabel={`Renommer ${p.nom}`}>
                <Text style={styles.lien}>Renommer</Text>
              </Pressable>
              {!p.principal && (
                <Pressable
                  onPress={() => executer(() => client.modifierPointDeVente(p.id, { actif: !p.actif }))}
                  disabled={enEnvoi}
                  hitSlop={8}
                  style={styles.zoneLien}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.actif ? "Désactiver" : "Réactiver"} ${p.nom}`}
                >
                  <Text style={[styles.lien, p.actif && { color: couleurs.danger }]}>{p.actif ? "Désactiver" : "Réactiver"}</Text>
                </Pressable>
              )}
            </>
          )}
        </View>
      ))}
      <Text style={styles.label}>Nouveau point de vente</Text>
      <TextInput
        style={styles.champ}
        value={nom}
        maxLength={40}
        onChangeText={setNom}
        placeholder="Ex. Salle VIP, Terrasse, Casino"
        placeholderTextColor={couleurs.encreFaible}
        accessibilityLabel="Nom du nouveau point de vente"
      />
      <View style={styles.types}>
        {(["COMPTOIR", "RESTAURANT"] as const).map((t) => (
          <Pressable
            key={t}
            style={[styles.option, type === t && styles.optionActive]}
            onPress={() => setType(t)}
            accessibilityRole="radio"
            accessibilityState={{ checked: type === t }}
          >
            <Text style={[styles.optionTexte, type === t && styles.optionTexteActif]}>{LIBELLE_TYPE_POINT_DE_VENTE[t]}</Text>
          </Pressable>
        ))}
        <Pressable style={styles.bouton} onPress={ajouter} disabled={enEnvoi} accessibilityRole="button">
          <Text style={styles.boutonTexte}>{enEnvoi ? "…" : "Ajouter"}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2, marginBottom: espacements.s3 },
  entete: { flexDirection: "row", alignItems: "center", gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  aide: { fontSize: 12, color: couleurs.encreAttenuee, lineHeight: 17 },
  erreur: { color: couleurs.danger, fontSize: 13 },
  ligne: { flexDirection: "row", alignItems: "center", gap: espacements.s2, borderTopWidth: 1, borderTopColor: couleurs.bordure, paddingTop: espacements.s2 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  inactif: { color: couleurs.encreFaible },
  detail: { fontSize: 12, color: couleurs.encreAttenuee },
  zoneLien: { minHeight: 44, minWidth: 44, justifyContent: "center", alignItems: "center" },
  lien: { fontSize: 13, fontWeight: "600", color: couleurs.bleu },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s2 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  types: { flexDirection: "row", gap: espacements.s2, alignItems: "center" },
  option: { minHeight: 44, paddingHorizontal: espacements.s3, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center" },
  optionActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  optionTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  optionTexteActif: { color: "#fff" },
  bouton: { flex: 1, minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
});
