import * as React from "react";
import { useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { beneficeUnitaire, margePourcent, prixAchatUnitaire } from "@hotel-chicago/regles";
import type { Devise } from "@hotel-chicago/types";
import { couleurs, espacements, rayons } from "../tokens";
import { formatMontant } from "../formatMontant";

/**
 * Conditionnement d'achat et bénéfice d'un article (lot 2, 31/12/2026) — même rôle que le composant du bureau : « casier de 24 », le prix
 * du casier calcule le prix d'achat à la pièce (packages/regles), et le bénéfice par pièce s'affiche tout de suite.
 */
export function ConditionnementProduit({
  nomColis,
  piecesParColis,
  prix,
  prixAchat,
  devise,
  onChange,
}: {
  nomColis: string;
  piecesParColis: string;
  prix: string;
  prixAchat: string;
  devise: Devise;
  onChange: (champs: Partial<{ nomColis: string; piecesParColis: string; prixAchat: string }>) => void;
}) {
  const [prixColis, setPrixColis] = useState("");
  const pieces = Number(piecesParColis);
  const conditionne = Number.isInteger(pieces) && pieces >= 2;
  const venteNombre = Number(prix.replace(",", "."));
  const achatNombre = prixAchat.trim() === "" ? null : Number(prixAchat.replace(",", "."));
  const benefice = prix.trim() !== "" && Number.isFinite(venteNombre) ? beneficeUnitaire(venteNombre, achatNombre) : null;
  const marge = benefice === null ? null : margePourcent(venteNombre, achatNombre);
  const prixColisNombre = Number(prixColis.replace(",", "."));

  return (
    <View style={styles.cadre}>
      <Text style={styles.titre}>Achat par colis (optionnel)</Text>
      <View style={styles.ligne}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Nom du colis</Text>
          <TextInput
            style={styles.champ}
            value={nomColis}
            onChangeText={(v) => onChange({ nomColis: v })}
            placeholder="Casier, carton…"
            placeholderTextColor={couleurs.encreFaible}
            accessibilityLabel="Nom du colis"
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Pièces par colis</Text>
          <TextInput
            style={styles.champ}
            value={piecesParColis}
            onChangeText={(v) => onChange({ piecesParColis: v.replace(/[^0-9]/g, "") })}
            keyboardType="number-pad"
            placeholder="24"
            placeholderTextColor={couleurs.encreFaible}
            accessibilityLabel="Pièces par colis"
          />
        </View>
      </View>
      <Text style={styles.aide}>Vide = acheté à la pièce.</Text>
      {conditionne && (
        <>
          <Text style={styles.label}>Prix d'achat d'un {nomColis.trim().toLowerCase() || "colis"}</Text>
          <View style={styles.ligne}>
            <TextInput
              style={[styles.champ, { flex: 1 }]}
              value={prixColis}
              onChangeText={setPrixColis}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={couleurs.encreFaible}
              accessibilityLabel="Prix d'achat d'un colis"
            />
            <Pressable
              style={[styles.bouton, !(prixColisNombre > 0) && { opacity: 0.5 }]}
              disabled={!(prixColisNombre > 0)}
              onPress={() => onChange({ prixAchat: String(prixAchatUnitaire(prixColisNombre, pieces)) })}
              accessibilityRole="button"
              accessibilityLabel="Calculer le prix d'achat à la pièce"
            >
              <Text style={styles.texteBouton}>Calculer</Text>
            </Pressable>
          </View>
          <Text style={styles.aide}>Remplit le prix d'achat à la pièce.</Text>
        </>
      )}
      {benefice !== null && (
        <Text style={[styles.benefice, { color: benefice < 0 ? couleurs.danger : couleurs.succes }]}>
          Bénéfice par pièce : {formatMontant(benefice, devise)}
          {marge !== null ? ` (${marge} %)` : ""}
          {benefice < 0 ? " — vendu à perte !" : ""}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  cadre: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.md, padding: espacements.s3, gap: espacements.s2, marginVertical: espacements.s2 },
  titre: { fontSize: 14, fontWeight: "700", color: couleurs.encre },
  ligne: { flexDirection: "row", gap: espacements.s3, alignItems: "flex-end" },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginBottom: espacements.s1 },
  champ: {
    borderWidth: 1,
    borderColor: couleurs.bordure,
    borderRadius: rayons.sm,
    paddingHorizontal: espacements.s3,
    minHeight: 44,
    fontSize: 15,
    color: couleurs.encre,
    backgroundColor: couleurs.surface100,
  },
  aide: { fontSize: 12, color: couleurs.encreFaible },
  bouton: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, justifyContent: "center" },
  texteBouton: { color: couleurs.surface200, fontWeight: "700" },
  benefice: { fontSize: 14, fontWeight: "700" },
});
