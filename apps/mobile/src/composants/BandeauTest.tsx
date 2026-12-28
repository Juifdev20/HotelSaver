import * as React from "react";
import { StatusBar, StyleSheet, Text, View } from "react-native";
import { ENVIRONNEMENT_TEST } from "../environnement";

/** Pastille « MODE TEST » au-dessus de tout (version de test seulement), au centre de la barre d'état, sans gêner les touches. */
export function BandeauTest() {
  if (!ENVIRONNEMENT_TEST) return null;
  return (
    <View pointerEvents="none" style={styles.zone} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.pastille}>
        <Text style={styles.texte}>MODE TEST</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  zone: { position: "absolute", top: 0, left: 0, right: 0, alignItems: "center", zIndex: 10000, elevation: 10000 },
  pastille: { marginTop: (StatusBar.currentHeight ?? 24) / 2 - 8, backgroundColor: "#FFB300", borderRadius: 8, paddingHorizontal: 8, paddingVertical: 1 },
  texte: { color: "#1B1B1B", fontSize: 10, fontWeight: "700", letterSpacing: 0.5 },
});
