import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Role, type Creance, type PointDeVente } from "@hotel-chicago/types";
import { ancienneteJours, creanciers, LIBELLE_STATUT_CREANCE, MESSAGE_PLAFOND_INVALIDE, resteDu, type StatutCreance } from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

/**
 * Lot 5.1 : les crédits accordés aux clients (créances) — qui doit combien, depuis quand, pour quels reçus. Le comptable et le patron
 * règlent aussi le plafond de chaque comptoir (même écran que le bureau).
 */
type Onglet = "clients" | "toutes" | "plafonds";

const montant = (n: number, d: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const deux = (usd: number, cdf: number) => [cdf ? montant(cdf, "CDF") : "", usd ? montant(usd, "USD") : ""].filter(Boolean).join(" + ") || "0";
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });
const jours = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? "depuis 1 jour" : `depuis ${n} jours`);
const cleClient = (c: Creance) => c.clientId ?? `tel:${c.clientTelephone}`;

export function EcranCredits({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const reglePlafond = utilisateur.role === Role.COMPTABLE || utilisateur.role === Role.PATRON;
  const [creances, setCreances] = useState<Creance[]>([]);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [saisie, setSaisie] = useState<Record<string, { USD: string; CDF: string }>>({});
  const [onglet, setOnglet] = useState<Onglet>("clients");
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [enEnvoi, setEnEnvoi] = useState(false);

  async function charger() {
    setChargement(true);
    setErreur(null);
    try {
      setCreances(await client.listerCreances());
      if (reglePlafond) {
        const liste = (await client.listerPointsDeVente()).filter((p) => p.type !== "MAGASIN" && p.actif);
        setPoints(liste);
        setSaisie(Object.fromEntries(liste.map((p) => [p.id, { USD: p.plafondCreditUSD ?? "", CDF: p.plafondCreditCDF ?? "" }])));
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    void charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const maintenant = Date.now();
  const lignes = useMemo(() => creanciers(creances.map((c) => ({ ...c, clientId: cleClient(c) })), maintenant), [creances]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = lignes.reduce((t, l) => ({ USD: t.USD + l.du.USD, CDF: t.CDF + l.du.CDF }), { USD: 0, CDF: 0 });

  async function enregistrerPlafond(p: PointDeVente) {
    const s = saisie[p.id] ?? { USD: "", CDF: "" };
    const lire = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".").replace(/\s/g, "")));
    const usd = lire(s.USD), cdf = lire(s.CDF);
    if ((usd !== null && !(usd >= 0)) || (cdf !== null && !(cdf >= 0))) {
      setErreur(MESSAGE_PLAFOND_INVALIDE);
      return;
    }
    setEnEnvoi(true);
    setErreur(null);
    try {
      await client.modifierPlafondCredit(p.id, { plafondCreditUSD: usd, plafondCreditCDF: cdf });
      setMessage(`Plafond de « ${p.nom} » enregistré.`);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  const puce = (actif: boolean, texte: string, onPress: () => void) => (
    <Pressable key={texte} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{texte}</Text>
    </Pressable>
  );

  const carteCreance = (c: Creance) => {
    const r = resteDu(c);
    return (
      <View key={c.id} style={styles.sousCarte}>
        <View style={styles.ligneEntete}>
          <Text style={styles.nom}>{c.libelle}</Text>
          <Text style={styles.statut}>{LIBELLE_STATUT_CREANCE[c.statut as StatutCreance] ?? c.statut}</Text>
        </View>
        <Text style={styles.detail}>
          {quand(c.createdAt)}
          {c.statut === "OUVERTE" ? ` · ${jours(ancienneteJours(c.createdAt, maintenant))}` : ""} · accordé par {c.accordeeParNom ?? "—"}
        </Text>
        <Text style={styles.detail}>
          Montant {deux(Number(c.montantUSD), Number(c.montantCDF))} · reste <Text style={styles.fort}>{deux(r.USD, r.CDF)}</Text>
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Crédits" sousTitre="Ce que les clients doivent encore." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <View style={styles.puces}>
          {puce(onglet === "clients", `À payer${lignes.length ? ` (${lignes.length})` : ""}`, () => setOnglet("clients"))}
          {puce(onglet === "toutes", "Tous les crédits", () => setOnglet("toutes"))}
          {reglePlafond && puce(onglet === "plafonds", "Plafonds", () => setOnglet("plafonds"))}
        </View>

        {onglet === "clients" &&
          (lignes.length === 0 ? (
            <View style={styles.carte}>
              <Text style={styles.nom}>Aucun client ne doit d'argent.</Text>
              <Text style={styles.detail}>Un crédit se donne à l'encaissement d'une table : choisissez « Crédit » et saisissez le nom et le téléphone du client.</Text>
            </View>
          ) : (
            <>
              <View style={styles.carte}>
                <Text style={styles.detail}>Total à recevoir</Text>
                <Text style={styles.gros}>{deux(total.USD, total.CDF)}</Text>
              </View>
              {lignes.map((l) => (
                <View key={l.clientId} style={styles.carte}>
                  <Pressable onPress={() => setOuvert(ouvert === l.clientId ? null : l.clientId)} accessibilityRole="button" accessibilityLabel={`${l.nom}, doit ${deux(l.du.USD, l.du.CDF)}`}>
                    <View style={styles.ligneEntete}>
                      <Text style={styles.nom}>{l.nom}</Text>
                      <Text style={styles.fort}>{deux(l.du.USD, l.du.CDF)}</Text>
                    </View>
                    <Text style={styles.detail}>
                      {l.telephone} · {l.nombre} reçu{l.nombre > 1 ? "s" : ""} · {jours(l.plusAncienne)}
                    </Text>
                  </Pressable>
                  <Pressable style={styles.boutonSecondaire} onPress={() => void Linking.openURL(`tel:${l.telephone}`)} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Appeler</Text>
                  </Pressable>
                  {ouvert === l.clientId && creances.filter((c) => c.statut === "OUVERTE" && cleClient(c) === l.clientId).map(carteCreance)}
                </View>
              ))}
            </>
          ))}

        {onglet === "toutes" && (creances.length === 0 ? <Text style={styles.detail}>Aucun crédit pour l'instant.</Text> : creances.map(carteCreance))}

        {onglet === "plafonds" && reglePlafond && (
          <>
            <Text style={styles.detail}>Le plafond est ce qu'un même client peut devoir au total à un comptoir. Laissez vide pour ne fixer aucun plafond.</Text>
            {points.map((p) => (
              <View key={p.id} style={styles.carte}>
                <Text style={styles.nom}>{p.nom}</Text>
                {(["USD", "CDF"] as const).map((d) => (
                  <View key={d}>
                    <Text style={styles.label}>Plafond en {d === "USD" ? "dollars" : "francs"}</Text>
                    <TextInput
                      style={styles.champ}
                      value={saisie[p.id]?.[d] ?? ""}
                      onChangeText={(v) => setSaisie({ ...saisie, [p.id]: { ...(saisie[p.id] ?? { USD: "", CDF: "" }), [d]: v } })}
                      placeholder="Aucun"
                      placeholderTextColor={couleurs.encreFaible}
                      keyboardType="numeric"
                      accessibilityLabel={`Plafond de ${p.nom} en ${d === "USD" ? "dollars" : "francs"}`}
                    />
                  </View>
                ))}
                <Pressable style={styles.bouton} onPress={() => void enregistrerPlafond(p)} disabled={enEnvoi} accessibilityRole="button">
                  <Text style={styles.boutonTexte}>Enregistrer</Text>
                </Pressable>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  sousCarte: { borderTopWidth: 1, borderColor: couleurs.bordure, paddingTop: espacements.s2, gap: 2 },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s1 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  fort: { fontSize: 15, fontWeight: "800", color: couleurs.encre },
  gros: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700", color: couleurs.encreAttenuee },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  bouton: { minHeight: 48, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center", marginTop: espacements.s2 },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 15 },
  boutonSecondaire: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, alignItems: "center", justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
});
