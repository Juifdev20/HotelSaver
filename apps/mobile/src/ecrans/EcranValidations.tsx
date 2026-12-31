import * as React from "react";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { DeclarationPerte, Depense } from "@hotel-chicago/types";
import { depasseSeuil, LIBELLE_CATEGORIE_DECLARATION, raisonRefusValidation, type CategorieDeclarationPerte } from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

const montant = (n: number | string, d: string) => `${Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });

/** « À valider » (lot 4.2) — même écran que le bureau (EcranValidations.tsx) ; marche sans connexion. */
export function EcranValidations({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const [depenses, setDepenses] = useState<Depense[]>([]);
  const [pertes, setPertes] = useState<DeclarationPerte[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [refus, setRefus] = useState<{ genre: "depense" | "perte"; id: string; motif: string } | null>(null);
  const seuils = utilisateur.organisation ?? {};
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];

  async function charger() {
    setChargement(true);
    try {
      setDepenses(await client.listerDepensesEnCours("DEMANDEE"));
      setPertes(await client.listerPertes("DECLAREE"));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargement(false);
    }
  }
  useEffect(() => {
    void charger();
    const t = setInterval(() => void charger(), 30_000);
    return () => clearInterval(t);
  }, [client]);

  async function agir(action: () => Promise<unknown>, ok: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
      setRefus(null);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  const blocage = (auteurId: string, m: string, devise: string) =>
    raisonRefusValidation({ role: utilisateur.role, userId: utilisateur.userId, auteurId, montant: m, devise, seuils, rolesPresents: presents });

  const actions = (genre: "depense" | "perte", id: string, b: string | null, valider: () => void) =>
    refus?.genre === genre && refus.id === id ? (
      <View style={{ gap: espacements.s2 }}>
        <Text style={styles.label}>Pourquoi refusez-vous ? (obligatoire)</Text>
        <TextInput style={styles.champ} value={refus.motif} maxLength={300} onChangeText={(t) => setRefus({ ...refus, motif: t })} />
        <View style={styles.rangee}>
          <Pressable style={[styles.bouton, (enEnvoi || refus.motif.trim().length < 3) && { opacity: 0.5 }]} disabled={enEnvoi || refus.motif.trim().length < 3} accessibilityRole="button"
            onPress={() => void agir(() => (genre === "depense" ? client.refuserDepense(id, refus.motif.trim()) : client.refuserPerte(id, refus.motif.trim())), "✓ Refus enregistré ; la personne est prévenue.")}>
            <Text style={styles.boutonTexte}>Refuser</Text>
          </Pressable>
          <Pressable style={styles.boutonSecondaire} onPress={() => setRefus(null)} accessibilityRole="button"><Text style={styles.boutonSecondaireTexte}>Retour</Text></Pressable>
        </View>
      </View>
    ) : (
      <View style={{ gap: espacements.s2 }}>
        {b && <Text style={styles.petit}>{b}</Text>}
        <View style={styles.rangee}>
          {!b && (
            <Pressable style={[styles.bouton, enEnvoi && { opacity: 0.5 }]} disabled={enEnvoi} onPress={valider} accessibilityRole="button"><Text style={styles.boutonTexte}>Valider</Text></Pressable>
          )}
          <Pressable style={styles.boutonSecondaire} onPress={() => setRefus({ genre, id, motif: "" })} accessibilityRole="button"><Text style={styles.boutonSecondaireTexte}>Refuser</Text></Pressable>
        </View>
      </View>
    );

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="À valider" sousTitre="Dépenses demandées et pertes déclarées." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <Text style={styles.titre}>Dépenses demandées ({depenses.length})</Text>
        {depenses.length === 0 && <Text style={styles.detail}>Aucune dépense en attente.</Text>}
        {depenses.map((d) => (
          <View key={d.id} style={styles.carte}>
            <Text style={styles.nom}>{d.motif}</Text>
            <Text style={styles.gros}>{montant(d.montant, d.devise)}</Text>
            <Text style={styles.detail}>{d.creeParNom} · {quand(d.createdAt)}</Text>
            {depasseSeuil(d.montant, d.devise, seuils) && <Text style={styles.erreur}>Au-dessus du seuil : le patron décide.</Text>}
            {actions("depense", d.id, blocage(d.creeParId, d.montant, d.devise), () => void agir(() => client.validerDepense(d.id), `✓ « ${d.motif} » validée : la caisse va la payer.`))}
          </View>
        ))}
        <Text style={styles.titre}>Pertes et casse ({pertes.length})</Text>
        <Text style={styles.petit}>Le stock ne baisse qu'au moment où vous validez.</Text>
        {pertes.length === 0 && <Text style={styles.detail}>Aucune perte en attente.</Text>}
        {pertes.map((p) => (
          <View key={p.id} style={styles.carte}>
            <Text style={styles.nom}>{Number(p.quantite)} × {p.produitNom} — {LIBELLE_CATEGORIE_DECLARATION[p.categorie as CategorieDeclarationPerte]}</Text>
            <Text style={styles.gros}>{montant(p.valeur, p.devise)}</Text>
            <Text style={styles.detail}>{p.declareParNom} · {quand(p.createdAt)} · {p.motif}</Text>
            {actions("perte", p.id, blocage(p.declareParId, p.valeur, p.devise), () => void agir(() => client.validerPerte(p.id), `✓ Perte validée : le stock a baissé.`))}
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
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  gros: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  petit: { fontSize: 12, color: couleurs.encreAttenuee },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  rangee: { flexDirection: "row", gap: espacements.s2, flexWrap: "wrap" },
  bouton: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 15 },
  boutonSecondaire: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, alignItems: "center", justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
});
