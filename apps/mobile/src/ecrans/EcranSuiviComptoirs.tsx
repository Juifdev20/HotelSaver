import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import type { FermetureJournee, PointDeVente, VenteCafeteria } from "@hotel-chicago/types";
import { moyenneDesJoursPasses, suiviEnDirect, totalDuSuivi, ventesParJour } from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

type Code = "USD" | "CDF";
const montant = (n: number, d: Code) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const heure = (t: number | null) => (t === null ? "—" : new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }));
const jourCourt = (t: number) => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Africa/Lubumbashi" });
const deux = (cdf: number, usd: number) => [cdf ? montant(cdf, "CDF") : "", usd ? montant(usd, "USD") : ""].filter(Boolean).join(" + ") || "—";
const HAUTEUR = 140;

/** Suivi en direct des comptoirs (lot 3.2) — même calcul que le bureau (EcranSuiviComptoirs.tsx), sur les reçus du téléphone. */
export function EcranSuiviComptoirs({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [ventes, setVentes] = useState<VenteCafeteria[]>([]);
  const [fermetures, setFermetures] = useState<FermetureJournee[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [maintenant, setMaintenant] = useState(() => new Date());
  const [jours, setJours] = useState<7 | 14>(7);
  const [devise, setDevise] = useState<Code>("CDF");
  const [choisi, setChoisi] = useState<number | null>(null);

  async function charger() {
    setChargement(true);
    try {
      const [p, v, f] = await Promise.all([client.listerPointsDeVente(), client.listerVentesCafeteria(), client.listerFermetures()]);
      setPoints(p);
      setVentes(v);
      setFermetures(f);
      setErreur(null);
      setMaintenant(new Date());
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

  const principalId = utilisateur.pointDeVentePrincipalId ?? points.find((p) => p.principal)?.id ?? null;
  const suivi = useMemo(() => suiviEnDirect(points, ventes, fermetures, principalId, maintenant), [points, ventes, fermetures, principalId, maintenant]);
  const total = totalDuSuivi(suivi);
  const historique = useMemo(() => ventesParJour(ventes, jours, principalId, null, maintenant), [ventes, jours, principalId, maintenant]);
  const moyenne = moyenneDesJoursPasses(historique, devise);
  const max = Math.max(1, ...historique.map((j) => j[devise]), moyenne);
  const debutDuJour = historique[historique.length - 1]?.debut ?? 0;
  const jourChoisi = choisi === null ? null : historique[choisi];

  const puce = (actif: boolean, libelle: string, onPress: () => void) => (
    <Pressable key={libelle} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{libelle}</Text>
    </Pressable>
  );

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Suivi des comptoirs" sousTitre="Ce que chaque comptoir a vendu depuis sa dernière fermeture." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />}>
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {suivi.length > 1 && (
          <View style={[styles.carte, { backgroundColor: couleurs.surface300 }]}>
            <Text style={styles.nom}>Tous les comptoirs · {total.nombreRecus} reçu(s)</Text>
            <Text style={styles.gros}>{deux(total.CDF, total.USD)}</Text>
            <Text style={styles.detail}>Espèces attendues : {deux(total.especesCDF, total.especesUSD)}</Text>
          </View>
        )}
        {suivi.map((s) => {
          const fermee = s.derniereFermeture !== null && s.derniereFermeture >= debutDuJour && s.argent.nombreRecus === 0;
          return (
            <View key={s.pointDeVenteId} style={styles.carte}>
              <View style={styles.ligneEntete}>
                <Text style={styles.nom}>{s.nom}</Text>
                <Text style={[styles.statut, { color: fermee ? couleurs.succes : couleurs.bleu }]}>
                  {fermee ? `Fermée à ${heure(s.derniereFermeture)}` : `Ouverte depuis ${s.debut >= debutDuJour ? heure(s.debut) : jourCourt(s.debut)}`}
                </Text>
              </View>
              <Text style={styles.gros}>{deux(s.argent.CDF.ventes, s.argent.USD.ventes)}</Text>
              <Text style={styles.detail}>
                {s.argent.nombreRecus} reçu(s) · dernier à {heure(s.derniereVente)}
              </Text>
              <Text style={styles.detail}>
                Espèces {deux(s.argent.CDF.especes, s.argent.USD.especes)} · mobile money {deux(s.argent.CDF.mobileMoney, s.argent.USD.mobileMoney)}
              </Text>
            </View>
          );
        })}
        {suivi.length === 0 && !chargement && <Text style={styles.detail}>Aucun comptoir actif.</Text>}

        <Text style={[styles.titre, { marginTop: espacements.s3 }]}>Ventes des derniers jours</Text>
        <View style={styles.puces}>
          {puce(jours === 7, "7 jours", () => setJours(7))}
          {puce(jours === 14, "14 jours", () => setJours(14))}
          {puce(devise === "CDF", "Francs", () => setDevise("CDF"))}
          {puce(devise === "USD", "Dollars", () => setDevise("USD"))}
        </View>
        <View style={styles.carte}>
          <View style={{ height: HAUTEUR, flexDirection: "row", alignItems: "flex-end", gap: 2 }} accessibilityLabel={`Ventes par jour en ${devise === "CDF" ? "francs" : "dollars"}`}>
            {moyenne > 0 && <View pointerEvents="none" style={[styles.moyenne, { bottom: (moyenne / max) * HAUTEUR }]} />}
            {historique.map((j, i) => {
              const enCours = i === historique.length - 1;
              return (
                <Pressable key={j.debut} style={{ flex: 1, height: "100%", justifyContent: "flex-end" }} onPress={() => setChoisi(choisi === i ? null : i)} accessibilityRole="button" accessibilityLabel={`${jourCourt(j.debut)} : ${montant(j[devise], devise)}`}>
                  <View
                    style={{
                      height: Math.max(j[devise] > 0 ? 3 : 0, (j[devise] / max) * HAUTEUR),
                      borderTopLeftRadius: 4,
                      borderTopRightRadius: 4,
                      backgroundColor: enCours ? couleurs.bleuClair ?? couleurs.surface300 : couleurs.bleu,
                      borderWidth: enCours ? 1 : 0,
                      borderColor: couleurs.bleu,
                      opacity: choisi === null || choisi === i ? 1 : 0.5,
                    }}
                  />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.ligneEntete}>
            <Text style={styles.petit}>{historique[0] ? jourCourt(historique[0].debut) : ""}</Text>
            <Text style={styles.petit}>aujourd'hui</Text>
          </View>
          <Text style={styles.detail}>
            {jourChoisi
              ? `${jourCourt(jourChoisi.debut)}${jourChoisi.debut === debutDuJour ? " (en cours)" : ""} : ${montant(jourChoisi[devise], devise)} · ${jourChoisi.nombreRecus} reçu(s)`
              : `Touchez une barre pour le détail. Ligne : moyenne des jours passés (${montant(moyenne, devise)}).`}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s1 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  gros: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  petit: { fontSize: 11, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700" },
  erreur: { color: couleurs.danger, fontSize: 13 },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  moyenne: { position: "absolute", left: 0, right: 0, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: couleurs.encreAttenuee },
});
