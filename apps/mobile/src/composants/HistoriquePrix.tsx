import * as React from "react";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { ChangementPrix, Devise } from "@hotel-chicago/types";
import { couleurs, espacements } from "../tokens";
import { formatMontant } from "../formatMontant";

const montant = (v: string | null, devise: string) => (v === null ? "—" : formatMontant(v, devise as Devise));

/** Historique des prix d'un produit (lot 2) : qui a changé quel prix, quand. Demande la connexion (lecture en ligne). */
export function HistoriquePrix({ client, produitId }: { client: ClientApi; produitId: string }) {
  const [lignes, setLignes] = useState<ChangementPrix[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    setLignes(null);
    client.historiquePrixProduit(produitId).then(setLignes).catch((e: Error) => setErreur(e.message));
  }, [client, produitId]);

  if (erreur) return <Text style={styles.discret}>Historique des prix indisponible (connexion ?) : {erreur}</Text>;
  if (!lignes) return <Text style={styles.discret}>Chargement de l'historique des prix…</Text>;
  if (lignes.length === 0) return <Text style={styles.discret}>Aucun changement de prix enregistré pour ce produit.</Text>;
  return (
    <View style={styles.liste}>
      {lignes.map((l) => (
        <View key={l.id} style={styles.ligne}>
          <Text style={styles.principal}>
            {l.champ === "PRIX" ? "Vente" : "Achat"} : {montant(l.ancien, l.devise)} → {montant(l.nouveau, l.devise)}
          </Text>
          <Text style={styles.discret}>
            {new Date(l.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
            {l.auteurNom ? ` · ${l.auteurNom}` : ""}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  liste: { gap: espacements.s2, marginTop: espacements.s2 },
  ligne: { borderBottomWidth: 1, borderBottomColor: couleurs.bordure, paddingBottom: espacements.s2 },
  principal: { fontSize: 14, fontWeight: "600", color: couleurs.encre },
  discret: { fontSize: 12, color: couleurs.encreFaible },
});
