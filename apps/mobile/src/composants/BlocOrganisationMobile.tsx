import * as React from "react";
import { useEffect, useState } from "react";
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { UtilisateurAuthentifie } from "@hotel-chicago/types";
import { modesDeLHotel, raisonRefusListeModes, raisonRefusPrefixe, raisonRefusSeuil } from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { messageErreur } from "../messagesErreur";

const MODULES = [
  { cle: "magasinActive", libelle: "Magasin central", aide: "Les livraisons arrivent au magasin, qui envoie le stock aux comptoirs." },
  { cle: "caisseCentraleActive", libelle: "Caisse centrale", aide: "Les comptoirs versent leur argent à la caisse ; chaque dépense est validée puis payée par la caisse." },
  { cle: "tablesServeursActive", libelle: "Tables et serveurs", aide: "À venir : recette par serveur et par table." },
  { cle: "locationEspacesActive", libelle: "Location d'espaces", aide: "À venir : salles, terrasse, événements." },
] as const;

/** « Organisation de l'hôtel » (lot 4.2) — même bloc que le bureau (BlocOrganisation.tsx). Le patron seul. */
export function BlocOrganisationMobile({ client, utilisateur, onProfilModifie }: { client: ClientApi; utilisateur: Pick<UtilisateurAuthentifie, "organisation">; onProfilModifie?: () => void }) {
  const o = utilisateur.organisation;
  const [enCours, setEnCours] = useState(false);
  const [seuils, setSeuils] = useState({ USD: o?.seuilApprobationUSD ?? "", CDF: o?.seuilApprobationCDF ?? "" });
  useEffect(() => setSeuils({ USD: o?.seuilApprobationUSD ?? "", CDF: o?.seuilApprobationCDF ?? "" }), [o?.seuilApprobationUSD, o?.seuilApprobationCDF]);
  // Lot 4.3 : préfixes des carnets de bons et modes de paiement (un par ligne).
  const [bons, setBons] = useState({ entree: o?.prefixeBonEntree ?? "BE", sortie: o?.prefixeBonSortie ?? "BS", modes: modesDeLHotel(o?.modesPaiement).join("\n") });
  useEffect(
    () => setBons({ entree: o?.prefixeBonEntree ?? "BE", sortie: o?.prefixeBonSortie ?? "BS", modes: modesDeLHotel(o?.modesPaiement).join("\n") }),
    [o?.prefixeBonEntree, o?.prefixeBonSortie, (o?.modesPaiement ?? []).join("|")],
  );

  function enregistrerBons() {
    const entree = bons.entree.trim().toUpperCase();
    const sortie = bons.sortie.trim().toUpperCase();
    const modes = bons.modes.split("\n").map((m) => m.trim()).filter(Boolean);
    const refus = raisonRefusPrefixe(entree) ?? raisonRefusPrefixe(sortie) ?? raisonRefusListeModes(modes);
    if (refus) return Alert.alert("Réglage invalide", refus);
    void envoyer({ prefixeBonEntree: entree, prefixeBonSortie: sortie, modesPaiement: modes }, "Bons de caisse et modes de paiement enregistrés.");
  }

  async function envoyer(donnees: Parameters<ClientApi["modifierReglagesHotel"]>[0], ok?: string) {
    setEnCours(true);
    try {
      await client.modifierReglagesHotel(donnees);
      onProfilModifie?.();
      if (ok) Alert.alert("Enregistré", ok);
    } catch (e) {
      Alert.alert("Réglage non enregistré", messageErreur(e, "Le réglage n'a pas pu être enregistré. Vérifiez la connexion puis réessayez."));
    } finally {
      setEnCours(false);
    }
  }

  function enregistrerSeuils() {
    const lire = (v: string) => (v.trim() === "" ? null : Number(v.trim().replace(/\s/g, "").replace(",", ".")));
    const usd = lire(String(seuils.USD));
    const cdf = lire(String(seuils.CDF));
    const refus = raisonRefusSeuil(usd) ?? raisonRefusSeuil(cdf);
    if (refus) return Alert.alert("Seuil invalide", refus);
    void envoyer({ seuilApprobationUSD: usd, seuilApprobationCDF: cdf }, "Seuil d'approbation enregistré.");
  }

  return (
    <View style={styles.carte}>
      <Text style={styles.titre}>Organisation de l'hôtel</Text>
      <Text style={styles.aide}>Pour un grand hôtel. Tout éteint : l'application reste celle d'un petit hôtel.</Text>
      {MODULES.map((m) => (
        <View key={m.cle} style={styles.ligne}>
          <View style={{ flex: 1 }}>
            <Text style={styles.nom}>{m.libelle}</Text>
            <Text style={styles.aide}>{m.aide}</Text>
          </View>
          <Switch value={o?.[m.cle] === true} disabled={enCours} onValueChange={(v) => void envoyer({ [m.cle]: v })} accessibilityLabel={m.libelle} />
        </View>
      ))}
      <Text style={[styles.nom, { marginTop: espacements.s3 }]}>Seuil d'approbation du patron</Text>
      <Text style={styles.aide}>Au-dessus de ce montant, vous seul validez une dépense ou une perte ; en dessous, le comptable. Vide = pas de seuil.</Text>
      <View style={styles.rangee}>
        <TextInput style={styles.champ} keyboardType="decimal-pad" value={String(seuils.USD)} onChangeText={(t) => setSeuils({ ...seuils, USD: t })} placeholder="Dollars, ex. 100" accessibilityLabel="Seuil en dollars" />
        <TextInput style={styles.champ} keyboardType="decimal-pad" value={String(seuils.CDF)} onChangeText={(t) => setSeuils({ ...seuils, CDF: t })} placeholder="Francs, ex. 250000" accessibilityLabel="Seuil en francs" />
      </View>
      <Pressable style={[styles.bouton, enCours && { opacity: 0.5 }]} disabled={enCours} onPress={enregistrerSeuils} accessibilityRole="button">
        <Text style={styles.boutonTexte}>Enregistrer le seuil</Text>
      </Pressable>
      <Text style={[styles.nom, { marginTop: espacements.s3 }]}>Bons de caisse et modes de paiement</Text>
      <Text style={styles.aide}>Chaque argent reçu donne un bon d'entrée, chaque dépense payée un bon de sortie, numérotés tout seuls.</Text>
      <View style={styles.rangee}>
        <TextInput style={styles.champ} value={bons.entree} maxLength={6} autoCapitalize="characters" onChangeText={(t) => setBons({ ...bons, entree: t })} placeholder="BE" accessibilityLabel="Préfixe des bons d'entrée" />
        <TextInput style={styles.champ} value={bons.sortie} maxLength={6} autoCapitalize="characters" onChangeText={(t) => setBons({ ...bons, sortie: t })} placeholder="BS" accessibilityLabel="Préfixe des bons de sortie" />
      </View>
      <Text style={styles.aide}>Modes de paiement, un par ligne (« Espèces » reste toujours) :</Text>
      <TextInput style={[styles.champ, { minHeight: 140, textAlignVertical: "top", paddingVertical: espacements.s2 }]} multiline value={bons.modes} onChangeText={(t) => setBons({ ...bons, modes: t })} accessibilityLabel="Modes de paiement" />
      <Pressable style={[styles.bouton, enCours && { opacity: 0.5 }]} disabled={enCours} onPress={enregistrerBons} accessibilityRole="button">
        <Text style={styles.boutonTexte}>Enregistrer les bons et les modes</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 15, fontWeight: "700", color: couleurs.encre },
  nom: { fontSize: 14, fontWeight: "600", color: couleurs.encre },
  aide: { fontSize: 12, color: couleurs.encreAttenuee },
  ligne: { flexDirection: "row", alignItems: "center", gap: espacements.s2, paddingVertical: espacements.s1 },
  rangee: { flexDirection: "row", gap: espacements.s2 },
  champ: { flex: 1, borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  bouton: { minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700" },
});
